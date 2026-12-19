import { Component, computed, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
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
import { InventoryExportDialog } from '../../components/inventory-export-dialog/inventory-export-dialog';
import { D3FilterSidebar } from '../../components/d3-filter-sidebar/d3-filter-sidebar';
import {
  D3MultiSelect,
  D3MultiSelectOption,
} from '../../components/d3-multi-select/d3-multi-select';
import { D3ErrorState, D3TableSkeleton } from '../../components/d3-table-states/d3-table-states';
import {
  formatCardScopeMvo,
  formatCardScopeSubaccounts,
  formatScopeFullList,
  getScopeMvos,
  getScopeSubaccounts,
} from '../../utils/inventory-scope.util';
import { SheetSwipeDismissDirective } from '../../directives/sheet-swipe-dismiss.directive';

export type SessionStatusFilter = 'all' | 'Open' | 'Completed';

interface StatusRadioOption {
  value: SessionStatusFilter;
  label: string;
  count: number;
}

const DEFAULT_SORT_BY: InventorySessionSortBy = 'startedAt';
const DEFAULT_SORT_DIR: InventorySortDirection = 'desc';
const URL_SEARCH_DEBOUNCE_MS = 200;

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
    D3FilterSidebar,
    D3MultiSelect,
    D3TableSkeleton,
    D3ErrorState,
    InventoryExportDialog,
    SheetSwipeDismissDirective,
    LucidePlus,
    LucideRotateCw,
    LucideX,
    LucideAlertCircle,
    LucideInbox,
    LucideSearch,
    LucideChevronRight,
    LucideChevronUp,
    LucideChevronDown,
    LucideChevronsUpDown,
    LucideCheck,
    LucideDownload,
    LucideFilter,
    LucideQrCode,
    LucideTriangleAlert,
    LucideUser,
  ],
  templateUrl: './inventory-list-page.html',
  styles: [
    `
      @keyframes d3-live-dot {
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
      .d3-live-dot {
        animation: d3-live-dot 1.8s ease-in-out infinite;
      }
      @media (prefers-reduced-motion: reduce) {
        .d3-live-dot {
          animation: none;
        }
      }
    `,
  ],
  host: {
    class: 'relative flex-1 flex flex-col min-h-0 overflow-hidden bg-white',
    '(document:keydown.escape)': 'onEscapeKey()',
  },
})
export class InventoryListPage {
  private readonly inventoryApi = inject(InventoryApiService);
  private readonly ledgerApi = inject(LedgerApiService);
  private readonly toastService = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly toggleSidebarBtn =
    viewChild<ElementRef<HTMLButtonElement>>('toggleSidebarBtn');
  private readonly searchInputEl = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  readonly statusOptions: ReadonlyArray<{ value: SessionStatusFilter; label: string }> = [
    { value: 'all', label: 'Усі' },
    { value: 'Open', label: 'Тривають' },
    { value: 'Completed', label: 'Завершені' },
  ];

  readonly sessions = signal<InventorySessionSummaryDto[]>([]);
  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly loadError = signal<string | null>(null);

  readonly sidebarOpen = signal(typeof window === 'undefined' || window.innerWidth >= 1024);
  readonly searchQuery = signal('');
  readonly statusFilter = signal<SessionStatusFilter>('all');
  readonly selectedMvos = signal<string[]>([]);
  readonly selectedSubaccounts = signal<string[]>([]);
  readonly sortBy = signal<InventorySessionSortBy>(DEFAULT_SORT_BY);
  readonly sortDir = signal<InventorySortDirection>(DEFAULT_SORT_DIR);

  readonly createModalOpen = signal(false);
  readonly exportSession = signal<{ id: string; title: string } | null>(null);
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

  readonly isCompletelyEmpty = computed(
    () => this.hasLoadedOnce() && !this.loadError() && this.sessions().length === 0,
  );

  private readonly sessionsMatchingNonStatusFilters = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const mvoFilter = new Set(this.selectedMvos().map((item) => item.toLowerCase()));
    const subFilter = new Set(this.selectedSubaccounts().map((item) => item.toLowerCase()));

