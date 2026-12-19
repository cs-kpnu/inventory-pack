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
  LucideFileText,
  LucidePrinter,
  LucideRotateCcw,
  LucideRotateCw,
  LucideSlidersHorizontal,
  LucideX,
} from '@lucide/angular';
import { PrintableLabelItem } from '../../models/printable-label.model';
import { AssetPrintService } from '../../services/asset-print.service';

export interface LabelSizePreset {
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

const DEFAULT_LABEL_WIDTH_MM = 72;
const DEFAULT_LABEL_HEIGHT_MM = 40;
const MAX_TWO_COLUMN_WIDTH_MM = 80;

const LABEL_PRESETS: readonly LabelSizePreset[] = [
  { label: '72×40', width: 72, height: 40 },
  { label: '58×40', width: 58, height: 40 },
  { label: '50×30', width: 50, height: 30 },
];

@Component({
  selector: 'app-asset-print-dialog',
  imports: [
    DatePipe,
    LucideCheck,
    LucideFileText,
    LucidePrinter,
    LucideRotateCcw,
    LucideRotateCw,
    LucideSlidersHorizontal,
    LucideX,
  ],
  templateUrl: './asset-print-dialog.html',
  styleUrl: './asset-print-dialog.css',
})
export class AssetPrintDialog {
  readonly dismiss = output<void>();

  readonly printService = inject(AssetPrintService);
  readonly presets = LABEL_PRESETS;

  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialogEl = viewChild<ElementRef<HTMLElement>>('dialogEl');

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
  readonly lastPrintLabels = signal<PrintableLabelItem[] | null>(null);
  readonly outputLabels = computed(() => this.lastPrintLabels() ?? this.preparedLabels());
  readonly checklistCreatedAt = new Date();
  readonly confirmation = signal<'all' | 'partial' | null>(null);
  readonly confirmationIds = signal<Set<string>>(new Set());
  readonly sidebarOpen = signal(true);

  private readonly activePrint = signal<'labels' | 'checklist' | null>(null);
  readonly busy = computed(() => this.activePrint() !== null || this.printService.saving());
  readonly canPrint = computed(
    () =>
      !this.loading() && !this.preparationError() && !this.busy() && this.preparedLabels().length > 0,
  );

  readonly showMvo = signal(false);
  readonly labelWidthMm = signal(DEFAULT_LABEL_WIDTH_MM);
  readonly labelHeightMm = signal(DEFAULT_LABEL_HEIGHT_MM);
  readonly scaleContent = signal(false);
  readonly useTwoColumnGrid = computed(
    () =>
      !this.sidebarOpen() &&
      this.preparedLabels().length > 1 &&
      this.labelWidthMm() <= MAX_TWO_COLUMN_WIDTH_MM,
  );
  readonly contentScale = computed(() =>
    this.scaleContent()
      ? Math.min(
          this.labelWidthMm() / DEFAULT_LABEL_WIDTH_MM,
          this.labelHeightMm() / DEFAULT_LABEL_HEIGHT_MM,
        )
      : 1,
  );

  private readonly pageSizeStyle = document.createElement('style');
  private previousTitle: string | null = null;
  private previousFocus: HTMLElement | null = null;

  constructor() {
    this.previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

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
    this.sidebarOpen.update((open) => !open);
  }

  applyPreset(preset: LabelSizePreset): void {
    this.labelWidthMm.set(preset.width);
    this.labelHeightMm.set(preset.height);
  }

  isPresetActive(preset: LabelSizePreset): boolean {
    return this.labelWidthMm() === preset.width && this.labelHeightMm() === preset.height;
  }

  retryPreparation(): void {
    this.printService.ensureSelectedDetailsLoaded();
    this.labelsResource.reload();
  }

  toggleConfirmation(assetId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.confirmationIds.update((ids) => {
      const next = new Set(ids);
      if (checked) next.add(assetId);
      else next.delete(assetId);
      return next;
    });
  }

  async confirmPrinted(): Promise<void> {
    if (await this.printService.setPrintConfirmation(Array.from(this.confirmationIds()), true)) {
      if (!this.destroyRef.destroyed) {
        this.closeConfirmation();
      }
    }
  }

