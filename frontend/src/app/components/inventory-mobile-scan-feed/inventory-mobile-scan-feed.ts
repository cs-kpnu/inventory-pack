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
  switchMap,
  takeUntil,
  timer,
  toArray,
} from 'rxjs';
import {
  LucideArrowLeft,
  LucideFilter,
  LucideRefreshCw,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import {
  InventoryScanFeedItemDto,
  InventoryScanFeedOutcomeFilter,
  InventoryScanFeedResponse,
  InventoryScanOutcomeCountsDto,
  InventorySessionScansQuery,
  InventorySessionStatus,
  ScanOutcome,
} from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import { canCancelInventoryScan } from '../../utils/inventory-scan.util';
import { MultiSelect, MultiSelectOption } from '../multi-select/multi-select';
import { mergeSelectedFacetOptions } from '../../utils/facet-options.util';

const PAGE_SIZE = 50;
const SILENT_REFRESH_PAGE_SIZE = 100;
const SEARCH_DEBOUNCE_MS = 250;

const EMPTY_OUTCOME_COUNTS: InventoryScanOutcomeCountsDto = {
  all: 0,
  matched: 0,
  outOfScope: 0,
};

interface LoadRequest {
  sessionId: string;
  search: string;
  outcome: InventoryScanFeedOutcomeFilter;
  scanners: readonly string[];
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
  selector: 'app-inventory-mobile-scan-feed',
  imports: [
    CommonModule,
    MultiSelect,
    LucideArrowLeft,
    LucideFilter,
    LucideRefreshCw,
    LucideSearch,
    LucideX,
  ],
  templateUrl: './inventory-mobile-scan-feed.html',
  host: {
    class: 'relative flex flex-col flex-1 min-h-0 overflow-hidden bg-white',
  },
})
export class InventoryMobileScanFeed {
  private readonly inventoryApi = inject(InventoryApiService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly filtersBtn = viewChild<ElementRef<HTMLButtonElement>>('filtersBtn');
  private readonly filtersDrawerEl = viewChild<ElementRef<HTMLElement>>('filtersDrawerEl');

  readonly sessionId = input.required<string>();
  readonly refreshVersion = input<number>(0);
  readonly emptySubtitle = input<string>('Наведіть камеру на QR-мітку UA1');
  readonly sessionStatus = input<InventorySessionStatus>('Open');
  readonly isAdmin = input<boolean>(false);
  readonly currentUserId = input<string | null>(null);
  readonly cancelingScanId = input<string | null>(null);

  readonly cancelScan = output<string>();

  readonly nowMs = signal(Date.now());
  readonly confirmingScanId = signal<string | null>(null);

  readonly searchQuery = signal<string>('');
  readonly filtersOpen = signal<boolean>(false);
  readonly outcomeFilter = signal<InventoryScanFeedOutcomeFilter>('all');
  readonly selectedScanners = signal<string[]>([]);
  readonly selectedMvos = signal<string[]>([]);
  readonly selectedSubaccounts = signal<string[]>([]);

  readonly items = signal<readonly InventoryScanFeedItemDto[]>([]);
  readonly totalCount = signal<number>(0);
  readonly currentPage = signal<number>(1);
  readonly outcomeCounts = signal<InventoryScanOutcomeCountsDto>(EMPTY_OUTCOME_COUNTS);
  private readonly rawScannerFacets = signal<readonly MultiSelectOption[]>([]);
  private readonly rawMvoFacets = signal<readonly MultiSelectOption[]>([]);
  private readonly rawSubaccountFacets = signal<readonly MultiSelectOption[]>([]);

  readonly loading = signal<boolean>(false);
  readonly loadingMore = signal<boolean>(false);
  readonly hasLoadedOnce = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly normalizedQuery = computed(() => this.searchQuery().trim());
  readonly hasMore = computed(() => this.items().length < this.totalCount());
  readonly activeFilterCount = computed(
    () =>
      (this.outcomeFilter() !== 'all' ? 1 : 0) +
      this.selectedScanners().length +
      this.selectedMvos().length +
      this.selectedSubaccounts().length,
  );
  readonly outcomeOptions = computed<
    ReadonlyArray<{ value: InventoryScanFeedOutcomeFilter; label: string; count: number }>
  >(() => {
    const counts = this.outcomeCounts();
    return [
      { value: 'all', label: 'Усі події', count: counts.all },
      { value: 'matched', label: 'Збіг', count: counts.matched },
      { value: 'outofscope', label: 'Поза межами', count: counts.outOfScope },
    ];
  });
  readonly scannerOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(this.rawScannerFacets(), this.selectedScanners(), 'alpha'),
  );
  readonly mvoOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(this.rawMvoFacets(), this.selectedMvos(), 'alpha'),
  );
  readonly subaccountOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(this.rawSubaccountFacets(), this.selectedSubaccounts(), 'numeric'),
  );

  private readonly loadTrigger$ = new Subject<LoadRequest>();
  private readonly searchInput$ = new Subject<SearchEvent>();
  private readonly cancelPendingSearch$ = new Subject<void>();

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
      this.filtersReturnFocus = null;
      this.clearConfirmResetTimer();
      this.stopUndoWindowTimer();
    });

    effect(() => {
      const shouldTick =
        !this.isAdmin() &&
        this.sessionStatus() === 'Open' &&
        Boolean(this.currentUserId()) &&
        this.items().some((scan) =>
          canCancelInventoryScan({
            sessionStatus: 'Open',
            isAdmin: false,
            currentUserId: this.currentUserId(),
            scannedByUserId: scan.scannedByUserId ?? null,
            scannedAt: scan.scannedAt,
            nowMs: this.nowMs(),
          }),
        );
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
        switchMap(({ sessionId, search, outcome, scanners, mvos, subaccounts, page, mode }) => {
          if (mode === 'replace') {
            this.loading.set(true);
            this.loadingMore.set(false);
            this.error.set(null);
          } else if (mode === 'append') {
            this.loadingMore.set(true);
          }

          const baseQuery: InventorySessionScansQuery = {
            pageSize: PAGE_SIZE,
            sortBy: 'scannedAt',
            sortDir: 'desc',
            ...(outcome !== 'all' ? { outcome } : {}),
            ...(search ? { search } : {}),
            ...(scanners.length > 0 ? { scanner: scanners } : {}),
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
                    this.inventoryApi.getSessionScans(sessionId, {
                      ...baseQuery,
                      page: silentPage,
                      pageSize: SILENT_REFRESH_PAGE_SIZE,
                    }),
                  ),
                  toArray(),
                )
              : this.inventoryApi
                  .getSessionScans(sessionId, { ...baseQuery, page })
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
                  'Не вдалося завантажити стрічку сканів.',
                );
                if (this.items().length > 0) {
                  if (mode !== 'silent') {
                    this.toastService.showError({
                      title: 'Не вдалося оновити стрічку',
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

        const primary: InventoryScanFeedResponse = responses[0];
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
        this.outcomeCounts.set(primary.outcomeCounts);
        this.rawScannerFacets.set(
          primary.facets.scanners.map((f) => ({ value: f.value, label: f.value, count: f.count })),
        );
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
        this.nowMs.set(Date.now());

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

  setOutcomeFilter(outcome: InventoryScanFeedOutcomeFilter): void {
    if (this.outcomeFilter() === outcome) {
      return;
    }
    this.outcomeFilter.set(outcome);
    this.cancelPendingSearch$.next();
    this.triggerLoad('replace', this.searchQuery().trim(), 1);
  }

  onOutcomeRadioKeydown(event: KeyboardEvent, index: number): void {
    const options = this.outcomeOptions();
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
    this.setOutcomeFilter(nextOption.value);
    this.hostEl.nativeElement
      .querySelector<HTMLButtonElement>(`[data-mobile-scan-outcome-filter="${nextOption.value}"]`)
      ?.focus();
  }

  setScannerFilter(values: string[]): void {
    this.selectedScanners.set(normalizeFilterValues(values));
    this.cancelPendingSearch$.next();
    this.triggerLoad('replace', this.searchQuery().trim(), 1);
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
    this.outcomeFilter.set('all');
    this.selectedScanners.set([]);
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.cancelPendingSearch$.next();
    this.triggerLoad('replace', this.searchQuery().trim(), 1);
  }

  resetFiltersAndSearch(): void {
    this.searchQuery.set('');
    this.outcomeFilter.set('all');
    this.selectedScanners.set([]);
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

  canCancel(scan: InventoryScanFeedItemDto): boolean {
    return canCancelInventoryScan({
      sessionStatus: this.sessionStatus(),
      isAdmin: this.isAdmin(),
      currentUserId: this.currentUserId(),
      scannedByUserId: scan.scannedByUserId ?? null,
      scannedAt: scan.scannedAt,
      nowMs: this.nowMs(),
    });
  }

  onRequestCancel(scanId: string): void {
    this.clearConfirmResetTimer();
    this.confirmingScanId.set(scanId);
    this.confirmResetTimer = setTimeout(() => {
      this.confirmResetTimer = null;
      if (this.confirmingScanId() === scanId) {
        this.confirmingScanId.set(null);
      }
    }, 4000);
  }

  onConfirmCancel(scanId: string): void {
    this.clearConfirmResetTimer();
    this.confirmingScanId.set(null);
    this.cancelScan.emit(scanId);
  }

  outcomeLabel(outcome: ScanOutcome): string {
    switch (outcome) {
      case 'Matched':
        return 'Збіг';
      case 'OutOfScopeMvo':
        return 'Поза межами МВО';
      case 'OutOfScopeSubaccount':
        return 'Поза межами рахунку';
      case 'Duplicate':
        return 'Дублікат';
    }
  }

  outcomeTextClass(outcome: ScanOutcome): string {
    switch (outcome) {
      case 'Matched':
        return 'text-[#15803D]';
      case 'OutOfScopeMvo':
      case 'OutOfScopeSubaccount':
        return 'text-[#B45309]';
      case 'Duplicate':
      default:
        return 'text-[#737373]';
    }
  }

  private deduplicateItems(list: readonly InventoryScanFeedItemDto[]): InventoryScanFeedItemDto[] {
    const seen = new Set<string>();
    const result: InventoryScanFeedItemDto[] = [];
    for (const item of list) {
      if (!seen.has(item.scanId)) {
        seen.add(item.scanId);
        result.push(item);
      }
    }
    return result;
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
      outcome: this.outcomeFilter(),
      scanners: this.selectedScanners(),
      mvos: this.selectedMvos(),
      subaccounts: this.selectedSubaccounts(),
      page: mode === 'replace' ? 1 : page,
      mode,
    });
  }

  private resetForSession(): void {
    this.cancelPendingSearch$.next();
    this.activeRequestMode = null;
    this.pendingSilentRefresh = false;
    this.searchQuery.set('');
    this.filtersOpen.set(false);
    this.filtersReturnFocus = null;
    this.outcomeFilter.set('all');
    this.selectedScanners.set([]);
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.rawScannerFacets.set([]);
    this.rawMvoFacets.set([]);
    this.rawSubaccountFacets.set([]);
    this.outcomeCounts.set(EMPTY_OUTCOME_COUNTS);
    this.lastDispatchedSearch = '';
    this.items.set([]);
    this.totalCount.set(0);
    this.currentPage.set(1);
    this.loadingMore.set(false);
    this.hasLoadedOnce.set(false);
    this.error.set(null);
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
