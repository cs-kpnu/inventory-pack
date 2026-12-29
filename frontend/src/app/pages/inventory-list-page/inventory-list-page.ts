import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Params, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import {
  LucideAlertCircle,
  LucideCheck,
  LucideChevronDown,
  LucideChevronRight,
  LucideChevronsUpDown,
  LucideChevronUp,
  LucideDownload,
  LucideEllipsis,
  LucideFilter,
  LucideInbox,
  LucidePlus,
  LucideQrCode,
  LucideRotateCw,
  LucideSearch,
  LucideTriangleAlert,
  LucideUser,
  LucideX,
} from '@lucide/angular';
import {
  InventorySessionSortBy,
  InventorySessionSummaryDto,
  InventorySortDirection,
} from '../../models/inventory.model';
import { MvoSummaryDto, SubaccountSummaryDto } from '../../models/ledger-entry.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { LedgerApiService } from '../../services/ledger-api.service';
import { ToastService } from '../../services/toast.service';
import { AuthService } from '../../services/auth.service';
import { AssetImportService } from '../../services/asset-import.service';
import { InventoryCompleteDialog } from '../../components/inventory-complete-dialog/inventory-complete-dialog';
import { InventoryExportDialog } from '../../components/inventory-export-dialog/inventory-export-dialog';
import { InventoryReopenDialog } from '../../components/inventory-reopen-dialog/inventory-reopen-dialog';
import { InventorySessionMenu } from '../../components/inventory-session-menu/inventory-session-menu';
import { FilterSidebar } from '../../components/filter-sidebar/filter-sidebar';
import {
  MultiSelect,
  MultiSelectOption,
} from '../../components/multi-select/multi-select';
import { TableErrorState, TableSkeleton } from '../../components/table-states/table-states';
import {
  formatCardScopeMvo,
  formatCardScopeSubaccounts,
  formatScopeFullList,
  getScopeMvos,
  getScopeSubaccounts,
} from '../../utils/inventory-scope.util';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { SheetSwipeDismissDirective } from '../../directives/sheet-swipe-dismiss.directive';
import { mergeSelectedFacetOptions } from '../../utils/facet-options.util';

export type SessionStatusFilter = 'all' | 'Open' | 'Completed';

interface StatusRadioOption {
  value: SessionStatusFilter;
  label: string;
  count: number;
}

interface ActiveRowMenu {
  readonly sessionId: string;
  readonly mode: 'anchor' | 'pointer';
  readonly position: { x: number; y: number } | null;
  readonly anchorElement: HTMLElement | null;
  readonly returnFocus: HTMLElement | null;
}

const DEFAULT_SORT_BY: InventorySessionSortBy = 'startedAt';
const DEFAULT_SORT_DIR: InventorySortDirection = 'desc';
const URL_SEARCH_DEBOUNCE_MS = 200;
const MAX_FILTER_VALUES = 100;

const STATUS_BY_LOWER = new Map<string, SessionStatusFilter>([
  ['all', 'all'],
  ['open', 'Open'],
  ['completed', 'Completed'],
]);

const SORT_BY_LOWER = new Map<string, InventorySessionSortBy>([
  ['title', 'title'],
  ['matched', 'matched'],
  ['startedat', 'startedAt'],
]);

const SORT_DIR_BY_LOWER = new Map<string, InventorySortDirection>([
  ['asc', 'asc'],
  ['desc', 'desc'],
]);

function normalizeList(values: readonly string[]): string[] {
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
      if (result.length >= MAX_FILTER_VALUES) {
        break;
      }
    }
  }
  return result;
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((val, idx) => val === right[idx]);
}

@Component({
  selector: 'app-inventory-list-page',
  imports: [
    DatePipe,
    DecimalPipe,
    RouterLink,
    FilterSidebar,
    MultiSelect,
    TableSkeleton,
    TableErrorState,
    InventoryCompleteDialog,
    InventoryExportDialog,
    InventoryReopenDialog,
    InventorySessionMenu,
    BackdropDismissDirective,
    SheetSwipeDismissDirective,
    LucidePlus,
    LucideRotateCw,
    LucideX,
    LucideAlertCircle,
    LucideInbox,
    LucideSearch,
    LucideCheck,
    LucideChevronRight,
    LucideChevronUp,
    LucideChevronDown,
    LucideChevronsUpDown,
    LucideDownload,
    LucideEllipsis,
    LucideFilter,
    LucideQrCode,
    LucideTriangleAlert,
    LucideUser,
  ],
  templateUrl: './inventory-list-page.html',
  styles: [
    `
      @keyframes session-live-dot {
        0%,
        100% {
          opacity: 1;
          transform: scale(1);
        }
        50% {
          opacity: 0.45;
          transform: scale(1.25);
        }
      }
      .session-live-dot {
        animation: session-live-dot 1.8s ease-in-out infinite;
      }
      @media (prefers-reduced-motion: reduce) {
        .session-live-dot {
          animation: none;
        }
      }
    `,
  ],
  host: {
    class: 'relative flex-1 flex flex-col min-h-0 overflow-hidden bg-white',
    '(document:keydown.escape)': 'onEscapeKey($event)',
    '(window:resize)': 'onWindowResize()',
  },
})
export class InventoryListPage {
  private readonly inventoryApi = inject(InventoryApiService);
  private readonly ledgerApi = inject(LedgerApiService);
  private readonly toastService = inject(ToastService);
  readonly auth = inject(AuthService);
  private readonly assetImportService = inject(AssetImportService, { optional: true });
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly toggleSidebarBtn =
    viewChild<ElementRef<HTMLButtonElement>>('toggleSidebarBtn');
  private readonly mobileFiltersBtn =
    viewChild<ElementRef<HTMLButtonElement>>('mobileFiltersBtn');
  private readonly mobileSortTriggerBtn =
    viewChild<ElementRef<HTMLButtonElement>>('mobileSortTriggerBtn');
  private readonly searchInputEl = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly createDialogEl = viewChild<ElementRef<HTMLElement>>('createDialogEl');
  private readonly mobileFiltersDialogEl =
    viewChild<ElementRef<HTMLElement>>('mobileFiltersDialogEl');

