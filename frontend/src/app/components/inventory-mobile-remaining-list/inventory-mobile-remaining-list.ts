import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  untracked,
  viewChild,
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
  LucideArrowLeft,
  LucideChevronDown,
  LucideChevronUp,
  LucideCircleCheck,
  LucideFilter,
  LucideKeyboard,
  LucideRefreshCw,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import {
  InventoryFacetOptionDto,
  InventoryItemTagDto,
  InventoryItemTagsResponse,
  InventoryItemTagsState,
  InventoryReconciliationItemDto,
  InventoryReconciliationListResponse,
  InventorySessionItemsQuery,
} from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import { MultiSelect, MultiSelectOption } from '../multi-select/multi-select';
import { mergeSelectedFacetOptions } from '../../utils/facet-options.util';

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

export type RemainingStatusFilter = 'all' | 'missing' | 'partial';

interface LoadRequest {
  sessionId: string;
  search: string;
  status: RemainingStatusFilter;
  mvos: readonly string[];
  subaccounts: readonly string[];
  silent: boolean;
}

interface SearchEvent {
  query: string;
  immediate: boolean;
}

interface LoadResultPayload {
  partial: InventoryReconciliationListResponse | null;
  missing: InventoryReconciliationListResponse | null;
}

function combineFacetOptions(
  first: readonly InventoryFacetOptionDto[],
  second: readonly InventoryFacetOptionDto[],
  sortMode: 'alpha' | 'numeric',
): MultiSelectOption[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const group of [first, second]) {
    for (const opt of group) {
      const value = opt.value.trim();
      if (!value) {
        continue;
      }
      const key = value.toLowerCase();
      const existing = counts.get(key);
      if (existing) {
        existing.count += opt.count;
      } else {
        counts.set(key, { label: value, count: opt.count });
      }
    }
  }
  return [...counts.values()]
    .sort((a, b) =>
      a.label.localeCompare(b.label, 'uk', {
        numeric: sortMode === 'numeric',
        sensitivity: 'base',
      }),
    )
    .map((entry) => ({ value: entry.label, label: entry.label, count: entry.count }));
}

