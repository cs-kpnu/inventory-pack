import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
  LucideChevronDown,
  LucideFilter,
  LucideRotateCw,
  LucideSearch,
  LucideUpload,
  LucideX,
} from '@lucide/angular';
import {
  LedgerPrintStatusFilter,
  RegisterAssetsRequest,
  RegisteredAssetDto,
  StatusFilter,
} from '../../models/ledger-entry.model';
import {
  AssetImportResponse,
  AssetImportService,
  ExcelImportProgress,
} from '../../services/asset-import.service';
import { AssetPrintService } from '../../services/asset-print.service';
import { AuthService } from '../../services/auth.service';
import { LedgerEntryService } from '../../services/ledger-entry.service';
import { LedgerExpansionService } from '../../services/ledger-expansion.service';
import { LedgerSelectionService } from '../../services/ledger-selection.service';
import { ToastService } from '../../services/toast.service';
import { AssetPrintDialog } from '../../components/asset-print-dialog/asset-print-dialog';
import { AssetRegistrationDialog } from '../../components/asset-registration-dialog/asset-registration-dialog';
import { CatalogContextMenu } from '../../components/catalog-context-menu/catalog-context-menu';
import { FilterSidebar } from '../../components/filter-sidebar/filter-sidebar';
import { MultiSelect, MultiSelectOption } from '../../components/multi-select/multi-select';
import { TablePagination } from '../../components/table-pagination/table-pagination';
import { TableErrorState, TableSkeleton } from '../../components/table-states/table-states';
import { DesktopOnlyGate } from '../../components/desktop-only-gate/desktop-only-gate';
import { LedgerTable } from '../../components/ledger-table/ledger-table';
import { UploadProgressCard } from '../../components/upload-progress-card/upload-progress-card';
import { mergeSelectedFacetOptions } from '../../utils/facet-options.util';

const STATUS_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'Усі записи' },
  { value: 'unregistered', label: 'Не зареєстровані' },
  { value: 'partial', label: 'Частково' },
  { value: 'registered', label: 'Зареєстровані' },
];

const PRINT_STATUS_OPTIONS: readonly { value: LedgerPrintStatusFilter; label: string }[] = [
  { value: 'all', label: 'Усі' },
  { value: 'unprinted', label: 'Очікують друку' },
  { value: 'partial', label: 'Частково надруковані' },
  { value: 'printed', label: 'Надруковані' },
];

const CONTEXT_MENU_WIDTH = 275;
const CONTEXT_MENU_HEIGHT = 288;
const REJECTED_ROWS_TOAST_DURATION_MS = 12000;

@Component({
  selector: 'app-catalog-page',
  imports: [
    DesktopOnlyGate,
    LedgerTable,
    TablePagination,
    FilterSidebar,
    MultiSelect,
    TableSkeleton,
    TableErrorState,
    CatalogContextMenu,
    UploadProgressCard,
    AssetRegistrationDialog,
    AssetPrintDialog,
    LucideSearch,
    LucideX,
    LucideChevronDown,
    LucideRotateCw,
    LucideFilter,
    LucideUpload,
  ],
  templateUrl: './catalog-page.html',
  host: {
    class: 'flex-1 flex flex-col min-h-0',
    '(document:click)': 'onDocumentClick($event)',
    '(document:keydown.escape)': 'onEscape($event)',
    '(window:resize)': 'onWindowResize()',
  },
})
export class CatalogPage {
  readonly ledgerService = inject(LedgerEntryService);
  readonly selectionService = inject(LedgerSelectionService);
  readonly expansionService = inject(LedgerExpansionService);
  readonly printService = inject(AssetPrintService);
  readonly authService = inject(AuthService);
  private readonly importService = inject(AssetImportService);
  private readonly toastService = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly searchInput =
    viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly toggleSidebarBtn =
    viewChild<ElementRef<HTMLButtonElement>>('toggleSidebarBtn');
  private readonly toolbarActionsBtn =
    viewChild<ElementRef<HTMLButtonElement>>('toolbarActionsBtn');

