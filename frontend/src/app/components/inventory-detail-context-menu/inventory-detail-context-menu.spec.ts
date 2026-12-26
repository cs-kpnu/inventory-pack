import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import {
  InventoryContextMenuTarget,
  InventoryDetailContextMenu,
} from './inventory-detail-context-menu';

describe('InventoryDetailContextMenu', () => {
  function setup(target: InventoryContextMenuTarget) {
    TestBed.configureTestingModule({
      imports: [InventoryDetailContextMenu],
      providers: [provideRouter([])],
    });
    const fixture = TestBed.createComponent(InventoryDetailContextMenu);
    fixture.componentRef.setInput('target', target);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    return fixture;
  }

  it('renders Level 1 ledgerEntry actions with real catalog anchor, expand/collapse toggle, and keyboard nav', async () => {
    const fixture = setup({
      kind: 'ledgerEntry',
      ledgerEntryId: 'entry-1',
      code: '10140001',
      expanded: false,
      expandable: true,
    });
    const copySpy = vi.fn();
    const toggleSpy = vi.fn();
    const dismissSpy = vi.fn();
    fixture.componentInstance.copyCode.subscribe(copySpy);
    fixture.componentInstance.toggleExpand.subscribe(toggleSpy);
    fixture.componentInstance.dismissed.subscribe(dismissSpy);

    try {
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      const menu = el.querySelector<HTMLElement>('[data-detail-context-menu]')!;
      const copyBtn = el.querySelector<HTMLButtonElement>('[data-ctx-copy-code]')!;
      const catalogLink = el.querySelector<HTMLAnchorElement>('[data-ctx-open-catalog]')!;
      const expandBtn = el.querySelector<HTMLButtonElement>('[data-ctx-toggle-expand]')!;

      expect(document.activeElement).toBe(copyBtn);
      expect(catalogLink.tagName).toBe('A');
      expect(catalogLink.getAttribute('href')).toBe('/catalog?search=10140001');
      expect(expandBtn.textContent).toContain('Розгорнути мітки');

      // Keyboard navigation traverses buttons AND real <a> link
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(catalogLink);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(expandBtn);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(copyBtn);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(expandBtn);

      copyBtn.click();
      expandBtn.click();
      expect(copySpy).toHaveBeenCalledWith('10140001');
      expect(toggleSpy).toHaveBeenCalledWith('entry-1');

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      expect(dismissSpy).toHaveBeenCalledWith(true);
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('renders Level 2 codeGroup and Level 3 asset menus accurately', () => {
    const fixture = setup({ kind: 'codeGroup', code: '10140002' });
    try {
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('[data-ctx-copy-code]')).not.toBeNull();
      expect(el.querySelector('[data-ctx-copy-payload]')).toBeNull();
      expect(el.querySelector('[data-ctx-toggle-expand]')).toBeNull();
      expect(el.querySelector('[data-ctx-open-catalog]')?.getAttribute('href')).toBe(
        '/catalog?search=10140002',
      );

      fixture.componentRef.setInput('target', {
        kind: 'asset',
        code: '10140002',
        payload: 'UA1:11111111222233334444555566667777',
      });
      fixture.detectChanges();

      const payloadSpy = vi.fn();
      fixture.componentInstance.copyPayload.subscribe(payloadSpy);
      expect(el.querySelector('[data-ctx-copy-code]')).toBeNull();
      el.querySelector<HTMLButtonElement>('[data-ctx-copy-payload]')!.click();
      expect(payloadSpy).toHaveBeenCalledWith('UA1:11111111222233334444555566667777');
      expect(el.querySelector('[data-ctx-open-catalog]')?.getAttribute('href')).toBe(
        '/catalog?search=10140002',
      );
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('shows "Показати у «Звірці»" on scanFeed ONLY when outcome is Matched and ledgerEntryId is present', () => {
    const fixture = setup({
      kind: 'scanFeed',
      ledgerEntryId: 'entry-1',
      outcome: 'Matched',
      code: '10140001',
      payload: 'UA1:11111111222233334444555566667777',
    });
    const showSpy = vi.fn();
    fixture.componentInstance.showInReconciliation.subscribe(showSpy);

    try {
      const el = fixture.nativeElement as HTMLElement;
      const showBtn = el.querySelector<HTMLButtonElement>('[data-ctx-show-in-reconciliation]')!;
      expect(showBtn).not.toBeNull();
      showBtn.click();
      expect(showSpy).toHaveBeenCalledWith({ ledgerEntryId: 'entry-1', code: '10140001' });

      // OutOfScope hides show-in-reconciliation
      fixture.componentRef.setInput('target', {
        kind: 'scanFeed',
        ledgerEntryId: 'entry-1',
        outcome: 'OutOfScopeMvo',
        code: '10140001',
        payload: 'UA1:11111111222233334444555566667777',
      });
      fixture.detectChanges();
      expect(el.querySelector('[data-ctx-show-in-reconciliation]')).toBeNull();

      // Matched without ledgerEntryId also hides show-in-reconciliation
      fixture.componentRef.setInput('target', {
        kind: 'scanFeed',
        ledgerEntryId: null,
        outcome: 'Matched',
        code: '10140001',
        payload: 'UA1:11111111222233334444555566667777',
      });
      fixture.detectChanges();
      expect(el.querySelector('[data-ctx-show-in-reconciliation]')).toBeNull();
    } finally {
      fixture.nativeElement.remove();
    }
  });
});
