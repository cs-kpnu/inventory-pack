import { DatePipe } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  Injector,
  output,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import {
  LucideCheck,
  LucideEllipsis,
  LucideFileText,
  LucidePrinter,
  LucideRotateCcw,
  LucideRotateCw,
  LucideSearch,
  LucideSlidersHorizontal,
  LucideX,
} from '@lucide/angular';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { PrintableLabelItem } from '../../models/printable-label.model';
import { AssetPrintService } from '../../services/asset-print.service';
import { ToastService } from '../../services/toast.service';
import { getEnabledMenuItems, handleMenuNavKeydown } from '../../utils/menu-nav.util';

const DEFAULT_LABEL_WIDTH_MM = 58;
const DEFAULT_LABEL_HEIGHT_MM = 30;
const DEFAULT_SCALE_CONTENT = true;
const CONTENT_SCALE_BASE_WIDTH_MM = 72;
const CONTENT_SCALE_BASE_HEIGHT_MM = 40;
const LABEL_SETTINGS_STORAGE_KEY = 'inventorypack.print.labelSettings';
const MAX_TWO_COLUMN_WIDTH_MM = 80;
const ROW_MENU_WIDTH = 264;
const ROW_MENU_HEIGHT = 148;

interface SavedLabelSettings {
  widthMm: number;
  heightMm: number;
  scaleContent: boolean;
}

function normalizeLabelDimension(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > 300) {
    return null;
  }
  return Math.round(value * 2) / 2;
}

function loadSavedLabelSettings(): SavedLabelSettings {
  const defaults: SavedLabelSettings = {
    widthMm: DEFAULT_LABEL_WIDTH_MM,
    heightMm: DEFAULT_LABEL_HEIGHT_MM,
    scaleContent: DEFAULT_SCALE_CONTENT,
  };
  if (typeof window === 'undefined') {
    return defaults;
  }
  try {
    const raw = window.localStorage?.getItem(LABEL_SETTINGS_STORAGE_KEY);
    if (!raw) {
      return defaults;
    }
    const parsed = JSON.parse(raw) as Partial<SavedLabelSettings> | null;
    if (!parsed || typeof parsed !== 'object') {
      return defaults;
    }
    return {
      widthMm: normalizeLabelDimension(parsed.widthMm) ?? DEFAULT_LABEL_WIDTH_MM,
      heightMm: normalizeLabelDimension(parsed.heightMm) ?? DEFAULT_LABEL_HEIGHT_MM,
      scaleContent:
        typeof parsed.scaleContent === 'boolean' ? parsed.scaleContent : DEFAULT_SCALE_CONTENT,
    };
  } catch {
    return defaults;
  }
}

interface IndexedConfirmationLabel {
  item: PrintableLabelItem;
  index: number;
  number: number;
}

interface RowMenuState {
  assetId: string;
  number: number;
  x: number;
  y: number;
}

interface PostConfirmSummary {
  confirmedCount: number;
  remainingLabels: PrintableLabelItem[];
}

type ConfirmationMode = 'all' | 'partial' | 'postConfirm' | null;

@Component({
  selector: 'app-asset-print-dialog',
  imports: [
    BackdropDismissDirective,
    DatePipe,
    LucideCheck,
    LucideEllipsis,
    LucideFileText,
    LucidePrinter,
    LucideRotateCcw,
    LucideRotateCw,
    LucideSearch,
    LucideSlidersHorizontal,
    LucideX,
  ],
  templateUrl: './asset-print-dialog.html',
  styleUrl: './asset-print-dialog.css',
})
export class AssetPrintDialog {
  readonly dismiss = output<void>();
  readonly confirmed = output<number>();

  readonly printService = inject(AssetPrintService);

  private readonly toastService = inject(ToastService);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialogEl = viewChild<ElementRef<HTMLElement>>('dialogEl');
  private readonly rowMenuEl = viewChild<ElementRef<HTMLElement>>('rowMenuEl');