  readonly mobileSortOptions: ReadonlyArray<{ value: string; label: string }> = [
    { value: 'startedAt:desc', label: 'Спочатку новіші' },
    { value: 'startedAt:asc', label: 'Спочатку старіші' },
    { value: 'title:asc', label: 'Назва (А → Я)' },
    { value: 'title:desc', label: 'Назва (Я → А)' },
    { value: 'matched:desc', label: 'Прогрес (більше → менше)' },
    { value: 'matched:asc', label: 'Прогрес (менше → більше)' },
  ];

  readonly sessions = signal<InventorySessionSummaryDto[]>([]);
  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly loadError = signal<string | null>(null);

  readonly sidebarOpen = signal(typeof window === 'undefined' || window.innerWidth >= 1024);
  readonly mobileFiltersOpen = signal(false);
  readonly mobileSortMenuOpen = signal(false);
  readonly searchQuery = signal('');
  readonly statusFilter = signal<SessionStatusFilter>('all');
  readonly selectedMvos = signal<string[]>([]);
  readonly selectedSubaccounts = signal<string[]>([]);
  readonly sortBy = signal<InventorySessionSortBy>(DEFAULT_SORT_BY);
  readonly sortDir = signal<InventorySortDirection>(DEFAULT_SORT_DIR);

  readonly createModalOpen = signal(false);
  readonly exportSession = signal<{ id: string; title: string } | null>(null);
  readonly completeSession = signal<InventorySessionSummaryDto | null>(null);
  readonly reopenDialogSession = signal<InventorySessionSummaryDto | null>(null);
  readonly activeRowMenu = signal<ActiveRowMenu | null>(null);
  readonly titleInput = signal('');
  readonly modalSelectedMvos = signal<string[]>([]);
  readonly modalSelectedSubaccounts = signal<string[]>([]);
  readonly submitting = signal(false);
  readonly formError = signal<string | null>(null);

  readonly mvos = signal<MvoSummaryDto[]>([]);
  readonly mvosLoading = signal(false);
  readonly subaccounts = signal<SubaccountSummaryDto[]>([]);
  readonly subaccountsLoading = signal(false);

  private sessionsRequestSub: Subscription | null = null;
  private mvosRequestSub: Subscription | null = null;
  private subaccountsRequestSub: Subscription | null = null;
  private createRequestSub: Subscription | null = null;
  private searchSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingUrlSyncs = 0;
  private titleAutoGenerated = false;
  private wasLgViewport = typeof window === 'undefined' || window.innerWidth >= 1024;
  private createModalReturnFocus: HTMLElement | null = null;
  private mobileFiltersReturnFocus: HTMLElement | null = null;
  private exportReturnFocus: HTMLElement | null = null;
  readonly completeReturnFocus = signal<HTMLElement | null>(null);
  readonly reopenReturnFocus = signal<HTMLElement | null>(null);

  readonly resolvedRowMenu = computed(() => {
    const menu = this.activeRowMenu();
    if (!menu) {
      return null;
    }
    const session = this.filteredSessions().find((item) => item.id === menu.sessionId);
    if (!session) {
      return null;
    }
    return {
      session,
      mode: menu.mode,
      position: menu.position,
      anchorElement: menu.anchorElement,
      returnFocus: menu.returnFocus,
    };
  });

  readonly isCompletelyEmpty = computed(
    () => this.hasLoadedOnce() && !this.loadError() && this.sessions().length === 0,
  );

  private readonly sessionsMatchingNonStatusFilters = computed(() =>
    this.filterSessionsBy({ includeStatus: false, includeMvo: true, includeSubaccount: true }),
  );

  private readonly sessionsMatchingNonMvoFilters = computed(() =>
    this.filterSessionsBy({ includeStatus: true, includeMvo: false, includeSubaccount: true }),
  );

  private readonly sessionsMatchingNonSubaccountFilters = computed(() =>
    this.filterSessionsBy({ includeStatus: true, includeMvo: true, includeSubaccount: false }),
  );

  private filterSessionsBy(options: {
    includeStatus: boolean;
    includeMvo: boolean;
    includeSubaccount: boolean;
  }): InventorySessionSummaryDto[] {
    const query = this.searchQuery().trim().toLowerCase();
    const status = this.statusFilter();
    const mvoFilter = options.includeMvo
      ? new Set(this.selectedMvos().map((item) => item.toLowerCase()))
      : null;
    const subFilter = options.includeSubaccount
      ? new Set(this.selectedSubaccounts().map((item) => item.toLowerCase()))
      : null;

    return this.sessions().filter((session) => {
      if (options.includeStatus && status !== 'all' && session.status !== status) {
        return false;
      }

      const mvos = getScopeMvos(session);
      const subs = getScopeSubaccounts(session);

      if (
        mvoFilter &&
        mvoFilter.size > 0 &&
        !mvos.some((item) => mvoFilter.has(item.toLowerCase()))
      ) {
        return false;
      }

      if (
        subFilter &&
        subFilter.size > 0 &&
        !subs.some((item) => subFilter.has(item.toLowerCase()))
      ) {
        return false;
      }

      if (query) {
        const haystack = [
          session.title,
          mvos.length > 0 ? mvos.join(' ') : 'Усі МВО',
          subs.length > 0 ? subs.join(' ') : 'Усі',
          session.createdByName,
        ]
          .join(' ')
          .toLowerCase();

        if (!haystack.includes(query)) {
          return false;
        }
      }

      return true;
    });
  }

