import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import {
  LucideAlertCircle,
  LucideCheck,
  LucideDownload,
  LucideFileSpreadsheet,
  LucideFileText,
  LucideRotateCw,
  LucideTable,
  LucideX,
} from '@lucide/angular';
import {
  InventoryReportFormat,
  InventoryReportSortBy,
  ReportsApiService,
} from '../../services/reports-api.service';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { SheetSwipeDismissDirective } from '../../directives/sheet-swipe-dismiss.directive';

interface FormatOption {
  readonly value: InventoryReportFormat;
  readonly label: string;
  readonly extension: string;
  readonly description: string;
}

interface SortOption {
  readonly value: InventoryReportSortBy;
  readonly label: string;
}

@Component({
  selector: 'app-inventory-export-dialog',
  imports: [
    BackdropDismissDirective,
    SheetSwipeDismissDirective,
    LucideAlertCircle,
    LucideCheck,
    LucideDownload,
    LucideFileSpreadsheet,
    LucideFileText,
    LucideRotateCw,
    LucideTable,
    LucideX,
  ],
  templateUrl: './inventory-export-dialog.html',
  host: {
    '(window:keydown.escape)': 'closeOnEscape()',
  },
})
export class InventoryExportDialog {
  readonly sessionId = input.required<string>();
  readonly sessionTitle = input<string>('');
  readonly dismiss = output<void>();

  readonly format = signal<InventoryReportFormat>('xlsx');
  readonly sortBy = signal<InventoryReportSortBy>('status');
  readonly excludeUnlabeled = signal(true);
  readonly onlyDiscrepancies = signal(false);
  readonly includeMissingTags = signal(true);
  readonly includeOutOfScope = signal(true);
  readonly downloading = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly lastDownloadedFile = signal<string | null>(null);

  readonly formatOptions: readonly FormatOption[] = [
    {
      value: 'xlsx',
      label: 'Excel',
      extension: '.xlsx',
      description: 'Порівняльна відомість + окремий аркуш розбіжностей і чужих міток',
    },
    {
      value: 'pdf',
      label: 'PDF',
      extension: '.pdf',
      description: 'Монохромний A4-звіт, згрупований за МВО, готовий до друку',
    },
    {
      value: 'csv',
      label: 'CSV',
      extension: '.csv',
      description: 'UTF-8 з BOM для Excel, з переліком відсутніх міток UA1',
    },
  ];

  readonly selectedFormatOption = computed(
    () => this.formatOptions.find((option) => option.value === this.format()) ?? this.formatOptions[0],
  );

  readonly sortOptions: readonly SortOption[] = [
    { value: 'status', label: 'За статусом (розбіжності зверху)' },
    { value: 'code', label: 'За субрахунком і кодом' },
    { value: 'name', label: 'За назвою' },
  ];

  private readonly reportsApi = inject(ReportsApiService);

  selectFormat(next: InventoryReportFormat): void {
    if (this.downloading()) {
      return;
    }

    this.format.set(next);
    this.errorMessage.set(null);
    this.lastDownloadedFile.set(null);
  }

  selectSortBy(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const value = select.value as InventoryReportSortBy;
    this.sortBy.set(value);
    this.errorMessage.set(null);
  }

  toggleExcludeUnlabeled(event: Event): void {
    const checkbox = event.target as HTMLInputElement;
    this.excludeUnlabeled.set(checkbox.checked);
    this.errorMessage.set(null);
  }

  toggleOnlyDiscrepancies(event: Event): void {
    const checkbox = event.target as HTMLInputElement;
    this.onlyDiscrepancies.set(checkbox.checked);
    this.errorMessage.set(null);
  }

  toggleIncludeMissingTags(event: Event): void {
    const checkbox = event.target as HTMLInputElement;
    this.includeMissingTags.set(checkbox.checked);
    this.errorMessage.set(null);
  }

  toggleIncludeOutOfScope(event: Event): void {
    const checkbox = event.target as HTMLInputElement;
    this.includeOutOfScope.set(checkbox.checked);
    this.errorMessage.set(null);
  }

  download(): void {
    if (this.downloading()) {
      return;
    }

    this.downloading.set(true);
    this.errorMessage.set(null);
    this.lastDownloadedFile.set(null);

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
          this.lastDownloadedFile.set(fileName);
        },
        error: (error: unknown) => {
          void this.handleDownloadError(error);
        },
      });
  }

  closeOnEscape(): void {
    this.requestDismiss();
  }

  requestDismiss(): void {
    if (!this.downloading()) {
      this.dismiss.emit();
    }
  }

  private async handleDownloadError(error: unknown): Promise<void> {
    const message = await this.extractErrorMessage(error);
    this.errorMessage.set(message);
    this.downloading.set(false);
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