    return this.sessions().filter((session) => {
      const mvos = getScopeMvos(session);
      const subs = getScopeSubaccounts(session);

      if (mvoFilter.size > 0 && !mvos.some((item) => mvoFilter.has(item.toLowerCase()))) {
        return false;
      }

      if (subFilter.size > 0 && !subs.some((item) => subFilter.has(item.toLowerCase()))) {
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
  });

  readonly filteredSessions = computed(() => {
    const status = this.statusFilter();
    const col = this.sortBy();
    const dir = this.sortDir();

    const matched = this.sessionsMatchingNonStatusFilters().filter(
      (session) => status === 'all' || session.status === status,
    );

    return [...matched].sort((left, right) => {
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

  readonly filterMvoOptions = computed<D3MultiSelectOption[]>(() => {
    const counts = new Map<string, { label: string; count: number }>();

    for (const session of this.sessions()) {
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

    for (const selected of this.selectedMvos()) {
      const key = selected.toLowerCase();
      if (!counts.has(key)) {
        counts.set(key, { label: selected, count: 0 });
      }
    }

    return [...counts.values()]
      .sort((a, b) => a.label.localeCompare(b.label, 'uk', { sensitivity: 'base' }))
      .map((item) => ({
        value: item.label,
        label: item.label,
        count: item.count,
      }));
  });

  readonly filterSubaccountOptions = computed<D3MultiSelectOption[]>(() => {
    const counts = new Map<string, { label: string; count: number }>();

    for (const session of this.sessions()) {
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

    for (const selected of this.selectedSubaccounts()) {
      const key = selected.toLowerCase();
      if (!counts.has(key)) {
        counts.set(key, { label: selected, count: 0 });
      }
    }

    return [...counts.values()]
      .sort((a, b) => a.label.localeCompare(b.label, 'uk', { numeric: true, sensitivity: 'base' }))
      .map((item) => ({
        value: item.label,
        label: item.label,
        count: item.count,
      }));
  });

  readonly modalMvoOptions = computed<D3MultiSelectOption[]>(() =>
    this.mvos().map((item) => ({
      value: item.mvo,
      label: item.mvo,
      count: item.ledgerEntryCount,
    })),
  );

  readonly modalSubaccountOptions = computed<D3MultiSelectOption[]>(() =>
    this.subaccounts().map((item) => ({
      value: item.subaccount,
      label: item.subaccount,
      count: item.ledgerEntryCount,
    })),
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
    });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((paramMap) => {
      if (this.pendingUrlSyncs > 0) {
        return;
      }

      this.clearSearchSyncTimer();

      const nextSearch = (paramMap.get('search') ?? '').trim();
      const rawStatus = (paramMap.get('status') ?? 'all').trim().toLowerCase();
      const nextStatus = STATUS_BY_LOWER.get(rawStatus) ?? 'all';
      const nextMvos = normalizeList(paramMap.getAll('mvo'));
      const nextSubaccounts = normalizeList(paramMap.getAll('subaccount'));
      const rawSortBy = (paramMap.get('sortBy') ?? '').trim().toLowerCase();
      const nextSortBy = SORT_BY_LOWER.get(rawSortBy) ?? DEFAULT_SORT_BY;
      const rawSortDir = (paramMap.get('sortDir') ?? '').trim().toLowerCase();
      const nextSortDir =
        SORT_DIR_BY_LOWER.get(rawSortDir) ??
        (nextSortBy === DEFAULT_SORT_BY ? DEFAULT_SORT_DIR : 'asc');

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
    });

    this.loadSessions();
  }

  onEscapeKey(): void {
    if (!this.exportSession() && this.createModalOpen() && !this.submitting()) {
      this.closeCreateModal();
    }
  }

  loadSessions(): void {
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
          this.loadError.set(
            this.extractErrorMessage(err, 'Не вдалося завантажити список сесій інвентаризації.'),
          );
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
    this.searchQuery.set(value);
    this.scheduleUrlSync();
  }

  clearSearch(focusInput = false): void {
    this.clearSearchSyncTimer();
    this.searchQuery.set('');
    this.syncUrl();
    if (focusInput) {
      this.searchInputEl()?.nativeElement.focus();
    }
  }

  setStatusFilter(value: SessionStatusFilter): void {
    this.clearSearchSyncTimer();
    this.statusFilter.set(value);
    this.syncUrl();
  }

  setMvoFilter(values: string[]): void {
    this.clearSearchSyncTimer();
    this.selectedMvos.set(normalizeList(values));
    this.syncUrl();
  }

  setSubaccountFilter(values: string[]): void {
    this.clearSearchSyncTimer();
    this.selectedSubaccounts.set(normalizeList(values));
    this.syncUrl();
  }

  resetFilters(): void {
    this.clearSearchSyncTimer();
    this.searchQuery.set('');
    this.statusFilter.set('all');
    this.selectedMvos.set([]);
    this.selectedSubaccounts.set([]);
    this.syncUrl();
  }

  toggleSort(column: InventorySessionSortBy): void {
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
    this.titleInput.set('');
    this.modalSelectedMvos.set([]);
    this.modalSelectedSubaccounts.set([]);
    this.formError.set(null);
    this.titleAutoGenerated = true;
    this.createModalOpen.set(true);

    this.loadMvos();
    this.loadSubaccounts([]);
  }

  private loadMvos(): void {
    this.mvosRequestSub?.unsubscribe();
    this.mvosLoading.set(true);
    this.mvosRequestSub = this.ledgerApi
      .getMvos()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => {
          this.mvos.set(list);
          this.mvosLoading.set(false);
        },
        error: () => {
          this.mvos.set([]);
          this.mvosLoading.set(false);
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
          }
        },
        error: () => {
          this.subaccounts.set([]);
          this.subaccountsLoading.set(false);
          if (mvos.length > 0 && this.modalSelectedSubaccounts().length > 0) {
            this.modalSelectedSubaccounts.set([]);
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
  }

  onCreateBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.closeCreateModal();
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
    this.modalSelectedSubaccounts.set(normalizeList(values));
    this.formError.set(null);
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
          this.formError.set(
            this.extractErrorMessage(err, 'Не вдалося створити сесію інвентаризації.'),
          );
        },
      });
  }

  openSession(sessionId: string): void {
    void this.router.navigate(['/inventory', sessionId]);
  }

  openExportDialog(session: InventorySessionSummaryDto, event?: Event): void {
    event?.stopPropagation();
    this.exportSession.set({ id: session.id, title: session.title });
  }

  closeExportDialog(): void {
    this.exportSession.set(null);
  }

  statusCount(status: SessionStatusFilter): number {
    if (status === 'Open') {
      return this.openSessionCount();
    }
    if (status === 'Completed') {
      return this.completedSessionCount();
    }
    return this.sessions().length;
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