  readonly filteredSessions = computed(() => {
    const status = this.statusFilter();
    const col = this.sortBy();
    const dir = this.sortDir();

    const matched = this.sessionsMatchingNonStatusFilters().filter(
      (session) => status === 'all' || session.status === status,
    );

    return [...matched].sort((left, right) => {
      const statusRankDiff =
        (left.status === 'Open' ? 0 : 1) - (right.status === 'Open' ? 0 : 1);
      if (statusRankDiff !== 0) {
        return statusRankDiff;
      }

      let diff = 0;

      if (col === 'title') {
        diff = left.title.localeCompare(right.title, 'uk', { sensitivity: 'base' });
      } else if (col === 'matched') {
        const leftRatio =
          left.registeredInScopeAssets > 0 ? left.matchedScans / left.registeredInScopeAssets : -1;
        const rightRatio =
          right.registeredInScopeAssets > 0
            ? right.matchedScans / right.registeredInScopeAssets
            : -1;
        diff = leftRatio - rightRatio || left.matchedScans - right.matchedScans;
      } else {
        diff = this.parseTimestamp(left.startedAt) - this.parseTimestamp(right.startedAt);
      }

      if (diff !== 0) {
        return dir === 'asc' ? diff : -diff;
      }

      return this.parseTimestamp(right.startedAt) - this.parseTimestamp(left.startedAt);
    });
  });

  readonly activeFilterCount = computed(
    () =>
      (this.statusFilter() !== 'all' ? 1 : 0) +
      this.selectedMvos().length +
      this.selectedSubaccounts().length,
  );

  readonly isDefaultSort = computed(
    () => this.sortBy() === DEFAULT_SORT_BY && this.sortDir() === DEFAULT_SORT_DIR,
  );

  readonly currentSortValue = computed(() => `${this.sortBy()}:${this.sortDir()}`);

  readonly currentSortLabel = computed(
    () =>
      this.mobileSortOptions.find((opt) => opt.value === this.currentSortValue())?.label ??
      'Спочатку новіші',
  );

  readonly hasActiveFilters = computed(
    () => this.activeFilterCount() > 0 || this.searchQuery().trim().length > 0,
  );

  readonly openSessionCount = computed(
    () => this.sessions().filter((s) => s.status === 'Open').length,
  );

  readonly completedSessionCount = computed(
    () => this.sessions().length - this.openSessionCount(),
  );

  readonly sidebarStatusOptions = computed<StatusRadioOption[]>(() => {
    const base = this.sessionsMatchingNonStatusFilters();
    const openCount = base.filter((s) => s.status === 'Open').length;
    return [
      { value: 'all', label: 'Усі сесії', count: base.length },
      { value: 'Open', label: 'Тривають', count: openCount },
      { value: 'Completed', label: 'Завершені', count: base.length - openCount },
    ];
  });

