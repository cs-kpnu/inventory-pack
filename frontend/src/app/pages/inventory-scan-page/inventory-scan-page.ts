import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, timer } from 'rxjs';
import {
  LucideAlertCircle,
  LucideArrowLeft,
  LucideCamera,
  LucideCameraOff,
  LucideCheck,
  LucideCircleCheck,
  LucideDownload,
  LucideInbox,
  LucideQrCode,
  LucideRotateCw,
  LucideTriangleAlert,
  LucideX,
} from '@lucide/angular';
import {
  InventoryScanItemDto,
  InventorySessionDetailDto,
  RecordInventoryScanResponse,
} from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { InventoryExportDialog } from '../../components/inventory-export-dialog/inventory-export-dialog';
import { QrCameraScanner } from '../../components/qr-camera-scanner/qr-camera-scanner';

const POLL_INTERVAL_MS = 3000;
const UA1_PAYLOAD_REGEX = /^UA1:[0-9A-Fa-f]{32}$/i;

export type ScanFeedbackBanner =
  | {
      kind: 'Matched' | 'Duplicate' | 'OutOfScopeMvo' | 'OutOfScopeSubaccount';
      scan: InventoryScanItemDto;
    }
  | {
      kind: 'Error';
      message: string;
      payload?: string;
    };

