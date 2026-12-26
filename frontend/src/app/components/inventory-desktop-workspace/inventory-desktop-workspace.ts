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
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  LucideAlertCircle,
  LucideArrowLeft,
  LucideCircleCheck,
  LucideDownload,
  LucideEllipsis,
  LucideFilter,
  LucideQrCode,
  LucideRotateCw,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import {
  InventoryFacetOptionDto,
  InventoryReconciliationSortBy,
  InventoryReconciliationStatusFilter,
  InventoryScanFeedOutcomeFilter,
  InventorySessionSummaryDto,
  InventoryWorkspaceTab,
} from '../../models/inventory.model';
import { ToastService } from '../../services/toast.service';
import { FilterSidebar } from '../filter-sidebar/filter-sidebar';
import { InventoryCompleteDialog } from '../inventory-complete-dialog/inventory-complete-dialog';
import {
  InventoryContextMenuRequest,
  InventoryDetailContextMenu,
} from '../inventory-detail-context-menu/inventory-detail-context-menu';
import { InventoryExportDialog } from '../inventory-export-dialog/inventory-export-dialog';
import { InventoryReconciliationTable } from '../inventory-reconciliation-table/inventory-reconciliation-table';
import { InventoryScanFeedTable } from '../inventory-scan-feed-table/inventory-scan-feed-table';
import { InventoryScanModal } from '../inventory-scan-modal/inventory-scan-modal';
import { InventorySessionInfoPopover } from '../inventory-session-info-popover/inventory-session-info-popover';
import { MultiSelect, MultiSelectOption } from '../multi-select/multi-select';
import { TablePagination } from '../table-pagination/table-pagination';
import { TableErrorState, TableSkeleton } from '../table-states/table-states';
import {
  areWorkspaceStatesEqual,
  createDefaultWorkspaceState,
  DEFAULT_FEED_SORT_BY,
  DEFAULT_REC_SORT_BY,
  InventoryWorkspaceUrlState,
  normalizeFilterList,
  parseWorkspaceQueryParams,
  serializeWorkspaceQueryParams,
  WORKSPACE_PAGE_SIZES,
} from '../../utils/inventory-workspace-url.util';
import { InventoryWorkspaceStore } from './inventory-workspace.store';

interface FilterChip {
  readonly id: string;
  readonly label: string;
  readonly remove: () => void;
}

const SEARCH_DEBOUNCE_MS = 200;
const CONTEXT_MENU_WIDTH = 248;
const CONTEXT_MENU_HEIGHT = 200;

const REC_STATUS_OPTIONS: readonly {
  value: InventoryReconciliationStatusFilter;
  label: string;
}[] = [
  { value: 'all', label: 'Усі позиції' },
  { value: 'missing', label: 'Не знайдено' },
  { value: 'partial', label: 'Частково' },
  { value: 'found', label: 'Знайдено' },
  { value: 'unlabeled', label: 'Без QR-міток' },
];

const FEED_OUTCOME_OPTIONS: readonly {
  value: InventoryScanFeedOutcomeFilter;
  label: string;
}[] = [
  { value: 'all', label: 'Усі події' },
  { value: 'matched', label: 'Збіг' },
  { value: 'outofscope', label: 'Поза межами' },
];

function mergeFacetOptions(
  facets: readonly InventoryFacetOptionDto[],
  selected: readonly string[],
): MultiSelectOption[] {
  const seen = new Set<string>();
  const out: MultiSelectOption[] = [];

  for (const facet of facets) {
    seen.add(facet.value.toLowerCase());
    out.push({ value: facet.value, label: facet.value, count: facet.count });
  }

  for (const val of selected) {
    if (!seen.has(val.toLowerCase())) {
      seen.add(val.toLowerCase());
      out.push({ value: val, label: val, count: 0 });
    }
  }

  return out;
}

@Component({
  selector: 'app-inventory-desktop-workspace',
  providers: [InventoryWorkspaceStore],
  imports: [
    RouterLink,
    FilterSidebar,
    MultiSelect,
    TablePagination,
    TableSkeleton,
    TableErrorState,
    InventoryReconciliationTable,
    InventoryScanFeedTable,
    InventoryDetailContextMenu,
    InventorySessionInfoPopover,
    InventoryScanModal,
    InventoryExportDialog,
    InventoryCompleteDialog,
    LucideArrowLeft,
    LucideSearch,
    LucideX,
    LucideEllipsis,
    LucideQrCode,
    LucideDownload,
    LucideCircleCheck,
    LucideRotateCw,
    LucideFilter,
    LucideAlertCircle,
  ],
  templateUrl: './inventory-desktop-workspace.html',
  host: {
    class: 'relative flex-1 flex min-h-0 bg-white',
    '(document:click)': 'onDocumentClick($event)',
    '(document:contextmenu)': 'onDocumentContextMenu($event)',
    '(document:keydown.escape)': 'onEscape($event)',
    '(document:visibilitychange)': 'onVisibilityChange()',
    '(window:resize)': 'onWindowResize()',
    '(window:scroll)': 'closeContextMenu(false)',
  },
})
export class InventoryDesktopWorkspace {
  readonly sessionId = input<string | null>(null);