function normalizeFilterValues(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

@Component({
  selector: 'app-inventory-mobile-remaining-list',
  imports: [
    CommonModule,
    MultiSelect,
    LucideArrowLeft,
    LucideChevronDown,
    LucideChevronUp,
    LucideCircleCheck,
    LucideFilter,
    LucideKeyboard,
    LucideRefreshCw,
    LucideSearch,
    LucideX,
  ],
  templateUrl: './inventory-mobile-remaining-list.html',
  host: {
    class: 'relative flex flex-col flex-1 min-h-0 overflow-hidden bg-white',
  },
})
export class InventoryMobileRemainingList {
  private readonly inventoryApi = inject(InventoryApiService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly filtersBtn = viewChild<ElementRef<HTMLButtonElement>>('filtersBtn');
  private readonly filtersDrawerEl = viewChild<ElementRef<HTMLElement>>('filtersDrawerEl');

  readonly sessionId = input.required<string>();
  readonly isOpen = input<boolean>(true);
  readonly refreshVersion = input<number>(0);

  readonly prefillManualPayload = output<string>();

  readonly searchQuery = signal<string>('');
  readonly filtersOpen = signal<boolean>(false);
  readonly statusFilter = signal<RemainingStatusFilter>('all');
  readonly selectedMvos = signal<string[]>([]);
  readonly selectedSubaccounts = signal<string[]>([]);
  readonly items = signal<readonly InventoryReconciliationItemDto[]>([]);
  readonly totalRemainingItems = signal<number>(0);
  readonly missingCount = signal<number>(0);
  readonly partialCount = signal<number>(0);
  readonly unlabeledCount = signal<number>(0);
  private readonly rawMvoFacets = signal<readonly MultiSelectOption[]>([]);
  private readonly rawSubaccountFacets = signal<readonly MultiSelectOption[]>([]);
  readonly loading = signal<boolean>(false);
  readonly hasLoadedOnce = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly expandedEntryIds = signal<ReadonlySet<string>>(new Set());
  readonly tagsByEntryId = signal<ReadonlyMap<string, InventoryItemTagsState>>(new Map());

  readonly normalizedQuery = computed(() => this.searchQuery().trim());
  readonly activeFilterCount = computed(
    () =>
      (this.statusFilter() !== 'all' ? 1 : 0) +
      this.selectedMvos().length +
      this.selectedSubaccounts().length,
  );
  readonly statusFilterOptions = computed<
    ReadonlyArray<{ value: RemainingStatusFilter; label: string; count: number }>
  >(() => [
    {
      value: 'all',
      label: 'Усі залишкові',
      count: this.missingCount() + this.partialCount(),
    },
    { value: 'missing', label: 'Не знайдено', count: this.missingCount() },
    { value: 'partial', label: 'Частково', count: this.partialCount() },
  ]);
  readonly mvoOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(this.rawMvoFacets(), this.selectedMvos(), 'alpha'),
  );
  readonly subaccountOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(this.rawSubaccountFacets(), this.selectedSubaccounts(), 'numeric'),
  );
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
  private filtersReturnFocus: HTMLElement | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.cancelAllTagSubscriptions();
      this.filtersReturnFocus = null;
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
        switchMap(({ sessionId, search, status, mvos, subaccounts, silent }) => {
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
            ...(mvos.length > 0 ? { mvo: mvos } : {}),
            ...(subaccounts.length > 0 ? { subaccount: subaccounts } : {}),
          };

          const request$ =
            status === 'partial'
              ? this.inventoryApi
                  .getSessionItems(sessionId, { ...baseQuery, status: 'partial' })
                  .pipe(map((partial): LoadResultPayload => ({ partial, missing: null })))
              : status === 'missing'
                ? this.inventoryApi
                    .getSessionItems(sessionId, { ...baseQuery, status: 'missing' })
                    .pipe(map((missing): LoadResultPayload => ({ partial: null, missing })))
                : forkJoin({
                    partial: this.inventoryApi.getSessionItems(sessionId, {
                      ...baseQuery,
                      status: 'partial',
                    }),
                    missing: this.inventoryApi.getSessionItems(sessionId, {
                      ...baseQuery,
                      status: 'missing',
                    }),
                  });

          return request$.pipe(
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

        const partial = response.partial;
        const missing = response.missing;
        const partialItems = partial?.items ?? [];
        const missingItems = missing?.items ?? [];

        const seen = new Set(partialItems.map((item) => item.ledgerEntryId));
        const uniqueMissing = missingItems.filter((item) => !seen.has(item.ledgerEntryId));
        const duplicateCount = missingItems.length - uniqueMissing.length;
        const combined = [...partialItems, ...uniqueMissing];

        this.items.set(combined);
        this.totalRemainingItems.set(
          Math.max(
            combined.length,
            (partial?.totalCount ?? 0) + (missing?.totalCount ?? 0) - duplicateCount,
          ),
        );
        const counts = missing?.statusCounts ?? partial?.statusCounts;
        this.missingCount.set(counts?.missing ?? 0);
        this.partialCount.set(counts?.partial ?? 0);
        this.unlabeledCount.set(counts?.unlabeled ?? 0);
        this.rawMvoFacets.set(
          combineFacetOptions(
            partial?.facets?.mvos ?? [],
            missing?.facets?.mvos ?? [],
            'alpha',
          ),
        );
        this.rawSubaccountFacets.set(
          combineFacetOptions(
            partial?.facets?.subaccounts ?? [],
            missing?.facets?.subaccounts ?? [],
            'numeric',
          ),
        );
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

  openFilters(): void {
    this.filtersReturnFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : (this.filtersBtn()?.nativeElement ?? null);
    this.filtersOpen.set(true);

    afterNextRender(
      () => {
        this.filtersDrawerEl()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  closeFilters(): void {
    this.filtersOpen.set(false);
    const target = this.filtersReturnFocus;
    this.filtersReturnFocus = null;
    if (target && target.isConnected) {
      target.focus();
    }
  }

  setStatusFilter(status: RemainingStatusFilter): void {
    if (this.statusFilter() === status) {
      return;
    }
    this.statusFilter.set(status);
    this.cancelPendingSearch$.next();
    this.triggerLoad(false, this.searchQuery().trim());
  }

  onStatusRadioKeydown(event: KeyboardEvent, index: number): void {
    const options = this.statusFilterOptions();
    const count = options.length;
    if (count === 0) {
      return;
    }
    let nextIndex: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = (index + 1) % count;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = count - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const nextOption = options[nextIndex];
    this.setStatusFilter(nextOption.value);
    this.hostEl.nativeElement
      .querySelector<HTMLButtonElement>(`[data-mobile-remaining-status="${nextOption.value}"]`)
      ?.focus();
  }

  setMvoFilter(values: string[]): void {
    this.selectedMvos.set(normalizeFilterValues(values));
    this.cancelPendingSearch$.next();
    this.triggerLoad(false, this.searchQuery().trim());
  }

  setSubaccountFilter(values: string[]): void {
    this.selectedSubaccounts.set(normalizeFilterValues(values));
    this.cancelPendingSearch$.next();
    this.triggerLoad(false, this.searchQuery().trim());
  }

  resetFilters(): void {
    this.statusFilter.set('all');
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.cancelPendingSearch$.next();
    this.triggerLoad(false, this.searchQuery().trim());
  }

  resetFiltersAndSearch(): void {
    this.searchQuery.set('');
    this.statusFilter.set('all');
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.cancelPendingSearch$.next();
    this.triggerLoad(false, '');
  }

  onFiltersDrawerKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.closeFilters();
      return;
    }
    event.stopPropagation();
    if (event.key !== 'Tab') {
      return;
    }
    const dialog = this.filtersDrawerEl()?.nativeElement;
    if (!dialog) {
      return;
    }
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    )
      .filter(
        (el) => !(el as HTMLButtonElement | HTMLInputElement).disabled && !el.closest('[inert]'),
      )
      .sort((a, b) =>
        a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      );
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (event.shiftKey) {
      if (!active || active === first || active === dialog || !dialog.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  onFiltersBodyFocusIn(event: FocusEvent): void {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target.matches('input, select, textarea') &&
      typeof target.scrollIntoView === 'function'
    ) {
      target.scrollIntoView({ block: 'nearest' });
    }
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

  onTagManualPrefill(payload: string, event: Event): void {
    event.stopPropagation();
    if (!this.isOpen()) {
      return;
    }
    this.prefillManualPayload.emit(payload);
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

  private triggerLoad(silent: boolean, search: string): void {
    const id = this.sessionId();
    if (!id) {
      return;
    }
    this.lastDispatchedSearch = search;
    this.loadTrigger$.next({
      sessionId: id,
      search,
      status: this.statusFilter(),
      mvos: this.selectedMvos(),
      subaccounts: this.selectedSubaccounts(),
      silent,
    });
  }

  private resetForSession(): void {
    this.cancelPendingSearch$.next();
    this.cancelAllTagSubscriptions();
    this.tagSnapshotByEntryId.clear();
    this.searchQuery.set('');
    this.filtersOpen.set(false);
    this.filtersReturnFocus = null;
    this.statusFilter.set('all');
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.rawMvoFacets.set([]);
    this.rawSubaccountFacets.set([]);
    this.missingCount.set(0);
    this.partialCount.set(0);
    this.lastDispatchedSearch = '';
    this.items.set([]);
    this.totalRemainingItems.set(0);
    this.unlabeledCount.set(0);
    this.hasLoadedOnce.set(false);
    this.error.set(null);
    this.expandedEntryIds.set(new Set());
    this.tagsByEntryId.set(new Map());
  }

  private cancelTagSubscription(entryId: string): void {
    const existing = this.activeTagSubscriptions.get(entryId);
    if (existing) {
      existing.unsubscribe();
      this.activeTagSubscriptions.delete(entryId);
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
