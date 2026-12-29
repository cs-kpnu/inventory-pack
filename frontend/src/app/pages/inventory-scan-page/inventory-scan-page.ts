import {
  Component,
  computed,
  DestroyRef,
  effect,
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
  LucideChevronDown,
  LucideCircleCheck,
  LucideEllipsis,
  LucideKeyboard,
  LucideListChecks,
  LucideQrCode,
  LucideRotateCw,
  LucideTriangleAlert,
  LucideWifiOff,
} from '@lucide/angular';
import {
  InventorySessionDetailDto,
  InventorySessionSummaryDto,
  RecordInventoryScanResponse,
} from '../../models/inventory.model';
import { AuthService } from '../../services/auth.service';
import { InventoryApiService } from '../../services/inventory-api.service';
import { MobileChromeService } from '../../services/mobile-chrome.service';
import { ScanAudioFeedbackService } from '../../services/scan-audio-feedback.service';
import { ToastService } from '../../services/toast.service';
import { extractApiErrorMessage } from '../../utils/api-error.util';
import { InventoryExportDialog } from '../../components/inventory-export-dialog/inventory-export-dialog';
import { InventoryReopenDialog } from '../../components/inventory-reopen-dialog/inventory-reopen-dialog';
import {
  QrCameraScanner,
  ReticleFeedbackTone,
} from '../../components/qr-camera-scanner/qr-camera-scanner';
import { formatHudScopeSubtitle, normalizeScopeList } from '../../utils/inventory-scope.util';
import {
  canCancelInventoryScan,
  MobileScanSheet,
  ScanFeedbackBanner,
} from '../../utils/inventory-scan.util';
import { InventoryMobileScanFeed } from '../../components/inventory-mobile-scan-feed/inventory-mobile-scan-feed';
import { InventoryMobileRemainingList } from '../../components/inventory-mobile-remaining-list/inventory-mobile-remaining-list';
import { InventoryMobileScanToast } from '../../components/inventory-mobile-scan-toast/inventory-mobile-scan-toast';
import { InventoryMobileSheets } from '../../components/inventory-mobile-sheets/inventory-mobile-sheets';
import { InventoryDesktopWorkspace } from '../../components/inventory-desktop-workspace/inventory-desktop-workspace';

const POLL_INTERVAL_MS = 3000;
const MOBILE_TOAST_DURATION_MS = 5000;
const MOBILE_UNDO_TOAST_DURATION_MS = 6500;
const RETICLE_FLASH_DURATION_MS = 600;
const MOBILE_MEDIA_QUERY = '(max-width: 767px)';
const UA1_PAYLOAD_REGEX = /^UA1:[0-9A-Fa-f]{32}$/i;

export type { MobileScanSheet, ScanFeedbackBanner };

