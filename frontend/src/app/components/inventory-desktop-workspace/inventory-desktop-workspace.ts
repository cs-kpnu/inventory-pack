import { HttpErrorResponse } from '@angular/common/http';
import {
  Component, computed, DestroyRef, effect, ElementRef, inject, input, signal, untracked, viewChild,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import {
  LucideAlertCircle, LucideArrowLeft, LucideCircleCheck, LucideDownload, LucideEllipsis,
  LucideFilter, LucideRotateCw, LucideSearch, LucideX,
} from '@lucide/angular';
import {
  InventoryFacetOptionDto, InventoryItemTagsState, InventoryReconciliationFacetsDto,
  InventoryReconciliationItemDto, InventoryReconciliationSortBy,
  InventoryReconciliationStatusCountsDto, InventoryReconciliationStatusFilter,
  InventoryScanFeedFacetsDto, InventoryScanFeedItemDto, InventoryScanFeedOutcomeFilter,
  InventoryScanOutcomeCountsDto, InventorySessionProgressSummaryDto,
  InventorySessionSummaryDto, InventoryWorkspaceTab,
} from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import { FilterSidebar } from '../filter-sidebar/filter-sidebar';
import { InventoryCompleteDialog } from '../inventory-complete-dialog/inventory-complete-dialog';
import { InventoryExportDialog } from '../inventory-export-dialog/inventory-export-dialog';
import { InventoryReconciliationTable } from '../inventory-reconciliation-table/inventory-reconciliation-table';
import { InventoryScanFeedTable } from '../inventory-scan-feed-table/inventory-scan-feed-table';
import { InventorySessionInfoPopover } from '../inventory-session-info-popover/inventory-session-info-popover';
import { MultiSelect, MultiSelectOption } from '../multi-select/multi-select';
import { TablePagination } from '../table-pagination/table-pagination';
import { TableErrorState, TableSkeleton } from '../table-states/table-states';
import {
  areWorkspaceStatesEqual, createDefaultWorkspaceState, DEFAULT_FEED_SORT_BY, DEFAULT_REC_SORT_BY,
  InventoryWorkspaceUrlState, normalizeFilterList, parseWorkspaceQueryParams,
  serializeWorkspaceQueryParams, WORKSPACE_PAGE_SIZES,
} from '../../utils/inventory-workspace-url.util';

interface FilterChip { readonly id: string; readonly label: string; readonly remove: () => void; }

const SEARCH_DEBOUNCE_MS = 200;
const REC_STATUS_OPTIONS: readonly { value: InventoryReconciliationStatusFilter; label: string }[] = [
  { value: 'all', label: 'Усі позиції' },
  { value: 'missing', label: 'Не знайдено' },
  { value: 'partial', label: 'Частково' },
  { value: 'found', label: 'Знайдено' },
  { value: 'unlabeled', label: 'Без QR-міток' },
];
const FEED_OUTCOME_OPTIONS: readonly { value: InventoryScanFeedOutcomeFilter; label: string }[] = [
  { value: 'all', label: 'Усі події' },
  { value: 'matched', label: 'Збіг' },
  { value: 'outofscope', label: 'Поза межами' },
];
const EMPTY_REC_COUNTS: InventoryReconciliationStatusCountsDto = { all: 0, missing: 0, partial: 0, found: 0, unlabeled: 0 };
const EMPTY_FEED_COUNTS: InventoryScanOutcomeCountsDto = { all: 0, matched: 0, outOfScope: 0 };

function mergeFacetOptions(facets: readonly InventoryFacetOptionDto[], selected: readonly string[]): MultiSelectOption[] {
  const seen = new Set<string>();
  const out: MultiSelectOption[] = [];
  for (const f of facets) { seen.add(f.value.toLowerCase()); out.push({ value: f.value, label: f.value, count: f.count }); }
  for (const val of selected) {
    if (!seen.has(val.toLowerCase())) { seen.add(val.toLowerCase()); out.push({ value: val, label: val, count: 0 }); }
  }
  return out;
}

function extractApiError(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'Сервер не відповідає або зникло підключення до інтернету.';
    const body = err.error as { error?: unknown; detail?: unknown } | null;
    if (typeof body?.error === 'string' && body.error.trim()) return body.error.trim();
    if (typeof body?.detail === 'string' && body.detail.trim()) return body.detail.trim();
  }
  return fallback;
}

