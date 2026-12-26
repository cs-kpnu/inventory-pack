import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryApiService } from '../../services/inventory-api.service';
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
    fixture.componentRef.setInput('sessionId', 'session-1');
    fixture.componentRef.setInput('sessionTitle', 'Сесія 1');
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();

    return { fixture, component: fixture.componentInstance, recordScan };
  }

  it('auto-focuses USB input, validates format, submits scan, clears & refocuses input, and emits scanRecorded', async () => {
    const { fixture, component, recordScan } = setup();
    const recordedSpy = vi.fn();
    component.scanRecorded.subscribe(recordedSpy);

    try {
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      const input = el.querySelector<HTMLInputElement>('[data-scan-payload-input]')!;
      expect(document.activeElement).toBe(input);

      // Invalid payload shows inline error without calling API
      input.value = 'INVALID-CODE';
      input.dispatchEvent(new Event('input'));
      el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
      expect(recordScan).not.toHaveBeenCalled();
      expect(el.querySelector('[data-scan-feedback="Error"]')?.textContent).toContain('UA1');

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
      expect(el.querySelector('[data-scan-feedback="Matched"]')?.textContent).toContain('Знайдено');

      // OutOfScopeMvo and Duplicate render distinct feedback banners
      recordScan.mockReturnValueOnce(of(makeScanResponse('OutOfScopeMvo', OTHER_PAYLOAD)));
      input.value = OTHER_PAYLOAD;
      input.dispatchEvent(new Event('input'));
      el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
      expect(el.querySelector('[data-scan-feedback="OutOfScopeMvo"]')?.textContent).toContain(
        'Петренко П.П.',
      );

      recordScan.mockReturnValueOnce(of(makeScanResponse('Duplicate', OTHER_PAYLOAD)));
      input.value = OTHER_PAYLOAD;
      input.dispatchEvent(new Event('input'));
      el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
      expect(el.querySelector('[data-scan-feedback="Duplicate"]')?.textContent).toContain(
        'Дублікат',
      );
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
    const { fixture, component, recordScan } = setup(vi.fn().mockReturnValue(pending$));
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

      // 409 conflict locks session, emits sessionConflict, and shows error
      pending$.error(new HttpErrorResponse({ status: 409, error: { error: 'Сесію вже завершено' } }));
      fixture.detectChanges();
      expect(conflictSpy).toHaveBeenCalledTimes(1);
      expect(component.sessionLocked()).toBe(true);
      expect(el.querySelector('[data-scan-feedback="Error"]')?.textContent).toContain(
        'Сесію вже завершено',
      );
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
});