  readonly store = inject(InventoryWorkspaceStore);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly searchInputEl = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly actionsBtn = viewChild<ElementRef<HTMLButtonElement>>('actionsBtn');
  private readonly actionsMenuEl = viewChild<ElementRef<HTMLElement>>('actionsMenu');
  private readonly exportBtn = viewChild<ElementRef<HTMLButtonElement>>('exportBtn');
  private readonly toggleSidebarBtn = viewChild<ElementRef<HTMLButtonElement>>('toggleSidebarBtn');
  private readonly sessionPopover = viewChild(InventorySessionInfoPopover);

  readonly pageSizes = WORKSPACE_PAGE_SIZES;
  readonly queryState = signal<InventoryWorkspaceUrlState>(createDefaultWorkspaceState());
  readonly searchDraft = signal('');
  readonly sidebarOpen = signal(typeof window === 'undefined' || window.innerWidth >= 1024);
  readonly actionsMenuOpen = signal(false);

  readonly scanModalOpen = signal(false);
  readonly scanReturnFocus = signal<HTMLElement | null>(null);
  readonly exportDialogOpen = signal(false);
  readonly completeDialogOpen = signal(false);
  readonly completeReturnFocus = signal<HTMLElement | null>(null);
  readonly contextMenu = signal<InventoryContextMenuRequest | null>(null);

  readonly expandedIds = this.store.expandedIds.asReadonly();
  readonly flashedIds = this.store.flashedIds.asReadonly();
  readonly tagsByEntryId = this.store.tagsByEntryId.asReadonly();

  private readonly reloadTick = signal(0);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private exportReturnFocus: HTMLElement | null = null;
  private contextMenuReturnFocus: HTMLElement | null = null;
  private wasLgViewport = typeof window === 'undefined' || window.innerWidth >= 1024;
  private lastSessionId: string | null = null;

  readonly clampedContextMenu = computed(() => {
    const menu = this.contextMenu();
    if (!menu) return null;
    const maxW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const maxH = typeof window !== 'undefined' ? window.innerHeight : 800;
    return {
      left: Math.max(8, Math.min(menu.x, maxW - CONTEXT_MENU_WIDTH)),
      top: Math.max(8, Math.min(menu.y, maxH - CONTEXT_MENU_HEIGHT)),
      target: menu.target,
    };
  });

  readonly tab = computed(() => this.queryState().tab);

  readonly recSortBy = computed<InventoryReconciliationSortBy>(() => {
    const sb = this.queryState().sortBy;
    return sb === 'scannedAt' ? DEFAULT_REC_SORT_BY : sb;
  });

  readonly activeFilterCount = computed(() => {
    const s = this.queryState();
    return (
      (s.tab === 'reconciliation' && s.status !== 'all' ? 1 : 0) +
      (s.tab === 'feed' && s.outcome !== 'all' ? 1 : 0) +
      (s.tab === 'feed' ? s.scanner.length : 0) +
      s.mvo.length +
      s.subaccount.length
    );
  });

  readonly hasActiveFiltersOrSearch = computed(
    () => this.activeFilterCount() > 0 || this.queryState().search.length > 0,
  );

  readonly activeRowCount = computed(() =>
    this.tab() === 'reconciliation'
      ? this.store.reconciliationItems().length
      : this.store.scanFeedItems().length,
  );

  readonly rangeStart = computed(() =>
    this.activeRowCount() === 0
      ? 0
      : (this.queryState().page - 1) * this.queryState().pageSize + 1,
  );

  readonly rangeEnd = computed(() =>
    this.activeRowCount() === 0
      ? 0
      : Math.min(
          (this.queryState().page - 1) * this.queryState().pageSize + this.activeRowCount(),
          this.store.totalCount(),
        ),
  );

