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
import { LucidePrinter, LucideRotateCw, LucideX } from '@lucide/angular';
import { PrintableLabelItem } from '../../models/printable-label.model';
import { AssetPrintService } from '../../services/asset-print.service';
import { LedgerSelectionService } from '../../services/ledger-selection.service';

const DEFAULT_LABEL_WIDTH_MM = 72;
const DEFAULT_LABEL_HEIGHT_MM = 40;

@Component({
  selector: 'app-asset-print-dialog',
  imports: [CommonModule, LucidePrinter, LucideX, LucideRotateCw],
  templateUrl: './asset-print-dialog.html',
  styleUrl: './asset-print-dialog.css',
})
export class AssetPrintDialog {
  readonly dismiss = output<void>();

  readonly printService = inject(AssetPrintService);
  readonly selectionService = inject(LedgerSelectionService);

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
  readonly confirmationVisible = signal(false);
  readonly partialConfirmation = signal(false);
  readonly confirmationIds = signal<Set<string>>(new Set());
  readonly printing = signal(false);
  private activePrint: 'labels' | 'checklist' | null = null;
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
    const ids = this.partialConfirmation()
      ? Array.from(this.confirmationIds())
      : this.outputLabels().map((label) => label.assetId);
    if (await this.printService.setPrintConfirmation(ids, true)) {
      this.confirmationVisible.set(false);
      this.focusDialog();
    }
  }

  leaveUnchanged(): void {
    if (this.printService.saving()) return;
    this.confirmationVisible.set(false);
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
    if (this.loading() || this.preparationError() || this.printing() || this.printService.saving())
      return;
    if (kind === 'labels' || !this.lastPrintLabels()) {
      this.lastPrintLabels.set(this.preparedLabels().map((label) => ({ ...label })));
    }
    if (this.outputLabels().length === 0) return;
    this.printService.error.set(null);
    this.printService.message.set(null);
    this.printing.set(true);
    this.activePrint = kind;
    const width = this.labelWidthMm();
    const height = this.labelHeightMm();

    document.documentElement.style.setProperty('--thermal-label-width', `${width}mm`);
    document.documentElement.style.setProperty('--thermal-label-height', `${height}mm`);
    document.documentElement.setAttribute('data-print-kind', kind);

    let pageSizeStyle = document.getElementById(
      'thermal-label-page-size',
    ) as HTMLStyleElement | null;
    if (!pageSizeStyle) {
      pageSizeStyle = document.createElement('style');
      pageSizeStyle.id = 'thermal-label-page-size';
      document.head.append(pageSizeStyle);
    }
    pageSizeStyle.textContent =
      kind === 'labels'
        ? `@page { size: ${width}mm ${height}mm; margin: 0; }`
        : '@page { size: A4 portrait; margin: 8mm; @bottom-right { content: counter(page) " / " counter(pages); font-size: 8pt; } }';
    this.previousTitle = document.title;
    if (kind === 'checklist')
      document.title = `Перелік для наклеювання етикеток ${this.checklistCreatedAt.toLocaleDateString('uk-UA')}`;

    try {
      // Render the frozen selection and wait for fonts and QR images before opening print preview.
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
      this.activePrint = null;
      this.printing.set(false);
      this.clearPrintLayout();
      this.printService.error.set('Не вдалося відкрити друк. Спробуйте ще раз.');
    }
  }

  @HostListener('window:afterprint')
  afterPrint(): void {
    const kind = this.activePrint;
    this.activePrint = null;
    this.printing.set(false);
    this.clearPrintLayout();
    if (kind === 'labels') {
      this.confirmationIds.set(new Set(this.outputLabels().map((label) => label.assetId)));
      this.partialConfirmation.set(false);
      this.confirmationVisible.set(true);
      this.focusDialog();
    }
  }

  private focusDialog(): void {
    this.changeDetector.detectChanges();
    this.element.nativeElement.querySelector<HTMLElement>('[role="dialog"]')?.focus();
  }

  private clearPrintLayout(): void {
    document.getElementById('thermal-label-page-size')?.remove();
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
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (
      event.shiftKey &&
      (document.activeElement === first ||
        !focusable.includes(document.activeElement as HTMLElement))
    ) {
      event.preventDefault();
      last?.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === last ||
        !focusable.includes(document.activeElement as HTMLElement))
    ) {
      event.preventDefault();
      first?.focus();
    }
  }

  @HostListener('window:keydown.escape')
  closeOnEscape(): void {
    this.requestDismiss();
  }

  requestDismiss(): void {
    if (this.printService.saving() || this.printing()) return;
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