@Component({
  selector: 'app-inventory-scan-page',
  imports: [
    CommonModule,
    RouterLink,
    QrCameraScanner,
    InventoryExportDialog,
    InventoryReopenDialog,
    InventoryMobileScanFeed,
    InventoryMobileRemainingList,
    InventoryMobileScanToast,
    InventoryMobileSheets,
    InventoryDesktopWorkspace,
    LucideArrowLeft,
    LucideCamera,
    LucideCameraOff,
    LucideChevronDown,
    LucideEllipsis,
    LucideKeyboard,
    LucideListChecks,
    LucideRotateCw,
    LucideCircleCheck,
    LucideTriangleAlert,
    LucideAlertCircle,
    LucideQrCode,
    LucideWifiOff,
  ],
  templateUrl: './inventory-scan-page.html',
  host: {
    class: 'relative flex-1 flex flex-col min-h-0 overflow-hidden bg-white',
  },
})
export class InventoryScanPage {
  private readonly route = inject(ActivatedRoute);
  protected readonly auth = inject(AuthService);
  private readonly inventoryApi = inject(InventoryApiService);
  private readonly mobileChrome = inject(MobileChromeService);
  private readonly scanAudio = inject(ScanAudioFeedbackService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly manualInputEl = viewChild<ElementRef<HTMLInputElement>>('manualPayloadInputEl');
  readonly mobileScanner = viewChild<QrCameraScanner>('mobileScanner');

  readonly isMobileViewport = signal(false);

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
  readonly reopenDialogOpen = signal(false);
  readonly cancelingScanId = signal<string | null>(null);
  readonly exportSession = signal<{ id: string; title: string } | null>(null);

  readonly manualPayloadInput = signal('');
  readonly submittingScan = signal(false);
  readonly lastFeedback = signal<ScanFeedbackBanner | null>(null);
  readonly cameraOpen = signal(false);

  readonly activeMobileSheet = signal<MobileScanSheet>(null);
  readonly mobileScansSheetTab = signal<'scans' | 'remaining'>('scans');
  readonly mobileCompletedTab = signal<'scans' | 'remaining'>('remaining');
  readonly mobileRemainingRefreshVersion = signal<number>(0);
  readonly mobileCameraStopped = signal(false);
  readonly mobileToastVisible = signal(false);
  readonly reticleFlash = signal<ReticleFeedbackTone>(null);

  private refreshInFlight = false;
  private sessionGeneration = 0;
  private fetchSubscription: Subscription | null = null;
  private focusTimerId: ReturnType<typeof setTimeout> | null = null;
  private mobileToastTimerId: ReturnType<typeof setTimeout> | null = null;
  private reticleFlashTimerId: ReturnType<typeof setTimeout> | null = null;

  readonly isOpen = computed(() => this.session()?.status === 'Open');

  readonly canUndoLastFeedback = computed(() => {
    const fb = this.lastFeedback();
    if (
      !fb ||
      fb.kind === 'Duplicate' ||
      fb.kind === 'Error' ||
      !fb.scan.scanId
    ) {
      return false;
    }
    return canCancelInventoryScan({
      sessionStatus: this.session()?.status,
      isAdmin: this.auth.isAdmin(),
      currentUserId: this.auth.currentUser()?.id ?? null,
      scannedByUserId: fb.scan.scannedByUserId ?? null,
      scannedAt: fb.scan.scannedAt,
      nowMs: Date.now(),
    });
  });

  readonly isMobileCameraActive = computed(() => this.isMobileViewport() && this.isOpen());

  readonly anyMobileSheetOpen = computed(
    () =>
      this.activeMobileSheet() !== null ||
      this.confirmCompleteOpen() ||
      this.reopenDialogOpen() ||
      this.exportSession() !== null,
  );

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

  readonly remainingTagsCount = computed(() => {
    const current = this.session();
    return current ? Math.max(0, current.registeredInScopeAssets - current.matchedScans) : 0;
  });

  readonly hudScopeSubtitle = computed(() => {
    const current = this.session();
    return current ? formatHudScopeSubtitle(current) : '';
  });

  readonly completedHeaderSubtitle = computed(() => {
    const current = this.session();
    if (!current) {
      return '';
    }
    if (current.registeredInScopeAssets > 0) {
      return `Завершено · ${current.matchedScans}/${current.registeredInScopeAssets} (${this.progressPercent()}%)`;
    }
    return 'Завершено · Без міток';
  });

  readonly scopeMvoList = computed(() => {
    const current = this.session();
    return current ? normalizeScopeList(current.scopeMvo, current.scopeMvos) : [];
  });

  readonly scopeSubaccountList = computed(() => {
    const current = this.session();
    return current ? normalizeScopeList(current.scopeSubaccount, current.scopeSubaccounts) : [];
  });

  constructor() {
    this.setupViewportWatcher();

    effect(() => {
      this.mobileChrome.setDarkBottomNav(this.isMobileCameraActive());
    });

    this.destroyRef.onDestroy(() => {
      this.cancelInFlightFetch();
      this.clearFocusTimer();
      this.clearMobileToastTimer();
      this.clearReticleFlashTimer();
      this.mobileChrome.setDarkBottomNav(false);
    });

    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.cancelInFlightFetch();
      const id = params.get('id')?.trim() || null;
      this.sessionGeneration += 1;
      this.cancelingScanId.set(null);
      this.sessionId.set(id);
      this.session.set(null);
      this.confirmCompleteOpen.set(false);
      this.reopenDialogOpen.set(false);
      this.exportSession.set(null);
      this.activeMobileSheet.set(null);
      this.mobileScansSheetTab.set('scans');
      this.mobileCompletedTab.set('remaining');
      this.mobileCameraStopped.set(false);
      this.pollError.set(null);
      this.notFound.set(false);
      this.manualPayloadInput.set('');
      this.lastFeedback.set(null);
      this.mobileToastVisible.set(false);
      this.reticleFlash.set(null);
      this.cameraOpen.set(false);

      if (!id) {
        this.loading.set(false);
        this.loadError.set('Не вказано ідентифікатор сесії інвентаризації.');
        return;
      }

      if (this.isMobileViewport()) {
        this.fetchSession(id, 'initial');
      } else {
        this.loading.set(false);
      }
    });