  readonly showSkeleton = computed(
    () =>
      (this.store.loading() || this.store.loadedTab() !== this.tab()) &&
      !this.store.loadError() &&
      this.activeRowCount() === 0,
  );

  readonly showPagination = computed(
    () =>
      this.store.loadedTab() === this.tab() &&
      !this.store.loadError() &&
      !(this.store.loading() && this.activeRowCount() === 0) &&
      (this.store.totalCount() > 0 || this.hasActiveFiltersOrSearch()),
  );

  readonly sidebarRadio = computed(() => {
    const s = this.queryState();
    if (s.tab === 'reconciliation') {
      const counts = this.store.statusCounts();
      return {
        title: 'Статус позиції',
        activeValue: s.status as string,
        options: REC_STATUS_OPTIONS.map((o) => ({
          value: o.value as string,
          label: o.label,
          count: counts[o.value],
        })),
      };
    }

    const counts = this.store.outcomeCounts();
    return {
      title: 'Результат скану',
      activeValue: s.outcome as string,
      options: FEED_OUTCOME_OPTIONS.map((o) => ({
        value: o.value as string,
        label: o.label,
        count:
          o.value === 'all' ? counts.all : o.value === 'matched' ? counts.matched : counts.outOfScope,
      })),
    };
  });

  readonly mvoOptions = computed(() =>
    mergeFacetOptions(
      this.tab() === 'reconciliation' ? this.store.recFacets().mvos : this.store.feedFacets().mvos,
      this.queryState().mvo,
    ),
  );

  readonly subaccountOptions = computed(() =>
    mergeFacetOptions(
      this.tab() === 'reconciliation'
        ? this.store.recFacets().subaccounts
        : this.store.feedFacets().subaccounts,
      this.queryState().subaccount,
    ),
  );