@Component({
  selector: 'app-inventory-desktop-workspace',
  imports: [
    RouterLink, FilterSidebar, MultiSelect, TablePagination, TableSkeleton, TableErrorState,
    InventoryReconciliationTable, InventoryScanFeedTable, InventorySessionInfoPopover,
    InventoryExportDialog, InventoryCompleteDialog,
    LucideArrowLeft, LucideSearch, LucideX, LucideEllipsis, LucideDownload,
    LucideCircleCheck, LucideRotateCw, LucideFilter, LucideAlertCircle,
  ],
  templateUrl: './inventory-desktop-workspace.html',
  host: {
    class: 'relative flex-1 flex min-h-0 bg-white',
    '(document:click)': 'onDocumentClick($event)',
    '(document:keydown.escape)': 'onEscape($event)',
    '(window:resize)': 'onWindowResize()',
  },
})
export class InventoryDesktopWorkspace {
  readonly sessionId = input<string | null>(null);

  private readonly api = inject(InventoryApiService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly searchInputEl = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly actionsBtn = viewChild<ElementRef<HTMLButtonElement>>('actionsBtn');
  private readonly exportBtn = viewChild<ElementRef<HTMLButtonElement>>('exportBtn');
  private readonly toggleSidebarBtn = viewChild<ElementRef<HTMLButtonElement>>('toggleSidebarBtn');

  readonly pageSizes = WORKSPACE_PAGE_SIZES;
  readonly queryState = signal<InventoryWorkspaceUrlState>(createDefaultWorkspaceState());
  readonly searchDraft = signal('');
  readonly sidebarOpen = signal(typeof window === 'undefined' || window.innerWidth >= 1024);
  readonly actionsMenuOpen = signal(false);

  readonly session = signal<InventorySessionProgressSummaryDto | null>(null);
  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly notFound = signal(false);
  readonly totalCount = signal(0);

  readonly reconciliationItems = signal<readonly InventoryReconciliationItemDto[]>([]);
  readonly statusCounts = signal<InventoryReconciliationStatusCountsDto>(EMPTY_REC_COUNTS);
  readonly recFacets = signal<InventoryReconciliationFacetsDto>({ mvos: [], subaccounts: [] });

  readonly scanFeedItems = signal<readonly InventoryScanFeedItemDto[]>([]);
  readonly outcomeCounts = signal<InventoryScanOutcomeCountsDto>(EMPTY_FEED_COUNTS);
  readonly feedFacets = signal<InventoryScanFeedFacetsDto>({ scanners: [], mvos: [], subaccounts: [] });

  readonly expandedIds = signal<ReadonlySet<string>>(new Set());
  readonly tagsByEntryId = signal<ReadonlyMap<string, InventoryItemTagsState>>(new Map());
  readonly exportDialogOpen = signal(false);
  readonly completeDialogOpen = signal(false);
  readonly completeReturnFocus = signal<HTMLElement | null>(null);

  private readonly reloadTick = signal(0);
  private activeSessionId: string | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private tagSubs = new Map<string, Subscription>();
  private exportReturnFocus: HTMLElement | null = null;
  private wasLgViewport = typeof window === 'undefined' || window.innerWidth >= 1024;

  readonly tab = computed(() => this.queryState().tab);
  readonly recSortBy = computed<InventoryReconciliationSortBy>(() => {
    const sb = this.queryState().sortBy;
    return sb === 'scannedAt' ? DEFAULT_REC_SORT_BY : sb;
  });
  readonly activeFilterCount = computed(() => {
    const s = this.queryState();
    return (s.tab === 'reconciliation' && s.status !== 'all' ? 1 : 0) +
      (s.tab === 'feed' && s.outcome !== 'all' ? 1 : 0) +
      (s.tab === 'feed' ? s.scanner.length : 0) + s.mvo.length + s.subaccount.length;
  });
  readonly hasActiveFiltersOrSearch = computed(() => this.activeFilterCount() > 0 || this.queryState().search.length > 0);
  readonly activeRowCount = computed(() =>
    this.tab() === 'reconciliation' ? this.reconciliationItems().length : this.scanFeedItems().length,
  );
  readonly rangeStart = computed(() =>
    this.activeRowCount() === 0 ? 0 : (this.queryState().page - 1) * this.queryState().pageSize + 1,
  );
  readonly rangeEnd = computed(() =>
    this.activeRowCount() === 0
      ? 0
      : Math.min((this.queryState().page - 1) * this.queryState().pageSize + this.activeRowCount(), this.totalCount()),
  );
  readonly showPagination = computed(
    () => this.hasLoadedOnce() && !this.loadError() && (this.totalCount() > 0 || this.hasActiveFiltersOrSearch()),
  );

  readonly sidebarRadio = computed(() => {
    const s = this.queryState();
    if (s.tab === 'reconciliation') {
      const counts = this.statusCounts();
      return {
        title: 'Статус позиції',
        activeValue: s.status as string,
        options: REC_STATUS_OPTIONS.map((o) => ({ value: o.value as string, label: o.label, count: counts[o.value] })),
      };
    }
    const c = this.outcomeCounts();
    return {
      title: 'Результат скану',
      activeValue: s.outcome as string,
      options: FEED_OUTCOME_OPTIONS.map((o) => ({
        value: o.value as string,
        label: o.label,
        count: o.value === 'all' ? c.all : o.value === 'matched' ? c.matched : c.outOfScope,
      })),
    };
  });

  readonly mvoOptions = computed(() =>
    mergeFacetOptions(this.tab() === 'reconciliation' ? this.recFacets().mvos : this.feedFacets().mvos, this.queryState().mvo),
  );
  readonly subaccountOptions = computed(() =>
    mergeFacetOptions(this.tab() === 'reconciliation' ? this.recFacets().subaccounts : this.feedFacets().subaccounts, this.queryState().subaccount),
  );
  readonly scannerOptions = computed(() => mergeFacetOptions(this.feedFacets().scanners, this.queryState().scanner));

  readonly activeFilterChips = computed<FilterChip[]>(() => {
    const s = this.queryState();
    const chips: FilterChip[] = [];
    if (s.tab === 'reconciliation' && s.status !== 'all') {
      const label = REC_STATUS_OPTIONS.find((o) => o.value === s.status)?.label ?? s.status;
      chips.push({ id: `st:${s.status}`, label, remove: () => this.selectSidebarRadio('all') });
    }
    if (s.tab === 'feed' && s.outcome !== 'all') {
      const label = FEED_OUTCOME_OPTIONS.find((o) => o.value === s.outcome)?.label ?? s.outcome;
      chips.push({ id: `oc:${s.outcome}`, label, remove: () => this.selectSidebarRadio('all') });
    }
    if (s.tab === 'feed') {
      for (const sc of s.scanner) chips.push({ id: `sc:${sc}`, label: `Сканував: ${sc}`, remove: () => this.setScanners(s.scanner.filter((v) => v !== sc)) });
    }
    for (const m of s.mvo) chips.push({ id: `mvo:${m}`, label: m, remove: () => this.setMvos(s.mvo.filter((v) => v !== m)) });
    for (const sub of s.subaccount) chips.push({ id: `sub:${sub}`, label: `Рах. ${sub}`, remove: () => this.setSubaccounts(s.subaccount.filter((v) => v !== sub)) });
    return chips;
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((paramMap) => {
      const { state, dirty } = parseWorkspaceQueryParams(paramMap);
      if (dirty) {
        void this.router.navigate([], { relativeTo: this.route, queryParams: serializeWorkspaceQueryParams(state), replaceUrl: true });
      }
      if (!areWorkspaceStatesEqual(state, this.queryState())) {
        this.clearSearchTimer();
        this.actionsMenuOpen.set(false);
        this.queryState.set(state);
        this.searchDraft.set(state.search);
      }
    });

    effect((onCleanup) => {
      const id = this.sessionId()?.trim() || null;
      const state = this.queryState();
      this.reloadTick();
      let sub: Subscription | null = null;
      untracked(() => {
        if (id !== this.activeSessionId) { this.activeSessionId = id; this.resetSessionState(); }
        if (!id) { this.loading.set(false); this.notFound.set(false); this.loadError.set('Не вказано ідентифікатор сесії інвентаризації.'); return; }
        sub = this.fetchActiveTab(id, state);
      });
      onCleanup(() => sub?.unsubscribe());
    });

    this.destroyRef.onDestroy(() => { this.clearSearchTimer(); this.clearTagsCache(true); });
  }

  switchTab(nextTab: InventoryWorkspaceTab): void {
    if (this.tab() === nextTab) return;
    this.clearSearchTimer();
    this.actionsMenuOpen.set(false);
    const cur = this.queryState();
    this.commitState({
      ...createDefaultWorkspaceState(nextTab),
      search: this.searchDraft().trim(), mvo: cur.mvo, subaccount: cur.subaccount, pageSize: cur.pageSize,
    });
  }

  onSearchInput(value: string): void {
    this.searchDraft.set(value);
    this.clearSearchTimer();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      const trimmed = value.trim();
      if (trimmed !== this.queryState().search) this.patchQuery({ search: trimmed, page: 1 }, true);
    }, SEARCH_DEBOUNCE_MS);
  }

