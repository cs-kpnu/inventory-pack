import { HttpErrorResponse } from '@angular/common/http';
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
  LucideRotateCcw,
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
import { AuthService } from '../../services/auth.service';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ScanAudioFeedbackService } from '../../services/scan-audio-feedback.service';
import { ToastService } from '../../services/toast.service';
import { extractApiErrorMessage } from '../../utils/api-error.util';
import { FilterSidebar } from '../filter-sidebar/filter-sidebar';
import { InventoryCompleteDialog } from '../inventory-complete-dialog/inventory-complete-dialog';
import {
  InventoryContextMenuRequest,
  InventoryDetailContextMenu,
} from '../inventory-detail-context-menu/inventory-detail-context-menu';
import { InventoryExportDialog } from '../inventory-export-dialog/inventory-export-dialog';
import { InventoryReopenDialog } from '../inventory-reopen-dialog/inventory-reopen-dialog';
import { InventoryReconciliationTable } from '../inventory-reconciliation-table/inventory-reconciliation-table';
import { InventoryScanFeedTable } from '../inventory-scan-feed-table/inventory-scan-feed-table';
import { InventoryScanModal } from '../inventory-scan-modal/inventory-scan-modal';
import { InventorySessionInfoPopover } from '../inventory-session-info-popover/inventory-session-info-popover';
import { MultiSelect, MultiSelectOption } from '../multi-select/multi-select';
import { TablePagination } from '../table-pagination/table-pagination';
import { TableErrorState, TableSkeleton } from '../table-states/table-states';
import { copyTextToClipboard } from '../../utils/clipboard.util';
import { mergeSelectedFacetOptions } from '../../utils/facet-options.util';
import { getEnabledMenuItems, handleMenuNavKeydown } from '../../utils/menu-nav.util';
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

interface WorkspaceContextMenuState extends InventoryContextMenuRequest {
  readonly returnFocusTo: HTMLElement | null;
}

const SEARCH_DEBOUNCE_MS = 200;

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

function mapFacetOptions(
  facets: readonly InventoryFacetOptionDto[],
  selected: readonly string[],
  sortMode: 'alpha' | 'numeric' = 'alpha',
): MultiSelectOption[] {
  return mergeSelectedFacetOptions(
    facets.map((facet) => ({ value: facet.value, label: facet.value, count: facet.count })),
    selected,
    sortMode,
  );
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
    InventoryReopenDialog,
    LucideArrowLeft,
    LucideSearch,
    LucideX,
    LucideEllipsis,
    LucideQrCode,
    LucideDownload,
    LucideCircleCheck,
    LucideRotateCcw,
    LucideRotateCw,
    LucideFilter,
    LucideAlertCircle,
  ],
  templateUrl: './inventory-desktop-workspace.html',
  host: {
    class: 'relative flex-1 flex min-h-0 bg-white',
    '(document:click)': 'onDocumentClick($event)',
    '(document:keydown.escape)': 'onEscape($event)',
    '(document:visibilitychange)': 'onVisibilityChange()',
    '(window:resize)': 'onWindowResize()',
  },
})
export class InventoryDesktopWorkspace {
  readonly sessionId = input<string | null>(null);

  readonly store = inject(InventoryWorkspaceStore);
  protected readonly auth = inject(AuthService);
  private readonly inventoryApi = inject(InventoryApiService);
  private readonly scanAudio = inject(ScanAudioFeedbackService);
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
  private readonly reopenBtn = viewChild<ElementRef<HTMLButtonElement>>('reopenBtn');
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
  readonly reopenDialogOpen = signal(false);
  readonly reopenReturnFocus = signal<HTMLElement | null>(null);
  readonly contextMenu = signal<WorkspaceContextMenuState | null>(null);

  readonly expandedIds = this.store.expandedIds.asReadonly();
  readonly flashedIds = this.store.flashedIds.asReadonly();
  readonly tagsByEntryId = this.store.tagsByEntryId.asReadonly();