  private readonly labelsResource = resource({
    params: () =>
      this.printService.selectionReady() ? this.printService.selectedLabels() : undefined,
    loader: ({ params }) => this.printService.generateAllQrs(params),
  });

  readonly loading = computed(
    () => !this.printService.selectionReady() || this.labelsResource.isLoading(),
  );
  readonly preparationError = computed(
    () => this.printService.selectionError() || !!this.labelsResource.error(),
  );
  readonly preparedLabels = computed(() =>
    this.labelsResource.hasValue() ? this.labelsResource.value() : [],
  );

  private readonly remainingLabelIds = signal<Set<string> | null>(null);
  readonly activeLabels = computed(() => {
    const subset = this.remainingLabelIds();
    const all = this.preparedLabels();
    return subset ? all.filter((label) => subset.has(label.assetId)) : all;
  });

  readonly lastPrintLabels = signal<PrintableLabelItem[] | null>(null);
  readonly outputLabels = computed(() => this.lastPrintLabels() ?? this.activeLabels());
  readonly checklistCreatedAt = new Date();
  readonly confirmation = signal<ConfirmationMode>(null);
  readonly confirmationIds = signal<Set<string>>(new Set());
  readonly postConfirmSummary = signal<PostConfirmSummary | null>(null);
  readonly sidebarOpen = signal(false);

  // BUG-10: Search, quick range input, and row context menu state for partial confirmation
  readonly confirmationSearch = signal('');
  readonly printedThroughInput = signal('');
  readonly rowMenuState = signal<RowMenuState | null>(null);

  readonly indexedOutputLabels = computed<IndexedConfirmationLabel[]>(() =>
    this.outputLabels().map((item, index) => ({
      item,
      index,
      number: index + 1,
    })),
  );

  readonly isSearchingConfirmation = computed(() => this.confirmationSearch().trim().length > 0);

  readonly filteredConfirmationItems = computed<IndexedConfirmationLabel[]>(() => {
    const items = this.indexedOutputLabels();
    const rawTerm = this.confirmationSearch().trim().toLowerCase();
    if (!rawTerm) {
      return items;
    }
    const numberTerm = rawTerm.startsWith('#') ? rawTerm.slice(1) : rawTerm;
    return items.filter(
      ({ item, number }) =>
        String(number).includes(numberTerm) ||
        `#${number}`.includes(rawTerm) ||
        item.code.toLowerCase().includes(rawTerm) ||
        item.name.toLowerCase().includes(rawTerm) ||
        item.payload.toLowerCase().includes(rawTerm),
    );
  });

  readonly unconfirmedCount = computed(() =>
    Math.max(0, this.outputLabels().length - this.confirmationIds().size),
  );

  readonly canApplyRange = computed(() => {
    if (this.printService.saving()) {
      return false;
    }
    const parsed = this.parsePrintedThroughValue();
    return parsed !== null && parsed >= 0 && parsed <= this.outputLabels().length;
  });

  readonly allTargetSelected = computed(() => {
    const target = this.isSearchingConfirmation()
      ? this.filteredConfirmationItems()
      : this.indexedOutputLabels();
    if (target.length === 0) {
      return false;
    }
    const ids = this.confirmationIds();
    return target.every((entry) => ids.has(entry.item.assetId));
  });

  readonly noTargetSelected = computed(() => {
    const target = this.isSearchingConfirmation()
      ? this.filteredConfirmationItems()
      : this.indexedOutputLabels();
    if (target.length === 0) {
      return true;
    }
    const ids = this.confirmationIds();
    return target.every((entry) => !ids.has(entry.item.assetId));
  });

  readonly someTargetSelected = computed(
    () => !this.allTargetSelected() && !this.noTargetSelected(),
  );

  readonly clampedRowMenu = computed(() => {
    const state = this.rowMenuState();
    if (!state) {
      return null;
    }
    const maxW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const maxH = typeof window !== 'undefined' ? window.innerHeight : 800;
    return {
      ...state,
      left: Math.max(8, Math.min(state.x, maxW - ROW_MENU_WIDTH - 8)),
      top: Math.max(8, Math.min(state.y, maxH - ROW_MENU_HEIGHT - 8)),
    };
  });

