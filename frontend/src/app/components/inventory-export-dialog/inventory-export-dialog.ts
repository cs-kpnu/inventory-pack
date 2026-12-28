import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  LucideChevronDown,
  LucideDownload,
  LucideFileSpreadsheet,
  LucideFileText,
  LucideInfo,
  LucideRotateCw,
  LucideTable,
  LucideX,
} from '@lucide/angular';
import {
  InventoryReportFormat,
  InventoryReportSortBy,
  ReportsApiService,
} from '../../services/reports-api.service';
import { ToastService } from '../../services/toast.service';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { SheetSwipeDismissDirective } from '../../directives/sheet-swipe-dismiss.directive';

type ReportFilterOptionId =
  | 'excludeUnlabeled'
  | 'onlyDiscrepancies'
  | 'includeMissingTags'
  | 'includeOutOfScope';

interface FormatOption {
  readonly value: InventoryReportFormat;
  readonly label: string;
  readonly extension: string;
}

interface SortOption {
  readonly value: InventoryReportSortBy;
  readonly label: string;
}

interface FilterOption {
  readonly id: ReportFilterOptionId;
  readonly label: string;
  readonly description: string;
}

interface InfoPopupPosition {
  readonly top: number;
  readonly left: number;
}

const DEFAULT_SORT_BY: InventoryReportSortBy = 'status';
const DEFAULT_EXCLUDE_UNLABELED = true;
const DEFAULT_ONLY_DISCREPANCIES = false;
const DEFAULT_INCLUDE_MISSING_TAGS = true;
const DEFAULT_INCLUDE_OUT_OF_SCOPE = true;

const POPUP_MAX_WIDTH = 260;
const POPUP_ESTIMATED_HEIGHT = 84;
const POPUP_VIEWPORT_MARGIN_X = 16;
const POPUP_VIEWPORT_MARGIN_Y = 12;
const POPUP_TRIGGER_GAP = 8;

@Component({
  selector: 'app-inventory-export-dialog',
  imports: [
    BackdropDismissDirective,
    SheetSwipeDismissDirective,
    LucideChevronDown,
    LucideDownload,
    LucideFileSpreadsheet,
    LucideFileText,
    LucideInfo,
    LucideRotateCw,
    LucideTable,
    LucideX,
  ],
  templateUrl: './inventory-export-dialog.html',
  host: {
    '(window:keydown.escape)': 'closeOnEscape()',
    '(window:resize)': 'closeOptionInfo()',
    '(document:click)': 'onDocumentClick($event)',
  },
})
export class InventoryExportDialog {
  readonly sessionId = input.required<string>();
  readonly sessionTitle = input<string>('');
  readonly dismiss = output<void>();

  readonly format = signal<InventoryReportFormat>('xlsx');
  readonly sortBy = signal<InventoryReportSortBy>(DEFAULT_SORT_BY);
  readonly excludeUnlabeled = signal(DEFAULT_EXCLUDE_UNLABELED);
  readonly onlyDiscrepancies = signal(DEFAULT_ONLY_DISCREPANCIES);
  readonly includeMissingTags = signal(DEFAULT_INCLUDE_MISSING_TAGS);
  readonly includeOutOfScope = signal(DEFAULT_INCLUDE_OUT_OF_SCOPE);
  readonly optionsExpanded = signal(false);
  readonly activeInfoOption = signal<ReportFilterOptionId | null>(null);
  readonly infoPopupPosition = signal<InfoPopupPosition>({ top: 12, left: 16 });
  readonly downloading = signal(false);

  private readonly infoPopupEl = viewChild<ElementRef<HTMLElement>>('infoPopup');
  private readonly injector = inject(Injector);
  private readonly reportsApi = inject(ReportsApiService);
  private readonly toastService = inject(ToastService);

  readonly formatOptions: readonly FormatOption[] = [
    {
      value: 'xlsx',
      label: 'Excel',
      extension: '.xlsx',
    },
    {
      value: 'pdf',
      label: 'PDF',
      extension: '.pdf',
    },
    {
      value: 'csv',
      label: 'CSV',
      extension: '.csv',
    },
  ];

  readonly sortOptions: readonly SortOption[] = [
    { value: 'status', label: 'За статусом (розбіжності зверху)' },
    { value: 'code', label: 'За субрахунком і кодом' },
    { value: 'name', label: 'За назвою' },
  ];