  readonly scannerOptions = computed(() =>
    mergeFacetOptions(this.store.feedFacets().scanners, this.queryState().scanner),
  );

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
      for (const sc of s.scanner) {
        chips.push({
          id: `sc:${sc}`,
          label: `Сканував: ${sc}`,
          remove: () => this.setScanners(s.scanner.filter((v) => v !== sc)),
        });
      }
    }

    for (const m of s.mvo) {
      chips.push({
        id: `mvo:${m}`,
        label: m,
        remove: () => this.setMvos(s.mvo.filter((v) => v !== m)),
      });
    }

    for (const sub of s.subaccount) {
      chips.push({
        id: `sub:${sub}`,
        label: `Рах. ${sub}`,
        remove: () => this.setSubaccounts(s.subaccount.filter((v) => v !== sub)),
      });
    }

    return chips;
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((paramMap) => {
      const { state, dirty } = parseWorkspaceQueryParams(paramMap);
      if (dirty) {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: serializeWorkspaceQueryParams(state),
          replaceUrl: true,
        });
      }
      if (!areWorkspaceStatesEqual(state, this.queryState())) {
        this.clearSearchTimer();
        this.actionsMenuOpen.set(false);
        this.closeContextMenu(false);
        this.queryState.set(state);
        if (this.searchDraft().trim() !== state.search) {
          this.searchDraft.set(state.search);
        }
      }
    });

    this.store.liveEvents$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (event.kind === 'outOfScopeIncrease') {
        this.toast.showWarning({
          title:
            event.delta === 1
              ? 'Зафіксовано скан поза межами сесії'
              : `Зафіксовано нові скани поза межами (+${event.delta})`,
          detail: `Усього поза межами: ${event.total}`,
          actionLabel: 'У стрічку →',
          onAction: () => this.openOutOfScopeFeed(),
          durationMs: 7000,
        });
      } else if (event.kind === 'remoteCompleted') {
        this.scanModalOpen.set(false);
        this.completeDialogOpen.set(false);
        this.actionsMenuOpen.set(false);
        this.closeContextMenu(false);
        this.toast.showWarning({
          title: 'Сесію завершено',
          detail: event.session.title,
        });
      }
    });

    effect(() => {
      const id = this.sessionId()?.trim() || null;
      const state = this.queryState();
      this.reloadTick();

      untracked(() => {
        if (id !== this.lastSessionId) {
          this.lastSessionId = id;
          this.actionsMenuOpen.set(false);
          this.closeContextMenu(false);
          this.scanModalOpen.set(false);
          this.exportDialogOpen.set(false);
          this.completeDialogOpen.set(false);
        }
        this.store.loadTab(id, state);
      });
    });

    this.destroyRef.onDestroy(() => {
      this.clearSearchTimer();
    });
  }

  switchTab(nextTab: InventoryWorkspaceTab): void {
    if (this.tab() === nextTab) {
      return;
    }
    this.clearSearchTimer();
    this.actionsMenuOpen.set(false);
    this.closeContextMenu(false);
    const cur = this.queryState();
    this.commitState({
      ...createDefaultWorkspaceState(nextTab),
      search: this.searchDraft().trim(),
      mvo: cur.mvo,
      subaccount: cur.subaccount,
      pageSize: cur.pageSize,
    });
  }

  onTabKeydown(event: KeyboardEvent): void {
    let nextTab: InventoryWorkspaceTab | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      nextTab = this.tab() === 'reconciliation' ? 'feed' : 'reconciliation';
    } else if (event.key === 'Home') {
      nextTab = 'reconciliation';
    } else if (event.key === 'End') {
      nextTab = 'feed';
    }
    if (!nextTab) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.switchTab(nextTab);
    this.hostEl.nativeElement
      .querySelector<HTMLButtonElement>(`[data-tab="${nextTab}"]`)
      ?.focus();
  }

  onSearchInput(value: string): void {
    this.searchDraft.set(value);
    this.clearSearchTimer();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      const trimmed = value.trim();
      if (trimmed !== this.queryState().search) {
        this.patchQuery({ search: trimmed, page: 1 }, true);
      }
    }, SEARCH_DEBOUNCE_MS);
  }

  clearSearch(focus = false): void {
    this.clearSearchTimer();
    this.searchDraft.set('');
    if (this.queryState().search !== '') {
      this.patchQuery({ search: '', page: 1 }, true);
    }
    if (focus) {
      this.searchInputEl()?.nativeElement.focus();
    }
  }

  onSearchEscape(event: Event): void {
    if (!this.searchDraft()) {
      return;
    }
    event.stopPropagation();
    this.clearSearch();
  }

  selectSidebarRadio(value: string): void {
    if (this.tab() === 'reconciliation') {
      const next = value as InventoryReconciliationStatusFilter;
      if (this.queryState().status !== next) {
        this.patchQuery({ status: next, page: 1 });
      }
    } else {
      const next = value as InventoryScanFeedOutcomeFilter;
      if (this.queryState().outcome !== next) {
        this.patchQuery({ outcome: next, page: 1 });
      }
    }
  }

  onRadioKeydown(event: KeyboardEvent, index: number): void {
    const opts = this.sidebarRadio().options;
    let next: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      next = (index + 1) % opts.length;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      next = (index - 1 + opts.length) % opts.length;
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = opts.length - 1;
    }
    if (next === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const val = opts[next].value;
    this.selectSidebarRadio(val);
    this.hostEl.nativeElement
      .querySelector<HTMLButtonElement>(`[data-radio-option="${val}"]`)
      ?.focus();
  }

  setMvos(values: string[]): void {
    this.patchQuery({ mvo: normalizeFilterList(values), page: 1 });
  }

  setSubaccounts(values: string[]): void {
    this.patchQuery({ subaccount: normalizeFilterList(values), page: 1 });
  }

  setScanners(values: string[]): void {
    this.patchQuery({ scanner: normalizeFilterList(values), page: 1 });
  }

  setPage(page: number): void {
    if (page !== this.queryState().page) {
      this.patchQuery({ page });
    }
  }

  setPageSize(pageSize: number): void {
    if (pageSize !== this.queryState().pageSize) {
      this.patchQuery({ pageSize, page: 1 });
    }
  }

  goToFirstPage(): void {
    if (this.queryState().page > 1) {
      this.setPage(1);
    } else {
      this.refresh();
    }
  }

  resetFilters(): void {
    this.clearSearchTimer();
    this.searchDraft.set('');
    const cur = this.queryState();
    this.commitState({
      ...createDefaultWorkspaceState(cur.tab),
      sortBy: cur.sortBy,
      sortDir: cur.sortDir,
      pageSize: cur.pageSize,
    });
  }

  toggleReconciliationSort(col: InventoryReconciliationSortBy): void {
    const cur = this.queryState();
    const nextDir = cur.sortBy === col ? (cur.sortDir === 'asc' ? 'desc' : 'asc') : 'asc';
    this.patchQuery({ sortBy: col, sortDir: nextDir, page: 1 });
  }

  toggleScanFeedSort(): void {
    this.patchQuery({
      sortBy: DEFAULT_FEED_SORT_BY,
      sortDir: this.queryState().sortDir === 'desc' ? 'asc' : 'desc',
      page: 1,
    });
  }

  refresh(): void {
    this.actionsMenuOpen.set(false);
    this.closeContextMenu(false);
    this.store.clearTagsCache(false);
    this.reloadTick.update((n) => n + 1);
  }

  onVisibilityChange(): void {
    this.store.onVisibilityChange();
  }

  onToggleExpand(entryId: string): void {
    this.store.toggleExpand(entryId);
  }

  onToggleExpandAll(): void {
    this.store.toggleExpandAll();
  }

  retryItemTags(entryId: string): void {
    this.store.retryItemTags(entryId);
  }

  toggleSidebar(): void {
    this.sidebarOpen.update((v) => !v);
  }

  closeSidebar(): void {
    this.sidebarOpen.set(false);
    this.toggleSidebarBtn()?.nativeElement.focus();
  }

  toggleActionsMenu(): void {
    const next = !this.actionsMenuOpen();
    this.actionsMenuOpen.set(next);
    if (next) {
      this.focusActionsMenuItem(false);
    }
  }

  onActionsTriggerKeydown(event: KeyboardEvent): void {
    if (this.actionsMenuOpen()) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      this.actionsMenuOpen.set(true);
      this.focusActionsMenuItem(event.key === 'ArrowUp');
    }
  }

  onActionsMenuKeydown(event: KeyboardEvent): void {
    if (event.key === 'Tab') {
      this.actionsBtn()?.nativeElement.focus();
      this.actionsMenuOpen.set(false);
      return;
    }

    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const menu = this.actionsMenuEl()?.nativeElement;
    if (!menu) {
      return;
    }

    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter(
      (el) => !(el as HTMLButtonElement).disabled,
    );
    if (items.length === 0) {
      return;
    }

    const activeIndex = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Home') {
      items[0].focus();
      return;
    }
    if (event.key === 'End') {
      items[items.length - 1].focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      items[activeIndex < 0 ? 0 : (activeIndex + 1) % items.length].focus();
    } else {
      items[activeIndex <= 0 ? items.length - 1 : activeIndex - 1].focus();
    }
  }

  onActionsMenuFocusOut(event: FocusEvent, root: HTMLElement): void {
    if (
      this.actionsMenuOpen() &&
      event.relatedTarget instanceof Node &&
      !root.contains(event.relatedTarget)
    ) {
      this.actionsMenuOpen.set(false);
    }
  }

  openScanModal(): void {
    this.actionsMenuOpen.set(false);
    this.closeContextMenu(false);
    this.scanReturnFocus.set(this.actionsBtn()?.nativeElement ?? null);
    this.scanModalOpen.set(true);
  }

  closeScanModal(): void {
    this.scanModalOpen.set(false);
  }

  onScanRecorded(): void {
    this.store.silentRefresh();
  }

  onScanSessionConflict(): void {
    this.store.silentRefresh();
  }

  openExportDialog(fromMenu: boolean): void {
    this.actionsMenuOpen.set(false);
    this.closeContextMenu(false);
    this.exportReturnFocus = fromMenu
      ? (this.actionsBtn()?.nativeElement ?? null)
      : (this.exportBtn()?.nativeElement ?? null);
    this.exportDialogOpen.set(true);
  }

  closeExportDialog(): void {
    this.exportDialogOpen.set(false);
    const target = this.exportReturnFocus;
    this.exportReturnFocus = null;
    if (target?.isConnected) {
      target.focus();
    }
  }

  openCompleteDialog(): void {
    this.actionsMenuOpen.set(false);
    this.closeContextMenu(false);
    this.completeReturnFocus.set(this.actionsBtn()?.nativeElement ?? null);
    this.completeDialogOpen.set(true);
  }

  closeCompleteDialog(): void {
    this.completeDialogOpen.set(false);
  }

  openRowContextMenu(req: InventoryContextMenuRequest): void {
    this.actionsMenuOpen.set(false);
    if (this.contextMenu() === null) {
      this.contextMenuReturnFocus =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    this.contextMenu.set(req);
  }

  closeContextMenu(restoreFocus = false): void {
    if (this.contextMenu() === null) {
      return;
    }
    this.contextMenu.set(null);
    const target = this.contextMenuReturnFocus;
    this.contextMenuReturnFocus = null;
    if (restoreFocus && target?.isConnected) {
      target.focus();
    }
  }

  onContextMenuFocusOut(event: FocusEvent, el: HTMLElement): void {
    if (
      this.contextMenu() !== null &&
      event.relatedTarget instanceof Node &&
      !el.contains(event.relatedTarget)
    ) {
      this.closeContextMenu(false);
    }
  }

  onContextCopy(value: string, kind: 'code' | 'payload'): void {
    this.closeContextMenu(true);
    void this.copyText(value, kind);
  }

  onContextToggleExpand(entryId: string): void {
    this.closeContextMenu(true);
    this.store.toggleExpand(entryId);
  }

  onShowInReconciliation(target: { ledgerEntryId: string; code: string }): void {
    this.closeContextMenu(false);
    this.clearSearchTimer();
    this.actionsMenuOpen.set(false);
    this.store.requestAutoExpand(target.ledgerEntryId);
    this.commitState({
      ...createDefaultWorkspaceState('reconciliation'),
      search: target.code,
      pageSize: this.queryState().pageSize,
    });
  }

  onSessionCompleted(updated: InventorySessionSummaryDto): void {
    this.completeReturnFocus.set(null);
    this.completeDialogOpen.set(false);
    this.store.markCompleted(updated);
    this.toast.showSuccess({
      title: 'Інвентаризацію завершено',
      detail: updated.title,
    });
    this.reloadTick.update((n) => n + 1);
    afterNextRender(
      () => {
        this.exportBtn()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  onDocumentClick(event: MouseEvent): void {
    if (!this.actionsMenuOpen() && this.contextMenu() === null) {
      return;
    }
    const el =
      event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
    if (this.actionsMenuOpen() && !el?.closest('[data-session-actions-root]')) {
      this.actionsMenuOpen.set(false);
    }
    if (this.contextMenu() !== null && !el?.closest('[data-floating-context-menu]')) {
      this.closeContextMenu(false);
    }
  }

  onDocumentContextMenu(event: MouseEvent): void {
    if (this.contextMenu() === null) {
      return;
    }
    const el =
      event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
    if (!el?.closest('[data-floating-context-menu]')) {
      this.closeContextMenu(false);
    }
  }

  onEscape(event: Event): void {
    if (
      this.scanModalOpen() ||
      this.exportDialogOpen() ||
      this.completeDialogOpen() ||
      this.sessionPopover()?.open()
    ) {
      return;
    }

    if (this.contextMenu() !== null) {
      event.stopImmediatePropagation();
      this.closeContextMenu(true);
      return;
    }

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
    if (this.wasLgViewport && !isLg && this.sidebarOpen()) {
      this.sidebarOpen.set(false);
    }
    this.wasLgViewport = isLg;
    this.actionsMenuOpen.set(false);
    this.closeContextMenu(false);
  }

  private openOutOfScopeFeed(): void {
    this.clearSearchTimer();
    this.scanModalOpen.set(false);
    this.actionsMenuOpen.set(false);
    this.closeContextMenu(false);
    this.commitState({
      ...createDefaultWorkspaceState('feed'),
      outcome: 'outofscope',
      pageSize: this.queryState().pageSize,
    });
  }

  private async copyText(value: string, kind: 'code' | 'payload'): Promise<void> {
    let copied = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        ta.remove();
      }
    }

    if (copied) {
      this.toast.showSuccess({
        title: kind === 'code' ? 'Код скопійовано' : 'QR-мітку скопійовано',
        detail: value,
        durationMs: 2500,
      });
    } else {
      this.toast.showError({ title: 'Не вдалося скопіювати в буфер обміну' });
    }
  }

  private focusActionsMenuItem(focusLast: boolean): void {
    afterNextRender(
      () => {
        const menu = this.actionsMenuEl()?.nativeElement;
        if (!menu || !this.actionsMenuOpen()) {
          return;
        }
        const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter(
          (el) => !(el as HTMLButtonElement).disabled,
        );
        if (items.length === 0) {
          return;
        }
        (focusLast ? items[items.length - 1] : items[0]).focus();
      },
      { injector: this.injector },
    );
  }

  private patchQuery(patch: Partial<InventoryWorkspaceUrlState>, replaceUrl = false): void {
    this.clearSearchTimer();
    const search = patch.search !== undefined ? patch.search : this.searchDraft().trim();
    this.commitState({ ...this.queryState(), ...patch, search }, replaceUrl);
  }

  private commitState(next: InventoryWorkspaceUrlState, replaceUrl = false): void {
    this.queryState.set(next);
    if (this.searchDraft().trim() !== next.search) {
      this.searchDraft.set(next.search);
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: serializeWorkspaceQueryParams(next),
      replaceUrl,
    });
  }

  private clearSearchTimer(): void {
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }
}