  private readonly activePrint = signal<'labels' | 'checklist' | null>(null);
  readonly busy = computed(() => this.activePrint() !== null || this.printService.saving());
  readonly canPrint = computed(
    () =>
      !this.loading() && !this.preparationError() && !this.busy() && this.activeLabels().length > 0,
  );

  private readonly initialSettings = loadSavedLabelSettings();
  readonly labelWidthMm = signal(this.initialSettings.widthMm);
  readonly labelHeightMm = signal(this.initialSettings.heightMm);
  readonly scaleContent = signal(this.initialSettings.scaleContent);
  readonly useTwoColumnGrid = computed(
    () =>
      !this.sidebarOpen() &&
      this.activeLabels().length > 1 &&
      this.labelWidthMm() <= MAX_TWO_COLUMN_WIDTH_MM,
  );
  readonly contentScale = computed(() =>
    this.scaleContent()
      ? Math.min(
          this.labelWidthMm() / CONTENT_SCALE_BASE_WIDTH_MM,
          this.labelHeightMm() / CONTENT_SCALE_BASE_HEIGHT_MM,
        )
      : 1,
  );

  private readonly pageSizeStyle = document.createElement('style');
  private previousTitle: string | null = null;
  private previousFocus: HTMLElement | null = null;
  private rowMenuReturnFocus: HTMLElement | null = null;
  private lastClickedAssetId: string | null = null;
  private activePrintRunId = 0;
  private printInvoked = false;

  constructor() {
    this.previousFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    this.printService.ensureSelectedDetailsLoaded();

    afterNextRender(() => {
      this.dialogEl()?.nativeElement.focus();
    });

    this.destroyRef.onDestroy(() => {
      this.clearPrintLayout();
      this.restoreFocus();
    });
  }

  toggleSidebar(): void {
    if (this.busy()) return;
    this.sidebarOpen.update((open) => !open);
  }

  retryPreparation(): void {
    this.printService.ensureSelectedDetailsLoaded();
    this.labelsResource.reload();
  }

  onConfirmationRowMouseDown(event: MouseEvent): void {
    if (
      event.shiftKey &&
      !(event.target instanceof Element && event.target.closest('input, button'))
    ) {
      event.preventDefault();
    }
  }

  onConfirmationRowClick(assetId: string, event: MouseEvent): void {
    if (this.printService.saving()) {
      return;
    }
    const target = event.target;
    if (target instanceof Element && target.closest('[data-confirm-row-menu-trigger]')) {
      return;
    }
    if (target instanceof HTMLInputElement) {
      this.toggleConfirmationItem(assetId, target.checked, event.shiftKey);
      return;
    }
    if (!event.shiftKey) {
      const selectedText =
        typeof window !== 'undefined' ? window.getSelection()?.toString().trim() ?? '' : '';
      if (selectedText.length > 0) {
        return;
      }
    }
    const nextChecked = !this.confirmationIds().has(assetId);
    this.toggleConfirmationItem(assetId, nextChecked, event.shiftKey);
  }

  toggleAllTargets(): void {
    if (this.allTargetSelected()) {
      this.clearAllTargets();
      return;
    }
    this.selectAllTargets();
  }

  private toggleConfirmationItem(assetId: string, checked: boolean, isShiftClick: boolean): void {
    if (isShiftClick && this.lastClickedAssetId !== null) {
      const visible = this.filteredConfirmationItems();
      const anchorIdx = visible.findIndex((entry) => entry.item.assetId === this.lastClickedAssetId);
      const targetIdx = visible.findIndex((entry) => entry.item.assetId === assetId);
      if (anchorIdx !== -1 && targetIdx !== -1) {
        const start = Math.min(anchorIdx, targetIdx);
        const end = Math.max(anchorIdx, targetIdx);
        this.confirmationIds.update((ids) => {
          const next = new Set(ids);
          for (let i = start; i <= end; i++) {
            const id = visible[i].item.assetId;
            if (checked) {
              next.add(id);
            } else {
              next.delete(id);
            }
          }
          return next;
        });
        this.lastClickedAssetId = assetId;
        return;
      }
    }

    this.confirmationIds.update((ids) => {
      const next = new Set(ids);
      if (checked) {
        next.add(assetId);
      } else {
        next.delete(assetId);
      }
      return next;
    });
    this.lastClickedAssetId = assetId;
  }

