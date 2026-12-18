import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { CatalogContextMenu } from './catalog-context-menu/catalog-context-menu';
import { D3FilterSidebar } from './d3-filter-sidebar/d3-filter-sidebar';
import { D3MultiSelect } from './d3-multi-select/d3-multi-select';
import { D3Pagination } from './d3-pagination/d3-pagination';
import { D3ErrorState, D3TableSkeleton } from './d3-table-states/d3-table-states';

describe('D3 Shared Primitives (PR #7A)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('D3MultiSelect', () => {
    it('filters options, toggles case-insensitively, removes chips, and handles backspace/clear', () => {
      TestBed.configureTestingModule({ imports: [D3MultiSelect] });
      const fixture = TestBed.createComponent(D3MultiSelect);
      fixture.componentRef.setInput('label', 'МВО');
      fixture.componentRef.setInput('options', [
        { value: 'Косінов С.В.', label: 'Косінов С.В.', count: 4 },
        { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 2 },
      ]);
      fixture.componentRef.setInput('selected', ['косінов с.в.']);
      fixture.detectChanges();

      const emitted: string[][] = [];
      fixture.componentInstance.selectedChange.subscribe((v) => emitted.push(v));

      const input = fixture.nativeElement.querySelector('input[type="text"]') as HTMLInputElement;
      input.dispatchEvent(new FocusEvent('focus'));
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[role="listbox"]')).not.toBeNull();
      expect(fixture.componentInstance.isSelected('Косінов С.В.')).toBe(true);

      // Filter by query
      input.value = 'іван';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelectorAll('[role="option"]').length).toBe(1);

      // Select filtered option
      const checkbox = fixture.nativeElement.querySelector(
        '[role="option"] input[type="checkbox"]',
      ) as HTMLInputElement;
      checkbox.dispatchEvent(new Event('change'));
      expect(emitted.at(-1)).toEqual(['косінов с.в.', 'Іванчук М.І.']);

      // Escape closes dropdown, stops propagation, and does NOT reopen on focus return
      checkbox.focus();
      const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
      const stopSpy = vi.spyOn(esc, 'stopPropagation');
      document.dispatchEvent(esc);
      fixture.detectChanges();
      expect(fixture.componentInstance.open()).toBe(false);
      expect(stopSpy).toHaveBeenCalled();

      // Outside click closes open dropdown
      fixture.componentInstance.open.set(true);
      fixture.detectChanges();
      document.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      fixture.detectChanges();
      expect(fixture.componentInstance.open()).toBe(false);

      // Removing chip does not open closed dropdown
      const removeBtn = fixture.nativeElement.querySelector(
        'button[aria-label="Видалити косінов с.в."]',
      ) as HTMLButtonElement;
      removeBtn.click();
      fixture.detectChanges();
      expect(fixture.componentInstance.open()).toBe(false);
      expect(emitted.at(-1)).toEqual([]);

      // Backspace on empty input removes last selected chip
      fixture.componentRef.setInput('selected', ['А', 'Б']);
      input.value = '';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
      expect(emitted.at(-1)).toEqual(['А']);

      // Clear all resets query and emits []
      input.value = 'abc';
      input.dispatchEvent(new Event('input'));
      fixture.componentInstance.clearAll();
      expect(fixture.componentInstance.query()).toBe('');
      expect(emitted.at(-1)).toEqual([]);
    });

    it('shows loading and empty states cleanly', () => {
      TestBed.configureTestingModule({ imports: [D3MultiSelect] });
      const fixture = TestBed.createComponent(D3MultiSelect);
      fixture.componentRef.setInput('label', 'Рахунок');
      fixture.componentRef.setInput('options', []);
      fixture.componentRef.setInput('selected', []);
      fixture.componentRef.setInput('loading', true);
      fixture.componentInstance.open.set(true);
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('Завантаження…');

      fixture.componentRef.setInput('loading', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Нічого не знайдено');
    });
  });

  describe('D3Pagination', () => {
    it('computes page tokens with ellipsis for start, middle, and end pages and emits changes', () => {
      TestBed.configureTestingModule({ imports: [D3Pagination] });
      const fixture = TestBed.createComponent(D3Pagination);
      fixture.componentRef.setInput('pageSize', 25);
      fixture.componentRef.setInput('totalCount', 300);
      fixture.componentRef.setInput('rangeStart', 1);
      fixture.componentRef.setInput('rangeEnd', 25);
      fixture.componentRef.setInput('page', 1);
      fixture.detectChanges();

      expect(fixture.componentInstance.pageTokens()).toEqual([1, 2, 'ellipsis-right', 12]);
      const prevBtn = fixture.nativeElement.querySelector(
        'button[aria-label="Попередня сторінка"]',
      ) as HTMLButtonElement;
      expect(prevBtn.disabled).toBe(true);

      fixture.componentRef.setInput('page', 5);
      fixture.detectChanges();
      expect(fixture.componentInstance.pageTokens()).toEqual([
        1,
        'ellipsis-left',
        4,
        5,
        6,
        'ellipsis-right',
        12,
      ]);

      fixture.componentRef.setInput('page', 12);
      fixture.detectChanges();
      expect(fixture.componentInstance.pageTokens()).toEqual([1, 'ellipsis-left', 11, 12]);
      const nextBtn = fixture.nativeElement.querySelector(
        'button[aria-label="Наступна сторінка"]',
      ) as HTMLButtonElement;
      expect(nextBtn.disabled).toBe(true);

      const pages: number[] = [];
      const sizes: number[] = [];
      fixture.componentInstance.pageChange.subscribe((p) => pages.push(p));
      fixture.componentInstance.pageSizeChange.subscribe((s) => sizes.push(s));

      fixture.componentInstance.goToPage(6);
      fixture.componentInstance.selectPageSize(50);
      expect(pages).toEqual([6]);
      expect(sizes).toEqual([50]);
    });
  });

  describe('D3FilterSidebar', () => {
    it('shows active filter count badge and reset button only when activeCount > 0', () => {
      TestBed.configureTestingModule({ imports: [D3FilterSidebar] });
      const fixture = TestBed.createComponent(D3FilterSidebar);
      fixture.componentRef.setInput('activeCount', 0);
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).not.toContain('Скинути все');

      const resetSpy = vi.fn();
      const closeSpy = vi.fn();
      fixture.componentInstance.resetAll.subscribe(resetSpy);
      fixture.componentInstance.closePanel.subscribe(closeSpy);

      fixture.componentRef.setInput('activeCount', 3);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('(3)');

      const buttons = Array.from(
        fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      );
      buttons[0].click();
      buttons[1].click();
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('D3TableSkeleton & D3ErrorState', () => {
    it('renders skeleton rows and error state with retry callback', () => {
      TestBed.configureTestingModule({ imports: [D3TableSkeleton, D3ErrorState] });

      const skelFixture = TestBed.createComponent(D3TableSkeleton);
      skelFixture.detectChanges();
      expect(skelFixture.nativeElement.querySelectorAll('.d3-skel').length).toBeGreaterThan(0);

      const errFixture = TestBed.createComponent(D3ErrorState);
      errFixture.componentRef.setInput('message', 'Тимчасова помилка');
      const retrySpy = vi.fn();
      errFixture.componentInstance.retry.subscribe(retrySpy);
      errFixture.detectChanges();

      expect(errFixture.nativeElement.textContent).toContain('Тимчасова помилка');
      (errFixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
      expect(retrySpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('CatalogContextMenu', () => {
    it('renders empty hint, codes/assets sections, and emits action events', () => {
      TestBed.configureTestingModule({ imports: [CatalogContextMenu] });
      const fixture = TestBed.createComponent(CatalogContextMenu);
      fixture.componentRef.setInput('selectedCodeCount', 0);
      fixture.componentRef.setInput('selectedAssetCount', 0);
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('Оберіть рядки');

      const registerSpy = vi.fn();
      const printSpy = vi.fn();
      const markSpy = vi.fn();
      const clearSpy = vi.fn();
      fixture.componentInstance.register.subscribe(registerSpy);
      fixture.componentInstance.printLabels.subscribe(printSpy);
      fixture.componentInstance.markPrinted.subscribe(markSpy);
      fixture.componentInstance.clearSelection.subscribe(clearSpy);

      fixture.componentRef.setInput('selectedCodeCount', 2);
      fixture.componentRef.setInput('selectedAssetCount', 3);
      fixture.detectChanges();

      const items = Array.from(
        fixture.nativeElement.querySelectorAll('[role="menuitem"]') as NodeListOf<HTMLButtonElement>,
      );
      expect(items.length).toBe(5);
      items[0].click();
      items[1].click();
      items[2].click();
      items[3].click();
      items[4].click();

      expect(registerSpy).toHaveBeenCalledTimes(1);
      expect(printSpy).toHaveBeenCalledTimes(1);
      expect(markSpy).toHaveBeenCalledWith(true);
      expect(markSpy).toHaveBeenCalledWith(false);
      expect(clearSpy).toHaveBeenCalledTimes(1);
    });
  });
});