  readonly filterOptions: readonly FilterOption[] = [
    {
      id: 'excludeUnlabeled',
      label: 'Пропустити позиції без QR-міток',
      description:
        'Виключає з порівняльної таблиці позиції обліку, для яких ще не зареєстровано жодної QR-мітки.',
    },
    {
      id: 'onlyDiscrepancies',
      label: 'Лише позиції з розбіжностями',
      description:
        'Залишає у звіті лише рядки зі статусом «Розбіжність» (не знайдено мітки, неповне маркування або надлишок).',
    },
    {
      id: 'includeMissingTags',
      label: 'Список відсутніх міток (UA1)',
      description:
        'Додає перелік QR-кодів UA1, які не були відскановані в сесії (окремий аркуш в Excel, примітки під позиціями в PDF або остання колонка в CSV).',
    },
    {
      id: 'includeOutOfScope',
      label: 'Сканування поза межами сесії',
      description:
        'Додає відскановані мітки інших МВО або субрахунків. У форматі CSV цей розділ недоступний.',
    },
  ];

  readonly activeInfoOptionData = computed(() => {
    const activeId = this.activeInfoOption();
    if (!activeId) {
      return null;
    }
    return this.filterOptions.find((option) => option.id === activeId) ?? null;
  });

  readonly customizedOptionsCount = computed(() => {
    let count = 0;
    if (this.sortBy() !== DEFAULT_SORT_BY) {
      count++;
    }
    if (this.excludeUnlabeled() !== DEFAULT_EXCLUDE_UNLABELED) {
      count++;
    }
    if (this.onlyDiscrepancies() !== DEFAULT_ONLY_DISCREPANCIES) {
      count++;
    }
    if (this.includeMissingTags() !== DEFAULT_INCLUDE_MISSING_TAGS) {
      count++;
    }
    if (this.format() !== 'csv' && this.includeOutOfScope() !== DEFAULT_INCLUDE_OUT_OF_SCOPE) {
      count++;
    }
    return count;
  });

  selectFormat(next: InventoryReportFormat): void {
    if (this.downloading()) {
      return;
    }

    this.format.set(next);
  }

  toggleOptionsExpanded(): void {
    const next = !this.optionsExpanded();
    this.optionsExpanded.set(next);
    if (!next) {
      this.closeOptionInfo();
    }
  }

  toggleOptionInfo(optionId: ReportFilterOptionId, event: MouseEvent): void {
    if (this.activeInfoOption() === optionId) {
      this.closeOptionInfo();
      return;
    }

    const trigger = event.currentTarget as HTMLElement;
    const triggerRect = trigger.getBoundingClientRect();

    this.infoPopupPosition.set(
      this.computePopupPosition(triggerRect, POPUP_MAX_WIDTH, POPUP_ESTIMATED_HEIGHT),
    );
    this.activeInfoOption.set(optionId);

    afterNextRender(
      () => {
        if (this.activeInfoOption() !== optionId) {
          return;
        }
        const popupEl = this.infoPopupEl()?.nativeElement;
        if (!popupEl) {
          return;
        }
        const popupRect = popupEl.getBoundingClientRect();
        const width = popupRect.width > 0 ? popupRect.width : POPUP_MAX_WIDTH;
        const height = popupRect.height > 0 ? popupRect.height : POPUP_ESTIMATED_HEIGHT;
        this.infoPopupPosition.set(this.computePopupPosition(triggerRect, width, height));
      },
      { injector: this.injector },
    );
  }

  closeOptionInfo(): void {
    if (this.activeInfoOption() !== null) {
      this.activeInfoOption.set(null);
    }
  }

  onDocumentClick(event: MouseEvent): void {
    if (this.activeInfoOption() === null) {
      return;
    }
    const target = event.target;
    if (
      target instanceof Element &&
      (target.closest('[data-info-toggle]') || target.closest('[data-info-popup]'))
    ) {
      return;
    }
    this.closeOptionInfo();
  }

  selectSortBy(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const value = select.value as InventoryReportSortBy;
    this.sortBy.set(value);
  }

  isFilterChecked(optionId: ReportFilterOptionId): boolean {
    switch (optionId) {
      case 'excludeUnlabeled':
        return this.excludeUnlabeled();
      case 'onlyDiscrepancies':
        return this.onlyDiscrepancies();
      case 'includeMissingTags':
        return this.includeMissingTags();
      case 'includeOutOfScope':
        return this.format() !== 'csv' && this.includeOutOfScope();
    }
  }

  isFilterDisabled(optionId: ReportFilterOptionId): boolean {
    return this.downloading() || (optionId === 'includeOutOfScope' && this.format() === 'csv');
  }