  onConfirmationSearchInput(event: Event): void {
    this.closeRowMenu();
    this.confirmationSearch.set((event.target as HTMLInputElement).value);
  }

  clearConfirmationSearch(): void {
    this.closeRowMenu();
    this.confirmationSearch.set('');
  }

  onPrintedThroughInput(event: Event): void {
    this.printedThroughInput.set((event.target as HTMLInputElement).value);
  }

  applyPrintedThroughRange(): void {
    if (!this.canApplyRange()) {
      return;
    }
    const count = this.parsePrintedThroughValue();
    if (count === null) {
      return;
    }
    this.selectOnlyThrough(count);
  }

  selectAllTargets(): void {
    if (this.printService.saving()) {
      return;
    }
    this.closeRowMenu();
    const target = this.isSearchingConfirmation()
      ? this.filteredConfirmationItems()
      : this.indexedOutputLabels();
    this.confirmationIds.update((ids) => {
      const next = new Set(ids);
      for (const entry of target) {
        next.add(entry.item.assetId);
      }
      return next;
    });
  }

  clearAllTargets(): void {
    if (this.printService.saving()) {
      return;
    }
    this.closeRowMenu();
    if (!this.isSearchingConfirmation()) {
      this.confirmationIds.set(new Set());
      return;
    }
    const visible = this.filteredConfirmationItems();
    this.confirmationIds.update((ids) => {
      const next = new Set(ids);
      for (const entry of visible) {
        next.delete(entry.item.assetId);
      }
      return next;
    });
  }

  selectOnlyThrough(throughNumber: number): void {
    if (this.printService.saving()) {
      return;
    }
    const items = this.outputLabels();
    const clamped = Math.max(0, Math.min(throughNumber, items.length));
    const next = new Set<string>();
    for (let i = 0; i < clamped; i++) {
      next.add(items[i].assetId);
    }
    this.confirmationIds.set(next);
    this.lastClickedAssetId = null;
    this.closeRowMenu(true);
  }

  setRangeSelection(fromNumber: number, toNumber: number, checked: boolean): void {
    if (this.printService.saving()) {
      return;
    }
    const items = this.outputLabels();
    if (items.length === 0) {
      return;
    }
    const startIdx = Math.max(0, fromNumber - 1);
    const endIdx = Math.min(items.length - 1, toNumber - 1);
    if (startIdx > endIdx) {
      this.closeRowMenu(true);
      return;
    }
    this.confirmationIds.update((ids) => {
      const next = new Set(ids);
      for (let i = startIdx; i <= endIdx; i++) {
        if (checked) {
          next.add(items[i].assetId);
        } else {
          next.delete(items[i].assetId);
        }
      }
      return next;
    });
    this.lastClickedAssetId = null;
    this.closeRowMenu(true);
  }

