import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { InventoryScanFeedTable } from './inventory-scan-feed-table';
import { makeScanFeedItem } from '../../testing/inventory-workspace.fixtures';

describe('InventoryScanFeedTable', () => {
  it('renders 7 columns, plain dot outcomes, and subaccount subtitle only for OutOfScopeSubaccount', () => {
    const fixture = TestBed.createComponent(InventoryScanFeedTable);
    fixture.componentRef.setInput('items', [
      makeScanFeedItem({ scanId: 's-1', outcome: 'Matched', subaccount: '1014' }),
      makeScanFeedItem({ scanId: 's-2', outcome: 'OutOfScopeMvo', subaccount: '1014', actualMvo: null }),
      makeScanFeedItem({ scanId: 's-3', outcome: 'OutOfScopeSubaccount', subaccount: '1016' }),
    ]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('thead th').length).toBe(7);
    expect(el.querySelector('.italic')).toBeNull();

    const outcomes = Array.from(el.querySelectorAll('[data-outcome-cell]')).map((c) =>
      c.textContent?.trim(),
    );
    expect(outcomes).toEqual(['Збіг', 'Поза МВО', 'Поза рахунком']);

    const subtitles = el.querySelectorAll('[data-out-of-scope-subaccount]');
    expect(subtitles.length).toBe(1);
    expect(subtitles[0].textContent?.trim()).toBe('Рах. 1016');
  });

  it('toggles time sort direction and reflects aria-sort', () => {
    const fixture = TestBed.createComponent(InventoryScanFeedTable);
    const spy = vi.fn();
    fixture.componentInstance.sortToggle.subscribe(spy);
    fixture.componentRef.setInput('items', [makeScanFeedItem()]);
    fixture.componentRef.setInput('sortDir', 'desc');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const th = el.querySelector('th[aria-sort]')!;
    expect(th.getAttribute('aria-sort')).toBe('descending');

    el.querySelector<HTMLButtonElement>('[data-sort-scanned-at]')!.click();
    expect(spy).toHaveBeenCalledTimes(1);

    fixture.componentRef.setInput('sortDir', 'asc');
    fixture.detectChanges();
    expect(th.getAttribute('aria-sort')).toBe('ascending');
  });

  it('emits rowContextMenu on right-click of a scan feed row', () => {
    const fixture = TestBed.createComponent(InventoryScanFeedTable);
    const ctxSpy = vi.fn();
    fixture.componentInstance.rowContextMenu.subscribe(ctxSpy);
    fixture.componentRef.setInput('items', [makeScanFeedItem()]);
    fixture.detectChanges();

    const row = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '[data-scan-feed-row]',
    )!;
    row.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 200, clientY: 150, bubbles: true, cancelable: true }),
    );
    expect(ctxSpy).toHaveBeenCalledWith({
      x: 200,
      y: 150,
      target: {
        kind: 'scanFeed',
        ledgerEntryId: 'entry-1',
        outcome: 'Matched',
        code: '10140001',
        payload: 'UA1:11111111222233334444555566667777',
        scanId: 'scan-1',
        canCancelScan: false,
      },
    });
  });
});