  readonly statusOptions = STATUS_OPTIONS;
  readonly printStatusOptions = PRINT_STATUS_OPTIONS;
  readonly searchDraft = linkedSignal(() => this.ledgerService.search());
  readonly sidebarOpen = signal<boolean>(
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  readonly toolbarMenuOpen = linkedSignal({
    source: () => this.selectionService.hasSelection() && !this.ledgerService.isCatalogEmpty(),
    computation: () => false,
  });
  readonly contextMenuPos = linkedSignal<
    { reset: boolean; hasActiveContext: boolean },
    { x: number; y: number } | null
  >({
    source: () => ({
      reset: this.ledgerService.isCatalogEmpty() || this.ledgerService.error() !== null,
      hasActiveContext: this.selectionService.hasSelection() || this.loadingSelectedAssets(),
    }),
    computation: (current, previous) => {
      if (current.reset) {
        return null;
      }
      if (previous?.source.hasActiveContext && !current.hasActiveContext) {
        return null;
      }
      return previous?.value ?? null;
    },
  });
  readonly registrationDialogOpen = signal(false);
  readonly printDialogOpen = signal(false);

  // Inline empty-state dropzone upload state
  readonly inlineDragActive = signal(false);
  readonly inlineUploadBusy = signal(false);
  readonly inlineUploadProgress = signal<ExcelImportProgress | null>(null);

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private dragDepth = 0;
  private doneTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingImportResult: AssetImportResponse | null = null;
  private contextMenuReturnFocus: HTMLElement | null = null;
  private wasLgViewport = typeof window !== 'undefined' ? window.innerWidth >= 1024 : true;

  readonly mvoOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(
      this.ledgerService.mvos().map((item) => ({
        value: item.mvo,
        label: item.mvo,
        count: item.ledgerEntryCount,
      })),
      this.ledgerService.selectedMvos(),
      'alpha',
    ),
  );

  readonly subaccountOptions = computed<MultiSelectOption[]>(() =>
    mergeSelectedFacetOptions(
      this.ledgerService.subaccounts().map((item) => ({
        value: item.subaccount,
        label: item.subaccount,
        count: item.ledgerEntryCount,
      })),
      this.ledgerService.selectedSubaccounts(),
      'numeric',
    ),
  );

  readonly selectionSummary = computed(() => {
    const codes = this.selectionService.selectedCodeCount();
    const assets = this.selectionService.selectedAssetCount();
    return [codes ? `${codes} код.` : '', assets ? `${assets} об.` : ''].filter(Boolean).join(' · ');
  });

  readonly loadingSelectedAssets = computed(() => {
    const states = this.expansionService.detailStates();
    for (const entryId of this.selectionService.selectedCodesByEntry().keys()) {
      if (states.get(entryId)?.loading) {
        return true;
      }
    }
    return false;
  });

  readonly unlistedSelectedCodeCount = computed(() => {
    const selection = this.selectionService.selectedCodesByEntry();
    const representedCodeCount = this.selectionService.selectedEntries().reduce((count, entry) => {
      const selectedCodes = selection.get(entry.id);
      return count + entry.codes.filter((code) => selectedCodes?.has(code.id)).length;
    }, 0);
    return Math.max(0, this.selectionService.selectedCodeCount() - representedCodeCount);
  });

  readonly showPagination = computed(
    () =>
      this.ledgerService.hasLoadedOnce() &&
      !this.ledgerService.isCatalogEmpty() &&
      !this.ledgerService.error() &&
      (this.ledgerService.statusCounts().all > 0 || this.ledgerService.hasAnyFilterOrSearch()),
  );

  readonly clampedContextMenu = computed(() => {
    const pos = this.contextMenuPos();
    if (!pos) {
      return null;
    }
    const maxW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const maxH = typeof window !== 'undefined' ? window.innerHeight : 800;
    return {
      left: Math.max(8, Math.min(pos.x, maxW - CONTEXT_MENU_WIDTH)),
      top: Math.max(8, Math.min(pos.y, maxH - CONTEXT_MENU_HEIGHT)),
    };
  });