  openRowContextMenu(event: MouseEvent, entry: IndexedConfirmationLabel): void {
    if (this.printService.saving()) {
      return;
    }
    const selectedText =
      typeof window !== 'undefined' ? window.getSelection()?.toString().trim() ?? '' : '';
    if (selectedText.length > 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const rowEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (active && !active.closest('[data-confirm-row-menu]')) {
      this.rowMenuReturnFocus = active;
    } else if (!this.rowMenuReturnFocus?.isConnected) {
      this.rowMenuReturnFocus = rowEl;
    }

    let x = event.clientX;
    let y = event.clientY;
    if (x === 0 && y === 0 && rowEl) {
      const rect = rowEl.getBoundingClientRect();
      x = rect.left + 24;
      y = rect.bottom;
    }
    this.setRowMenuState({ assetId: entry.item.assetId, number: entry.number, x, y });
  }

  openRowMenuFromButton(event: MouseEvent, entry: IndexedConfirmationLabel): void {
    if (this.printService.saving()) {
      return;
    }
    event.stopPropagation();
    const current = this.rowMenuState();
    if (current?.assetId === entry.item.assetId) {
      this.closeRowMenu(true);
      return;
    }
    const button = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.rowMenuReturnFocus = button;
    const rect = button?.getBoundingClientRect();
    this.setRowMenuState({
      assetId: entry.item.assetId,
      number: entry.number,
      x: rect ? rect.right - ROW_MENU_WIDTH : event.clientX,
      y: rect ? rect.bottom + 4 : event.clientY,
    });
  }

  closeRowMenu(restoreFocus = false): void {
    const hadMenu = this.rowMenuState() !== null;
    this.rowMenuState.set(null);
    const returnEl = this.rowMenuReturnFocus;
    this.rowMenuReturnFocus = null;
    if (hadMenu && restoreFocus && returnEl?.isConnected) {
      returnEl.focus();
    }
  }

  onRowMenuKeydown(event: KeyboardEvent): void {
    if (handleMenuNavKeydown(event, this.rowMenuEl()?.nativeElement)) {
      return;
    }
    if (event.key === 'Tab') {
      this.closeRowMenu();
    }
  }

  onRowMenuFocusOut(event: FocusEvent, menuEl: HTMLElement): void {
    const state = this.rowMenuState();
    if (!state) {
      return;
    }
    const related = event.relatedTarget;
    if (related instanceof Node && menuEl.contains(related)) {
      return;
    }
    if (
      related instanceof Element &&
      related.closest('[data-confirm-row-menu-trigger]')?.getAttribute('data-confirm-row-menu-trigger') ===
        state.assetId
    ) {
      return;
    }
    if (related instanceof Node) {
      this.closeRowMenu();
    }
  }

  async confirmPrinted(): Promise<void> {
    this.closeRowMenu();
    const idsToConfirm = Array.from(this.confirmationIds());
    const ok = await this.printService.setPrintConfirmation(idsToConfirm, true);
    if (ok) {
      const confirmedSet = new Set(idsToConfirm);
      const remainingLabels = this.outputLabels().filter(
        (label) => !confirmedSet.has(label.assetId),
      );
      this.toastService.showSuccess({
        title: 'Позначку друку збережено',
        detail: this.printService.message() ?? undefined,
      });
      this.printService.message.set(null);
      if (this.destroyRef.destroyed) {
        return;
      }
      this.confirmed.emit(idsToConfirm.length);

      if (remainingLabels.length === 0) {
        this.confirmation.set(null);
        this.postConfirmSummary.set(null);
        this.resetConfirmationState();
        this.requestDismiss();
        return;
      }

      this.postConfirmSummary.set({
        confirmedCount: idsToConfirm.length,
        remainingLabels,
      });
      this.resetConfirmationState();
      this.confirmation.set('postConfirm');
      this.focusDialog();
      return;
    }

    const error = this.printService.error();
    if (error) {
      this.toastService.showError({
        title: 'Не вдалося зберегти позначки',
        detail: error,
      });
      this.printService.error.set(null);
    }
  }

  keepRemainingForReprint(): void {
    const summary = this.postConfirmSummary();
    if (!summary || summary.remainingLabels.length === 0) {
      this.requestDismiss();
      return;
    }
    this.remainingLabelIds.set(new Set(summary.remainingLabels.map((label) => label.assetId)));
    this.lastPrintLabels.set(null);
    this.postConfirmSummary.set(null);
    this.confirmation.set(null);
    this.resetConfirmationState();
    this.focusDialog();
  }

  openPartialConfirmation(): void {
    if (this.printService.saving()) return;
    this.resetConfirmationState();
    this.confirmation.set('partial');
    this.focusDialog();
  }

  closeConfirmation(): void {
    if (this.printService.saving()) return;
    this.closeRowMenu();
    this.resetConfirmationState();
    this.postConfirmSummary.set(null);
    this.confirmation.set(null);
    this.printService.error.set(null);
    this.focusDialog();
  }

  toggleContentScaling(event: Event): void {
    if (this.busy()) return;
    this.scaleContent.set((event.target as HTMLInputElement).checked);
    this.persistLabelSettings();
  }

  setLabelWidth(event: Event): void {
    if (this.busy()) return;
    const value = this.readDimension(event);
    if (value !== null) {
      this.labelWidthMm.set(value);
      this.persistLabelSettings();
    }
  }

  setLabelHeight(event: Event): void {
    if (this.busy()) return;
    const value = this.readDimension(event);
    if (value !== null) {
      this.labelHeightMm.set(value);
      this.persistLabelSettings();
    }
  }

  restoreLabelWidth(event: Event): void {
    this.restoreDimensionInput(event, this.labelWidthMm());
  }

  restoreLabelHeight(event: Event): void {
    this.restoreDimensionInput(event, this.labelHeightMm());
  }

  resetLabelDimensions(): void {
    if (this.busy()) return;
    this.labelWidthMm.set(DEFAULT_LABEL_WIDTH_MM);
    this.labelHeightMm.set(DEFAULT_LABEL_HEIGHT_MM);
    this.scaleContent.set(DEFAULT_SCALE_CONTENT);
    this.persistLabelSettings();
  }

  private persistLabelSettings(): void {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      const payload: SavedLabelSettings = {
        widthMm: this.labelWidthMm(),
        heightMm: this.labelHeightMm(),
        scaleContent: this.scaleContent(),
      };
      window.localStorage?.setItem(LABEL_SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or restricted-context failures
    }
  }

  async print(kind: 'labels' | 'checklist' = 'labels'): Promise<void> {
    if (!this.canPrint()) return;
    this.lastPrintLabels.set(this.activeLabels().map((label) => ({ ...label })));
    this.printService.error.set(null);
    this.printService.message.set(null);

    const runId = ++this.activePrintRunId;
    this.printInvoked = false;
    this.activePrint.set(kind);
    const width = this.labelWidthMm();
    const height = this.labelHeightMm();

    document.documentElement.style.setProperty('--thermal-label-width', `${width}mm`);
    document.documentElement.style.setProperty('--thermal-label-height', `${height}mm`);
    document.documentElement.setAttribute('data-print-kind', kind);

    this.pageSizeStyle.textContent =
      kind === 'labels'
        ? `@page { size: ${width}mm ${height}mm; margin: 0; }`
        : '@page { size: A4 portrait; margin: 8mm; @bottom-right { content: counter(page) " / " counter(pages); font-size: 8pt; } }';
    document.head.append(this.pageSizeStyle);
    this.previousTitle = document.title;
    if (kind === 'checklist') {
      document.title = `Перелік для наклеювання етикеток ${this.checklistCreatedAt.toLocaleDateString('uk-UA')}`;
    }

    try {
      // Render the frozen selection and wait for fonts and QR images before opening print preview.
      this.changeDetector.detectChanges();
      if (document.fonts?.ready) {
        await document.fonts.ready;
      }
      if (
        this.destroyRef.destroyed ||
        this.activePrintRunId !== runId ||
        this.activePrint() !== kind
      ) {
        return;
      }

      if (kind === 'labels') {
        const images = this.element.nativeElement.querySelectorAll<HTMLImageElement>(
          '#thermal-print-output img',
        );
        await Promise.all(
          Array.from(images, (image) =>
            typeof image.decode === 'function' ? image.decode() : Promise.resolve(),
          ),
        );
      }
      if (
        this.destroyRef.destroyed ||
        this.activePrintRunId !== runId ||
        this.activePrint() !== kind
      ) {
        return;
      }

      this.printInvoked = true;
      window.print();
    } catch {
      if (
        this.destroyRef.destroyed ||
        this.activePrintRunId !== runId ||
        this.activePrint() !== kind
      ) {
        return;
      }
      this.clearPrintLayout();
      this.toastService.showError({
        title: 'Не вдалося відкрити друк. Спробуйте ще раз.',
      });
    }
  }

  @HostListener('window:afterprint')
  afterPrint(): void {
    const kind = this.activePrint();
    if (!kind) return;
    const wasPrintInvoked = this.printInvoked;
    this.clearPrintLayout();
    if (wasPrintInvoked && kind === 'labels' && !this.destroyRef.destroyed) {
      this.confirmationIds.set(new Set(this.outputLabels().map((label) => label.assetId)));
      this.postConfirmSummary.set(null);
      this.resetConfirmationState();
      this.confirmation.set('all');
      this.focusDialog();
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.rowMenuState()) {
      return;
    }
    const target =
      event.target instanceof Element
        ? event.target
        : event.target instanceof Node
          ? event.target.parentElement
          : null;
    if (
      !target?.closest('[data-confirm-row-menu]') &&
      !target?.closest('[data-confirm-row-menu-trigger]')
    ) {
      this.closeRowMenu();
    }
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    if (this.rowMenuState()) {
      this.closeRowMenu();
    }
  }

  onDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') {
      event.stopPropagation();
    }
    if (event.key !== 'Tab') {
      return;
    }

