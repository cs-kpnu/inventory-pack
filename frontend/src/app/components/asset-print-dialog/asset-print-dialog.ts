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
  LucideFileText,
  LucidePrinter,
  LucideRotateCcw,
  LucideRotateCw,
  LucideSlidersHorizontal,
  LucideX,
} from '@lucide/angular';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { PrintableLabelItem } from '../../models/printable-label.model';
import { AssetPrintService } from '../../services/asset-print.service';
import { ToastService } from '../../services/toast.service';

const DEFAULT_LABEL_WIDTH_MM = 72;
const DEFAULT_LABEL_HEIGHT_MM = 40;
const MAX_TWO_COLUMN_WIDTH_MM = 80;

@Component({
  selector: 'app-asset-print-dialog',
  imports: [
    BackdropDismissDirective,
    DatePipe,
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

  private readonly toastService = inject(ToastService);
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
  readonly sidebarOpen = signal(false);

  private readonly activePrint = signal<'labels' | 'checklist' | null>(null);
  readonly busy = computed(() => this.activePrint() !== null || this.printService.saving());
  readonly canPrint = computed(
    () =>
      !this.loading() && !this.preparationError() && !this.busy() && this.preparedLabels().length > 0,
  );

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
    const ok = await this.printService.setPrintConfirmation(Array.from(this.confirmationIds()), true);
    if (ok) {
      this.toastService.showSuccess({
        title: 'Позначку друку збережено',
        detail: this.printService.message() ?? undefined,
      });
      this.printService.message.set(null);
      if (!this.destroyRef.destroyed) {
        this.closeConfirmation();
      }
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

  toggleContentScaling(event: Event): void {
    if (this.busy()) return;
    this.scaleContent.set((event.target as HTMLInputElement).checked);
  }

  setLabelWidth(event: Event): void {
    if (this.busy()) return;
    const value = this.readDimension(event);
    if (value !== null) this.labelWidthMm.set(value);
  }

  setLabelHeight(event: Event): void {
    if (this.busy()) return;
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
    if (this.busy()) return;
    this.labelWidthMm.set(DEFAULT_LABEL_WIDTH_MM);
    this.labelHeightMm.set(DEFAULT_LABEL_HEIGHT_MM);
    this.scaleContent.set(false);
  }

  async print(kind: 'labels' | 'checklist' = 'labels'): Promise<void> {
    if (!this.canPrint()) return;
    this.lastPrintLabels.set(this.preparedLabels().map((label) => ({ ...label })));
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
      this.confirmation.set('all');
      this.focusDialog();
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
