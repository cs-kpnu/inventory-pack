import { CommonModule } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  output,
  resource,
  signal,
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

const DEFAULT_LABEL_WIDTH_MM = 72;
const DEFAULT_LABEL_HEIGHT_MM = 40;

interface LabelPreset {
  label: string;
  width: number;
  height: number;
}

@Component({
  selector: 'app-asset-print-dialog',
  imports: [
    CommonModule,
    LucidePrinter,
    LucideX,
    LucideRotateCw,
    LucideRotateCcw,
    LucideSlidersHorizontal,
    LucideFileText,
    LucideCheck,
  ],
  templateUrl: './asset-print-dialog.html',
  styleUrl: './asset-print-dialog.css',
})
export class AssetPrintDialog {
  readonly dismiss = output<void>();

  readonly printService = inject(AssetPrintService);

  readonly labelPresets: readonly LabelPreset[] = [
    { label: '72 × 40', width: 72, height: 40 },
    { label: '58 × 40', width: 58, height: 40 },
    { label: '50 × 30', width: 50, height: 30 },
  ];

  readonly sidebarOpen = signal(true);

  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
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
  private readonly activePrint = signal<'labels' | 'checklist' | null>(null);
  readonly busy = computed(() => this.activePrint() !== null || this.printService.saving());
  readonly canPrint = computed(
    () =>
      !this.loading() && !this.preparationError() && !this.busy() && this.preparedLabels().length > 0,
  );
  private readonly pageSizeStyle = document.createElement('style');
  private previousTitle: string | null = null;
  private readonly previousFocus = document.activeElement as HTMLElement | null;
  readonly showMvo = signal(false);
  readonly labelWidthMm = signal(DEFAULT_LABEL_WIDTH_MM);
  readonly labelHeightMm = signal(DEFAULT_LABEL_HEIGHT_MM);
  readonly scaleContent = signal(false);
  readonly contentScale = computed(() =>
    this.scaleContent()
      ? Math.min(
          this.labelWidthMm() / DEFAULT_LABEL_WIDTH_MM,
          this.labelHeightMm() / DEFAULT_LABEL_HEIGHT_MM,
        )
      : 1,
  );

  constructor() {
    this.printService.ensureSelectedDetailsLoaded();
    afterNextRender(() =>
      this.element.nativeElement.querySelector<HTMLElement>('[role="dialog"]')?.focus(),
    );
    inject(DestroyRef).onDestroy(() => {
      this.clearPrintLayout();
      this.previousFocus?.focus();
    });
  }

  toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  applyPreset(preset: LabelPreset): void {
    this.labelWidthMm.set(preset.width);
    this.labelHeightMm.set(preset.height);
  }

  isPresetActive(preset: LabelPreset): boolean {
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
    if (await this.printService.setPrintConfirmation(Array.from(this.confirmationIds()), true))
      this.closeConfirmation();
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
    if (kind === 'checklist')
      document.title = `Перелік для наклеювання етикеток ${this.checklistCreatedAt.toLocaleDateString('uk-UA')}`;

    try {
      this.changeDetector.detectChanges();
      await document.fonts.ready;
      if (kind === 'labels') {
        const images = this.element.nativeElement.querySelectorAll<HTMLImageElement>(
          '#thermal-print-output img',
        );
        await Promise.all(Array.from(images, (image) => image.decode()));
      }
      window.print();
    } catch {
      this.clearPrintLayout();
      this.printService.error.set('Не вдалося відкрити друк. Спробуйте ще раз.');
    }
  }

  @HostListener('window:afterprint')
  afterPrint(): void {
    const kind = this.activePrint();
    this.clearPrintLayout();
    if (kind === 'labels') {
      this.confirmationIds.set(new Set(this.outputLabels().map((label) => label.assetId)));
      this.confirmation.set('all');
      this.focusDialog();
    }
  }

  private focusDialog(): void {
    this.changeDetector.detectChanges();
    this.element.nativeElement.querySelector<HTMLElement>('[role="dialog"]')?.focus();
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

  onDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const focusable = Array.from(
      this.element.nativeElement.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex="0"]',
      ),
    ).filter((element) => element.getClientRects().length > 0);
    const index = focusable.indexOf(document.activeElement as HTMLElement);
    if (index === -1 || index === (event.shiftKey ? 0 : focusable.length - 1)) {
      event.preventDefault();
      focusable[event.shiftKey ? focusable.length - 1 : 0]?.focus();
    }
  }

  @HostListener('window:keydown.escape')
  closeOnEscape(): void {
    this.requestDismiss();
  }

  requestDismiss(): void {
    if (this.busy()) return;
    this.dismiss.emit();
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