    const dialog = this.dialogEl()?.nativeElement;
    if (!dialog) {
      return;
    }

    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>('button, input, [tabindex="0"]'),
    )
      .filter(
        (el) => !(el as HTMLButtonElement | HTMLInputElement).disabled && el.tabIndex >= 0,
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
    } else if (!active || active === last || active === dialog || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    event.stopImmediatePropagation();
    if (this.busy()) return;
    if (this.rowMenuState()) {
      this.closeRowMenu(true);
      return;
    }
    if (this.confirmation() === 'postConfirm') {
      this.requestDismiss();
      return;
    }
    if (this.confirmation()) {
      this.closeConfirmation();
      return;
    }
    this.requestDismiss();
  }

  requestDismiss(): void {
    if (this.busy()) return;
    this.closeRowMenu();
    this.restoreFocus();
    this.dismiss.emit();
  }

  private setRowMenuState(state: RowMenuState): void {
    this.rowMenuState.set(state);
    if (this.destroyRef.destroyed) {
      return;
    }
    afterNextRender(
      () => {
        const menu = this.rowMenuEl()?.nativeElement;
        if (!menu || !menu.isConnected) {
          return;
        }
        const items = getEnabledMenuItems(menu);
        (items[0] ?? menu).focus();
      },
      { injector: this.injector },
    );
  }

  private resetConfirmationState(): void {
    this.confirmationSearch.set('');
    this.printedThroughInput.set('');
    this.lastClickedAssetId = null;
    this.closeRowMenu();
  }

  private parsePrintedThroughValue(): number | null {
    const raw = this.printedThroughInput().trim();
    if (!/^\d+$/.test(raw)) {
      return null;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }

  private focusDialog(): void {
    if (this.destroyRef.destroyed) return;
    afterNextRender(
      () => {
        this.dialogEl()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  private restoreFocus(): void {
    const target = this.previousFocus;
    this.previousFocus = null;
    if (target && target.isConnected) {
      target.focus();
    }
  }

  private clearPrintLayout(): void {
    const hadActivePrint = this.activePrint() !== null;
    this.activePrint.set(null);
    this.printInvoked = false;
    this.pageSizeStyle.remove();
    if (hadActivePrint) {
      document.documentElement.removeAttribute('data-print-kind');
      document.documentElement.style.removeProperty('--thermal-label-width');
      document.documentElement.style.removeProperty('--thermal-label-height');
    }
    if (this.previousTitle !== null) {
      document.title = this.previousTitle;
      this.previousTitle = null;
    }
  }

  private readDimension(event: Event): number | null {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    if (!Number.isFinite(value) || value < 1 || value > 300) return null;
    return Math.round(value * 2) / 2;
  }

  private restoreDimensionInput(event: Event, value: number): void {
    const input = event.target as HTMLInputElement;
    input.value = String(value);
  }
}