  constructor() {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.cancelPendingSearch();
      this.closeMenus();
      this.ledgerService.syncQueryParams(params);
      this.searchDraft.set(this.ledgerService.search());
    });

    this.destroyRef.onDestroy(() => {
      this.cancelPendingSearch();
      if (this.doneTimer !== null) {
        clearTimeout(this.doneTimer);
        this.doneTimer = null;
      }
      this.finalizePendingImport();
    });
  }

  statusCountFor(status: StatusFilter): number {
    return this.ledgerService.statusCounts()[status];
  }

  printStatusCountFor(status: LedgerPrintStatusFilter): number {
    return this.ledgerService.printStatusCounts()[status];
  }

  onStatusRadioKeydown(event: KeyboardEvent, index: number): void {
    const count = this.statusOptions.length;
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
    const nextOption = this.statusOptions[nextIndex];
    this.ledgerService.setStatus(nextOption.value);
    this.hostEl.nativeElement
      .querySelector<HTMLButtonElement>(`[data-status-option="${nextOption.value}"]`)
      ?.focus();
  }

  onPrintStatusRadioKeydown(event: KeyboardEvent, index: number): void {
    const count = this.printStatusOptions.length;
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
    const nextOption = this.printStatusOptions[nextIndex];
    this.ledgerService.setPrintStatus(nextOption.value);
    this.hostEl.nativeElement
      .querySelector<HTMLButtonElement>(`[data-print-status-option="${nextOption.value}"]`)
      ?.focus();
  }

  onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.searchDraft.set(value);
    this.cancelPendingSearch();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.ledgerService.setSearch(value);
    }, 300);
  }

  clearSearch(): void {
    this.cancelPendingSearch();
    this.searchDraft.set('');
    this.ledgerService.setSearch('');
  }

  toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  closeSidebar(): void {
    this.sidebarOpen.set(false);
    this.toggleSidebarBtn()?.nativeElement.focus();
  }

  resetFilters(): void {
    this.cancelPendingSearch();
    this.searchDraft.set('');
    this.ledgerService.resetFilters();
  }

  goToFirstPage(): void {
    if (this.ledgerService.page() > 1) {
      this.ledgerService.setPage(1);
    } else {
      this.ledgerService.loadEntries();
    }
  }

  refreshCatalog(): void {
    this.closeMenus();
    this.ledgerService.loadMvos();
    this.ledgerService.loadSubaccounts();
    this.ledgerService.loadEntries();
  }

  onMvosChange(mvos: string[]): void {
    this.ledgerService.setMvos(mvos);
  }

  onSubaccountsChange(subaccounts: string[]): void {
    this.ledgerService.setSubaccounts(subaccounts);
  }

  toggleToolbarMenu(): void {
    this.contextMenuPos.set(null);
    this.contextMenuReturnFocus = null;
    this.toolbarMenuOpen.update((open) => !open);
  }

  openContextMenu(pos: { x: number; y: number }): void {
    this.toolbarMenuOpen.set(false);
    if (this.contextMenuPos() === null) {
      this.contextMenuReturnFocus =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    this.contextMenuPos.set(pos);
  }

  closeMenus(): void {
    this.toolbarMenuOpen.set(false);
    this.contextMenuPos.set(null);
    this.contextMenuReturnFocus = null;
  }

  onWindowResize(): void {
    const isLg = typeof window !== 'undefined' ? window.innerWidth >= 1024 : true;
    if (this.wasLgViewport && !isLg && this.sidebarOpen()) {
      this.sidebarOpen.set(false);
    }
    this.wasLgViewport = isLg;
    if (this.toolbarMenuOpen() || this.contextMenuPos() !== null) {
      this.closeMenus();
    }
  }

  onToolbarMenuFocusOut(event: FocusEvent, root: HTMLElement): void {
    if (!this.toolbarMenuOpen()) {
      return;
    }
    if (event.relatedTarget instanceof Node && !root.contains(event.relatedTarget)) {
      this.toolbarMenuOpen.set(false);
    }
  }

  onFloatingContextMenuFocusOut(event: FocusEvent, floatingEl: HTMLElement): void {
    if (this.contextMenuPos() === null) {
      return;
    }
    if (event.relatedTarget instanceof Node && !floatingEl.contains(event.relatedTarget)) {
      this.contextMenuPos.set(null);
      this.contextMenuReturnFocus = null;
    }
  }

  private registrationCompletedInDialog = false;

  openRegistrationDialog(): void {
    this.closeMenus();
    this.registrationCompletedInDialog = false;
    this.registrationDialogOpen.set(true);
  }

  closeRegistrationDialog(): void {
    const completed = this.registrationCompletedInDialog;
    this.registrationCompletedInDialog = false;
    this.registrationDialogOpen.set(false);
    this.toolbarActionsBtn()?.nativeElement.focus();
    if (completed && this.authService.isAuthenticated()) {
      this.toastService.showSuccess({ title: 'Реєстрацію завершено' });
    }
  }

  handleRegistrationSuccess(data: {
    requests: RegisterAssetsRequest[];
    results: RegisteredAssetDto[][];
    completed?: boolean;
  }): void {
    if (data.completed !== false) {
      this.registrationCompletedInDialog = true;
    }
    for (const assetList of data.results) {
      this.selectionService.selectedAssetIds.update((set) => {
        const next = new Set(set);
        for (const asset of assetList) {
          next.add(asset.id);
        }
        return next;
      });
    }

    const entryIds = new Set<string>();
    for (const req of data.requests) {
      entryIds.add(req.ledgerEntryId);
      this.expansionService.expandRow(req.ledgerEntryId);
      this.expansionService.expandCode(req.ledgerEntryId, req.codeGroupId);
    }
    for (const entryId of entryIds) {
      this.expansionService.refreshDetail(entryId);
    }

    if (this.ledgerService.status() !== 'all' || this.ledgerService.printStatus() !== 'all') {
      this.ledgerService.loadMvos();
      this.ledgerService.loadSubaccounts();
    }

    this.ledgerService.loadEntries(true);
  }

  handlePrintConfirmed(): void {
    if (this.ledgerService.printStatus() !== 'all') {
      this.ledgerService.loadMvos();
      this.ledgerService.loadSubaccounts();
    }
    this.ledgerService.loadEntries(true);
  }

  openPrintDialog(): void {
    this.closeMenus();
    this.printService.error.set(null);
    this.printService.message.set(null);
    this.printDialogOpen.set(true);
  }

  closePrintDialog(): void {
    this.printDialogOpen.set(false);
    this.toolbarActionsBtn()?.nativeElement.focus();
  }

  async updatePrintMarks(printed: boolean): Promise<void> {
    this.closeMenus();
    const ok = await this.printService.setPrintConfirmation(
      Array.from(this.selectionService.selectedAssetIds()),
      printed,
    );
    if (ok) {
      this.handlePrintConfirmed();
      this.toastService.showSuccess({
        title: printed ? 'Позначено надрукованими' : 'Позначку друку знято',
        detail: this.printService.message() ?? undefined,
      });
    } else {
      const error = this.printService.error();
      if (error) {
        this.toastService.showError({ title: 'Помилка оновлення позначок', detail: error });
      }
    }
  }

  clearSelection(): void {
    const active =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const wasInSelectionUi = Boolean(
      active?.closest('[data-toolbar-selection-controls], [data-floating-context-menu]'),
    );
    const returnFocus = this.contextMenuReturnFocus;
    this.closeMenus();
    this.selectionService.clearSelection();
    if (wasInSelectionUi) {
      if (
        returnFocus?.isConnected &&
        !returnFocus.closest('[data-toolbar-selection-controls]')
      ) {
        returnFocus.focus();
      } else {
        this.searchInput()?.nativeElement.focus();
      }
    }
  }

  // Inline empty-state dropzone handlers
  onInlineDragEnter(event: DragEvent): void {
    event.preventDefault();
    if (this.inlineUploadBusy()) {
      return;
    }
    this.dragDepth++;
    this.inlineDragActive.set(true);
  }

  onInlineDragOver(event: DragEvent): void {
    event.preventDefault();
  }

  onInlineDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) {
      this.inlineDragActive.set(false);
    }
  }

  onInlineDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth = 0;
    this.inlineDragActive.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      this.handleInlineFile(file);
    }
  }

  onInlineFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      this.handleInlineFile(file);
    }
  }

  handleInlineFile(file: File): void {
    if (this.inlineUploadBusy()) {
      return;
    }

    const normalizedName = file.name.trim().toLowerCase();
    if (!normalizedName.endsWith('.xlsx')) {
      this.toastService.showError({
        title: 'Непідтримуваний формат файлу',
        detail: `Обрано «${file.name}». Потрібен файл Excel у форматі .xlsx.`,
      });
      return;
    }

    if (file.size === 0) {
      this.toastService.showError({
        title: 'Файл порожній',
        detail: `Обрано порожній файл «${file.name}». Оберіть непорожній файл .xlsx.`,
      });
      return;
    }

    this.importService.closeUploadModal();
    this.inlineUploadBusy.set(true);
    if (this.doneTimer !== null) {
      clearTimeout(this.doneTimer);
      this.doneTimer = null;
    }

    this.importService
      .importExcelWithProgress(file)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (event) => {
          this.inlineUploadProgress.set(event);
          if (event.stage === 'done' && event.response) {
            this.pendingImportResult = event.response;
            this.doneTimer = setTimeout(() => {
              this.doneTimer = null;
              this.inlineUploadBusy.set(false);
              this.inlineUploadProgress.set(null);
              this.finalizePendingImport();
            }, 350);
          }
        },
        error: (error: unknown) => {
          this.inlineUploadBusy.set(false);
          this.inlineUploadProgress.set(null);
          if (error instanceof HttpErrorResponse && error.status === 401) {
            return;
          }
          this.toastService.showError({
            title: 'Помилка імпорту Excel',
            detail: this.importService.getImportErrorMessage(error),
          });
        },
      });
  }

  onDocumentClick(event: MouseEvent): void {
    if (!this.toolbarMenuOpen() && this.contextMenuPos() === null) {
      return;
    }
    const targetEl =
      event.target instanceof Element
        ? event.target
        : event.target instanceof Node
          ? event.target.parentElement
          : null;

    if (this.toolbarMenuOpen() && !targetEl?.closest('[data-toolbar-menu-root]')) {
      this.toolbarMenuOpen.set(false);
    }
    if (this.contextMenuPos() !== null && !targetEl?.closest('[data-floating-context-menu]')) {
      this.contextMenuPos.set(null);
      this.contextMenuReturnFocus = null;
    }
  }

  onEscape(event: Event): void {
    if (
      this.registrationDialogOpen() ||
      this.printDialogOpen() ||
      (typeof document !== 'undefined' &&
        document.querySelector('[role="dialog"], [role="alertdialog"]') !== null)
    ) {
      return;
    }
    if (this.toolbarMenuOpen()) {
      event.stopImmediatePropagation();
      this.toolbarMenuOpen.set(false);
      this.toolbarActionsBtn()?.nativeElement.focus();
      return;
    }
    if (this.contextMenuPos() !== null) {
      event.stopImmediatePropagation();
      this.contextMenuPos.set(null);
      const returnFocus = this.contextMenuReturnFocus;
      this.contextMenuReturnFocus = null;
      if (returnFocus?.isConnected) {
        returnFocus.focus();
      }
      return;
    }
    if (this.sidebarOpen() && typeof window !== 'undefined' && window.innerWidth < 1024) {
      event.stopImmediatePropagation();
      this.closeSidebar();
    }
  }

  private finalizePendingImport(): void {
    const result = this.pendingImportResult;
    if (!result) {
      return;
    }
    this.pendingImportResult = null;
    if (!this.authService.isAdmin()) {
      return;
    }
    this.ledgerService.resetAfterImport();

    const hasRejected = result.rejectedRows > 0;
    const detail = `Імпортовано рядків: ${result.importedLedgerEntries}. Відхилено: ${result.rejectedRows}.`;
    this.toastService.showSuccess({
      title: 'Імпорт Excel завершено',
      detail,
      actionLabel: hasRejected ? 'Переглянути відхилені →' : undefined,
      actionRoute: hasRejected ? '/rejected' : undefined,
      durationMs: hasRejected ? REJECTED_ROWS_TOAST_DURATION_MS : undefined,
    });
  }

  private cancelPendingSearch(): void {
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }
}
