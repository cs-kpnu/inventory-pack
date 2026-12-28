import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  catchError,
  EMPTY,
  forkJoin,
  map,
  of,
  Subject,
  Subscription,
  switchMap,
  takeUntil,
  timer,
} from 'rxjs';
import {
  LucideChevronDown,
  LucideChevronUp,
  LucideCircleCheck,
  LucideKeyboard,
  LucideRefreshCw,
  LucideSearch,
  LucideTag,
  LucideX,
} from '@lucide/angular';
import {
  InventoryItemTagDto,
  InventoryItemTagsResponse,
  InventoryItemTagsState,
  InventoryReconciliationItemDto,
  InventorySessionItemsQuery,
} from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';

const PAGE_SIZE = 100;
const SEARCH_DEBOUNCE_MS = 250;

export interface UnscannedItemTagEntry {
  code: string;
  asset: InventoryItemTagDto;
}

interface TagCountSnapshot {
  registeredTagCount: number;
  scannedTagCount: number;
}

interface LoadRequest {
  sessionId: string;
  search: string;
  silent: boolean;
}

interface SearchEvent {
  query: string;
  immediate: boolean;
}

@Component({
  selector: 'app-inventory-mobile-remaining-list',
  imports: [
    CommonModule,
    LucideChevronDown,
    LucideChevronUp,
    LucideCircleCheck,
    LucideKeyboard,
    LucideRefreshCw,
    LucideSearch,
    LucideTag,
    LucideX,
  ],
  templateUrl: './inventory-mobile-remaining-list.html',
  host: {
    class: 'flex flex-col flex-1 min-h-0 overflow-hidden bg-white',
  },
})
export class InventoryMobileRemainingList {
  private readonly inventoryApi = inject(InventoryApiService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly sessionId = input.required<string>();
  readonly isOpen = input<boolean>(true);
  readonly refreshVersion = input<number>(0);

  readonly prefillManualPayload = output<string>();

  readonly searchQuery = signal<string>('');
  readonly items = signal<readonly InventoryReconciliationItemDto[]>([]);
  readonly totalRemainingItems = signal<number>(0);
  readonly unlabeledCount = signal<number>(0);
  readonly loading = signal<boolean>(false);
  readonly hasLoadedOnce = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly expandedEntryIds = signal<ReadonlySet<string>>(new Set());
  readonly tagsByEntryId = signal<ReadonlyMap<string, InventoryItemTagsState>>(new Map());
  readonly prefillingEntryId = signal<string | null>(null);

  readonly normalizedQuery = computed(() => this.searchQuery().trim());
  readonly hasTruncatedItems = computed(() => this.items().length < this.totalRemainingItems());
  readonly showStatusStrip = computed(
    () => this.hasLoadedOnce() && (this.unlabeledCount() > 0 || this.hasTruncatedItems()),
  );

  private readonly loadTrigger$ = new Subject<LoadRequest>();
  private readonly searchInput$ = new Subject<SearchEvent>();
  private readonly cancelPendingSearch$ = new Subject<void>();

  private readonly tagSnapshotByEntryId = new Map<string, TagCountSnapshot>();
  private readonly activeTagSubscriptions = new Map<string, Subscription>();

  private activeSessionId: string | null = null;
  private lastRefreshVersion = 0;
  private lastDispatchedSearch: string | null = '';

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.cancelAllTagSubscriptions();
    });

    this.searchInput$
      .pipe(
        switchMap(({ query, immediate }) =>
          immediate
            ? of(query)
            : timer(SEARCH_DEBOUNCE_MS).pipe(
                takeUntil(this.cancelPendingSearch$),
                map(() => query),
              ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((query) => {
        const trimmed = query.trim();
        if (trimmed === this.lastDispatchedSearch) {
          return;
        }
        this.triggerLoad(false, trimmed);
      });

    this.loadTrigger$
      .pipe(
        switchMap(({ sessionId, search, silent }) => {
          if (!silent) {
            this.loading.set(true);
            this.error.set(null);
          }

          const baseQuery: InventorySessionItemsQuery = {
            page: 1,
            pageSize: PAGE_SIZE,
            sortBy: 'name',
            sortDir: 'asc',
            ...(search ? { search } : {}),
          };

          return forkJoin({
            partial: this.inventoryApi.getSessionItems(sessionId, {
              ...baseQuery,
              status: 'partial',
            }),
            missing: this.inventoryApi.getSessionItems(sessionId, {
              ...baseQuery,
              status: 'missing',
            }),
          }).pipe(
            catchError((err: unknown) => {
              if (this.sessionId() === sessionId) {
                if (err instanceof HttpErrorResponse && err.status === 401) {
                  this.loading.set(false);
                  return EMPTY;
                }
                const message = this.extractErrorMessage(
                  err,
                  'Не вдалося завантажити список позицій.',
                );
                if (this.items().length > 0) {
                  if (!silent) {
                    this.toastService.showError({
                      title: 'Не вдалося оновити залишок',
                      detail: message,
                      actionLabel: 'Повторити',
                      onAction: () => this.retryLoad(),
                    });
                  }
                } else {
                  this.error.set(message);
                }
                if (!silent) {
                  this.lastDispatchedSearch = null;
                }
                this.loading.set(false);
              }
              return EMPTY;
            }),
            map((response) => ({ sessionId, response })),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ sessionId, response }) => {
        if (this.sessionId() !== sessionId) {
          return;
        }

        const seen = new Set(response.partial.items.map((item) => item.ledgerEntryId));
        const uniqueMissing = response.missing.items.filter(
          (item) => !seen.has(item.ledgerEntryId),
        );
        const duplicateCount = response.missing.items.length - uniqueMissing.length;
        const combined = [...response.partial.items, ...uniqueMissing];
        this.items.set(combined);
        this.totalRemainingItems.set(
          Math.max(
            combined.length,
            response.partial.totalCount + response.missing.totalCount - duplicateCount,
          ),
        );
        this.unlabeledCount.set(response.missing.statusCounts.unlabeled);
        this.hasLoadedOnce.set(true);
        this.loading.set(false);
        this.error.set(null);
        this.syncTagsCache(sessionId, combined);
      });

    effect(() => {
      const id = this.sessionId();
      if (id !== this.activeSessionId) {
        this.activeSessionId = id;
        untracked(() => {
          this.resetForSession();
          this.lastRefreshVersion = this.refreshVersion();
          this.triggerLoad(false, '');
        });
      }
    });

    effect(() => {
      const version = this.refreshVersion();
      if (version !== this.lastRefreshVersion) {
        this.lastRefreshVersion = version;
        untracked(() => {
          if (this.activeSessionId) {
            this.triggerLoad(true, this.searchQuery().trim());
          }
        });
      }
    });
  }

  onSearchInput(value: string): void {
    this.searchQuery.set(value);
    this.searchInput$.next({ query: value, immediate: false });
  }

  clearSearch(): void {
    this.searchQuery.set('');
    this.cancelPendingSearch$.next();
    this.searchInput$.next({ query: '', immediate: true });
  }

  retryLoad(): void {
    this.triggerLoad(false, this.searchQuery().trim());
  }

  isExpanded(entryId: string): boolean {
    return this.expandedEntryIds().has(entryId);
  }

  getTagsState(entryId: string): InventoryItemTagsState | null {
    return this.tagsByEntryId().get(entryId) ?? null;
  }

  remainingCountFor(item: InventoryReconciliationItemDto): number {
    return Math.max(0, item.registeredTagCount - item.scannedTagCount);
  }

  unscannedTagsFor(entryId: string): readonly UnscannedItemTagEntry[] {
    const data = this.tagsByEntryId().get(entryId)?.data;
    if (!data) {
      return [];
    }
    return this.extractUnscannedTags(data);
  }

  toggleExpand(item: InventoryReconciliationItemDto): void {
    const entryId = item.ledgerEntryId;
    const next = new Set(this.expandedEntryIds());
    if (next.has(entryId)) {
      next.delete(entryId);
      this.expandedEntryIds.set(next);
      return;
    }

    next.add(entryId);
    this.expandedEntryIds.set(next);

    if (this.isTagCacheStale(item)) {
      this.fetchItemTags(this.sessionId(), item, { silent: false });
    }
  }

  retryItemTags(item: InventoryReconciliationItemDto, event?: Event): void {
    event?.stopPropagation();
    this.fetchItemTags(this.sessionId(), item, { silent: false });
  }

  onItemManualPrefill(item: InventoryReconciliationItemDto, event: Event): void {
    event.stopPropagation();
    const entryId = item.ledgerEntryId;
    if (!this.isOpen() || this.prefillingEntryId() === entryId) {
      return;
    }

    const prev = this.prefillingEntryId();
    if (prev && prev !== entryId) {
      this.cancelTagSubscription(prev);
    }

    const cached = this.tagsByEntryId().get(entryId);
    if (cached?.data && !this.isTagCacheStale(item)) {
      this.resolvePrefillFromTags(item, cached.data);
      return;
    }

    const sessionId = this.sessionId();
    this.cancelTagSubscription(entryId);
    this.prefillingEntryId.set(entryId);

    const sub = this.inventoryApi
      .getItemTags(sessionId, entryId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.activeTagSubscriptions.delete(entryId);
          if (this.sessionId() !== sessionId || this.prefillingEntryId() !== entryId) {
            return;
          }
          this.prefillingEntryId.set(null);
          this.storeTagSuccess(entryId, data);
          this.resolvePrefillFromTags(item, data);
        },
        error: (err: unknown) => {
          this.activeTagSubscriptions.delete(entryId);
          if (this.sessionId() !== sessionId || this.prefillingEntryId() !== entryId) {
            return;
          }
          this.prefillingEntryId.set(null);
          this.storeTagError(entryId, err);
          this.expandEntry(entryId);
        },
      });

    if (!sub.closed) {
      this.activeTagSubscriptions.set(entryId, sub);
    }
  }

  onTagManualPrefill(payload: string, event: Event): void {
    event.stopPropagation();
    if (!this.isOpen()) {
      return;
    }
    this.prefillManualPayload.emit(payload);
  }

  private resolvePrefillFromTags(
    item: InventoryReconciliationItemDto,
    data: InventoryItemTagsResponse,
  ): void {
    const unscanned = this.extractUnscannedTags(data);
    if (unscanned.length === 1) {
      this.prefillManualPayload.emit(unscanned[0].asset.payload);
      return;
    }
    if (unscanned.length > 1) {
      this.expandEntry(item.ledgerEntryId);
      return;
    }
    this.triggerLoad(true, this.searchQuery().trim());
  }

  private extractUnscannedTags(data: InventoryItemTagsResponse): UnscannedItemTagEntry[] {
    const result: UnscannedItemTagEntry[] = [];
    for (const group of data.codes) {
      for (const asset of group.assets) {
        if (!asset.isScanned) {
          result.push({ code: group.code, asset });
        }
      }
    }
    return result;
  }

  private fetchItemTags(
    sessionId: string,
    item: InventoryReconciliationItemDto,
    options: { silent: boolean },
  ): void {
    const entryId = item.ledgerEntryId;
    this.cancelTagSubscription(entryId);

    if (!options.silent || !this.tagsByEntryId().get(entryId)?.data) {
      this.setTagState(entryId, { loading: true, error: null, data: null });
    }

    const sub = this.inventoryApi
      .getItemTags(sessionId, entryId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.activeTagSubscriptions.delete(entryId);
          if (this.sessionId() !== sessionId) {
            return;
          }
          this.storeTagSuccess(entryId, data);
        },
        error: (err: unknown) => {
          this.activeTagSubscriptions.delete(entryId);
          if (this.sessionId() !== sessionId) {
            return;
          }
          if (!options.silent || !this.tagsByEntryId().get(entryId)?.data) {
            this.storeTagError(entryId, err);
          }
        },
      });

    if (!sub.closed) {
      this.activeTagSubscriptions.set(entryId, sub);
    }
  }

  private syncTagsCache(sessionId: string, items: readonly InventoryReconciliationItemDto[]): void {
    const itemsById = new Map(items.map((item) => [item.ledgerEntryId, item]));
    const nextExpanded = new Set(this.expandedEntryIds());
    const nextTags = new Map(this.tagsByEntryId());
    const toRefetch: InventoryReconciliationItemDto[] = [];

    let expandedChanged = false;
    let tagsChanged = false;

    for (const entryId of Array.from(nextExpanded)) {
      if (!itemsById.has(entryId)) {
        nextExpanded.delete(entryId);
        expandedChanged = true;
      }
    }

    for (const entryId of Array.from(nextTags.keys())) {
      const item = itemsById.get(entryId);
      if (!item) {
        this.cancelTagSubscription(entryId);
        this.tagSnapshotByEntryId.delete(entryId);
        nextTags.delete(entryId);
        tagsChanged = true;
        continue;
      }

      const snapshot = this.tagSnapshotByEntryId.get(entryId);
      if (
        snapshot &&
        (snapshot.registeredTagCount !== item.registeredTagCount ||
          snapshot.scannedTagCount !== item.scannedTagCount)
      ) {
        this.tagSnapshotByEntryId.delete(entryId);
        if (nextExpanded.has(entryId)) {
          toRefetch.push(item);
        } else {
          this.cancelTagSubscription(entryId);
          nextTags.delete(entryId);
          tagsChanged = true;
        }
      }
    }

    if (expandedChanged) {
      this.expandedEntryIds.set(nextExpanded);
    }
    if (tagsChanged) {
      this.tagsByEntryId.set(nextTags);
    }

    for (const item of toRefetch) {
      this.fetchItemTags(sessionId, item, { silent: true });
    }
  }

  private isTagCacheStale(item: InventoryReconciliationItemDto): boolean {
    const state = this.tagsByEntryId().get(item.ledgerEntryId);
    if (!state || !state.data || state.error) {
      return true;
    }
    const snapshot = this.tagSnapshotByEntryId.get(item.ledgerEntryId);
    if (!snapshot) {
      return true;
    }
    return (
      snapshot.registeredTagCount !== item.registeredTagCount ||
      snapshot.scannedTagCount !== item.scannedTagCount
    );
  }

  private storeTagSuccess(entryId: string, data: InventoryItemTagsResponse): void {
    let registeredTagCount = 0;
    let scannedTagCount = 0;
    for (const group of data.codes) {
      registeredTagCount += group.registeredTagCount;
      scannedTagCount += group.scannedTagCount;
    }
    this.tagSnapshotByEntryId.set(entryId, { registeredTagCount, scannedTagCount });
    this.setTagState(entryId, { loading: false, error: null, data });
  }

  private storeTagError(entryId: string, err: unknown): void {
    this.tagSnapshotByEntryId.delete(entryId);
    this.setTagState(entryId, {
      loading: false,
      error: this.extractErrorMessage(err, 'Не вдалося завантажити QR-мітки.'),
      data: null,
    });
  }

  private setTagState(entryId: string, state: InventoryItemTagsState): void {
    const next = new Map(this.tagsByEntryId());
    next.set(entryId, state);
    this.tagsByEntryId.set(next);
  }

  private expandEntry(entryId: string): void {
    const next = new Set(this.expandedEntryIds());
    if (!next.has(entryId)) {
      next.add(entryId);
      this.expandedEntryIds.set(next);
    }
  }

  private triggerLoad(silent: boolean, search: string): void {
    const id = this.sessionId();
    if (!id) {
      return;
    }
    this.lastDispatchedSearch = search;
    this.loadTrigger$.next({ sessionId: id, search, silent });
  }

  private resetForSession(): void {
    this.cancelPendingSearch$.next();
    this.cancelAllTagSubscriptions();
    this.tagSnapshotByEntryId.clear();
    this.searchQuery.set('');
    this.lastDispatchedSearch = '';
    this.items.set([]);
    this.totalRemainingItems.set(0);
    this.unlabeledCount.set(0);
    this.hasLoadedOnce.set(false);
    this.error.set(null);
    this.expandedEntryIds.set(new Set());
    this.tagsByEntryId.set(new Map());
    this.prefillingEntryId.set(null);
  }

  private cancelTagSubscription(entryId: string): void {
    const existing = this.activeTagSubscriptions.get(entryId);
    if (existing) {
      existing.unsubscribe();
      this.activeTagSubscriptions.delete(entryId);
    }
    if (this.prefillingEntryId() === entryId) {
      this.prefillingEntryId.set(null);
    }
  }

  private cancelAllTagSubscriptions(): void {
    for (const sub of this.activeTagSubscriptions.values()) {
      sub.unsubscribe();
    }
    this.activeTagSubscriptions.clear();
  }

  private extractErrorMessage(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      const apiError = err.error as { error?: unknown; detail?: unknown } | null;
      if (typeof apiError?.error === 'string' && apiError.error.trim()) {
        return apiError.error;
      }
      if (typeof apiError?.detail === 'string' && apiError.detail.trim()) {
        return apiError.detail;
      }
    }
    return fallback;
  }
}
