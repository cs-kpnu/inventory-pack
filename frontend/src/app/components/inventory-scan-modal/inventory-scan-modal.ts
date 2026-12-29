import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import {
  LucideCamera,
  LucideKeyboard,
  LucideQrCode,
  LucideRotateCw,
  LucideVolume2,
  LucideVolumeX,
  LucideX,
} from '@lucide/angular';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { RecordInventoryScanResponse } from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ScanAudioFeedbackService } from '../../services/scan-audio-feedback.service';
import { ToastService } from '../../services/toast.service';
import { extractApiErrorMessage } from '../../utils/api-error.util';
import {
  getScanOutcomeLabel,
  isOutOfScopeScan,
  UA1_PAYLOAD_REGEX,
} from '../../utils/inventory-scan.util';
import { QrCameraScanner, ReticleFeedbackTone } from '../qr-camera-scanner/qr-camera-scanner';

export type ScanModalTab = 'usb' | 'camera';

const CAMERA_DEDUPE_MS = 1500;
const RETICLE_FLASH_DURATION_MS = 1000;
const SCAN_TOAST_DURATION_MS = 3500;
const SCAN_UNDO_TOAST_DURATION_MS = 7000;
const FOCUSABLE_SELECTOR = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

function isElementVisible(el: HTMLElement): boolean {
  if (el.closest('[inert], [hidden], [aria-hidden="true"]')) {
    return false;
  }
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return true;
  }
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

@Component({
  selector: 'app-inventory-scan-modal',
  imports: [
    BackdropDismissDirective,
    QrCameraScanner,
    LucideQrCode,
    LucideKeyboard,
    LucideCamera,
    LucideRotateCw,
    LucideVolume2,
    LucideVolumeX,
    LucideX,
  ],
  templateUrl: './inventory-scan-modal.html',
  host: { '(document:keydown.escape)': 'onEscapeKey($event)' },
})
export class InventoryScanModal {
  readonly sessionId = input.required<string>();
  readonly sessionTitle = input<string>('');
  readonly returnFocusTo = input<HTMLElement | null>(null);
  readonly onUndoScan = input<((scanId: string, sessionId: string) => void) | null>(null);

  readonly scanRecorded = output<RecordInventoryScanResponse>();
  readonly sessionConflict = output<void>();
  readonly closed = output<void>();

  readonly activeTab = signal<ScanModalTab>('usb');
  readonly payloadInput = signal('');
  readonly submitting = signal(false);
  readonly sessionLocked = signal(false);
  readonly reticleFlash = signal<ReticleFeedbackTone>(null);
  readonly recordedCount = signal(0);

  readonly canSubmitManual = computed(
    () => !this.submitting() && !this.sessionLocked() && this.payloadInput().trim().length > 0,
  );

  private readonly inventoryApi = inject(InventoryApiService);
  private readonly toastService = inject(ToastService);
  protected readonly scanAudio = inject(ScanAudioFeedbackService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialogEl = viewChild<ElementRef<HTMLElement>>('dialogEl');
  private readonly scanInputEl = viewChild<ElementRef<HTMLInputElement>>('scanInputEl');

  private scanSub: Subscription | null = null;
  private reticleFlashTimer: ReturnType<typeof setTimeout> | null = null;
  private lastCameraScan: { payload: string; at: number } | null = null;
  private returnFocus: HTMLElement | null =
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

  constructor() {
    afterNextRender(() => {
      const input = this.scanInputEl()?.nativeElement;
      if (input?.isConnected && !input.disabled) {
        input.focus();
      } else {
        this.dialogEl()?.nativeElement.focus();
      }
    });

    this.destroyRef.onDestroy(() => {
      this.scanSub?.unsubscribe();
      this.scanSub = null;
      this.clearReticleFlash();
      this.restoreFocus();
    });
  }

  switchTab(tab: ScanModalTab): void {
    if (this.activeTab() === tab || this.submitting()) return;
    this.activeTab.set(tab);
    this.clearReticleFlash();
    if (tab === 'usb') this.focusScanInput();
  }

  onTabKeydown(event: KeyboardEvent): void {
    if (this.submitting()) return;
    const next: ScanModalTab | null =
      event.key === 'ArrowRight' || event.key === 'ArrowLeft'
        ? this.activeTab() === 'usb' ? 'camera' : 'usb'
        : event.key === 'Home' ? 'usb' : event.key === 'End' ? 'camera' : null;
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    this.switchTab(next);
    this.dialogEl()?.nativeElement.querySelector<HTMLButtonElement>(`[data-scan-tab="${next}"]`)?.focus();
  }

  onPayloadInput(value: string): void {
    this.payloadInput.set(value);
  }

  submitManual(event: Event): void {
    event.preventDefault();
    this.scanAudio.unlock();
    this.submitPayload(this.payloadInput(), 'usb');
  }

  onCameraScan(payload: string): void {
    if (this.submitting() || this.sessionLocked()) return;
    const normalized = payload.trim().toUpperCase();
    const now = Date.now();
    if (this.lastCameraScan?.payload === normalized && now - this.lastCameraScan.at < CAMERA_DEDUPE_MS) {
      return;
    }
    this.lastCameraScan = { payload: normalized, at: now };
    this.submitPayload(normalized, 'camera');
  }

  requestClose(): void {
    if (!this.submitting()) this.closed.emit();
  }

  onEscapeKey(event: Event): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    this.requestClose();
  }

  onDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') event.stopPropagation();
    if (event.key !== 'Tab') return;
    const dialog = this.dialogEl()?.nativeElement;
    if (!dialog) return;

    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (el) =>
        el.tabIndex >= 0 &&
        !(el as HTMLButtonElement | HTMLInputElement).disabled &&
        isElementVisible(el),
    );
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (event.shiftKey && (!active || active === first || active === dialog || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!active || active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  private submitPayload(raw: string, source: ScanModalTab): void {
    if (this.submitting() || this.sessionLocked()) return;
    const trimmed = raw.trim();
    if (!trimmed) return;

    if (!UA1_PAYLOAD_REGEX.test(trimmed)) {
      this.scanAudio.playError();
      this.toastService.showError({
        title: 'Невірний формат QR-коду. Очікується UA1:<32 HEX символи>.',
        monoDetail: trimmed,
      });
      if (source === 'usb') this.focusScanInput(true);
      return;
    }

    const normalized = trimmed.toUpperCase();
    this.submitting.set(true);
    this.scanSub?.unsubscribe();
    this.scanSub = this.inventoryApi
      .recordScan(this.sessionId(), { payload: normalized })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.submitting.set(false);
          this.scanAudio.playOutcome(response.outcome);
          this.emitScanToast(response);
          if (source === 'camera') {
            this.triggerReticleFlash(
              response.outcome === 'Matched'
                ? 'emerald'
                : response.outcome === 'Duplicate'
                  ? 'sky'
                  : 'amber',
            );
          }
          if (response.outcome !== 'Duplicate') this.recordedCount.update((c) => c + 1);
          if (source === 'usb') {
            this.payloadInput.set('');
            this.focusScanInput();
          }
          this.scanRecorded.emit(response);
        },
        error: (err: unknown) => {
          this.submitting.set(false);
          if (err instanceof HttpErrorResponse && err.status === 401) return;
          this.scanAudio.playError();
          const status = err instanceof HttpErrorResponse ? err.status : -1;
          const fallback =
            status === 404
              ? "Об'єкт з таким QR-кодом не зареєстровано в базі даних."
              : status === 409
                ? 'Інвентаризацію вже завершено.'
                : status === 400
                  ? 'Невірний формат QR-коду. Очікується UA1:<32 HEX символи>.'
                  : 'Не вдалося зафіксувати скан.';
          this.toastService.showError({
            title: extractApiErrorMessage(err, fallback),
            monoDetail: normalized,
          });
          if (source === 'camera') {
            this.triggerReticleFlash('red');
          }
          if (status === 409) {
            this.sessionLocked.set(true);
            this.sessionConflict.emit();
          } else if (source === 'usb') {
            this.focusScanInput(true);
          }
        },
      });
  }

  private emitScanToast(response: RecordInventoryScanResponse): void {
    const scan = response.scan;
    const targetSessionId = this.sessionId();
    const undoFn = this.onUndoScan();
    const canUndo = response.outcome !== 'Duplicate' && undoFn !== null;
    const monoDetail =
      `${scan.code} · ${scan.payload}` +
      (isOutOfScopeScan(scan) && scan.subaccount ? ` · Рах. ${scan.subaccount}` : '');
    const title = response.outcome === 'Duplicate' ? 'Дублікат' : getScanOutcomeLabel(scan);
    const toastInput = {
      title,
      detail: scan.name,
      monoDetail,
      durationMs: canUndo ? SCAN_UNDO_TOAST_DURATION_MS : SCAN_TOAST_DURATION_MS,
      ...(canUndo
        ? {
            actionLabel: 'Скасувати',
            onAction: () => undoFn(scan.scanId, targetSessionId),
          }
        : {}),
    };

    if (response.outcome === 'Matched') {
      this.toastService.showSuccess(toastInput);
    } else if (response.outcome === 'Duplicate') {
      this.toastService.showInfo(toastInput);
    } else {
      this.toastService.showWarning(toastInput);
    }
  }

  private triggerReticleFlash(tone: Exclude<ReticleFeedbackTone, null>): void {
    this.clearReticleFlash();
    this.reticleFlash.set(tone);
    this.reticleFlashTimer = setTimeout(() => {
      this.reticleFlashTimer = null;
      this.reticleFlash.set(null);
    }, RETICLE_FLASH_DURATION_MS);
  }

  private clearReticleFlash(): void {
    if (this.reticleFlashTimer !== null) {
      clearTimeout(this.reticleFlashTimer);
      this.reticleFlashTimer = null;
    }
    this.reticleFlash.set(null);
  }

  private focusScanInput(selectAll = false): void {
    afterNextRender(
      () => {
        const input = this.scanInputEl()?.nativeElement;
        if (!input?.isConnected || input.disabled) return;
        input.focus();
        if (selectAll) input.select();
      },
      { injector: this.injector },
    );
  }

  private restoreFocus(): void {
    const target = this.returnFocusTo() ?? this.returnFocus;
    this.returnFocus = null;
    if (!target?.isConnected) return;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const dialog = this.dialogEl()?.nativeElement;
    if (!active || active === document.body || (dialog && dialog.contains(active))) {
      target.focus();
    }
  }
}
