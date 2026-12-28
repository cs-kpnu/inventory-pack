import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { InventoryReconciliationTable } from './inventory-reconciliation-table';
import {
  makeItemTagsResponse,
  makeReconciliationItem,
} from '../../testing/inventory-workspace.fixtures';
import { InventoryItemTagsState } from '../../models/inventory.model';

describe('InventoryReconciliationTable', () => {
  it('renders 8 columns, visual invariants (no italic/pills/bars), and uniform green Found styling', () => {
    const fixture = TestBed.createComponent(InventoryReconciliationTable);
    fixture.componentRef.setInput('items', [
      makeReconciliationItem({
        ledgerEntryId: 'e-found',
        status: 'Found',
        registeredTagCount: 2,
        scannedTagCount: 2,
      }),
      makeReconciliationItem({
        ledgerEntryId: 'e-partial',
        status: 'Partial',
        registeredTagCount: 3,
        scannedTagCount: 1,
      }),
      makeReconciliationItem({
        ledgerEntryId: 'e-unlabeled',
        status: 'Unlabeled',
        mvo: null,
        registeredTagCount: 0,
        scannedTagCount: 0,
      }),
    ]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('thead th').length).toBe(8);
    expect(el.querySelector('.italic')).toBeNull();
    expect(el.querySelector('[role="progressbar"]')).toBeNull();
    expect(el.textContent).not.toContain('%');

    const statusCells = el.querySelectorAll('[data-status-cell]');
    expect(statusCells[0].querySelector('span > span')?.getAttribute('aria-hidden')).toBe('true');
    expect(statusCells[1].querySelector('span > span')?.getAttribute('aria-hidden')).toBe('true');

    const chips = el.querySelectorAll('[data-code-chip]');
    expect(chips[0].className).toContain('bg-[#F0FDF4]');
    expect(chips[1].className).not.toContain('bg-[#F0FDF4]');
    expect(chips[2].className).not.toContain('bg-[#F0FDF4]');

    const progressCells = el.querySelectorAll('[data-progress-cell]');
    expect(progressCells[0].querySelector('span')?.className).toContain('text-[#059669]');
    expect(progressCells[0].textContent?.trim()).toBe('2/2');
    expect(progressCells[1].querySelector('span > span')?.className).toContain('text-[#737373]');
    expect(progressCells[1].textContent?.trim()).toBe('1/3');
    expect(progressCells[2].textContent?.trim()).toBe('—');
  });

  it('emits sortChange and toggleExpand events', () => {
    const fixture = TestBed.createComponent(InventoryReconciliationTable);
    fixture.componentRef.setInput('items', [makeReconciliationItem()]);
    const sortSpy = vi.fn();
    const expandSpy = vi.fn();
    fixture.componentInstance.sortChange.subscribe(sortSpy);
    fixture.componentInstance.toggleExpand.subscribe(expandSpy);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-sort="progress"]')!.click();
    expect(sortSpy).toHaveBeenCalledWith('progress');

    el.querySelector<HTMLTableRowElement>('[data-reconciliation-row]')!.click();
    expect(expandSpy).toHaveBeenCalledWith('entry-1');
  });

  it('auto-expands CodeGroups with assets, toggles individually, renders sourceRowCount & Level 3 scanned/unscanned rows', () => {
    const fixture = TestBed.createComponent(InventoryReconciliationTable);
    const item = makeReconciliationItem();
    const tags = makeItemTagsResponse({
      codes: [
        {
          ...makeItemTagsResponse().codes[0],
          sourceRowCount: 3,
        },
        {
          codeGroupId: 'cg-empty',
          code: '10140002',
          sourceRowCount: 1,
          registeredTagCount: 0,
          scannedTagCount: 0,
          assets: [],
        },
      ],
    });
    const tagsMap = new Map<string, InventoryItemTagsState>([
      ['entry-1', { loading: false, error: null, data: tags }],
    ]);

    fixture.componentRef.setInput('items', [item]);
    fixture.componentRef.setInput('expandedIds', new Set(['entry-1']));
    fixture.componentRef.setInput('tagsByEntryId', tagsMap);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('· У 3 рядках');
    expect(el.textContent).toContain('Не зареєстровано');

    const tagRows = el.querySelectorAll('[data-tag-row]');
    expect(tagRows.length).toBe(2);
    expect(tagRows[0].textContent).toContain('✓');
    expect(tagRows[0].textContent).toContain('UA1:11111111222233334444555566667777');
    expect(tagRows[0].querySelector('[data-tag-scanned-meta]')?.textContent).toContain(
      'Коваль І.В.',
    );
    expect(tagRows[1].textContent).toContain('○');
    expect(tagRows[1].querySelector('[data-tag-scanned-meta]')).toBeNull();

    // Collapsing the code group individually hides its assets
    el.querySelector<HTMLElement>('[data-code-group-header]')!.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-tag-row]').length).toBe(0);

    // Collapsing and re-expanding the parent row prunes collapsedCodeKeys so assets auto-expand again
    fixture.componentRef.setInput('expandedIds', new Set<string>());
    fixture.detectChanges();
    fixture.componentRef.setInput('expandedIds', new Set(['entry-1']));
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-tag-row]').length).toBe(2);
  });

  it('shows loading and retryable error states inside expanded panel', () => {
    const fixture = TestBed.createComponent(InventoryReconciliationTable);
    const retrySpy = vi.fn();
    fixture.componentInstance.retryTags.subscribe(retrySpy);
    fixture.componentRef.setInput('items', [makeReconciliationItem()]);
    fixture.componentRef.setInput('expandedIds', new Set(['entry-1']));
    fixture.componentRef.setInput(
      'tagsByEntryId',
      new Map<string, InventoryItemTagsState>([
        ['entry-1', { loading: true, error: null, data: null }],
      ]),
    );
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-tags-loading]')).not.toBeNull();

    fixture.componentRef.setInput(
      'tagsByEntryId',
      new Map<string, InventoryItemTagsState>([
        ['entry-1', { loading: false, error: 'Помилка мережі', data: null }],
      ]),
    );
    fixture.detectChanges();

    expect(el.querySelector('[data-tags-error]')?.textContent).toContain('Помилка мережі');
    el.querySelector<HTMLButtonElement>('[data-retry-tags-btn]')!.click();
    expect(retrySpy).toHaveBeenCalledWith('entry-1');
  });

  it('emits rowContextMenu for all 3 levels and applies animate-row-flash to flashedIds', () => {
    const fixture = TestBed.createComponent(InventoryReconciliationTable);
    const ctxSpy = vi.fn();
    fixture.componentInstance.rowContextMenu.subscribe(ctxSpy);
    fixture.componentRef.setInput('items', [makeReconciliationItem()]);
    fixture.componentRef.setInput('expandedIds', new Set(['entry-1']));
    fixture.componentRef.setInput('flashedIds', new Set(['entry-1']));
    fixture.componentRef.setInput(
      'tagsByEntryId',
      new Map<string, InventoryItemTagsState>([
        ['entry-1', { loading: false, error: null, data: makeItemTagsResponse() }],
      ]),
    );
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const row = el.querySelector<HTMLElement>('[data-reconciliation-row]')!;
    expect(row.classList.contains('animate-row-flash')).toBe(true);

    row.dispatchEvent(new MouseEvent('contextmenu', { clientX: 100, clientY: 120, bubbles: true, cancelable: true }));
    el.querySelector<HTMLElement>('[data-code-group-header]')!.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 140, clientY: 180, bubbles: true, cancelable: true }),
    );
    el.querySelector<HTMLElement>('[data-tag-row]')!.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 160, clientY: 220, bubbles: true, cancelable: true }),
    );

    expect(ctxSpy.mock.calls.map((c) => c[0].target.kind)).toEqual([
      'ledgerEntry',
      'codeGroup',
      'asset',
    ]);
    expect(ctxSpy.mock.calls[2][0].target).toMatchObject({
      kind: 'asset',
      code: '10140001',
      payload: 'UA1:11111111222233334444555566667777',
    });

    // Row with code emits simplified ledgerEntry target; row without code does not open an empty menu even when tags exist
    ctxSpy.mockClear();
    fixture.componentRef.setInput('items', [
      makeReconciliationItem({
        ledgerEntryId: 'e-with-code',
        status: 'Unlabeled',
        registeredTagCount: 0,
        scannedTagCount: 0,
        codes: [
          {
            codeGroupId: 'cg-unlabeled',
            code: ' 10140099 ',
            registeredTagCount: 0,
            scannedTagCount: 0,
            sourceRowCount: 1,
          },
        ],
      }),
    ]);
    fixture.componentRef.setInput('expandedIds', new Set<string>());
    fixture.detectChanges();
    el.querySelector<HTMLElement>('[data-reconciliation-row]')!.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 50, clientY: 50, bubbles: true, cancelable: true }),
    );
    expect(ctxSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: { kind: 'ledgerEntry', code: '10140099' },
      }),
    );

    ctxSpy.mockClear();
    fixture.componentRef.setInput('items', [
      makeReconciliationItem({
        ledgerEntryId: 'e-no-code',
        status: 'Missing',
        registeredTagCount: 2,
        scannedTagCount: 0,
        codes: [],
      }),
    ]);
    fixture.detectChanges();
    el.querySelector<HTMLElement>('[data-reconciliation-row]')!.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 50, clientY: 50, bubbles: true, cancelable: true }),
    );
    expect(ctxSpy).not.toHaveBeenCalled();
  });
});
