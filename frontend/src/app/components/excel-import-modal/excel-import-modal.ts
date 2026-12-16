import { Component, DestroyRef, HostListener, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LucideUpload, LucideX } from '@lucide/angular';
import { AssetImportService, ExcelImportProgress } from '../../services/asset-import.service';
import { LedgerEntryService } from '../../services/ledger-entry.service';
import { ToastService } from '../../services/toast.service';
import { UploadProgressCard } from '../upload-progress-card/upload-progress-card';

@Component({
  selector: 'app-excel-import-modal',
  imports: [LucideUpload, LucideX, UploadProgressCard],
  template: `
    @if (importService.uploadModalOpen()) {
      <div
        (click)="requestClose()"
        class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      >
        <section
          (click)="$event.stopPropagation()"
          aria-labelledby="excel-import-modal-title"
          aria-modal="true"
          class="w-full max-w-md rounded-md border border-[#E5E5E5] bg-white shadow-2xl overflow-hidden"
          role="dialog"
        >
          <header class="px-5 py-3.5 border-b border-[#EFEFEF] flex items-center justify-between">
            <h2 class="text-base font-semibold text-[#171717]" id="excel-import-modal-title">
              Імпорт каталогу з Excel
            </h2>
            <button
              (click)="requestClose()"
              [disabled]="busy()"
              aria-label="Закрити"
              class="p-1 rounded-md text-[#737373] hover:text-[#171717] hover:bg-[#F5F5F5] transition-colors cursor-pointer disabled:opacity-40"
              type="button"
            >
              <svg [size]="16" lucideX></svg>
            </button>
          </header>

          <div class="p-5">
            @if (progress(); as currentProgress) {
              <app-upload-progress-card [progress]="currentProgress" />
            } @else {
              <input
                #fileInput
                (change)="onFileSelected($event)"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                class="hidden"
                type="file"
              />
              <div
                (click)="fileInput.click()"
                (dragleave)="onDragLeave($event)"
                (dragover)="onDragOver($event)"
                (drop)="onDrop($event)"
                (keydown.enter)="fileInput.click()"
                (keydown.space)="fileInput.click(); $event.preventDefault()"
                [class]="
                  dragActive()
                    ? 'border-[#059669] bg-[#F0FDF4]'
                    : 'border-[#D4D4D4] hover:border-[#171717] bg-[#FAFAFA]'
                "
                class="rounded-md border-2 border-dashed p-8 text-center cursor-pointer transition-colors"
                role="button"
                tabindex="0"
              >
                <div
                  class="inline-flex w-11 h-11 rounded-md border border-[#E5E5E5] bg-white text-[#171717] items-center justify-center mb-3"
                >
                  <svg [size]="18" lucideUpload></svg>
                </div>
                <div class="text-sm font-semibold text-[#171717]">
                  Перетягніть файл .xlsx сюди
                </div>
                <div class="text-xs text-[#737373] mt-1">
                  Або натисніть, щоб обрати файл у провіднику
                </div>
              </div>
            }
          </div>
        </section>
      </div>
    }
  `,
})
export class ExcelImportModal {
  readonly importService = inject(AssetImportService);
  private readonly ledgerService = inject(LedgerEntryService);
  private readonly toastService = inject(ToastService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly dragActive = signal(false);
  readonly progress = signal<ExcelImportProgress | null>(null);
  readonly busy = signal(false);

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.importService.uploadModalOpen()) {
      this.requestClose();
    }
  }

  requestClose(): void {
    if (this.busy()) return;
    this.dragActive.set(false);
    this.progress.set(null);
    this.importService.closeUploadModal();
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.dragActive()) {
      this.dragActive.set(true);
    }
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    if (this.dragActive()) {
      this.dragActive.set(false);
    }
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragActive.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      this.startUpload(file);
    }
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      this.startUpload(file);
    }
  }

  private startUpload(file: File): void {
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      this.importService.closeUploadModal();
      this.toastService.showError({
        title: 'Непідтримуваний формат файлу',
        detail: `Обрано «${file.name}». Потрібен файл .xlsx.`,
      });
      return;
    }

    const totalKb = Math.max(1, Math.round(file.size / 1024));
    this.busy.set(true);
    this.progress.set({
      stage: 'uploading',
      percent: 5,
      loadedKb: 0,
      totalKb,
      fileName: file.name,
    });

    this.importService
      .importExcelWithProgress(file)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (event) => {
          this.progress.set(event);
          if (event.stage === 'done' && event.response) {
            const result = event.response;
            this.ledgerService.resetAfterImport();
            setTimeout(() => {
              this.busy.set(false);
              this.progress.set(null);
              this.importService.closeUploadModal();

              const detail = `Імпортовано рядків: ${result.importedLedgerEntries}. Відхилено: ${result.rejectedRows}.`;
              this.toastService.showSuccess({
                title: 'Імпорт Excel завершено',
                detail,
                actionLabel: result.rejectedRows > 0 ? 'Переглянути відхилені →' : undefined,
                action:
                  result.rejectedRows > 0
                    ? () => {
                        void this.router.navigate(['/rejected']);
                      }
                    : undefined,
              });
            }, 350);
          }
        },
        error: (error: unknown) => {
          this.busy.set(false);
          this.progress.set(null);
          this.importService.closeUploadModal();
          this.toastService.showError({
            title: 'Помилка імпорту Excel',
            detail: this.importService.getImportErrorMessage(error),
          });
        },
      });
  }
}
