import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { InventoryMobileScanToast } from './inventory-mobile-scan-toast';
import { InventoryScanItemDto } from '../../models/inventory.model';

describe('InventoryMobileScanToast', () => {
  const sampleScan: InventoryScanItemDto = {
    scanId: 'scan-1',
    assetId: 'asset-1',
    payload: 'UA1:11111111222233334444555566667777',
    code: '10140001',
    name: 'Ноутбук Lenovo',
    registeredForMvo: 'Іванчук М.І.',
    outcome: 'Matched',
    scannedByName: 'Оператор',
    scannedAt: '2026-12-29T10:00:00Z',
    scannedByUserId: 'op-1',
  };

  function setup() {
    TestBed.configureTestingModule({
      imports: [InventoryMobileScanToast],
    });
    const fixture = TestBed.createComponent(InventoryMobileScanToast);
    return fixture;
  }

  it('shows undo button on Matched and OutOfScope* when canUndo is true and emits undo', () => {
    const fixture = setup();
    const undoSpy = vi.fn();
    fixture.componentInstance.undo.subscribe(undoSpy);
    fixture.componentRef.setInput('canUndo', true);

    for (const kind of ['Matched', 'OutOfScopeMvo', 'OutOfScopeSubaccount'] as const) {
      fixture.componentRef.setInput('feedback', { kind, scan: { ...sampleScan, outcome: kind } });
      fixture.detectChanges();
      const btn = fixture.nativeElement.querySelector('[data-mobile-scan-toast-undo]') as HTMLButtonElement;
      expect(btn).not.toBeNull();
      expect(btn.disabled).toBe(false);
      btn.click();
    }
    expect(undoSpy).toHaveBeenCalledTimes(3);

    // Disabled while undoing
    fixture.componentRef.setInput('undoing', true);
    fixture.detectChanges();
    const btn = fixture.nativeElement.querySelector('[data-mobile-scan-toast-undo]') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it('never renders undo button on Duplicate or Error or when canUndo is false', () => {
    const fixture = setup();
    fixture.componentRef.setInput('canUndo', true);

    fixture.componentRef.setInput('feedback', {
      kind: 'Duplicate',
      scan: { ...sampleScan, outcome: 'Duplicate' },
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-mobile-scan-toast-undo]')).toBeNull();

    fixture.componentRef.setInput('feedback', {
      kind: 'Error',
      message: 'Помилка сканування',
      payload: sampleScan.payload,
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-mobile-scan-toast-undo]')).toBeNull();

    fixture.componentRef.setInput('canUndo', false);
    fixture.componentRef.setInput('feedback', { kind: 'Matched', scan: sampleScan });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-mobile-scan-toast-undo]')).toBeNull();
  });
});