    timer(POLL_INTERVAL_MS, POLL_INTERVAL_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.pollIfActive();
      });
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.exportSession() || this.reopenDialogOpen()) {
      return;
    }
    if (this.confirmCompleteOpen() && !this.completing()) {
      this.cancelCompleteConfirmation();
      return;
    }
    if (this.activeMobileSheet() !== null) {
      this.closeMobileSheet();
    }
  }

  @HostListener('document:visibilitychange')
  onVisibilityChange(): void {
    if (!this.isDocumentHidden()) {
      this.pollIfActive();
    }
  }

  refreshNow(): void {
    if (!this.isMobileViewport()) {
      return;
    }
    const id = this.sessionId();
    if (!id || this.refreshInFlight) {
      return;
    }
    this.fetchSession(id, this.session() ? 'manual' : 'initial');
  }

  openMobileSheet(sheet: Exclude<MobileScanSheet, null>): void {
    this.activeMobileSheet.set(sheet);
  }

  openMobileScansTab(tab: 'scans' | 'remaining'): void {
    this.mobileScansSheetTab.set(tab);
    this.openMobileSheet('scans');
  }

  setMobileScansSheetTab(tab: 'scans' | 'remaining'): void {
    this.mobileScansSheetTab.set(tab);
  }

  setMobileCompletedTab(tab: 'scans' | 'remaining'): void {
    this.mobileCompletedTab.set(tab);
  }

  onPrefillManualPayload(payload: string): void {
    this.manualPayloadInput.set(payload);
    this.openMobileSheet('manual');
  }

  closeMobileSheet(): void {
    this.activeMobileSheet.set(null);
  }

  stopMobileCamera(): void {
    this.mobileCameraStopped.set(true);
  }

  resumeMobileCamera(): void {
    this.mobileCameraStopped.set(false);
  }

  onManualPayloadInput(value: string): void {
    this.manualPayloadInput.set(value);
  }

  clearManualPayloadInput(): void {
    this.manualPayloadInput.set('');
    if (!this.isMobileViewport()) {
      this.focusManualInput();
    }
  }

  dismissFeedback(): void {
    this.clearMobileToastTimer();
    this.mobileToastVisible.set(false);
    this.lastFeedback.set(null);
  }

  onUndoLastScan(): void {
    const fb = this.lastFeedback();
    if (!fb || fb.kind === 'Duplicate' || fb.kind === 'Error' || !this.canUndoLastFeedback()) {
      return;
    }
    this.cancelScan(fb.scan.scanId);
  }

  cancelScan(scanId: string): void {
    const id = this.sessionId();
    if (!id || this.cancelingScanId() !== null) {
      return;
    }
    const generation = this.sessionGeneration;
    this.cancelInFlightFetch();
    this.cancelingScanId.set(scanId);

    this.inventoryApi
      .deleteScan(id, scanId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (summary) => {
          if (this.sessionGeneration !== generation || this.sessionId() !== id) {
            return;
          }
          this.cancelingScanId.set(null);
          const fb = this.lastFeedback();
          if (fb && fb.kind !== 'Error' && fb.scan.scanId === scanId) {
            this.dismissFeedback();
          }
          this.session.update((current) =>
            current
              ? {
                  ...current,
                  status: summary.status,
                  completedAt: summary.completedAt,
                  matchedScans: summary.matchedScans,
                  outOfScopeScans: summary.outOfScopeScans,
                  registeredInScopeAssets: summary.registeredInScopeAssets,
                  expectedLedgerRows: summary.expectedLedgerRows ?? current.expectedLedgerRows,
                  scans: current.scans.filter((s) => s.scanId !== scanId),
                }
              : current,
          );
          this.mobileRemainingRefreshVersion.update((v) => v + 1);
          this.lastSyncedAt.set(new Date());
          this.toast.showSuccess({ title: 'Скан скасовано' });
          this.fetchSession(id, 'poll');
        },
        error: (err: unknown) => {
          if (this.sessionGeneration !== generation || this.sessionId() !== id) {
            return;
          }
          this.cancelingScanId.set(null);
          if (err instanceof HttpErrorResponse && err.status === 401) {
            return;
          }
          if (err instanceof HttpErrorResponse && err.status === 404) {
            const fb = this.lastFeedback();
            if (fb && fb.kind !== 'Error' && fb.scan.scanId === scanId) {
              this.dismissFeedback();
            }
            this.mobileRemainingRefreshVersion.update((v) => v + 1);
            this.fetchSession(id, 'poll');
            this.toast.showInfo({ title: 'Скан уже скасовано' });
            return;
          }
          if (err instanceof HttpErrorResponse && (err.status === 403 || err.status === 409)) {
            this.mobileRemainingRefreshVersion.update((v) => v + 1);
            this.fetchSession(id, 'poll');
          }
          this.toast.showError({
            title: extractApiErrorMessage(err, 'Не вдалося скасувати скан.'),
          });
        },
      });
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
    this.scanAudio.unlock();
    this.submitScanPayload(this.manualPayloadInput(), 'manual');
  }

  submitMobileManualScan(event: Event): void {
    event.preventDefault();
    const payload = this.manualPayloadInput();
    if (!payload.trim() || !this.isOpen() || this.submittingScan()) {
      return;
    }
    this.scanAudio.unlock();
    this.activeMobileSheet.set(null);
    this.submitScanPayload(payload, 'manual');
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
      this.scanAudio.playError();
      this.setFeedbackWithMobileEffects(
        {
          kind: 'Error',
          message: 'Невірний формат QR-коду. Очікується UA1:<32 HEX символи>.',
          payload: trimmed,
        },
        'red',
      );
      if (source === 'manual' && !this.isMobileViewport()) {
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

          this.scanAudio.playOutcome(response.outcome);
          this.setFeedbackWithMobileEffects(
            {
              kind: response.outcome,
              scan: response.scan,
            },
            this.mapOutcomeToReticleTone(response.outcome),
          );

          if (source === 'manual') {
            this.manualPayloadInput.set('');
            if (!this.isMobileViewport()) {
              this.focusManualInput();
            }
          }

          this.applyScanResponseLocally(response);
          this.fetchSession(id, 'poll');
        },
        error: (err: unknown) => {
          this.submittingScan.set(false);
          if (this.sessionId() !== id) {
            return;
          }

          if (!(err instanceof HttpErrorResponse && err.status === 401)) {
            this.scanAudio.playError();
          }

          const message = this.extractScanErrorMessage(err);
          this.setFeedbackWithMobileEffects(
            {
              kind: 'Error',
              message,
              payload: normalizedPayload,
            },
            'red',
          );

          if (err instanceof HttpErrorResponse && err.status === 409) {
            this.fetchSession(id, 'poll');
          } else if (source === 'manual' && !this.isMobileViewport()) {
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
    this.activeMobileSheet.set(null);
    this.exportSession.set({ id: current.id, title: current.title });
  }

  closeExportDialog(): void {
    this.exportSession.set(null);
  }

  requestCompleteConfirmation(): void {
    if (!this.isOpen() || this.completing()) {
      return;
    }
    this.activeMobileSheet.set(null);
    this.confirmCompleteOpen.set(true);
  }

  onViewRemainingFromComplete(): void {
    this.confirmCompleteOpen.set(false);
    this.openMobileScansTab('remaining');
  }

  openReopenDialog(): void {
    const current = this.session();
    if (!current || current.status !== 'Completed' || !this.auth.isAdmin()) {
      return;
    }
    this.activeMobileSheet.set(null);
    this.reopenDialogOpen.set(true);
  }

  closeReopenDialog(): void {
    this.reopenDialogOpen.set(false);
  }

  onSessionReopened(updated: InventorySessionSummaryDto): void {
    this.reopenDialogOpen.set(false);
    if (this.sessionId() !== updated.id) {
      return;
    }
    this.session.update((prev) =>
      prev
        ? {
            ...prev,
            status: updated.status,
            completedAt: updated.completedAt,
            matchedScans: updated.matchedScans,
            outOfScopeScans: updated.outOfScopeScans,
            registeredInScopeAssets: updated.registeredInScopeAssets,
            expectedLedgerRows: updated.expectedLedgerRows ?? prev.expectedLedgerRows,
          }
        : prev,
    );
    this.activeMobileSheet.set(null);
    this.confirmCompleteOpen.set(false);
    this.mobileCameraStopped.set(false);
    this.mobileCompletedTab.set('remaining');
    this.pollError.set(null);
    this.lastSyncedAt.set(new Date());
    this.mobileRemainingRefreshVersion.update((v) => v + 1);
    this.toast.showSuccess({ title: 'Сесію відкрито знову' });
    this.fetchSession(updated.id, 'poll');
  }

  cancelCompleteConfirmation(): void {
    if (this.completing()) {
      return;
    }
    this.confirmCompleteOpen.set(false);
  }

  confirmCompleteSession(): void {
    const id = this.sessionId();
    if (!id || !this.isOpen() || this.completing()) {
      return;
    }

    this.cancelInFlightFetch();
    this.completing.set(true);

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
          this.activeMobileSheet.set(null);
          this.cameraOpen.set(false);
          this.mobileToastVisible.set(false);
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
          if (err instanceof HttpErrorResponse && err.status === 401) {
            return;
          }
          const fallback = 'Не вдалося завершити сесію інвентаризації.';
          const detail = this.extractErrorMessage(err, fallback);
          this.toast.showError(
            detail === fallback
              ? { title: fallback }
              : { title: 'Не вдалося завершити сесію інвентаризації', detail },
          );
        },
      });
  }

  private setupViewportWatcher(): void {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      this.isMobileViewport.set(false);
      return;
    }

    const mql = window.matchMedia(MOBILE_MEDIA_QUERY);
    this.isMobileViewport.set(mql.matches);

    const onChange = (event: MediaQueryListEvent) => {
      this.isMobileViewport.set(event.matches);
      if (event.matches) {
        const id = this.sessionId();
        if (id && !this.refreshInFlight) {
          this.fetchSession(id, this.session() ? 'poll' : 'initial');
        }
      } else {
        this.cancelInFlightFetch();
      }
    };

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      this.destroyRef.onDestroy(() => mql.removeEventListener('change', onChange));
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(onChange);
      this.destroyRef.onDestroy(() => mql.removeListener(onChange));
    }
  }

  private setFeedbackWithMobileEffects(
    banner: ScanFeedbackBanner,
    tone: ReticleFeedbackTone,
  ): void {
    this.lastFeedback.set(banner);
    if (!this.isMobileViewport()) {
      return;
    }

    this.triggerReticleFlash(tone);
    this.showMobileToast(
      this.canUndoLastFeedback() ? MOBILE_UNDO_TOAST_DURATION_MS : MOBILE_TOAST_DURATION_MS,
    );
  }

  private mapOutcomeToReticleTone(
    outcome: RecordInventoryScanResponse['outcome'],
  ): ReticleFeedbackTone {
    switch (outcome) {
      case 'Matched':
        return 'emerald';
      case 'Duplicate':
        return 'sky';
      case 'OutOfScopeMvo':
      case 'OutOfScopeSubaccount':
        return 'amber';
    }
  }

  private showMobileToast(durationMs = MOBILE_TOAST_DURATION_MS): void {
    this.clearMobileToastTimer();
    this.mobileToastVisible.set(true);
    this.mobileToastTimerId = setTimeout(() => {
      this.mobileToastTimerId = null;
      this.mobileToastVisible.set(false);
    }, durationMs);
  }

  private triggerReticleFlash(tone: ReticleFeedbackTone): void {
    this.clearReticleFlashTimer();
    this.reticleFlash.set(tone);
    this.reticleFlashTimerId = setTimeout(() => {
      this.reticleFlashTimerId = null;
      this.reticleFlash.set(null);
    }, RETICLE_FLASH_DURATION_MS);
  }

  private clearMobileToastTimer(): void {
    if (this.mobileToastTimerId !== null) {
      clearTimeout(this.mobileToastTimerId);
      this.mobileToastTimerId = null;
    }
  }

  private clearReticleFlashTimer(): void {
    if (this.reticleFlashTimerId !== null) {
      clearTimeout(this.reticleFlashTimerId);
      this.reticleFlashTimerId = null;
    }
  }

  private applyScanResponseLocally(response: RecordInventoryScanResponse): void {
    if (response.outcome === 'Duplicate') {
      return;
    }

    let matchedIncremented = false;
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
      matchedIncremented = isMatched || isForeign;

      return {
        ...current,
        matchedScans: current.matchedScans + (isMatched ? 1 : 0),
        outOfScopeScans: current.outOfScopeScans + (isForeign ? 1 : 0),
        scans: [response.scan, ...current.scans],
      };
    });
    if (matchedIncremented) {
      this.mobileRemainingRefreshVersion.update((v) => v + 1);
    }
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
    if (!this.isMobileViewport()) {
      return;
    }
    const id = this.sessionId();
    if (
      !id ||
      this.isDocumentHidden() ||
      this.session()?.status !== 'Open' ||
      this.refreshInFlight ||
      this.submittingScan() ||
      this.cancelingScanId() !== null ||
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

          const previous = this.session();
          this.session.set(detail);
          if (
            previous &&
            previous.id === detail.id &&
            (previous.matchedScans !== detail.matchedScans ||
              previous.outOfScopeScans !== detail.outOfScopeScans ||
              previous.registeredInScopeAssets !== detail.registeredInScopeAssets ||
              previous.scans.length !== detail.scans.length)
          ) {
            this.mobileRemainingRefreshVersion.update((v) => v + 1);
          }
          if (detail.status !== 'Open') {
            this.cameraOpen.set(false);
            this.mobileToastVisible.set(false);
            this.confirmCompleteOpen.set(false);
            const activeSheet = this.activeMobileSheet();
            if (activeSheet === 'manual' || activeSheet === 'scans') {
              this.activeMobileSheet.set(null);
            }
          } else {
            this.reopenDialogOpen.set(false);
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
