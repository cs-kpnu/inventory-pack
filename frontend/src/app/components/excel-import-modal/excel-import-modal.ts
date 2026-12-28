import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  HostListener,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LucideUpload, LucideX } from '@lucide/angular';
import { Subscription } from 'rxjs';
import {
  AssetImportResponse,
  AssetImportService,
  ExcelImportProgress,
} from '../../services/asset-import.service';
import { AuthService } from '../../services/auth.service';
import { LedgerEntryService } from '../../services/ledger-entry.service';
import { ToastService } from '../../services/toast.service';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { UploadProgressCard } from '../upload-progress-card/upload-progress-card';

const REJECTED_ROWS_TOAST_DURATION_MS = 12000;

@Component({
  selector: 'app-excel-import-modal',
  imports: [BackdropDismissDirective, LucideUpload, LucideX, UploadProgressCard],
  template: `
    @if (isOpen()) {
      <div
        (backdropDismiss)="requestClose()"
        appBackdropDismiss
        class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 print:hidden animate-fade-in"
        data-import-backdrop
      >
        <div
          #dialogEl
          (keydown.shift.tab)="onDialogTab($event)"
          (keydown.tab)="onDialogTab($event)"
          aria-labelledby="excel-import-title"
          aria-modal="true"
          class="w-full max-w-md rounded-md border border-[#E5E5E5] bg-white shadow-2xl overflow-hidden outline-none"
          role="dialog"
          tabindex="-1"
        >
          <div class="px-5 py-3.5 border-b border-[#EFEFEF] flex items-center justify-between gap-2">
            <h2 id="excel-import-title" class="text-base font-semibold text-[#171717]">
              Імпорт каталогу з Excel
            </h2>
            <button
              (click)="requestClose()"
              [disabled]="busy()"
              aria-label="Закрити"
              class="p-1 rounded text-[#737373] hover:text-[#171717] hover:bg-[#F5F5F5] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              data-import-close
              type="button"
            >
              <svg [size]="16" lucideX></svg>
            </button>
          </div>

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
              <button
                (click)="fileInput.click()"
                (dragenter)="onDragEnter($event)"
                (dragleave)="onDragLeave($event)"
                (dragover)="onDragOver($event)"
                (drop)="onDrop($event)"
                [class]="
                  dragActive()
                    ? 'border-[#059669] bg-[#F0FDF4]'
                    : 'border-[#D4D4D4] hover:border-[#171717] bg-[#FAFAFA]'
                "
                class="w-full rounded-md border-2 border-dashed p-8 text-center cursor-pointer transition-colors"
                data-import-dropzone
                type="button"
              >
                <span
                  class="inline-flex w-11 h-11 rounded-md border border-[#E5E5E5] bg-white items-center justify-center mb-3 text-[#171717]"
                >
                  <svg [size]="20" lucideUpload></svg>
                </span>
                <span class="block text-sm font-semibold text-[#171717]">
                  Перетягніть файл .xlsx сюди
                </span>
                <span class="block text-xs text-[#737373] mt-1">
                  Або натисніть, щоб обрати файл у провіднику
                </span>
              </button>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class ExcelImportModal {
  readonly importService = inject(AssetImportService);
  readonly authService = inject(AuthService);
  private readonly ledgerService = inject(LedgerEntryService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialogEl = viewChild<ElementRef<HTMLElement>>('dialogEl');

  readonly isOpen = computed(
    () => this.importService.uploadModalOpen() && this.authService.isAdmin(),
  );
  readonly dragActive = signal(false);
  readonly busy = signal(false);
  readonly progress = signal<ExcelImportProgress | null>(null);

  private dragDepth = 0;
  private wasOpen = false;
  private previousFocus: HTMLElement | null = null;
  private doneTimer: ReturnType<typeof setTimeout> | null = null;
  private activeUploadSub: Subscription | null = null;
  private pendingDoneResponse: AssetImportResponse | null = null;

  constructor() {
    effect(() => {
      const open = this.isOpen();
      if (open && !this.wasOpen) {
        this.wasOpen = true;
        this.dragDepth = 0;
        this.dragActive.set(false);
        this.previousFocus =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        afterNextRender(
          () => {
            const dialog = this.dialogEl()?.nativeElement;
            const dropzone = dialog?.querySelector<HTMLButtonElement>(
              '[data-import-dropzone]:not(:disabled)',
            );
            (dropzone ?? dialog)?.focus();
          },
          { injector: this.injector },
        );
      } else if (!open && this.wasOpen) {
        this.wasOpen = false;
        this.flushPendingCompletionToast();
        this.cancelActiveUpload();
        this.clearDoneTimer();
        this.busy.set(false);
        this.progress.set(null);
        this.dragDepth = 0;
        this.dragActive.set(false);
        this.restoreFocus();
      }
    });

    this.destroyRef.onDestroy(() => {
      this.flushPendingCompletionToast();
      this.cancelActiveUpload();
      this.clearDoneTimer();
      this.restoreFocus();
    });
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    if (!this.isOpen()) {
      return;
    }
    event.stopImmediatePropagation();
    this.requestClose();
  }

  onDialogTab(event: Event): void {
    if (!(event instanceof KeyboardEvent)) {
      return;
    }
    const dialog = this.dialogEl()?.nativeElement;
    if (!dialog) {
      return;
    }
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>(
        '[data-import-close]:not(:disabled), [data-import-dropzone]:not(:disabled)',
      ),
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
    } else if (!active || active === last || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  requestClose(): void {
    if (this.busy()) {
      return;
    }
    this.clearDoneTimer();
    this.dragDepth = 0;
    this.dragActive.set(false);
    this.progress.set(null);
    this.importService.closeUploadModal();
    this.wasOpen = false;
    this.restoreFocus();
  }

  onDragEnter(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth++;
    this.dragActive.set(true);
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) {
      this.dragActive.set(false);
    }
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth = 0;
    this.dragActive.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      this.handleFile(file);
    }
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      this.handleFile(file);
    }
  }

  handleFile(file: File): void {
    if (this.busy()) {
      return;
    }

    const normalizedName = file.name.trim().toLowerCase();
    if (!normalizedName.endsWith('.xlsx')) {
      this.importService.closeUploadModal();
      this.toastService.showError({
        title: 'Непідтримуваний формат файлу',
        detail: `Обрано «${file.name}». Потрібен файл Excel у форматі .xlsx.`,
      });
      return;
    }

    if (file.size === 0) {
      this.importService.closeUploadModal();
      this.toastService.showError({
        title: 'Файл порожній',
        detail: `Обрано порожній файл «${file.name}». Оберіть непорожній файл .xlsx.`,
      });
      return;
    }

    this.busy.set(true);
    this.pendingDoneResponse = null;
    this.cancelActiveUpload();
    this.clearDoneTimer();
    this.dialogEl()?.nativeElement.focus();

    this.activeUploadSub = this.importService
      .importExcelWithProgress(file)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (event) => {
          this.progress.set(event);
          if (event.stage === 'done' && event.response) {
            this.activeUploadSub = null;
            const result = event.response;
            this.pendingDoneResponse = result;
            this.ledgerService.resetAfterImport();
            this.doneTimer = setTimeout(() => {
              this.doneTimer = null;
              this.pendingDoneResponse = null;
              this.busy.set(false);
              this.progress.set(null);
              this.importService.closeUploadModal();
              this.emitCompletionToast(result);
            }, 350);
          }
        },
        error: (error: unknown) => {
          this.activeUploadSub = null;
          this.pendingDoneResponse = null;
          this.busy.set(false);
          this.progress.set(null);
          this.importService.closeUploadModal();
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

  private emitCompletionToast(result: AssetImportResponse): void {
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

  private flushPendingCompletionToast(): void {
    const pending = this.pendingDoneResponse;
    this.pendingDoneResponse = null;
    if (pending && this.authService.currentUser() !== null) {
      this.emitCompletionToast(pending);
    }
  }

  private cancelActiveUpload(): void {
    if (this.activeUploadSub !== null) {
      this.activeUploadSub.unsubscribe();
      this.activeUploadSub = null;
    }
  }

  private restoreFocus(): void {
    const target = this.previousFocus;
    this.previousFocus = null;
    if (target && target.isConnected) {
      target.focus();
    }
  }

  private clearDoneTimer(): void {
    if (this.doneTimer !== null) {
      clearTimeout(this.doneTimer);
      this.doneTimer = null;
    }
  }
}