@Component({
  selector: 'app-inventory-scan-page',
  imports: [
    CommonModule,
    RouterLink,
    QrCameraScanner,
    InventoryExportDialog,
    LucideArrowLeft,
    LucideCamera,
    LucideCameraOff,
    LucideRotateCw,
    LucideCheck,
    LucideCircleCheck,
    LucideDownload,
    LucideTriangleAlert,
    LucideAlertCircle,
    LucideInbox,
    LucideQrCode,
    LucideX,
  ],
  templateUrl: './inventory-scan-page.html',
  host: {
    class: 'flex-1 flex flex-col min-h-0 overflow-hidden bg-white',
  },
})
export class InventoryScanPage {
  private readonly route = inject(ActivatedRoute);
  private readonly inventoryApi = inject(InventoryApiService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly manualInputEl = viewChild<ElementRef<HTMLInputElement>>('manualPayloadInputEl');

  readonly sessionId = signal<string | null>(null);
  readonly session = signal<InventorySessionDetailDto | null>(null);
  readonly loading = signal(true);
  readonly refreshing = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly notFound = signal(false);
  readonly pollError = signal<string | null>(null);
  readonly lastSyncedAt = signal<Date | null>(null);

  readonly confirmCompleteOpen = signal(false);
  readonly completing = signal(false);
  readonly completeError = signal<string | null>(null);
  readonly exportSession = signal<{ id: string; title: string } | null>(null);

  readonly manualPayloadInput = signal('');
  readonly submittingScan = signal(false);
  readonly lastFeedback = signal<ScanFeedbackBanner | null>(null);
  readonly cameraOpen = signal(false);

  private refreshInFlight = false;
  private fetchSubscription: Subscription | null = null;
  private focusTimerId: ReturnType<typeof setTimeout> | null = null;

  readonly isOpen = computed(() => this.session()?.status === 'Open');

  readonly canSubmitManualScan = computed(
    () => this.isOpen() && !this.submittingScan() && this.manualPayloadInput().trim().length > 0,
  );

  readonly progressPercent = computed(() => {
    const current = this.session();
    if (!current || current.registeredInScopeAssets <= 0) {
      return 0;
    }
    return Math.min(100, Math.round((current.matchedScans / current.registeredInScopeAssets) * 100));
  });

  readonly isFullyMatched = computed(() => {
    const current = this.session();
    return (
      current !== null &&
      current.registeredInScopeAssets > 0 &&
      current.matchedScans >= current.registeredInScopeAssets
    );
  });

  readonly totalScans = computed(() => {
    const current = this.session();
    return current ? current.scans.length : 0;
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.cancelInFlightFetch();
      this.clearFocusTimer();
    });

    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.cancelInFlightFetch();
      const id = params.get('id')?.trim() || null;
      this.sessionId.set(id);
      this.session.set(null);
      this.confirmCompleteOpen.set(false);
      this.exportSession.set(null);
      this.completeError.set(null);
      this.pollError.set(null);
      this.notFound.set(false);
      this.manualPayloadInput.set('');
      this.lastFeedback.set(null);
      this.cameraOpen.set(false);

      if (!id) {
        this.loading.set(false);
        this.loadError.set('Не вказано ідентифікатор сесії інвентаризації.');
        return;
      }

      this.fetchSession(id, 'initial');
    });

    timer(POLL_INTERVAL_MS, POLL_INTERVAL_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.pollIfActive();
      });
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (!this.exportSession() && this.confirmCompleteOpen() && !this.completing()) {
      this.cancelCompleteConfirmation();
    }
  }

  @HostListener('document:visibilitychange')
  onVisibilityChange(): void {
    if (!this.isDocumentHidden()) {
      this.pollIfActive();
    }
  }

  refreshNow(): void {
    const id = this.sessionId();
    if (!id || this.refreshInFlight) {
      return;
    }
    this.fetchSession(id, this.session() ? 'manual' : 'initial');
  }

  onManualPayloadInput(value: string): void {
    this.manualPayloadInput.set(value);
  }

  clearManualPayloadInput(): void {
    this.manualPayloadInput.set('');
    this.focusManualInput();
  }

  dismissFeedback(): void {
    this.lastFeedback.set(null);
  }

  toggleCamera(): void {
    if (!this.isOpen()) {
      this.cameraOpen.set(false);
      return;
    }
    this.cameraOpen.update((open) => !open);
  }

  onQrDetected(payload: string): void {
    this.submitScanPayload(payload, 'camera');
  }

  submitManualScan(event: Event): void {
    event.preventDefault();
    this.submitScanPayload(this.manualPayloadInput(), 'manual');
  }

  submitScanPayload(rawPayload: string, source: 'manual' | 'camera' = 'manual'): void {
    const id = this.sessionId();
    if (!id || !this.isOpen() || this.submittingScan()) {
      return;
    }

    const trimmed = rawPayload.trim();
    if (!trimmed) {
      return;
    }

    if (!UA1_PAYLOAD_REGEX.test(trimmed)) {
      this.lastFeedback.set({
        kind: 'Error',
        message: 'Невірний формат QR-коду. Очікується UA1:<32 HEX символи>.',
        payload: trimmed,
      });
      if (source === 'manual') {
        this.focusManualInput(true);
      }
      return;
    }

    const normalizedPayload = trimmed.toUpperCase();
    this.cancelInFlightFetch();
    this.submittingScan.set(true);

    this.inventoryApi
      .recordScan(id, { payload: normalizedPayload })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.submittingScan.set(false);
          if (this.sessionId() !== id) {
            return;
          }

          this.lastFeedback.set({
            kind: response.outcome,
            scan: response.scan,
          });

          if (source === 'manual') {
            this.manualPayloadInput.set('');
            this.focusManualInput();
          }

          this.applyScanResponseLocally(response);
          this.fetchSession(id, 'poll');
        },
        error: (err: unknown) => {
          this.submittingScan.set(false);
          if (this.sessionId() !== id) {
            return;
          }

          const message = this.extractScanErrorMessage(err);
          this.lastFeedback.set({
            kind: 'Error',
            message,
            payload: normalizedPayload,
          });

          if (err instanceof HttpErrorResponse && err.status === 409) {
            this.fetchSession(id, 'poll');
          } else if (source === 'manual') {
            this.focusManualInput(true);
          }
        },
      });
  }

  openExportDialog(target?: InventorySessionDetailDto): void {
    const current = target ?? this.session();
    if (!current) {
      return;
    }
    this.exportSession.set({ id: current.id, title: current.title });
  }

  closeExportDialog(): void {
    this.exportSession.set(null);
  }

  requestCompleteConfirmation(): void {
    if (!this.isOpen() || this.completing()) {
      return;
    }
    this.completeError.set(null);
    this.confirmCompleteOpen.set(true);
  }

  cancelCompleteConfirmation(): void {
    if (this.completing()) {
      return;
    }
    this.confirmCompleteOpen.set(false);
    this.completeError.set(null);
  }

  confirmCompleteSession(): void {
    const id = this.sessionId();
    if (!id || !this.isOpen() || this.completing()) {
      return;
    }

    this.cancelInFlightFetch();
    this.completing.set(true);
    this.completeError.set(null);

    this.inventoryApi
      .completeSession(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (summary) => {
          this.completing.set(false);
          if (this.sessionId() !== id) {
            return;
          }
          this.confirmCompleteOpen.set(false);
          this.cameraOpen.set(false);
          this.pollError.set(null);
          this.session.update((current) =>
            current
              ? {
                  ...current,
                  status: summary.status,
                  completedAt: summary.completedAt,
                }
              : current,
          );
          this.lastSyncedAt.set(new Date());
        },
        error: (err: unknown) => {
          this.completing.set(false);
          if (this.sessionId() !== id) {
            return;
          }
          this.completeError.set(
            this.extractErrorMessage(err, 'Не вдалося завершити сесію інвентаризації.'),
          );
        },
      });
  }

  getOutcomeLabel(scan: InventoryScanItemDto): string {
    switch (scan.outcome) {
      case 'Matched':
        return 'Знайдено';
      case 'OutOfScopeMvo':
        return `Чужа МВО: ${scan.registeredForMvo || 'Не вказано'}`;
      case 'OutOfScopeSubaccount':
        return 'Інший субрахунок';
      case 'Duplicate':
        return 'Дублікат';
    }
  }

  isOutOfScope(scan: InventoryScanItemDto): boolean {
    return scan.outcome === 'OutOfScopeMvo' || scan.outcome === 'OutOfScopeSubaccount';
  }

  private applyScanResponseLocally(response: RecordInventoryScanResponse): void {
    if (response.outcome === 'Duplicate') {
      return;
    }

    this.session.update((current) => {
      if (!current) {
        return current;
      }

      if (current.scans.some((existing) => existing.scanId === response.scan.scanId)) {
        return current;
      }

      const isMatched = response.outcome === 'Matched';
      const isForeign =
        response.outcome === 'OutOfScopeMvo' || response.outcome === 'OutOfScopeSubaccount';

      return {
        ...current,
        matchedScans: current.matchedScans + (isMatched ? 1 : 0),
        outOfScopeScans: current.outOfScopeScans + (isForeign ? 1 : 0),
        scans: [response.scan, ...current.scans],
      };
    });
    this.lastSyncedAt.set(new Date());
  }

  private focusManualInput(selectAll = false): void {
    this.clearFocusTimer();
    this.focusTimerId = setTimeout(() => {
      this.focusTimerId = null;
      const input = this.manualInputEl()?.nativeElement;
      if (!input || input.disabled) {
        return;
      }
      input.focus();
      if (selectAll) {
        input.select();
      }
    }, 0);
  }

  private clearFocusTimer(): void {
    if (this.focusTimerId !== null) {
      clearTimeout(this.focusTimerId);
      this.focusTimerId = null;
    }
  }

  private cancelInFlightFetch(): void {
    if (this.fetchSubscription) {
      this.fetchSubscription.unsubscribe();
      this.fetchSubscription = null;
    }
    this.refreshInFlight = false;
    this.refreshing.set(false);
  }

  private pollIfActive(): void {
    const id = this.sessionId();
    if (
      !id ||
      this.isDocumentHidden() ||
      this.session()?.status !== 'Open' ||
      this.refreshInFlight ||
      this.submittingScan() ||
      this.completing()
    ) {
      return;
    }

    this.fetchSession(id, 'poll');
  }

  private fetchSession(id: string, mode: 'initial' | 'manual' | 'poll'): void {
    this.cancelInFlightFetch();
    this.refreshInFlight = true;

    if (mode === 'initial') {
      this.loading.set(true);
      this.loadError.set(null);
      this.notFound.set(false);
    } else if (mode === 'manual') {
      this.refreshing.set(true);
      this.pollError.set(null);
    }

    const subscription = this.inventoryApi
      .getSession(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          this.fetchSubscription = null;
          this.refreshInFlight = false;
          this.loading.set(false);
          this.refreshing.set(false);

          if (this.sessionId() !== id) {
            return;
          }

          this.session.set(detail);
          if (detail.status !== 'Open') {
            this.cameraOpen.set(false);
          }
          this.loadError.set(null);
          this.pollError.set(null);
          this.notFound.set(false);
          this.lastSyncedAt.set(new Date());
        },
        error: (err: unknown) => {
          this.fetchSubscription = null;
          this.refreshInFlight = false;
          this.loading.set(false);
          this.refreshing.set(false);

          if (this.sessionId() !== id) {
            return;
          }

          if (err instanceof HttpErrorResponse && err.status === 404) {
            this.notFound.set(true);
            this.session.set(null);
            this.loadError.set('Сесію інвентаризації не знайдено.');
            return;
          }

          const message = this.extractErrorMessage(
            err,
            'Не вдалося завантажити дані сесії інвентаризації.',
          );

          if (mode === 'poll' && this.session()) {
            this.pollError.set('Немає зв’язку із сервером — повторна спроба через 3 с.');
          } else if (this.session()) {
            this.pollError.set(message);
          } else {
            this.loadError.set(message);
          }
        },
      });

    this.fetchSubscription = subscription.closed ? null : subscription;
  }

  private isDocumentHidden(): boolean {
    return typeof document !== 'undefined' && document.hidden;
  }

  private extractScanErrorMessage(err: unknown): string {
    const fallback =
      err instanceof HttpErrorResponse
        ? err.status === 404
          ? "Об'єкт з таким QR-кодом не зареєстровано в базі даних."
          : err.status === 409
            ? 'Інвентаризацію вже завершено.'
            : err.status === 400
              ? 'Невірний формат QR-коду. Очікується UA1:<32 HEX символи>.'
              : 'Не вдалося зафіксувати скан.'
        : 'Не вдалося зафіксувати скан.';

    return this.extractErrorMessage(err, fallback);
  }

  private extractErrorMessage(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      const apiError = err.error as { error?: unknown; detail?: unknown } | null;
      if (typeof apiError?.error === 'string' && apiError.error.trim()) {
        return apiError.error;
      }
      if (typeof apiError?.detail === 'string' && apiError.detail.trim()) {
        return apiError.detail;
      }
    }
    return fallback;
  }
}