  private readonly reloadTick = signal(0);
  private readonly inFlightCancelScans = new Set<string>();
  private sessionGeneration = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private exportReturnFocus: HTMLElement | null = null;
  private activeOutOfScopeToastId: number | null = null;
  private pendingUnscannedFallback = false;
  private destroyed = false;
  private wasLgViewport = typeof window === 'undefined' || window.innerWidth >= 1024;
  private lastSessionId: string | null = null;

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
    mapFacetOptions(
      this.tab() === 'reconciliation' ? this.store.recFacets().mvos : this.store.feedFacets().mvos,
      this.queryState().mvo,
      'alpha',
    ),
  );

  readonly subaccountOptions = computed(() =>
    mapFacetOptions(
      this.tab() === 'reconciliation'
        ? this.store.recFacets().subaccounts
        : this.store.feedFacets().subaccounts,
      this.queryState().subaccount,
      'numeric',
    ),
  );

  readonly scannerOptions = computed(() =>
    mapFacetOptions(this.store.feedFacets().scanners, this.queryState().scanner, 'alpha'),
  );

  constructor() {
    const navState =
      typeof history !== 'undefined'
        ? (history.state as { viewUnscanned?: unknown } | null)
        : null;
    if (navState?.viewUnscanned === true) {
      this.pendingUnscannedFallback = true;
      if (typeof history !== 'undefined' && typeof history.replaceState === 'function') {
        const { viewUnscanned: _, ...rest } = navState;
        history.replaceState(rest, '');
      }
    }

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
        this.closeContextMenu();
        this.queryState.set(state);
        if (this.searchDraft().trim() !== state.search) {
          this.searchDraft.set(state.search);
        }
      }
    });

    this.store.liveEvents$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (event.kind === 'outOfScopeIncrease') {
        this.dismissOutOfScopeToast();
        const expectedSessionId = this.lastSessionId;
        this.activeOutOfScopeToastId = this.toast.showWarning({
          title:
            event.delta === 1
              ? 'Зафіксовано скан поза межами сесії'
              : `Зафіксовано нові скани поза межами (+${event.delta})`,
          detail: `Усього поза межами: ${event.total}`,
          actionLabel: 'У стрічку →',
          onAction: () => {
            this.activeOutOfScopeToastId = null;
            if (!this.destroyed && this.lastSessionId === expectedSessionId) {
              this.openOutOfScopeFeed();
            }
          },
          durationMs: 7000,
        });
      } else if (event.kind === 'remoteCompleted') {
        const hadFocusTrap =
          this.scanModalOpen() || this.completeDialogOpen() || this.actionsMenuOpen();
        this.dismissOutOfScopeToast();
        this.closeOverlays();
        this.toast.showWarning({
          title: 'Сесію завершено',
          detail: event.session.title,
          durationMs: 7000,
        });
        if (hadFocusTrap) {
          afterNextRender(
            () => {
              this.exportBtn()?.nativeElement.focus();
            },
            { injector: this.injector },
          );
        }
      }
    });

    effect(() => {
      if (this.store.notFound()) {
        untracked(() => {
          this.dismissOutOfScopeToast();
          this.closeOverlays();
        });
      }
    });

    effect(() => {
      const id = this.sessionId()?.trim() || null;
      const state = this.queryState();
      this.reloadTick();

      untracked(() => {
        if (id !== this.lastSessionId) {
          const isInitialSession = this.lastSessionId === null;
          this.lastSessionId = id;
          this.sessionGeneration += 1;
          this.inFlightCancelScans.clear();
          if (!isInitialSession) {
            this.pendingUnscannedFallback = false;
          }
          this.dismissOutOfScopeToast();
          this.closeOverlays();
        }
        this.store.loadTab(id, state);
      });
    });

    effect(() => {
      const loadedTab = this.store.loadedTab();
      const loading = this.store.loading();
      const loadError = this.store.loadError();
      const counts = this.store.statusCounts();
      const state = this.queryState();

      untracked(() => {
        if (!this.pendingUnscannedFallback || loading) {
          return;
        }
        if (
          loadError ||
          loadedTab !== 'reconciliation' ||
          state.tab !== 'reconciliation' ||
          state.status !== 'missing' ||
          state.search !== '' ||
          state.mvo.length > 0 ||
          state.subaccount.length > 0
        ) {
          this.pendingUnscannedFallback = false;
          return;
        }
        this.pendingUnscannedFallback = false;
        if (counts.missing === 0 && counts.partial > 0) {
          this.patchQuery({ status: 'partial', page: 1 }, true);
        }
      });
    });

    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.dismissOutOfScopeToast();
      this.clearSearchTimer();
    });
  }

  switchTab(nextTab: InventoryWorkspaceTab): void {
    if (this.tab() === nextTab) {
      return;
    }
    this.pendingUnscannedFallback = false;
    this.clearSearchTimer();
    this.actionsMenuOpen.set(false);
    this.closeContextMenu();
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
    this.pendingUnscannedFallback = false;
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
    this.pendingUnscannedFallback = false;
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
    const defaultDir = col === 'status' ? 'desc' : 'asc';
    const nextDir = cur.sortBy === col ? (cur.sortDir === 'asc' ? 'desc' : 'asc') : defaultDir;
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
    this.closeContextMenu();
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
    this.closeContextMenu();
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
      this.closeContextMenu();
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
    handleMenuNavKeydown(event, this.actionsMenuEl()?.nativeElement);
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
    this.scanAudio.unlock();
    this.actionsMenuOpen.set(false);
    this.closeContextMenu();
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

  readonly handleUndoFromToast = (scanId: string, expectedSessionId: string): void => {
    this.cancelScan(scanId, expectedSessionId);
  };

  onContextCancelScan(scanId: string): void {
    const id = this.lastSessionId;
    this.closeContextMenu();
    if (id) {
      this.cancelScan(scanId, id);
    }
  }

  cancelScan(scanId: string, expectedSessionId?: string): void {
    const sessionId = expectedSessionId ?? this.lastSessionId;
    if (!sessionId || this.lastSessionId !== sessionId || this.destroyed) {
      return;
    }
    const lockKey = `${sessionId}::${scanId}`;
    if (this.inFlightCancelScans.has(lockKey)) {
      return;
    }
    const generation = this.sessionGeneration;
    this.inFlightCancelScans.add(lockKey);

    this.inventoryApi
      .deleteScan(sessionId, scanId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (summary) => {
          this.inFlightCancelScans.delete(lockKey);
          if (this.destroyed || this.sessionGeneration !== generation || this.lastSessionId !== sessionId) {
            return;
          }
          this.store.applySummary(summary);
          this.reloadTick.update((n) => n + 1);
          this.toast.showSuccess({ title: 'Скан скасовано' });
        },
        error: (err: unknown) => {
          this.inFlightCancelScans.delete(lockKey);
          if (this.destroyed || this.sessionGeneration !== generation || this.lastSessionId !== sessionId) {
            return;
          }
          if (err instanceof HttpErrorResponse && err.status === 401) {
            return;
          }
          if (err instanceof HttpErrorResponse && err.status === 404) {
            this.refresh();
            this.toast.showInfo({ title: 'Скан уже скасовано' });
            return;
          }
          if (err instanceof HttpErrorResponse && (err.status === 403 || err.status === 409)) {
            this.refresh();
          }
          this.toast.showError({
            title: extractApiErrorMessage(err, 'Не вдалося скасувати скан.'),
          });
        },
      });
  }

  openExportDialog(fromMenu: boolean): void {
    this.actionsMenuOpen.set(false);
    this.closeContextMenu();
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
    this.closeContextMenu();
    this.completeReturnFocus.set(this.actionsBtn()?.nativeElement ?? null);
    this.completeDialogOpen.set(true);
  }

  closeCompleteDialog(): void {
    this.completeDialogOpen.set(false);
  }

  onCompleteViewUnscanned(): void {
    this.completeDialogOpen.set(false);
    this.clearSearchTimer();
    const cur = this.queryState();
    const hasUnfilteredReconciliation =
      this.store.loadedTab() === 'reconciliation' &&
      !this.store.loading() &&
      !this.store.loadError() &&
      cur.search === '' &&
      cur.mvo.length === 0 &&
      cur.subaccount.length === 0;

    let nextStatus: InventoryReconciliationStatusFilter = 'missing';
    if (hasUnfilteredReconciliation) {
      const counts = this.store.statusCounts();
      this.pendingUnscannedFallback = false;
      if (counts.missing === 0 && counts.partial > 0) {
        nextStatus = 'partial';
      }
    } else {
      this.pendingUnscannedFallback = true;
    }

    this.commitState({
      ...createDefaultWorkspaceState('reconciliation'),
      status: nextStatus,
      pageSize: cur.pageSize,
    });
    afterNextRender(
      () => {
        this.hostEl.nativeElement
          .querySelector<HTMLButtonElement>('[data-tab="reconciliation"]')
          ?.focus();
      },
      { injector: this.injector },
    );
  }

  openRowContextMenu(req: InventoryContextMenuRequest): void {
    this.actionsMenuOpen.set(false);
    const existing = this.contextMenu();
    const returnFocusTo =
      existing?.returnFocusTo ??
      (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    this.contextMenu.set({ ...req, returnFocusTo });
  }

  closeContextMenu(): void {
    if (this.contextMenu() !== null) {
      this.contextMenu.set(null);
    }
  }

  onContextCopy(value: string, kind: 'code' | 'payload'): void {
    this.closeContextMenu();
    void copyTextToClipboard(value).then((copied) => {
      if (this.destroyed) return;
      if (copied) {
        this.toast.showSuccess({
          title: kind === 'code' ? 'Код скопійовано' : 'QR-мітку скопійовано',
          detail: value,
          durationMs: 2500,
        });
      } else {
        this.toast.showError({ title: 'Не вдалося скопіювати в буфер обміну' });
      }
    });
  }

  onShowInReconciliation(target: { ledgerEntryId: string; code: string }): void {
    this.closeContextMenu();
    this.clearSearchTimer();
    this.actionsMenuOpen.set(false);
    this.store.requestAutoExpand(target.ledgerEntryId);
    this.commitState({
      ...createDefaultWorkspaceState('reconciliation'),
      search: target.code.trim(),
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

  openReopenDialog(): void {
    const current = this.store.session();
    if (!this.auth.isAdmin() || !current || current.status !== 'Completed') {
      return;
    }
    this.actionsMenuOpen.set(false);
    this.closeContextMenu();
    this.reopenReturnFocus.set(
      this.reopenBtn()?.nativeElement ??
        (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null),
    );
    this.reopenDialogOpen.set(true);
  }

  closeReopenDialog(): void {
    this.reopenDialogOpen.set(false);
  }

  onSessionReopened(updated: InventorySessionSummaryDto): void {
    this.reopenReturnFocus.set(null);
    this.reopenDialogOpen.set(false);
    this.store.markReopened(updated);
    this.toast.showSuccess({ title: 'Сесію відкрито знову' });
    this.reloadTick.update((n) => n + 1);
    afterNextRender(
      () => {
        this.actionsBtn()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  onDocumentClick(event: MouseEvent): void {
    if (!this.actionsMenuOpen()) {
      return;
    }
    const el =
      event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
    if (!el?.closest('[data-session-actions-root]')) {
      this.actionsMenuOpen.set(false);
    }
  }

  onEscape(event: Event): void {
    if (
      this.scanModalOpen() ||
      this.exportDialogOpen() ||
      this.completeDialogOpen() ||
      this.reopenDialogOpen() ||
      this.contextMenu() !== null ||
      this.sessionPopover()?.open()
    ) {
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
  }

  private openOutOfScopeFeed(): void {
    this.clearSearchTimer();
    this.dismissOutOfScopeToast();
    this.scanModalOpen.set(false);
    this.actionsMenuOpen.set(false);
    this.closeContextMenu();
    this.commitState({
      ...createDefaultWorkspaceState('feed'),
      outcome: 'outofscope',
      pageSize: this.queryState().pageSize,
    });
  }

  private dismissOutOfScopeToast(): void {
    if (this.activeOutOfScopeToastId !== null) {
      this.toast.dismiss(this.activeOutOfScopeToastId);
      this.activeOutOfScopeToastId = null;
    }
  }

  private closeOverlays(): void {
    this.actionsMenuOpen.set(false);
    this.closeContextMenu();
    this.scanModalOpen.set(false);
    this.exportDialogOpen.set(false);
    this.completeDialogOpen.set(false);
    this.reopenDialogOpen.set(false);
    this.reopenReturnFocus.set(null);
  }

  private focusActionsMenuItem(focusLast: boolean): void {
    afterNextRender(
      () => {
        if (!this.actionsMenuOpen()) {
          return;
        }
        const items = getEnabledMenuItems(this.actionsMenuEl()?.nativeElement);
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