  clearSearch(focus = false): void {
    this.clearSearchTimer();
    this.searchDraft.set('');
    if (this.queryState().search !== '') this.patchQuery({ search: '', page: 1 }, true);
    if (focus) this.searchInputEl()?.nativeElement.focus();
  }

  onSearchEscape(event: Event): void { if (!this.searchDraft()) return; event.stopPropagation(); this.clearSearch(); }

  selectSidebarRadio(value: string): void {
    if (this.tab() === 'reconciliation') {
      const next = value as InventoryReconciliationStatusFilter;
      if (this.queryState().status !== next) this.patchQuery({ status: next, page: 1 });
    } else {
      const next = value as InventoryScanFeedOutcomeFilter;
      if (this.queryState().outcome !== next) this.patchQuery({ outcome: next, page: 1 });
    }
  }

  onRadioKeydown(event: KeyboardEvent, index: number): void {
    const opts = this.sidebarRadio().options;
    let next: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % opts.length;
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index - 1 + opts.length) % opts.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = opts.length - 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const val = opts[next].value;
    this.selectSidebarRadio(val);
    this.hostEl.nativeElement.querySelector<HTMLButtonElement>(`[data-radio-option="${val}"]`)?.focus();
  }

  setMvos(values: string[]): void { this.patchQuery({ mvo: normalizeFilterList(values), page: 1 }); }
  setSubaccounts(values: string[]): void { this.patchQuery({ subaccount: normalizeFilterList(values), page: 1 }); }
  setScanners(values: string[]): void { this.patchQuery({ scanner: normalizeFilterList(values), page: 1 }); }
  setPage(page: number): void { if (page !== this.queryState().page) this.patchQuery({ page }); }
  setPageSize(pageSize: number): void { if (pageSize !== this.queryState().pageSize) this.patchQuery({ pageSize, page: 1 }); }
  goToFirstPage(): void { if (this.queryState().page > 1) this.setPage(1); else this.refresh(); }

  resetFilters(): void {
    this.clearSearchTimer();
    this.searchDraft.set('');
    const cur = this.queryState();
    this.commitState({ ...createDefaultWorkspaceState(cur.tab), sortBy: cur.sortBy, sortDir: cur.sortDir, pageSize: cur.pageSize });
  }

  toggleReconciliationSort(col: InventoryReconciliationSortBy): void {
    const cur = this.queryState();
    const nextDir = cur.sortBy === col ? (cur.sortDir === 'asc' ? 'desc' : 'asc') : 'asc';
    this.patchQuery({ sortBy: col, sortDir: nextDir, page: 1 });
  }

  toggleScanFeedSort(): void {
    this.patchQuery({ sortBy: DEFAULT_FEED_SORT_BY, sortDir: this.queryState().sortDir === 'desc' ? 'asc' : 'desc', page: 1 });
  }

  refresh(): void { this.actionsMenuOpen.set(false); this.clearTagsCache(false); this.reloadTick.update((n) => n + 1); }

  onToggleExpand(entryId: string): void {
    const wasOpen = this.expandedIds().has(entryId);
    this.expandedIds.update((prev) => { const next = new Set(prev); if (wasOpen) next.delete(entryId); else next.add(entryId); return next; });
    if (!wasOpen) this.loadItemTags(entryId, false);
  }

  onToggleExpandAll(): void {
    const items = this.reconciliationItems();
    if (items.length === 0) return;
    const allOpen = items.every((i) => this.expandedIds().has(i.ledgerEntryId));
    this.expandedIds.update((prev) => {
      const next = new Set(prev);
      for (const item of items) { if (allOpen) next.delete(item.ledgerEntryId); else next.add(item.ledgerEntryId); }
      return next;
    });
    if (!allOpen) for (const item of items) this.loadItemTags(item.ledgerEntryId, false);
  }

  retryItemTags(entryId: string): void { this.loadItemTags(entryId, true); }
  toggleSidebar(): void { this.sidebarOpen.update((v) => !v); }
  closeSidebar(): void { this.sidebarOpen.set(false); this.toggleSidebarBtn()?.nativeElement.focus(); }
  toggleActionsMenu(): void { this.actionsMenuOpen.update((v) => !v); }

  onActionsMenuFocusOut(event: FocusEvent, root: HTMLElement): void {
    if (this.actionsMenuOpen() && event.relatedTarget instanceof Node && !root.contains(event.relatedTarget)) {
      this.actionsMenuOpen.set(false);
    }
  }

  openExportDialog(fromMenu: boolean): void {
    this.actionsMenuOpen.set(false);
    this.exportReturnFocus = fromMenu ? (this.actionsBtn()?.nativeElement ?? null) : (this.exportBtn()?.nativeElement ?? null);
    this.exportDialogOpen.set(true);
  }

  closeExportDialog(): void {
    this.exportDialogOpen.set(false);
    const target = this.exportReturnFocus;
    this.exportReturnFocus = null;
    if (target?.isConnected) target.focus();
  }

  openCompleteDialog(): void {
    this.actionsMenuOpen.set(false);
    this.completeReturnFocus.set(this.actionsBtn()?.nativeElement ?? null);
    this.completeDialogOpen.set(true);
  }

  closeCompleteDialog(): void { this.completeDialogOpen.set(false); }

  onSessionCompleted(updated: InventorySessionSummaryDto): void {
    this.completeDialogOpen.set(false);
    this.session.update((cur) => (cur ? { ...cur, status: updated.status, completedAt: updated.completedAt } : cur));
    this.toast.showSuccess({ title: 'Інвентаризацію завершено', detail: updated.title });
    this.clearTagsCache(false);
    this.reloadTick.update((n) => n + 1);
  }

  onDocumentClick(event: MouseEvent): void {
    if (!this.actionsMenuOpen()) return;
    const el = event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
    if (!el?.closest('[data-session-actions-root]')) this.actionsMenuOpen.set(false);
  }

  onEscape(event: Event): void {
    if (this.exportDialogOpen() || this.completeDialogOpen()) return;
    if (this.actionsMenuOpen()) {
      event.stopImmediatePropagation();
      this.actionsMenuOpen.set(false);
      this.actionsBtn()?.nativeElement.focus();
      return;
    }
    if (this.sidebarOpen() && typeof window !== 'undefined' && window.innerWidth < 1024) {
      event.stopImmediatePropagation();
      this.closeSidebar();
    }
  }

  onWindowResize(): void {
    const isLg = typeof window === 'undefined' || window.innerWidth >= 1024;
    if (this.wasLgViewport && !isLg && this.sidebarOpen()) this.sidebarOpen.set(false);
    this.wasLgViewport = isLg;
    this.actionsMenuOpen.set(false);
  }

  private patchQuery(patch: Partial<InventoryWorkspaceUrlState>, replaceUrl = false): void {
    this.commitState({ ...this.queryState(), ...patch }, replaceUrl);
  }

  private commitState(next: InventoryWorkspaceUrlState, replaceUrl = false): void {
    this.queryState.set(next);
    this.searchDraft.set(next.search);
    void this.router.navigate([], { relativeTo: this.route, queryParams: serializeWorkspaceQueryParams(next), replaceUrl });
  }

  private fetchActiveTab(id: string, state: InventoryWorkspaceUrlState): Subscription {
    this.loading.set(true);
    this.loadError.set(null);
    this.notFound.set(false);
    if (state.tab === 'reconciliation') {
      return this.api
        .getSessionItems(id, {
          search: state.search, status: state.status, mvo: state.mvo, subaccount: state.subaccount,
          sortBy: state.sortBy === 'scannedAt' ? DEFAULT_REC_SORT_BY : state.sortBy,
          sortDir: state.sortDir, page: state.page, pageSize: state.pageSize,
        })
        .subscribe({
          next: (resp) => {
            this.session.set(resp.session); this.reconciliationItems.set(resp.items);
            this.totalCount.set(resp.totalCount); this.statusCounts.set(resp.statusCounts);
            this.recFacets.set(resp.facets); this.hasLoadedOnce.set(true); this.loading.set(false);
            for (const item of resp.items) {
              if (this.expandedIds().has(item.ledgerEntryId) && !this.tagsByEntryId().has(item.ledgerEntryId)) {
                this.loadItemTags(item.ledgerEntryId, false);
              }
            }
          },
          error: (err) => this.handleLoadError(err),
        });
    }
    return this.api
      .getSessionScans(id, {
        search: state.search, outcome: state.outcome, scanner: state.scanner,
        mvo: state.mvo, subaccount: state.subaccount, sortBy: DEFAULT_FEED_SORT_BY,
        sortDir: state.sortDir, page: state.page, pageSize: state.pageSize,
      })
      .subscribe({
        next: (resp) => {
          this.session.set(resp.session); this.scanFeedItems.set(resp.items);
          this.totalCount.set(resp.totalCount); this.outcomeCounts.set(resp.outcomeCounts);
          this.feedFacets.set(resp.facets); this.hasLoadedOnce.set(true); this.loading.set(false);
        },
        error: (err) => this.handleLoadError(err),
      });
  }

  private handleLoadError(err: unknown): void {
    this.loading.set(false);
    if (err instanceof HttpErrorResponse && err.status === 401) return;
    if (err instanceof HttpErrorResponse && err.status === 404) {
      this.notFound.set(true); this.session.set(null);
      this.loadError.set('Сесію інвентаризації не знайдено.');
      return;
    }
    this.loadError.set(extractApiError(err, 'Не вдалося завантажити дані інвентаризації.'));
  }

  private loadItemTags(entryId: string, force: boolean): void {
    const id = this.activeSessionId;
    if (!id) return;
    const existing = this.tagsByEntryId().get(entryId);
    if (!force && existing && (existing.loading || existing.data)) return;
    this.tagSubs.get(entryId)?.unsubscribe();
    this.setTagState(entryId, { loading: true, error: null, data: existing?.data ?? null });
    const sub = this.api.getItemTags(id, entryId).subscribe({
      next: (data) => { this.tagSubs.delete(entryId); if (this.activeSessionId === id) this.setTagState(entryId, { loading: false, error: null, data }); },
      error: (err) => {
        this.tagSubs.delete(entryId);
        if (this.activeSessionId !== id || (err instanceof HttpErrorResponse && err.status === 401)) return;
        this.setTagState(entryId, { loading: false, error: extractApiError(err, 'Не вдалося завантажити QR-мітки.'), data: null });
      },
    });
    if (!sub.closed) this.tagSubs.set(entryId, sub);
  }

  private setTagState(entryId: string, state: InventoryItemTagsState): void {
    this.tagsByEntryId.update((prev) => { const next = new Map(prev); next.set(entryId, state); return next; });
  }

  private clearTagsCache(clearExpanded: boolean): void {
    for (const sub of this.tagSubs.values()) sub.unsubscribe();
    this.tagSubs.clear();
    this.tagsByEntryId.set(new Map());
    if (clearExpanded) this.expandedIds.set(new Set());
  }

  private resetSessionState(): void {
    this.clearTagsCache(true);
    this.session.set(null); this.reconciliationItems.set([]); this.scanFeedItems.set([]);
    this.totalCount.set(0); this.statusCounts.set(EMPTY_REC_COUNTS); this.outcomeCounts.set(EMPTY_FEED_COUNTS);
    this.hasLoadedOnce.set(false); this.loadError.set(null); this.notFound.set(false);
    this.actionsMenuOpen.set(false); this.exportDialogOpen.set(false); this.completeDialogOpen.set(false);
  }

  private clearSearchTimer(): void {
    if (this.searchTimer !== null) { clearTimeout(this.searchTimer); this.searchTimer = null; }
  }
}