  onFilterChange(optionId: ReportFilterOptionId, event: Event): void {
    const checkbox = event.target as HTMLInputElement;
    switch (optionId) {
      case 'excludeUnlabeled':
        this.excludeUnlabeled.set(checkbox.checked);
        break;
      case 'onlyDiscrepancies':
        this.onlyDiscrepancies.set(checkbox.checked);
        break;
      case 'includeMissingTags':
        this.includeMissingTags.set(checkbox.checked);
        break;
      case 'includeOutOfScope':
        this.includeOutOfScope.set(checkbox.checked);
        break;
    }
  }

  download(): void {
    if (this.downloading()) {
      return;
    }

    this.closeOptionInfo();
    this.downloading.set(true);

    this.reportsApi
      .downloadSessionReport(this.sessionId(), {
        format: this.format(),
        excludeUnlabeled: this.excludeUnlabeled(),
        onlyDiscrepancies: this.onlyDiscrepancies(),
        includeMissingTags: this.includeMissingTags(),
        includeOutOfScope: this.format() === 'csv' ? false : this.includeOutOfScope(),
        sortBy: this.sortBy(),
      })
      .subscribe({
        next: (fileName) => {
          this.downloading.set(false);
          this.toastService.showSuccess({
            title: 'Звіт сформовано та завантажено',
            monoDetail: fileName,
          });
        },
        error: (error: unknown) => {
          void this.handleDownloadError(error);
        },
      });
  }

  closeOnEscape(): void {
    if (this.activeInfoOption() !== null) {
      this.closeOptionInfo();
      return;
    }
    this.requestDismiss();
  }

  onBackdropDismiss(): void {
    if (this.activeInfoOption() !== null) {
      this.closeOptionInfo();
      return;
    }
    this.requestDismiss();
  }

  requestDismiss(): void {
    if (!this.downloading()) {
      this.closeOptionInfo();
      this.dismiss.emit();
    }
  }

  private computePopupPosition(
    triggerRect: DOMRect,
    popupWidth: number,
    popupHeight: number,
  ): InfoPopupPosition {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const clampedWidth = Math.min(popupWidth, Math.max(0, viewportWidth - POPUP_VIEWPORT_MARGIN_X * 2));

    const maxLeft = Math.max(
      POPUP_VIEWPORT_MARGIN_X,
      viewportWidth - clampedWidth - POPUP_VIEWPORT_MARGIN_X,
    );
    const left = Math.max(
      POPUP_VIEWPORT_MARGIN_X,
      Math.min(triggerRect.right - clampedWidth, maxLeft),
    );

    const aboveTop = triggerRect.top - popupHeight - POPUP_TRIGGER_GAP;
    if (aboveTop >= POPUP_VIEWPORT_MARGIN_Y) {
      return { top: aboveTop, left };
    }

    const belowTop = triggerRect.bottom + POPUP_TRIGGER_GAP;
    const maxTop = Math.max(
      POPUP_VIEWPORT_MARGIN_Y,
      viewportHeight - popupHeight - POPUP_VIEWPORT_MARGIN_Y,
    );
    return {
      top: Math.max(POPUP_VIEWPORT_MARGIN_Y, Math.min(belowTop, maxTop)),
      left,
    };
  }

  private async handleDownloadError(error: unknown): Promise<void> {
    this.downloading.set(false);
    if (error instanceof HttpErrorResponse && error.status === 401) {
      return;
    }
    const message = await this.extractErrorMessage(error);
    this.toastService.showError({
      title: 'Не вдалося сформувати звіт',
      detail: message,
    });
  }

  private async extractErrorMessage(error: unknown): Promise<string> {
    if (error instanceof HttpErrorResponse) {
      if (error.error instanceof Blob) {
        try {
          const text = await error.error.text();
          const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
          const serverMessage = parsed.error ?? parsed.message;
          if (typeof serverMessage === 'string' && serverMessage.trim().length > 0) {
            return serverMessage.trim();
          }
        } catch {
          // Fall through to status-based message
        }
      } else if (typeof error.error === 'object' && error.error !== null) {
        const body = error.error as { error?: unknown; message?: unknown };
        const serverMessage = body.error ?? body.message;
        if (typeof serverMessage === 'string' && serverMessage.trim().length > 0) {
          return serverMessage.trim();
        }
      }

      if (error.status === 404) {
        return 'Сесію інвентаризації не знайдено.';
      }

      if (error.status === 403) {
        return 'У вас немає прав для експорту цього звіту.';
      }
    }

    if (error instanceof Error && error.message.trim().length > 0) {
      return error.message;
    }

    return 'Не вдалося сформувати звіт. Перевірте з’єднання та повторіть спробу.';
  }
}
