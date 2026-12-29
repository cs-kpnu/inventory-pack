import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ScanAudioFeedbackService } from '../../services/scan-audio-feedback.service';
import { ToastService } from '../../services/toast.service';
import { RecordInventoryScanResponse } from '../../models/inventory.model';
import { InventoryScanModal } from './inventory-scan-modal';

const VALID_PAYLOAD = 'UA1:11111111222233334444555566667777';
const OTHER_PAYLOAD = 'UA1:AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD';

function makeScanResponse(
  outcome: RecordInventoryScanResponse['outcome'] = 'Matched',
  payload = VALID_PAYLOAD,
): RecordInventoryScanResponse {
  return {
    outcome,
    scan: {
      scanId: 'scan-1',
      assetId: 'asset-1',
      payload,
      code: '10140001',
      name: 'Ноутбук Lenovo ThinkPad',
      registeredForMvo: outcome === 'OutOfScopeMvo' ? 'Петренко П.П.' : 'Іванчук М.І.',
      outcome,
      scannedByName: 'Коваль І.В.',
      scannedAt: '2026-12-26T10:15:30Z',
      subaccount: '1016',
    },
  };
}

describe('InventoryScanModal', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(recordScanImpl?: ReturnType<typeof vi.fn>) {
    const recordScan = recordScanImpl ?? vi.fn().mockReturnValue(of(makeScanResponse('Matched')));
    TestBed.configureTestingModule({
      imports: [InventoryScanModal],
      providers: [{ provide: InventoryApiService, useValue: { recordScan } }],
    });

    const fixture = TestBed.createComponent(InventoryScanModal);
    const toast = TestBed.inject(ToastService);
    fixture.componentRef.setInput('sessionId', 'session-1');
    fixture.componentRef.setInput('sessionTitle', 'Сесія 1');
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();

    return { fixture, component: fixture.componentInstance, recordScan, toast };
  }

  it('auto-focuses USB input, validates format, submits scan, clears & refocuses input, and emits scanRecorded and toasts', async () => {
    const { fixture, component, recordScan, toast } = setup();
    const recordedSpy = vi.fn();
    component.scanRecorded.subscribe(recordedSpy);

    try {
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      const input = el.querySelector<HTMLInputElement>('[data-scan-payload-input]')!;
      expect(document.activeElement).toBe(input);

      // Invalid payload shows error toast without calling API or rendering inline banner
      input.value = 'INVALID-CODE';
      input.dispatchEvent(new Event('input'));
      el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
      expect(recordScan).not.toHaveBeenCalled();
      expect(el.querySelector('[data-scan-feedback]')).toBeNull();
      expect(toast.toasts()[0].kind).toBe('error');
      expect(toast.toasts()[0].title).toContain('UA1');

      // Valid lowercase payload normalizes to uppercase, emits scanRecorded, clears and refocuses
      input.value = VALID_PAYLOAD.toLowerCase();
      input.dispatchEvent(new Event('input'));
      el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
      await fixture.whenStable();

      expect(recordScan).toHaveBeenCalledWith('session-1', { payload: VALID_PAYLOAD });
      expect(recordedSpy).toHaveBeenCalledTimes(1);
      expect(component.payloadInput()).toBe('');
      expect(document.activeElement).toBe(input);
      expect(el.querySelector('[data-scan-feedback]')).toBeNull();
      expect(toast.toasts()[0]).toMatchObject({
        kind: 'success',
        title: 'Знайдено',
        detail: 'Ноутбук Lenovo ThinkPad',
      });
      expect(toast.toasts()[0].monoDetail).toContain(VALID_PAYLOAD);

      // OutOfScopeMvo and Duplicate emit warning and info toasts respectively
      recordScan.mockReturnValueOnce(of(makeScanResponse('OutOfScopeMvo', OTHER_PAYLOAD)));
      input.value = OTHER_PAYLOAD;
      input.dispatchEvent(new Event('input'));
      el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
      expect(toast.toasts()[0].kind).toBe('warning');
      expect(toast.toasts()[0].title).toContain('Петренко П.П.');
      expect(toast.toasts()[0].monoDetail).toContain('Рах. 1016');

      // Real backend returns response.outcome = 'Duplicate' while scan.outcome retains original ('Matched')
      recordScan.mockReturnValueOnce(
        of({
          ...makeScanResponse('Matched', OTHER_PAYLOAD),
          outcome: 'Duplicate',
        }),
      );
      input.value = OTHER_PAYLOAD;
      input.dispatchEvent(new Event('input'));
      el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
      expect(toast.toasts()[0].kind).toBe('info');
      expect(toast.toasts()[0].title).toContain('Дублікат');
      expect(toast.toasts()[0].title).not.toContain('Знайдено');
      expect(component.recordedCount()).toBe(2);
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('mounts QrCameraScanner only while camera tab is active and dedupes camera scans within cooldown', () => {
    vi.useFakeTimers();
    const { fixture, component, recordScan } = setup();

    try {
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('app-qr-camera-scanner')).toBeNull();

      el.querySelector<HTMLButtonElement>('[data-scan-tab="camera"]')!.click();
      fixture.detectChanges();
      expect(el.querySelector('app-qr-camera-scanner')).not.toBeNull();

      // Same payload within 1500ms cooldown is deduped
      component.onCameraScan(VALID_PAYLOAD);
      component.onCameraScan(VALID_PAYLOAD);
      expect(recordScan).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1600);
      component.onCameraScan(VALID_PAYLOAD);
      expect(recordScan).toHaveBeenCalledTimes(2);

      // Switching back to USB tab immediately unmounts QrCameraScanner
      el.querySelector<HTMLButtonElement>('[data-scan-tab="usb"]')!.click();
      fixture.detectChanges();
      expect(el.querySelector('app-qr-camera-scanner')).toBeNull();
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('blocks Escape/backdrop close while in flight, handles 409 completed session, and restores focus on destroy', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();

    const pending$ = new Subject<RecordInventoryScanResponse>();
    const { fixture, component, recordScan, toast } = setup(vi.fn().mockReturnValue(pending$));
    fixture.componentRef.setInput('returnFocusTo', trigger);
    const closedSpy = vi.fn();
    const conflictSpy = vi.fn();
    component.closed.subscribe(closedSpy);
    component.sessionConflict.subscribe(conflictSpy);

    try {
      const el = fixture.nativeElement as HTMLElement;
      component.onPayloadInput(VALID_PAYLOAD);
      component.submitManual(new Event('submit'));
      fixture.detectChanges();

      // Escape & backdrop click blocked while request in flight
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      el.querySelector<HTMLElement>('[data-scan-modal-backdrop]')!.click();
      expect(closedSpy).not.toHaveBeenCalled();

      // 409 conflict locks session, emits sessionConflict, and shows error toast
      pending$.error(new HttpErrorResponse({ status: 409, error: { error: 'Сесію вже завершено' } }));
      fixture.detectChanges();
      expect(conflictSpy).toHaveBeenCalledTimes(1);
      expect(component.sessionLocked()).toBe(true);
      expect(el.querySelector('[data-scan-feedback]')).toBeNull();
      expect(toast.toasts()[0].kind).toBe('error');
      expect(toast.toasts()[0].title).toContain('Сесію вже завершено');
      expect(recordScan).toHaveBeenCalledTimes(1);

      // Escape now closes modal and destroying restores focus
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(closedSpy).toHaveBeenCalledTimes(1);
      fixture.destroy();
      expect(document.activeElement).toBe(trigger);
    } finally {
      fixture.nativeElement.remove();
      trigger.remove();
    }
  });

  it('clears stale USB error on tab switch, blocks switching while submitting, auto-resets camera reticleFlash, traps Tab, and maps 404', async () => {
    vi.useFakeTimers();
    const pending$ = new Subject<RecordInventoryScanResponse>();
    const recordScan = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })))
      .mockReturnValueOnce(pending$)
      .mockReturnValue(of(makeScanResponse('Matched')));
    const { fixture, component, toast } = setup(recordScan);

    try {
      const el = fixture.nativeElement as HTMLElement;
      const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!;

      // 404 shows error toast, and switching to camera leaves reticle neutral with no inline banner
      component.onPayloadInput(VALID_PAYLOAD);
      component.submitManual(new Event('submit'));
      fixture.detectChanges();
      expect(toast.toasts()[0].kind).toBe('error');
      expect(toast.toasts()[0].title).toContain('не зареєстровано');
      expect(el.querySelector('[data-scan-feedback]')).toBeNull();
      expect(component.reticleFlash()).toBeNull();

      el.querySelector<HTMLButtonElement>('[data-scan-tab="camera"]')!.click();
      fixture.detectChanges();
      expect(el.querySelector('[data-scan-feedback]')).toBeNull();
      expect(component.reticleFlash()).toBeNull();

      // In-flight request blocks switching tabs until resolved
      component.onCameraScan(VALID_PAYLOAD);
      fixture.detectChanges();
      const usbTab = el.querySelector<HTMLButtonElement>('[data-scan-tab="usb"]')!;
      expect(usbTab.disabled).toBe(true);
      component.switchTab('usb');
      expect(component.activeTab()).toBe('camera');

      // Resolving camera scan flashes reticle emerald and auto-resets after 1000ms
      pending$.next(makeScanResponse('Matched'));
      pending$.complete();
      fixture.detectChanges();
      expect(component.reticleFlash()).toBe('emerald');
      vi.advanceTimersByTime(1000);
      expect(component.reticleFlash()).toBeNull();

      // Switch back to USB and verify Tab / Shift+Tab focus trap wraps cleanly skipping tabindex="-1"
      component.switchTab('usb');
      fixture.detectChanges();
      const muteBtn = el.querySelector<HTMLButtonElement>('[data-modal-audio-mute-btn]')!;
      const doneBtn = el.querySelector<HTMLButtonElement>('[data-scan-modal-done]')!;

      doneBtn.focus();
      const tabEv = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      dialog.dispatchEvent(tabEv);
      expect(tabEv.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(muteBtn);

      const shiftTabEv = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      dialog.dispatchEvent(shiftTabEv);
      expect(shiftTabEv.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(doneBtn);
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('toggles ScanAudioFeedbackService via modal header mute button and plays cues for USB/camera outcomes and errors (skipping 401)', () => {
    vi.useFakeTimers();
    const { fixture, component, recordScan } = setup();
    const scanAudio = TestBed.inject(ScanAudioFeedbackService);
    const unlockSpy = vi.spyOn(scanAudio, 'unlock').mockImplementation(() => undefined);
    const playOutcomeSpy = vi.spyOn(scanAudio, 'playOutcome').mockImplementation(() => undefined);
    const playErrorSpy = vi.spyOn(scanAudio, 'playError').mockImplementation(() => undefined);

    try {
      const el = fixture.nativeElement as HTMLElement;
      const muteBtn = el.querySelector<HTMLButtonElement>('[data-modal-audio-mute-btn]')!;
      expect(muteBtn).not.toBeNull();
      expect(muteBtn.getAttribute('aria-pressed')).toBe(String(scanAudio.muted()));

      const initialMuted = scanAudio.muted();
      muteBtn.click();
      fixture.detectChanges();
      expect(scanAudio.muted()).toBe(!initialMuted);
      expect(muteBtn.getAttribute('aria-pressed')).toBe(String(!initialMuted));

      // Reset to unmuted and verify submitManual unlocks audio cleanly
      scanAudio.setMuted(false);
      unlockSpy.mockClear();

      // Invalid USB input -> playError
      component.onPayloadInput('BAD-CODE');
      component.submitManual(new Event('submit'));
      expect(unlockSpy).toHaveBeenCalledTimes(1);
      expect(playErrorSpy).toHaveBeenCalledTimes(1);

      // USB Matched -> playOutcome('Matched')
      component.onPayloadInput(VALID_PAYLOAD);
      component.submitManual(new Event('submit'));
      expect(playOutcomeSpy).toHaveBeenLastCalledWith('Matched');

      // Camera tab does not render a duplicate [data-audio-mute-btn] inside app-qr-camera-scanner
      el.querySelector<HTMLButtonElement>('[data-scan-tab="camera"]')!.click();
      fixture.detectChanges();
      const scannerEl = el.querySelector('app-qr-camera-scanner');
      expect(scannerEl).not.toBeNull();
      expect(scannerEl!.querySelector('[data-audio-mute-btn]')).toBeNull();

      // Camera Duplicate & OutOfScopeSubaccount -> playOutcome
      recordScan.mockReturnValueOnce(of(makeScanResponse('Duplicate', OTHER_PAYLOAD)));
      component.onCameraScan(OTHER_PAYLOAD);
      expect(playOutcomeSpy).toHaveBeenLastCalledWith('Duplicate');

      vi.advanceTimersByTime(1600);
      recordScan.mockReturnValueOnce(of(makeScanResponse('OutOfScopeSubaccount', OTHER_PAYLOAD)));
      component.onCameraScan(OTHER_PAYLOAD);
      expect(playOutcomeSpy).toHaveBeenLastCalledWith('OutOfScopeSubaccount');

      // HTTP 404 -> playError; HTTP 401 -> skipped
      vi.advanceTimersByTime(1600);
      recordScan.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })));
      component.onCameraScan(OTHER_PAYLOAD);
      expect(playErrorSpy).toHaveBeenCalledTimes(2);

      vi.advanceTimersByTime(1600);
      const toast = TestBed.inject(ToastService);
      toast.clearAll();
      recordScan.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })));
      component.onCameraScan(OTHER_PAYLOAD);
      expect(playErrorSpy).toHaveBeenCalledTimes(2);
      expect(toast.toasts().length).toBe(0);
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('adds undo action on non-Duplicate scan toast when onUndoScan is wired, and omits it for Duplicate', () => {
    const undoFn = vi.fn();
    const recordScan = vi
      .fn()
      .mockReturnValueOnce(of(makeScanResponse('Matched', VALID_PAYLOAD)))
      .mockReturnValueOnce(of(makeScanResponse('Duplicate', OTHER_PAYLOAD)));
    const { fixture, component, toast } = setup(recordScan);
    fixture.componentRef.setInput('onUndoScan', undoFn);
    fixture.detectChanges();

    try {
      component.onPayloadInput(VALID_PAYLOAD);
      component.submitManual(new Event('submit'));
      const matchedToast = toast.toasts()[0];
      expect(matchedToast.actionLabel).toBe('Скасувати');
      expect(typeof matchedToast.onAction).toBe('function');

      component.onPayloadInput(OTHER_PAYLOAD);
      component.submitManual(new Event('submit'));
      const duplicateToast = toast.toasts()[0];
      expect(duplicateToast.actionLabel).toBeUndefined();
      expect(duplicateToast.onAction).toBeUndefined();

      matchedToast.onAction?.();
      expect(undoFn).toHaveBeenCalledWith('scan-1', 'session-1');
    } finally {
      fixture.nativeElement.remove();
    }
  });
});