  readonly filterMvoOptions = computed<MultiSelectOption[]>(() => {
    const counts = new Map<string, { label: string; count: number }>();

    for (const session of this.sessionsMatchingNonMvoFilters()) {
      for (const mvo of getScopeMvos(session)) {
        const key = mvo.toLowerCase();
        const existing = counts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          counts.set(key, { label: mvo, count: 1 });
        }
      }
    }

    const sorted = [...counts.values()]
      .sort((a, b) => a.label.localeCompare(b.label, 'uk', { sensitivity: 'base' }))
      .map((item) => ({
        value: item.label,
        label: item.label,
        count: item.count,
      }));

    return mergeSelectedFacetOptions(sorted, this.selectedMvos(), 'alpha');
  });

  readonly filterSubaccountOptions = computed<MultiSelectOption[]>(() => {
    const counts = new Map<string, { label: string; count: number }>();

    for (const session of this.sessionsMatchingNonSubaccountFilters()) {
      for (const subaccount of getScopeSubaccounts(session)) {
        const key = subaccount.toLowerCase();
        const existing = counts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          counts.set(key, { label: subaccount, count: 1 });
        }
      }
    }

    const sorted = [...counts.values()]
      .sort((a, b) => a.label.localeCompare(b.label, 'uk', { numeric: true, sensitivity: 'base' }))
      .map((item) => ({
        value: item.label,
        label: item.label,
        count: item.count,
      }));

    return mergeSelectedFacetOptions(sorted, this.selectedSubaccounts(), 'numeric');
  });

  readonly modalMvoOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(
      this.mvos().map((item) => ({
        value: item.mvo,
        label: item.mvo,
        count: item.ledgerEntryCount,
      })),
      this.modalSelectedMvos(),
      'alpha',
    ),
  );

  readonly modalSubaccountOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(
      this.subaccounts().map((item) => ({
        value: item.subaccount,
        label: item.subaccount,
        count: item.ledgerEntryCount,
      })),
      this.modalSelectedSubaccounts(),
      'numeric',
    ),
  );

  readonly canSubmit = computed(() => {
    const trimmed = this.titleInput().trim();
    return (
      !this.submitting() &&
      !this.subaccountsLoading() &&
      trimmed.length > 0 &&
      trimmed.length <= 200
    );
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.sessionsRequestSub?.unsubscribe();
      this.mvosRequestSub?.unsubscribe();
      this.subaccountsRequestSub?.unsubscribe();
      this.createRequestSub?.unsubscribe();
      this.clearSearchSyncTimer();
      this.createModalReturnFocus = null;
      this.mobileFiltersReturnFocus = null;
      this.exportReturnFocus = null;
      this.completeReturnFocus.set(null);
      this.reopenReturnFocus.set(null);
    });

    this.assetImportService?.imported$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.loadSessions();
        if (this.createModalOpen()) {
          this.loadMvos(this.modalSelectedSubaccounts());
          this.loadSubaccounts(this.modalSelectedMvos());
        }
      });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((paramMap) => {
      if (this.pendingUrlSyncs > 0) {
        return;
      }

      this.closeRowMenu();
      this.clearSearchSyncTimer();

      const rawSearchValues = paramMap.getAll('search');
      const rawSearch = paramMap.get('search');
      const nextSearch = (rawSearch ?? '').trim();

      const rawStatusValues = paramMap.getAll('status');
      const rawStatus = paramMap.get('status');
      const nextStatus =
        STATUS_BY_LOWER.get((rawStatus ?? 'all').trim().toLowerCase()) ?? 'all';

      const rawMvos = paramMap.getAll('mvo');
      const nextMvos = normalizeList(rawMvos);

      const rawSubaccounts = paramMap.getAll('subaccount');
      const nextSubaccounts = normalizeList(rawSubaccounts);

      const rawSortByValues = paramMap.getAll('sortBy');
      const rawSortBy = paramMap.get('sortBy');
      const nextSortBy =
        SORT_BY_LOWER.get((rawSortBy ?? '').trim().toLowerCase()) ?? DEFAULT_SORT_BY;

      const rawSortDirValues = paramMap.getAll('sortDir');
      const rawSortDir = paramMap.get('sortDir');
      const nextSortDir =
        SORT_DIR_BY_LOWER.get((rawSortDir ?? '').trim().toLowerCase()) ??
        (nextSortBy === DEFAULT_SORT_BY ? DEFAULT_SORT_DIR : 'asc');

      const isDefaultSort = nextSortBy === DEFAULT_SORT_BY && nextSortDir === DEFAULT_SORT_DIR;
      const hasDirtyQueryParams =
        (paramMap.has('search') &&
          (rawSearchValues.length > 1 || !nextSearch || rawSearch !== nextSearch)) ||
        (paramMap.has('status') &&
          (rawStatusValues.length > 1 || nextStatus === 'all' || rawStatus !== nextStatus)) ||
        (paramMap.has('mvo') &&
          (rawMvos.length !== nextMvos.length ||
            rawMvos.some((val, idx) => val !== nextMvos[idx]))) ||
        (paramMap.has('subaccount') &&
          (rawSubaccounts.length !== nextSubaccounts.length ||
            rawSubaccounts.some((val, idx) => val !== nextSubaccounts[idx]))) ||
        (isDefaultSort
          ? paramMap.has('sortBy') || paramMap.has('sortDir')
          : !paramMap.has('sortBy') ||
            !paramMap.has('sortDir') ||
            rawSortByValues.length > 1 ||
            rawSortDirValues.length > 1 ||
            rawSortBy !== nextSortBy ||
            rawSortDir !== nextSortDir);

      if (this.searchQuery().trim() !== nextSearch) {
        this.searchQuery.set(nextSearch);
      }
      if (this.statusFilter() !== nextStatus) {
        this.statusFilter.set(nextStatus);
      }
      if (!sameList(this.selectedMvos(), nextMvos)) {
        this.selectedMvos.set(nextMvos);
      }
      if (!sameList(this.selectedSubaccounts(), nextSubaccounts)) {
        this.selectedSubaccounts.set(nextSubaccounts);
      }
      if (this.sortBy() !== nextSortBy) {
        this.sortBy.set(nextSortBy);
      }
      if (this.sortDir() !== nextSortDir) {
        this.sortDir.set(nextSortDir);
      }

      if (hasDirtyQueryParams) {
        this.syncUrl();
      }
    });

    this.loadSessions();
  }

  onWindowResize(): void {
    const isLg = typeof window === 'undefined' || window.innerWidth >= 1024;
    if (this.wasLgViewport && !isLg && this.sidebarOpen()) {
      this.sidebarOpen.set(false);
    }
    this.wasLgViewport = isLg;
    if (typeof window !== 'undefined' && window.innerWidth >= 768 && this.mobileFiltersOpen()) {
      this.mobileSortMenuOpen.set(false);
      this.mobileFiltersOpen.set(false);
      this.mobileFiltersReturnFocus = null;
    }
    this.closeRowMenu();
  }

  onEscapeKey(event: Event): void {
    const activeOwnDialog = this.createModalOpen()
      ? (this.createDialogEl()?.nativeElement ?? null)
      : this.mobileFiltersOpen()
        ? (this.mobileFiltersDialogEl()?.nativeElement ?? null)
        : null;
    if (
      this.exportSession() !== null ||
      this.completeSession() !== null ||
      this.reopenDialogSession() !== null ||
      this.resolvedRowMenu() !== null ||
      this.hasExternalDialogOpen(activeOwnDialog)
    ) {
      return;
    }

    if (this.createModalOpen()) {
      event.stopImmediatePropagation();
      if (!this.submitting()) {
        this.closeCreateModal();
      }
      return;
    }

    if (this.mobileFiltersOpen()) {
      event.stopImmediatePropagation();
      if (this.mobileSortMenuOpen()) {
        this.mobileSortMenuOpen.set(false);
        this.mobileSortTriggerBtn()?.nativeElement.focus();
        return;
      }
      this.closeMobileFilters();
      return;
    }

    if (
      this.sidebarOpen() &&
      typeof window !== 'undefined' &&
      window.innerWidth >= 768 &&
      window.innerWidth < 1024
    ) {
      event.stopImmediatePropagation();
      this.closeSidebar();
    }
  }

  loadSessions(): void {
    this.closeRowMenu();
    this.sessionsRequestSub?.unsubscribe();
    this.loading.set(true);
    this.loadError.set(null);

    this.sessionsRequestSub = this.inventoryApi
      .getSessions()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (items) => {
          this.sessions.set(items);
          this.loading.set(false);
          this.hasLoadedOnce.set(true);
        },
        error: (err: unknown) => {
          this.loading.set(false);
          if (err instanceof HttpErrorResponse && err.status === 401) {
            return;
          }
          const message = this.extractErrorMessage(
            err,
            'Не вдалося завантажити список сесій інвентаризації.',
          );
          if (
            this.sessions().length > 0 &&
            typeof window !== 'undefined' &&
            window.innerWidth < 768
          ) {
            this.toastService.showError({
              title: 'Не вдалося оновити список сесій',
              detail: message,
              actionLabel: 'Повторити',
              onAction: () => this.loadSessions(),
            });
            return;
          }
          this.loadError.set(message);
        },
      });
  }

  toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  closeSidebar(): void {
    this.sidebarOpen.set(false);
    this.toggleSidebarBtn()?.nativeElement.focus();
  }

  setSearchQuery(value: string): void {
    this.closeRowMenu();
    this.searchQuery.set(value);
    this.scheduleUrlSync();
  }

  clearSearch(focusInput = false): void {
    this.closeRowMenu();
    this.clearSearchSyncTimer();
    this.searchQuery.set('');
    this.syncUrl();
    if (focusInput) {
      this.searchInputEl()?.nativeElement.focus();
    }
  }

  onSearchEscape(event: Event): void {
    if (this.searchQuery().length === 0) {
      return;
    }
    event.stopPropagation();
    this.clearSearch();
  }

  setStatusFilter(value: SessionStatusFilter): void {
    this.closeRowMenu();
    this.clearSearchSyncTimer();
    this.statusFilter.set(value);
    this.syncUrl();
  }

  onStatusRadioKeydown(
    event: KeyboardEvent,
    index: number,
    attr = 'data-status-filter',
  ): void {
    const options = this.sidebarStatusOptions();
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
      .querySelector<HTMLButtonElement>(`[${attr}="${nextOption.value}"]`)
      ?.focus();
  }

  setMvoFilter(values: string[]): void {
    this.closeRowMenu();
    this.clearSearchSyncTimer();
    this.selectedMvos.set(normalizeList(values));
    this.syncUrl();
  }

  setSubaccountFilter(values: string[]): void {
    this.closeRowMenu();
    this.clearSearchSyncTimer();
    this.selectedSubaccounts.set(normalizeList(values));
    this.syncUrl();
  }

  resetFilters(): void {
    this.closeRowMenu();
    this.clearSearchSyncTimer();
    this.searchQuery.set('');
    this.statusFilter.set('all');
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.syncUrl();
  }

  openMobileFilters(): void {
    this.closeRowMenu();
    this.mobileFiltersReturnFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : (this.mobileFiltersBtn()?.nativeElement ?? null);
    this.mobileFiltersOpen.set(true);

    afterNextRender(
      () => {
        this.mobileFiltersDialogEl()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  closeMobileFilters(): void {
    this.mobileSortMenuOpen.set(false);
    this.mobileFiltersOpen.set(false);
    const returnTarget = this.mobileFiltersReturnFocus;
    this.mobileFiltersReturnFocus = null;
    if (returnTarget && returnTarget.isConnected) {
      returnTarget.focus();
    }
  }

  resetMobileFilters(): void {
    this.closeRowMenu();
    this.clearSearchSyncTimer();
    this.mobileSortMenuOpen.set(false);
    this.statusFilter.set('all');
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.sortBy.set(DEFAULT_SORT_BY);
    this.sortDir.set(DEFAULT_SORT_DIR);
    this.syncUrl();
  }

  toggleMobileSortMenu(): void {
    this.mobileSortMenuOpen.update((open) => !open);
  }

  selectMobileSort(value: string): void {
    this.onSortSelectChange(value);
    this.mobileSortMenuOpen.set(false);
    this.mobileSortTriggerBtn()?.nativeElement.focus();
  }

  onSortSelectChange(value: string): void {
    const [rawCol, rawDir] = value.split(':');
    const col = SORT_BY_LOWER.get((rawCol ?? '').trim().toLowerCase()) ?? DEFAULT_SORT_BY;
    const dir = SORT_DIR_BY_LOWER.get((rawDir ?? '').trim().toLowerCase()) ?? DEFAULT_SORT_DIR;
    this.closeRowMenu();
    this.clearSearchSyncTimer();
    this.sortBy.set(col);
    this.sortDir.set(dir);
    this.syncUrl();
  }

  onMobileFiltersDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') {
      event.stopPropagation();
    }
    if (event.key !== 'Tab') {
      return;
    }
    const dialog = this.mobileFiltersDialogEl()?.nativeElement;
    if (dialog) {
      this.trapFocus(dialog, event);
    }
  }

  toggleSort(column: InventorySessionSortBy): void {
    this.closeRowMenu();
    this.clearSearchSyncTimer();
    if (this.sortBy() !== column) {
      this.sortBy.set(column);
      this.sortDir.set(column === DEFAULT_SORT_BY ? 'desc' : 'asc');
      this.syncUrl();
      return;
    }

    if (column === DEFAULT_SORT_BY) {
      this.sortDir.set(this.sortDir() === 'desc' ? 'asc' : 'desc');
    } else if (this.sortDir() === 'asc') {
      this.sortDir.set('desc');
    } else {
      this.sortBy.set(DEFAULT_SORT_BY);
      this.sortDir.set(DEFAULT_SORT_DIR);
    }

    this.syncUrl();
  }

  isSortActive(column: InventorySessionSortBy): boolean {
    return this.sortBy() === column;
  }

  ariaSortFor(column: InventorySessionSortBy): 'ascending' | 'descending' | 'none' {
    if (this.sortBy() !== column) {
      return 'none';
    }
    return this.sortDir() === 'asc' ? 'ascending' : 'descending';
  }

  openCreateModal(): void {
    this.closeRowMenu();
    this.mobileSortMenuOpen.set(false);
    this.mobileFiltersOpen.set(false);
    this.mobileFiltersReturnFocus = null;
    this.createModalReturnFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.titleInput.set('');
    this.modalSelectedMvos.set([]);
    this.modalSelectedSubaccounts.set([]);
    this.formError.set(null);
    this.titleAutoGenerated = true;
    this.createModalOpen.set(true);

    afterNextRender(
      () => {
        this.createDialogEl()?.nativeElement.focus();
      },
      { injector: this.injector },
    );

    this.loadMvos([]);
    this.loadSubaccounts([]);
  }

  private loadMvos(subaccounts: readonly string[] = []): void {
    this.mvosRequestSub?.unsubscribe();
    this.mvosLoading.set(true);
    this.mvosRequestSub = this.ledgerApi
      .getMvos(subaccounts.length > 0 ? { subaccount: subaccounts } : undefined)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => {
          this.mvos.set(list);
          this.mvosLoading.set(false);
        },
        error: (err: unknown) => {
          this.mvos.set([]);
          this.mvosLoading.set(false);
          if (err instanceof HttpErrorResponse && err.status === 401) {
            return;
          }
          if (this.createModalOpen()) {
            this.toastService.showError({
              title: this.extractErrorMessage(err, 'Не вдалося завантажити список МВО.'),
            });
          }
        },
      });
  }

  private loadSubaccounts(mvos: readonly string[]): void {
    this.subaccountsRequestSub?.unsubscribe();
    this.subaccountsLoading.set(true);
    this.subaccountsRequestSub = this.ledgerApi
      .getSubaccounts(mvos.length > 0 ? mvos : undefined)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => {
          this.subaccounts.set(list);
          this.subaccountsLoading.set(false);

          const available = new Set(list.map((item) => item.subaccount.toLowerCase()));
          const current = this.modalSelectedSubaccounts();
          const filtered = current.filter((item) => available.has(item.toLowerCase()));
          if (filtered.length !== current.length) {
            this.modalSelectedSubaccounts.set(filtered);
            this.loadMvos(filtered);
          }
        },
        error: (err: unknown) => {
          this.subaccounts.set([]);
          this.subaccountsLoading.set(false);
          if (mvos.length > 0 && this.modalSelectedSubaccounts().length > 0) {
            this.modalSelectedSubaccounts.set([]);
            this.loadMvos([]);
          }
          if (err instanceof HttpErrorResponse && err.status === 401) {
            return;
          }
          if (this.createModalOpen()) {
            this.toastService.showError({
              title: this.extractErrorMessage(err, 'Не вдалося завантажити список субрахунків.'),
            });
          }
        },
      });
  }

  closeCreateModal(): void {
    if (this.submitting()) {
      return;
    }
    this.mvosRequestSub?.unsubscribe();
    this.mvosRequestSub = null;
    this.mvosLoading.set(false);
    this.subaccountsRequestSub?.unsubscribe();
    this.subaccountsRequestSub = null;
    this.subaccountsLoading.set(false);
    this.createModalOpen.set(false);
    this.formError.set(null);

    const returnTarget = this.createModalReturnFocus;
    this.createModalReturnFocus = null;
    if (returnTarget && returnTarget.isConnected) {
      returnTarget.focus();
    }
  }

  onCreateDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') {
      event.stopPropagation();
    }
    if (event.key !== 'Tab') {
      return;
    }

    const dialog = this.createDialogEl()?.nativeElement;
    if (dialog) {
      this.trapFocus(dialog, event);
    }
  }

  private trapFocus(dialog: HTMLElement, event: KeyboardEvent): void {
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

  onCreateBodyFocusIn(event: FocusEvent): void {
    if (typeof window === 'undefined' || window.innerWidth >= 768) {
      return;
    }
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target.matches('input, select, textarea') &&
      typeof target.scrollIntoView === 'function'
    ) {
      target.scrollIntoView({ block: 'nearest' });
    }
  }

  onTitleChange(value: string): void {
    if (this.submitting()) {
      return;
    }
    this.titleInput.set(value);
    this.titleAutoGenerated = value.trim().length === 0;
    this.formError.set(null);
  }

  onModalMvosChange(values: string[]): void {
    if (this.submitting()) {
      return;
    }
    const normalized = normalizeList(values);
    this.modalSelectedMvos.set(normalized);
    this.formError.set(null);

    this.loadSubaccounts(normalized);

    const shouldAutoFill = this.titleInput().trim().length === 0 || this.titleAutoGenerated;

    if (shouldAutoFill && normalized.length > 0) {
      this.titleInput.set(this.buildSuggestedTitle(normalized));
      this.titleAutoGenerated = true;
    } else if (this.titleAutoGenerated && normalized.length === 0) {
      this.titleInput.set('');
    }
  }

  onModalSubaccountsChange(values: string[]): void {
    if (this.submitting()) {
      return;
    }
    const normalized = normalizeList(values);
    this.modalSelectedSubaccounts.set(normalized);
    this.formError.set(null);
    this.loadMvos(normalized);
  }

  submitCreateSession(event: Event): void {
    event.preventDefault();
    if (this.submitting() || this.subaccountsLoading()) {
      return;
    }

    const title = this.titleInput().trim();
    if (!title) {
      this.formError.set("Вкажіть назву сесії інвентаризації.");
      return;
    }

    if (title.length > 200) {
      this.formError.set('Назва сесії не може перевищувати 200 символів.');
      return;
    }

    const scopeMvos = this.modalSelectedMvos();
    const scopeSubaccounts = this.modalSelectedSubaccounts();

    this.submitting.set(true);
    this.formError.set(null);
    this.createRequestSub?.unsubscribe();

    this.createRequestSub = this.inventoryApi
      .createSession({
        title,
        scopeMvo: scopeMvos.length === 1 ? scopeMvos[0] : null,
        scopeSubaccount: scopeSubaccounts.length === 1 ? scopeSubaccounts[0] : null,
        scopeMvos,
        scopeSubaccounts,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (created) => {
          this.submitting.set(false);
          this.createModalReturnFocus = null;
          this.createModalOpen.set(false);
          this.sessions.update((current) => [created, ...current]);
          this.toastService.showSuccess({
            title: 'Сесію створено',
            detail: created.title,
          });
          void this.router.navigate(['/inventory', created.id]);
        },
        error: (err: unknown) => {
          this.submitting.set(false);
          if (err instanceof HttpErrorResponse && err.status === 401) {
            return;
          }
          this.toastService.showError({
            title: this.extractErrorMessage(err, 'Не вдалося створити сесію інвентаризації.'),
          });
        },
      });
  }

  openSession(sessionId: string): void {
    this.closeRowMenu();
    void this.router.navigate(['/inventory', sessionId]);
  }

  isRowMenuOpen(sessionId: string): boolean {
    return this.resolvedRowMenu()?.session.id === sessionId;
  }

  toggleRowMenu(session: InventorySessionSummaryDto, event: MouseEvent): void {
    event.stopPropagation();
    const current = this.activeRowMenu();
    if (current && current.sessionId === session.id && current.mode === 'anchor') {
      this.activeRowMenu.set(null);
      return;
    }
    const button = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.activeRowMenu.set({
      sessionId: session.id,
      mode: 'anchor',
      position: null,
      anchorElement: button,
      returnFocus: button,
    });
  }

  onRowContextMenu(session: InventorySessionSummaryDto, event: MouseEvent): void {
    if (typeof window !== 'undefined' && window.getSelection()?.toString().trim()) {
      return;
    }
    event.preventDefault();
    const current = this.activeRowMenu();
    const rowEl =
      event.currentTarget instanceof HTMLElement
        ? event.currentTarget
        : event.target instanceof Element
          ? event.target.closest<HTMLElement>('tr[data-inventory-row]')
          : null;
    const activeEl =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    let capturedFocus: HTMLElement | null;
    if (current?.sessionId === session.id && current.returnFocus?.isConnected) {
      capturedFocus = current.returnFocus;
    } else if (activeEl && rowEl?.contains(activeEl)) {
      capturedFocus = activeEl;
    } else if (rowEl) {
      capturedFocus = rowEl.querySelector<HTMLElement>('[data-row-menu-btn]');
    } else if (activeEl && !activeEl.closest('[data-inventory-session-menu]')) {
      capturedFocus = activeEl;
    } else {
      capturedFocus = null;
    }

    let position: { x: number; y: number };
    if (event.clientX === 0 && event.clientY === 0 && event.target instanceof HTMLElement) {
      const rect = event.target.getBoundingClientRect();
      position = {
        x: Math.round(rect.left + Math.min(24, rect.width / 2)),
        y: Math.round(rect.bottom),
      };
    } else {
      position = { x: event.clientX, y: event.clientY };
    }

    this.activeRowMenu.set({
      sessionId: session.id,
      mode: 'pointer',
      position,
      anchorElement: null,
      returnFocus: capturedFocus,
    });
  }

  closeRowMenu(): void {
    this.activeRowMenu.set(null);
  }

  onMenuExportReport(session: InventorySessionSummaryDto): void {
    const returnFocus = this.resolvedRowMenu()?.returnFocus ?? null;
    this.activeRowMenu.set(null);
    this.exportReturnFocus =
      returnFocus ??
      (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    this.exportSession.set({ id: session.id, title: session.title });
  }

  onMenuCompleteSession(session: InventorySessionSummaryDto): void {
    const returnFocus = this.resolvedRowMenu()?.returnFocus ?? null;
    this.activeRowMenu.set(null);
    this.completeReturnFocus.set(
      returnFocus ??
        (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null),
    );
    this.completeSession.set(session);
  }

  onMenuReopenSession(session: InventorySessionSummaryDto): void {
    const returnFocus = this.resolvedRowMenu()?.returnFocus ?? null;
    this.activeRowMenu.set(null);
    if (!this.auth.isAdmin() || session.status !== 'Completed') {
      return;
    }
    this.reopenReturnFocus.set(
      returnFocus ??
        (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null),
    );
    this.reopenDialogSession.set(session);
  }

  closeReopenDialog(): void {
    const returnTarget = this.reopenReturnFocus();
    this.reopenDialogSession.set(null);
    this.reopenReturnFocus.set(null);
    if (returnTarget && returnTarget.isConnected) {
      returnTarget.focus();
    }
    if (returnTarget) {
      afterNextRender(
        () => {
          if (
            !returnTarget.isConnected &&
            typeof document !== 'undefined' &&
            (!document.activeElement || document.activeElement === document.body)
          ) {
            const fallback =
              this.hostEl.nativeElement.querySelector<HTMLElement>(
                'tr[data-inventory-row] [data-row-menu-btn]',
              ) ??
              this.hostEl.nativeElement.querySelector<HTMLElement>('[data-reset-filters-empty]') ??
              this.searchInputEl()?.nativeElement ??
              null;
            fallback?.focus();
          }
        },
        { injector: this.injector },
      );
    }
  }

  onSessionReopened(updated: InventorySessionSummaryDto): void {
    this.sessions.update((list) =>
      list.map((item) =>
        item.id === updated.id
          ? {
              ...item,
              ...updated,
              expectedLedgerRows: updated.expectedLedgerRows ?? item.expectedLedgerRows,
            }
          : item,
      ),
    );
    this.closeReopenDialog();
    this.toastService.showSuccess({ title: 'Сесію відкрито знову' });
    this.loadSessions();
  }

  closeCompleteDialog(): void {
    const returnTarget = this.completeReturnFocus();
    this.completeSession.set(null);
    this.completeReturnFocus.set(null);
    if (returnTarget && returnTarget.isConnected) {
      returnTarget.focus();
    }
    if (returnTarget) {
      afterNextRender(
        () => {
          if (
            !returnTarget.isConnected &&
            typeof document !== 'undefined' &&
            (!document.activeElement || document.activeElement === document.body)
          ) {
            const fallback =
              this.hostEl.nativeElement.querySelector<HTMLElement>(
                'tr[data-inventory-row] [data-row-menu-btn]',
              ) ??
              this.hostEl.nativeElement.querySelector<HTMLElement>('[data-reset-filters-empty]') ??
              this.searchInputEl()?.nativeElement ??
              null;
            fallback?.focus();
          }
        },
        { injector: this.injector },
      );
    }
  }

  onSessionCompleted(updated: InventorySessionSummaryDto): void {
    this.sessions.update((list) =>
      list.map((item) =>
        item.id === updated.id
          ? {
              ...item,
              ...updated,
              expectedLedgerRows: updated.expectedLedgerRows ?? item.expectedLedgerRows,
            }
          : item,
      ),
    );
    this.closeCompleteDialog();
    this.toastService.showSuccess({
      title: 'Інвентаризацію завершено',
      detail: updated.title,
    });
  }

  onCompleteViewUnscanned(): void {
    const target = this.completeSession();
    if (!target) {
      return;
    }
    this.completeSession.set(null);
    void this.router.navigate(['/inventory', target.id], {
      queryParams: { tab: 'reconciliation', status: 'missing' },
      state: { viewUnscanned: true },
    });
  }

  openExportDialog(session: InventorySessionSummaryDto, event?: Event): void {
    event?.stopPropagation();
    this.closeRowMenu();
    this.exportReturnFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.exportSession.set({ id: session.id, title: session.title });
  }

  closeExportDialog(): void {
    this.exportSession.set(null);
    const returnTarget = this.exportReturnFocus;
    this.exportReturnFocus = null;
    if (returnTarget && returnTarget.isConnected) {
      returnTarget.focus();
    }
  }

  sessionScopeMvos(session: InventorySessionSummaryDto): string[] {
    return getScopeMvos(session);
  }

  sessionScopeSubaccounts(session: InventorySessionSummaryDto): string[] {
    return getScopeSubaccounts(session);
  }

  formatScopeTooltip(values: readonly string[], emptyLabel: string): string {
    return formatScopeFullList(values, emptyLabel);
  }

  formatScopeMvo(session: InventorySessionSummaryDto): string {
    return formatCardScopeMvo(session);
  }

  formatScopeSubaccounts(session: InventorySessionSummaryDto): string | null {
    return formatCardScopeSubaccounts(session);
  }

  sessionProgressPercent(session: InventorySessionSummaryDto): number {
    if (session.registeredInScopeAssets <= 0) {
      return 0;
    }
    return Math.min(
      100,
      Math.round((session.matchedScans / session.registeredInScopeAssets) * 100),
    );
  }

  isSessionProgressComplete(session: InventorySessionSummaryDto): boolean {
    return (
      session.registeredInScopeAssets > 0 &&
      session.matchedScans >= session.registeredInScopeAssets
    );
  }

  sessionProgressTooltip(session: InventorySessionSummaryDto): string {
    const extra =
      session.outOfScopeScans > 0 ? `; поза межами: ${session.outOfScopeScans}` : '';
    if (session.registeredInScopeAssets > 0) {
      return `Знайдено ${session.matchedScans} із ${session.registeredInScopeAssets} зареєстрованих QR-міток${extra}`;
    }
    const expectedRows = session.expectedLedgerRows ?? 0;
    if (expectedRows > 0) {
      return `Без зареєстрованих QR-міток (позицій в обліку: ${expectedRows})${extra}`;
    }
    return `Без зареєстрованих QR-міток${extra}`;
  }

  private scheduleUrlSync(): void {
    this.clearSearchSyncTimer();
    this.searchSyncTimer = setTimeout(() => {
      this.searchSyncTimer = null;
      this.syncUrl();
    }, URL_SEARCH_DEBOUNCE_MS);
  }

  private clearSearchSyncTimer(): void {
    if (this.searchSyncTimer !== null) {
      clearTimeout(this.searchSyncTimer);
      this.searchSyncTimer = null;
    }
  }

  private syncUrl(): void {
    const queryParams: Params = {};
    const trimmedSearch = this.searchQuery().trim();
    if (trimmedSearch) {
      queryParams['search'] = trimmedSearch;
    }
    if (this.statusFilter() !== 'all') {
      queryParams['status'] = this.statusFilter();
    }
    if (this.selectedMvos().length > 0) {
      queryParams['mvo'] = this.selectedMvos();
    }
    if (this.selectedSubaccounts().length > 0) {
      queryParams['subaccount'] = this.selectedSubaccounts();
    }
    if (this.sortBy() !== DEFAULT_SORT_BY || this.sortDir() !== DEFAULT_SORT_DIR) {
      queryParams['sortBy'] = this.sortBy();
      queryParams['sortDir'] = this.sortDir();
    }

    this.pendingUrlSyncs += 1;
    void this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams,
        replaceUrl: true,
      })
      .finally(() => {
        this.pendingUrlSyncs = Math.max(0, this.pendingUrlSyncs - 1);
      });
  }

  private buildSuggestedTitle(mvos: readonly string[]): string {
    const now = new Date();
    const day = String(now.getDate()).padStart(2, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const year = now.getFullYear();
    const extra = mvos.length > 1 ? ` (+${mvos.length - 1})` : '';
    return `Інвентаризація — ${mvos[0]}${extra} (${day}.${month}.${year})`;
  }

  private parseTimestamp(iso: string): number {
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  private hasExternalDialogOpen(createDialog: HTMLElement | null): boolean {
    if (typeof document === 'undefined') {
      return false;
    }
    const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
    for (const el of Array.from(dialogs)) {
      if (el !== createDialog && !(createDialog?.contains(el) ?? false)) {
        return true;
      }
    }
    return false;
  }

  private extractErrorMessage(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 0) {
        return 'Сервер не відповідає або зникло підключення до інтернету.';
      }
      if (err.status >= 400 && err.status < 500 && typeof err.error === 'string') {
        const trimmed = err.error.trim();
        if (trimmed.length > 0 && !/^\s*</.test(trimmed)) {
          return trimmed;
        }
      }
      if (err.status < 500 && err.error && typeof err.error === 'object') {
        const body = err.error as {
          error?: unknown;
          detail?: unknown;
          message?: unknown;
          title?: unknown;
        };
        for (const candidate of [body.error, body.detail, body.message, body.title]) {
          if (typeof candidate === 'string') {
            const trimmed = candidate.trim();
            if (trimmed.length > 0 && !/^\s*</.test(trimmed)) {
              return trimmed;
            }
          }
        }
      }
      return fallback;
    }
    return fallback;
  }
}
