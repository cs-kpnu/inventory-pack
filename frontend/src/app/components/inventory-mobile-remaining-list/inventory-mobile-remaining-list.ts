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
  concatMap,
  EMPTY,
  from,
  map,
  of,
  Subject,
  Subscription,
  switchMap,
  takeUntil,
  timer,
  toArray,
} from 'rxjs';
import {
  LucideArrowLeft,
  LucideChevronDown,
  LucideChevronUp,
  LucideFilter,
  LucideKeyboard,
  LucideRefreshCw,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import {
  InventoryItemTagDto,
  InventoryItemTagsResponse,
  InventoryItemTagsState,
  InventoryReconciliationItemDto,
  InventoryReconciliationListResponse,
  InventoryReconciliationStatusCountsDto,
  InventoryReconciliationStatusFilter,
  InventorySessionItemsQuery,
} from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import { canCancelInventoryScan } from '../../utils/inventory-scan.util';
import { MultiSelect, MultiSelectOption } from '../multi-select/multi-select';
import { mergeSelectedFacetOptions } from '../../utils/facet-options.util';

const PAGE_SIZE = 50;
const SILENT_REFRESH_PAGE_SIZE = 100;
const SEARCH_DEBOUNCE_MS = 250;

const EMPTY_STATUS_COUNTS: InventoryReconciliationStatusCountsDto = {
  all: 0,
  missing: 0,
  partial: 0,
  found: 0,
  unlabeled: 0,
};

export interface ItemTagEntry {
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
  status: InventoryReconciliationStatusFilter;
  mvos: readonly string[];
  subaccounts: readonly string[];
  page: number;
  mode: 'replace' | 'append' | 'silent';
}

interface SearchEvent {
  query: string;
  immediate: boolean;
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
  readonly isAdmin = input<boolean>(false);
  readonly currentUserId = input<string | null>(null);
  readonly cancelingScanId = input<string | null>(null);

  readonly prefillManualPayload = output<string>();
  readonly cancelScan = output<string>();

  readonly nowMs = signal(Date.now());
  readonly confirmingScanId = signal<string | null>(null);

  readonly searchQuery = signal<string>('');
  readonly filtersOpen = signal<boolean>(false);
  readonly statusFilter = signal<InventoryReconciliationStatusFilter>('all');
  readonly selectedMvos = signal<string[]>([]);
  readonly selectedSubaccounts = signal<string[]>([]);

  readonly items = signal<readonly InventoryReconciliationItemDto[]>([]);
  readonly totalCount = signal<number>(0);
  readonly currentPage = signal<number>(1);
  readonly statusCounts = signal<InventoryReconciliationStatusCountsDto>(EMPTY_STATUS_COUNTS);
  private readonly rawMvoFacets = signal<readonly MultiSelectOption[]>([]);
  private readonly rawSubaccountFacets = signal<readonly MultiSelectOption[]>([]);

  readonly loading = signal<boolean>(false);
  readonly loadingMore = signal<boolean>(false);
  readonly hasLoadedOnce = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly expandedEntryIds = signal<ReadonlySet<string>>(new Set());
  readonly tagsByEntryId = signal<ReadonlyMap<string, InventoryItemTagsState>>(new Map());

  readonly normalizedQuery = computed(() => this.searchQuery().trim());
  readonly hasMore = computed(() => this.items().length < this.totalCount());
  readonly activeFilterCount = computed(
    () =>
      (this.statusFilter() !== 'all' ? 1 : 0) +
      this.selectedMvos().length +
      this.selectedSubaccounts().length,
  );
  readonly statusFilterOptions = computed<
    ReadonlyArray<{ value: InventoryReconciliationStatusFilter; label: string; count: number }>
  >(() => {
    const counts = this.statusCounts();
    return [
      { value: 'all', label: 'Усі позиції', count: counts.all },
      { value: 'missing', label: 'Не знайдено', count: counts.missing },
      { value: 'partial', label: 'Частково', count: counts.partial },
      { value: 'found', label: 'Знайдено', count: counts.found },
      { value: 'unlabeled', label: 'Без QR-міток', count: counts.unlabeled },
    ];
  });
  readonly mvoOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(this.rawMvoFacets(), this.selectedMvos(), 'alpha'),
  );
  readonly subaccountOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(this.rawSubaccountFacets(), this.selectedSubaccounts(), 'numeric'),
  );

  private readonly loadTrigger$ = new Subject<LoadRequest>();
  private readonly searchInput$ = new Subject<SearchEvent>();
  private readonly cancelPendingSearch$ = new Subject<void>();

  private readonly tagSnapshotByEntryId = new Map<string, TagCountSnapshot>();
  private readonly activeTagSubscriptions = new Map<string, Subscription>();

  private activeSessionId: string | null = null;
  private activeRequestMode: 'replace' | 'append' | 'silent' | null = null;
  private pendingSilentRefresh = false;
  private lastRefreshVersion = 0;
  private lastDispatchedSearch: string | null = '';
  private filtersReturnFocus: HTMLElement | null = null;
  private confirmResetTimer: ReturnType<typeof setTimeout> | null = null;
  private undoWindowTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.cancelAllTagSubscriptions();
      this.filtersReturnFocus = null;
      this.clearConfirmResetTimer();
      this.stopUndoWindowTimer();
    });

    effect(() => {
      let shouldTick = false;
      if (!this.isAdmin() && this.isOpen() && this.currentUserId()) {
        for (const state of this.tagsByEntryId().values()) {
          if (!state.data) continue;
          for (const group of state.data.codes) {
            for (const asset of group.assets) {
              if (this.canCancelTag(asset)) {
                shouldTick = true;
                break;
              }
            }
            if (shouldTick) break;
          }
          if (shouldTick) break;
        }
      }
      untracked(() => {
        if (shouldTick) {
          this.ensureUndoWindowTimer();
        } else {
          this.stopUndoWindowTimer();
        }
      });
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
        this.triggerLoad('replace', trimmed, 1);
      });

    this.loadTrigger$
      .pipe(
        switchMap(({ sessionId, search, status, mvos, subaccounts, page, mode }) => {
          if (mode === 'replace') {
            this.loading.set(true);
            this.loadingMore.set(false);
            this.error.set(null);
          } else if (mode === 'append') {
            this.loadingMore.set(true);
          }

          const baseQuery: InventorySessionItemsQuery = {
            pageSize: PAGE_SIZE,
            sortBy: 'status',
            sortDir: 'desc',
            ...(status !== 'all' ? { status } : {}),
            ...(search ? { search } : {}),
            ...(mvos.length > 0 ? { mvo: mvos } : {}),
            ...(subaccounts.length > 0 ? { subaccount: subaccounts } : {}),
          };

          const silentPages =
            mode === 'silent'
              ? Math.max(1, Math.ceil((page * PAGE_SIZE) / SILENT_REFRESH_PAGE_SIZE))
              : 1;

          const request$ =
            mode === 'silent'
              ? from(Array.from({ length: silentPages }, (_, idx) => idx + 1)).pipe(
                  concatMap((silentPage) =>
                    this.inventoryApi.getSessionItems(sessionId, {
                      ...baseQuery,
                      page: silentPage,
                      pageSize: SILENT_REFRESH_PAGE_SIZE,
                    }),
                  ),
                  toArray(),
                )
              : this.inventoryApi
                  .getSessionItems(sessionId, { ...baseQuery, page })
                  .pipe(map((res) => [res]));

          return request$.pipe(
            catchError((err: unknown) => {
              if (this.sessionId() === sessionId) {
                this.activeRequestMode = null;
                this.pendingSilentRefresh = false;
                this.loading.set(false);
                this.loadingMore.set(false);
                if (err instanceof HttpErrorResponse && err.status === 401) {
                  return EMPTY;
                }
                const message = this.extractErrorMessage(
                  err,
                  'Не вдалося завантажити список позицій.',
                );
                if (this.items().length > 0) {
                  if (mode !== 'silent') {
                    this.toastService.showError({
                      title: 'Не вдалося оновити звірку',
                      detail: message,
                      actionLabel: 'Повторити',
                      onAction: () =>
                        mode === 'append' ? this.loadMore() : this.retryLoad(),
                    });
                  }
                } else {
                  this.error.set(message);
                }
                if (mode === 'replace') {
                  this.lastDispatchedSearch = null;
                }
              }
              return EMPTY;
            }),
            map((responses) => ({ sessionId, responses, page, mode })),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ sessionId, responses, page, mode }) => {
        if (this.sessionId() !== sessionId || responses.length === 0) {
          return;
        }

        this.activeRequestMode = null;

        const primary: InventoryReconciliationListResponse = responses[0];
        const rawFetchedItems = responses.flatMap((res) => res.items);
        const fetchedItems =
          mode === 'silent' ? rawFetchedItems.slice(0, page * PAGE_SIZE) : rawFetchedItems;
        const mergedItems =
          mode === 'append'
            ? this.deduplicateItems([...this.items(), ...fetchedItems])
            : this.deduplicateItems(fetchedItems);

        const maxPage = Math.max(1, Math.ceil(primary.totalCount / PAGE_SIZE));
        const nextPage =
          mode === 'append' && fetchedItems.length === 0
            ? Math.min(maxPage, Math.max(1, Math.ceil(mergedItems.length / PAGE_SIZE)))
            : Math.min(page, maxPage);

        this.items.set(mergedItems);
        this.totalCount.set(primary.totalCount);
        this.currentPage.set(nextPage);
        this.statusCounts.set(primary.statusCounts);
        this.rawMvoFacets.set(
          primary.facets.mvos.map((f) => ({ value: f.value, label: f.value, count: f.count })),
        );
        this.rawSubaccountFacets.set(
          primary.facets.subaccounts.map((f) => ({
            value: f.value,
            label: f.value,
            count: f.count,
          })),
        );
        this.hasLoadedOnce.set(true);
        this.loading.set(false);
        this.loadingMore.set(false);
        this.error.set(null);
        this.syncTagsCache(sessionId, mergedItems);

        if (this.pendingSilentRefresh) {
          this.pendingSilentRefresh = false;
          this.triggerLoad('silent', this.searchQuery().trim(), this.currentPage());
        }
      });

    effect(() => {
      const id = this.sessionId();
      if (id !== this.activeSessionId) {
        this.activeSessionId = id;
        untracked(() => {
          this.resetForSession();
          this.lastRefreshVersion = this.refreshVersion();
          this.triggerLoad('replace', '', 1);
        });
      }
    });

    effect(() => {
      const version = this.refreshVersion();
      if (version !== this.lastRefreshVersion) {
        this.lastRefreshVersion = version;
        untracked(() => {
          if (this.activeSessionId) {
            this.triggerLoad('silent', this.searchQuery().trim(), this.currentPage());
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

  loadMore(): void {
    if (this.loadingMore() || !this.hasMore()) {
      return;
    }
    this.triggerLoad('append', this.searchQuery().trim(), this.currentPage() + 1);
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

  setStatusFilter(status: InventoryReconciliationStatusFilter): void {
    if (this.statusFilter() === status) {
      return;
    }
    this.statusFilter.set(status);
    this.cancelPendingSearch$.next();
    this.triggerLoad('replace', this.searchQuery().trim(), 1);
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
    this.triggerLoad('replace', this.searchQuery().trim(), 1);
  }

  setSubaccountFilter(values: string[]): void {
    this.selectedSubaccounts.set(normalizeFilterValues(values));
    this.cancelPendingSearch$.next();
    this.triggerLoad('replace', this.searchQuery().trim(), 1);
  }

  resetFilters(): void {
    this.statusFilter.set('all');
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.cancelPendingSearch$.next();
    this.triggerLoad('replace', this.searchQuery().trim(), 1);
  }

  resetFiltersAndSearch(): void {
    this.searchQuery.set('');
    this.statusFilter.set('all');
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.cancelPendingSearch$.next();
    this.triggerLoad('replace', '', 1);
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
    this.triggerLoad('replace', this.searchQuery().trim(), 1);
  }

  isExpanded(entryId: string): boolean {
    return this.expandedEntryIds().has(entryId);
  }

  getTagsState(entryId: string): InventoryItemTagsState | null {
    return this.tagsByEntryId().get(entryId) ?? null;
  }

  tagsFor(entryId: string): readonly ItemTagEntry[] {
    const data = this.tagsByEntryId().get(entryId)?.data;
    if (!data) {
      return [];
    }
    const result: ItemTagEntry[] = [];
    for (const group of data.codes) {
      for (const asset of group.assets) {
        result.push({ code: group.code, asset });
      }
    }
    return result;
  }

  isTagScanned(asset: InventoryItemTagDto): boolean {
    return asset.isScanned || asset.scannedAt != null;
  }

  canCancelTag(asset: InventoryItemTagDto): boolean {
    if (!this.isTagScanned(asset) || !asset.scanId) {
      return false;
    }
    return canCancelInventoryScan({
      sessionStatus: this.isOpen() ? 'Open' : 'Completed',
      isAdmin: this.isAdmin(),
      currentUserId: this.currentUserId(),
      scannedByUserId: asset.scannedByUserId ?? null,
      scannedAt: asset.scannedAt,
      nowMs: this.nowMs(),
    });
  }

  onRequestCancelTag(scanId: string, event: Event): void {
    event.stopPropagation();
    this.clearConfirmResetTimer();
    this.confirmingScanId.set(scanId);
    this.confirmResetTimer = setTimeout(() => {
      this.confirmResetTimer = null;
      if (this.confirmingScanId() === scanId) {
        this.confirmingScanId.set(null);
      }
    }, 4000);
  }

  onConfirmCancelTag(entryId: string, scanId: string, event: Event): void {
    event.stopPropagation();
    this.clearConfirmResetTimer();
    this.confirmingScanId.set(null);
    this.tagSnapshotByEntryId.delete(entryId);
    this.cancelScan.emit(scanId);
  }

  toggleExpand(item: InventoryReconciliationItemDto): void {
    if (item.status === 'Unlabeled') {
      return;
    }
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

  private deduplicateItems(
    list: readonly InventoryReconciliationItemDto[],
  ): InventoryReconciliationItemDto[] {
    const seen = new Set<string>();
    const result: InventoryReconciliationItemDto[] = [];
    for (const item of list) {
      if (!seen.has(item.ledgerEntryId)) {
        seen.add(item.ledgerEntryId);
        result.push(item);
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
      const state = nextTags.get(entryId);
      if (
        state &&
        !state.loading &&
        (!snapshot ||
          snapshot.registeredTagCount !== item.registeredTagCount ||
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
    this.nowMs.set(Date.now());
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

  private triggerLoad(
    mode: 'replace' | 'append' | 'silent',
    search: string,
    page: number,
  ): void {
    const id = this.sessionId();
    if (!id) {
      return;
    }
    if (
      mode === 'silent' &&
      (this.activeRequestMode === 'replace' || this.activeRequestMode === 'append')
    ) {
      this.pendingSilentRefresh = true;
      return;
    }
    if (mode === 'replace') {
      this.currentPage.set(1);
      this.pendingSilentRefresh = false;
    }
    this.lastDispatchedSearch = search;
    this.activeRequestMode = mode;
    this.loadTrigger$.next({
      sessionId: id,
      search,
      status: this.statusFilter(),
      mvos: this.selectedMvos(),
      subaccounts: this.selectedSubaccounts(),
      page: mode === 'replace' ? 1 : page,
      mode,
    });
  }

  private resetForSession(): void {
    this.cancelPendingSearch$.next();
    this.cancelAllTagSubscriptions();
    this.tagSnapshotByEntryId.clear();
    this.activeRequestMode = null;
    this.pendingSilentRefresh = false;
    this.searchQuery.set('');
    this.filtersOpen.set(false);
    this.filtersReturnFocus = null;
    this.statusFilter.set('all');
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.rawMvoFacets.set([]);
    this.rawSubaccountFacets.set([]);
    this.statusCounts.set(EMPTY_STATUS_COUNTS);
    this.lastDispatchedSearch = '';
    this.items.set([]);
    this.totalCount.set(0);
    this.currentPage.set(1);
    this.loadingMore.set(false);
    this.hasLoadedOnce.set(false);
    this.error.set(null);
    this.expandedEntryIds.set(new Set());
    this.tagsByEntryId.set(new Map());
    this.clearConfirmResetTimer();
    this.confirmingScanId.set(null);
  }

  private clearConfirmResetTimer(): void {
    if (this.confirmResetTimer !== null) {
      clearTimeout(this.confirmResetTimer);
      this.confirmResetTimer = null;
    }
  }

  private ensureUndoWindowTimer(): void {
    if (this.undoWindowTimer !== null) {
      return;
    }
    this.undoWindowTimer = setInterval(() => {
      this.nowMs.set(Date.now());
    }, 1000);
  }

  private stopUndoWindowTimer(): void {
    if (this.undoWindowTimer !== null) {
      clearInterval(this.undoWindowTimer);
      this.undoWindowTimer = null;
    }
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