  openPartialConfirmation(): void {
    if (this.printService.saving()) return;
    this.confirmation.set('partial');
    this.focusDialog();
  }

  closeConfirmation(): void {
    if (this.printService.saving()) return;
    this.confirmation.set(null);
    this.printService.error.set(null);
    this.focusDialog();
  }

  toggleMvo(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.showMvo.set(input.checked);
  }

  toggleContentScaling(event: Event): void {
    this.scaleContent.set((event.target as HTMLInputElement).checked);
  }

  setLabelWidth(event: Event): void {
    const value = this.readDimension(event);
    if (value !== null) this.labelWidthMm.set(value);
  }

  setLabelHeight(event: Event): void {
    const value = this.readDimension(event);
    if (value !== null) this.labelHeightMm.set(value);
  }

  restoreLabelWidth(event: Event): void {
    this.restoreDimensionInput(event, this.labelWidthMm());
  }

  restoreLabelHeight(event: Event): void {
    this.restoreDimensionInput(event, this.labelHeightMm());
  }

  resetLabelDimensions(): void {
    this.labelWidthMm.set(DEFAULT_LABEL_WIDTH_MM);
    this.labelHeightMm.set(DEFAULT_LABEL_HEIGHT_MM);
    this.scaleContent.set(false);
  }

  async print(kind: 'labels' | 'checklist' = 'labels'): Promise<void> {
    if (!this.canPrint()) return;
    if (kind === 'labels' || !this.lastPrintLabels()) {
      this.lastPrintLabels.set(this.preparedLabels().map((label) => ({ ...label })));
    }
    this.printService.error.set(null);
    this.printService.message.set(null);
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
      if (this.destroyRef.destroyed) return;

      if (kind === 'labels') {
        const images = this.element.nativeElement.querySelectorAll<HTMLImageElement>(
          '#thermal-print-output img',
        );
        await Promise.all(
          Array.from(images, (image) => (typeof image.decode === 'function' ? image.decode() : Promise.resolve())),
        );
      }
      if (this.destroyRef.destroyed || this.activePrint() !== kind) return;

      window.print();
    } catch {
      if (this.destroyRef.destroyed) return;
      this.clearPrintLayout();
      this.printService.error.set('Не вдалося відкрити друк. Спробуйте ще раз.');
    }
  }

  @HostListener('window:afterprint')
  afterPrint(): void {
    const kind = this.activePrint();
    if (!kind) return;
    this.clearPrintLayout();
    if (kind === 'labels' && !this.destroyRef.destroyed) {
      this.confirmationIds.set(new Set(this.outputLabels().map((label) => label.assetId)));
      this.confirmation.set('all');
      this.focusDialog();
    }
  }

  onDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const focusable = Array.from(
      this.element.nativeElement.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex="0"]',
      ),
    ).filter((element) => element.getClientRects().length > 0);
    if (focusable.length === 0) {
      event.preventDefault();
      this.dialogEl()?.nativeElement.focus();
      return;
    }

    const index = focusable.indexOf(document.activeElement as HTMLElement);
    if (index === -1 || index === (event.shiftKey ? 0 : focusable.length - 1)) {
      event.preventDefault();
      focusable[event.shiftKey ? focusable.length - 1 : 0]?.focus();
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    event.stopPropagation();
    if (this.busy()) return;
    if (this.confirmation()) {
      this.closeConfirmation();
      return;
    }
    this.requestDismiss();
  }

  requestDismiss(): void {
    if (this.busy()) return;
    this.restoreFocus();
    this.dismiss.emit();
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
    this.activePrint.set(null);
    this.pageSizeStyle.remove();
    document.documentElement.removeAttribute('data-print-kind');
    document.documentElement.style.removeProperty('--thermal-label-width');
    document.documentElement.style.removeProperty('--thermal-label-height');
    if (this.previousTitle !== null) document.title = this.previousTitle;
    this.previousTitle = null;
  }

  private readDimension(event: Event): number | null {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    if (!Number.isFinite(value) || value < 1 || value > 300) return null;
    return Math.round(value * 2) / 2;
  }

  private restoreDimensionInput(event: Event, value: number): void {
    const input = event.target as HTMLInputElement;
    if (!input.validity.valid) input.value = String(value);
  }
}
