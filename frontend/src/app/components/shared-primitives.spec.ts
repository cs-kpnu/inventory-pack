import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { CatalogContextMenu } from './catalog-context-menu/catalog-context-menu';
import { FilterSidebar } from './filter-sidebar/filter-sidebar';
import { MultiSelect } from './multi-select/multi-select';
import { TablePagination } from './table-pagination/table-pagination';
import { TableErrorState, TableSkeleton } from './table-states/table-states';

describe('Shared Table & Filter Primitives', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('MultiSelect', () => {
    it('filters options, toggles check/uncheck case-insensitively, removes chips, and handles backspace/clear', () => {
      TestBed.configureTestingModule({ imports: [MultiSelect] });
      const fixture = TestBed.createComponent(MultiSelect);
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
      expect(fixture.nativeElement.querySelector('[data-ms-panel]')).not.toBeNull();
      expect(fixture.componentInstance.isSelected('Косінов С.В.')).toBe(true);

      // Uncheck already selected option
      const firstCheckbox = fixture.nativeElement.querySelector(
        '[data-ms-option] input[type="checkbox"]',
      ) as HTMLInputElement;
      firstCheckbox.dispatchEvent(new Event('change'));
      expect(emitted.at(-1)).toEqual([]);

      // Filter by query and check second option
      input.value = 'іван';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelectorAll('[data-ms-option]').length).toBe(1);

      const filteredCheckbox = fixture.nativeElement.querySelector(
        '[data-ms-option] input[type="checkbox"]',
      ) as HTMLInputElement;
      filteredCheckbox.dispatchEvent(new Event('change'));
      expect(emitted.at(-1)).toEqual(['косінов с.в.', 'Іванчук М.І.']);

      // Backspace when query is NOT empty must NOT remove chips
      const emitCountBefore = emitted.length;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
      expect(emitted.length).toBe(emitCountBefore);

      // Backspace on empty input removes last selected chip, ignoring key auto-repeat
      fixture.componentRef.setInput('selected', ['А', 'Б']);
      input.value = '';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', repeat: true }));
      expect(emitted.at(-1)).toEqual(['косінов с.в.', 'Іванчук М.І.']);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', repeat: false }));
      expect(emitted.at(-1)).toEqual(['А']);

      // Enter inside search input prevents enclosing form submission
      const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      input.dispatchEvent(enterEvent);
      expect(enterEvent.defaultPrevented).toBe(true);

      // Clear all resets query and emits []
      input.value = 'abc';
      input.dispatchEvent(new Event('input'));
      fixture.componentInstance.clearAll();
      expect(fixture.componentInstance.query()).toBe('');
      expect(emitted.at(-1)).toEqual([]);
    });

    it('displays option labels on chips, preserves focus on clear/remove while open, syncs rejected checkbox toggles, and navigates options with arrows', () => {
      TestBed.configureTestingModule({ imports: [MultiSelect] });
      const fixture = TestBed.createComponent(MultiSelect);
      document.body.appendChild(fixture.nativeElement);
      const docEscSpy = vi.fn();
      document.addEventListener('keydown', docEscSpy);

      try {
        fixture.componentRef.setInput('label', 'Рахунок');
        fixture.componentRef.setInput('options', [
          { value: '1014', label: '1014 — Машини та обладнання', count: 10 },
          { value: '1113', label: '1113 — Малоцінні предмети', count: 5 },
          { value: '1122', label: '1122 — Бібліотечні фонди', count: 2 },
        ]);
        fixture.componentRef.setInput('selected', ['1014', '1113']);
        fixture.detectChanges();

        // Chips render option.label and aria-label uses option.label
        const chipLabels = Array.from(
          fixture.nativeElement.querySelectorAll('[data-ms-chip] > span') as NodeListOf<HTMLElement>,
        ).map((el) => el.textContent?.trim());
        expect(chipLabels).toEqual([
          '1014 — Машини та обладнання',
          '1113 — Малоцінні предмети',
        ]);
        expect(
          fixture.nativeElement.querySelector(
            'button[aria-label="Видалити 1014 — Машини та обладнання"]',
          ),
        ).not.toBeNull();
        expect(
          fixture.nativeElement.querySelector('button[aria-label="Скинути Рахунок"]'),
        ).not.toBeNull();

        const input = fixture.nativeElement.querySelector('input[type="text"]') as HTMLInputElement;
        fixture.componentInstance.openAndFocus();
        fixture.detectChanges();
        expect(input.getAttribute('aria-controls')).toBe(fixture.componentInstance.panelId);

        // ArrowDown from search input moves focus into first checkbox; ArrowDown/ArrowUp navigate options
        const checkboxes = Array.from(
          fixture.nativeElement.querySelectorAll(
            '[data-ms-option] input[type="checkbox"]',
          ) as NodeListOf<HTMLInputElement>,
        );
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.activeElement).toBe(checkboxes[0]);
        checkboxes[0].dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
        );
        expect(document.activeElement).toBe(checkboxes[1]);
        checkboxes[1].dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
        );
        expect(document.activeElement).toBe(checkboxes[0]);
        checkboxes[0].dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
        );
        expect(document.activeElement).toBe(input);

        // If parent caps/rejects a selection change (e.g. MAX_FILTER_VALUES = 100), native checkbox snaps back to unchecked
        checkboxes[2].checked = true;
        checkboxes[2].dispatchEvent(new Event('change'));
        fixture.detectChanges();
        expect(checkboxes[2].checked).toBe(false);

        // Clicking chip remove or Скинути while open keeps focus on input so subsequent Escape is caught locally
        const removeFirstBtn = fixture.nativeElement.querySelector(
          'button[aria-label="Видалити 1014 — Машини та обладнання"]',
        ) as HTMLButtonElement;
        removeFirstBtn.focus();
        removeFirstBtn.click();
        fixture.componentRef.setInput('selected', ['1113']);
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(true);
        expect(document.activeElement).toBe(input);

        const resetBtn = fixture.nativeElement.querySelector(
          'button[aria-label="Скинути Рахунок"]',
        ) as HTMLButtonElement;
        resetBtn.focus();
        resetBtn.click();
        fixture.componentRef.setInput('selected', []);
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(true);
        expect(document.activeElement).toBe(input);

        input.value = 'тимчасовий запит';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(false);
        expect(fixture.componentInstance.query()).toBe('');
        expect(docEscSpy).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', docEscSpy);
        fixture.nativeElement.remove();
      }
    });

    it('closes on Escape from checkbox without bubbling to document, focuses input without reopening, and closes on focusout/outside click', () => {
      TestBed.configureTestingModule({ imports: [MultiSelect] });
      const fixture = TestBed.createComponent(MultiSelect);
      document.body.appendChild(fixture.nativeElement);
      const outsideBtn = document.createElement('button');
      document.body.appendChild(outsideBtn);

      const docEscSpy = vi.fn();
      document.addEventListener('keydown', docEscSpy);

      try {
        fixture.componentRef.setInput('label', 'МВО');
        fixture.componentRef.setInput('options', [
          { value: 'Косінов С.В.', label: 'Косінов С.В.' },
        ]);
        fixture.componentRef.setInput('selected', ['Косінов С.В.']);
        fixture.detectChanges();

        const input = fixture.nativeElement.querySelector('input[type="text"]') as HTMLInputElement;
        fixture.componentInstance.openAndFocus();
        fixture.detectChanges();
        expect(document.activeElement).toBe(input);
        expect(fixture.componentInstance.open()).toBe(true);

        // Move focus to checkbox inside panel -> focusout to child keeps panel open
        const checkbox = fixture.nativeElement.querySelector(
          '[data-ms-option] input[type="checkbox"]',
        ) as HTMLInputElement;
        input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: checkbox }));
        checkbox.focus();
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(true);

        // Escape dispatched on checkbox closes panel, restores focus to input without reopening, and stops before document
        const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
        checkbox.dispatchEvent(esc);
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(false);
        expect(document.activeElement).toBe(input);
        expect(docEscSpy).not.toHaveBeenCalled();

        // Focusout to an outside element (Tab out) closes open dropdown
        fixture.componentInstance.open.set(true);
        fixture.detectChanges();
        input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outsideBtn }));
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(false);

        // Outside click closes open dropdown
        fixture.componentInstance.open.set(true);
        fixture.detectChanges();
        outsideBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(false);

        // Removing a chip while dropdown is closed does not open it
        const removeBtn = fixture.nativeElement.querySelector(
          'button[aria-label="Видалити Косінов С.В."]',
        ) as HTMLButtonElement;
        removeBtn.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(false);
      } finally {
        document.removeEventListener('keydown', docEscSpy);
        outsideBtn.remove();
        fixture.nativeElement.remove();
      }
    });

    it('deduplicates selected chips by trimmed lowercase key and shows loading/empty states', () => {
      TestBed.configureTestingModule({ imports: [MultiSelect] });
      const fixture = TestBed.createComponent(MultiSelect);
      fixture.componentRef.setInput('label', 'Рахунок');
      fixture.componentRef.setInput('options', []);
      fixture.componentRef.setInput('selected', [' 1014 ', '1014', 'Косінов', 'КОСІНОВ', '   ']);
      fixture.componentRef.setInput('loading', true);
      fixture.componentInstance.open.set(true);
      fixture.detectChanges();

      const chips = Array.from(
        fixture.nativeElement.querySelectorAll('[data-ms-chip] span') as NodeListOf<HTMLElement>,
      ).map((el) => el.textContent?.trim());
      expect(chips).toEqual(['1014', 'Косінов']);
      expect(fixture.nativeElement.textContent).toContain('Завантаження…');

      fixture.componentRef.setInput('loading', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Нічого не знайдено');
    });

    it('prevents focus loss on option label mousedown inside a tabindex=-1 dialog while preserving scrollbar focus, keyboard navigation, and outside dismissal', () => {
      TestBed.configureTestingModule({ imports: [MultiSelect] });
      const fixture = TestBed.createComponent(MultiSelect);
      const dialog = document.createElement('section');
      dialog.tabIndex = -1;
      dialog.appendChild(fixture.nativeElement);
      document.body.appendChild(dialog);

      try {
        fixture.componentRef.setInput('label', 'МВО');
        fixture.componentRef.setInput('options', [
          { value: 'Косінов С.В.', label: 'Косінов С.В.', count: 4 },
          { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 2 },
        ]);
        fixture.componentRef.setInput('selected', []);
        fixture.detectChanges();

        const emitted: string[][] = [];
        fixture.componentInstance.selectedChange.subscribe((values) => {
          emitted.push(values);
          fixture.componentRef.setInput('selected', values);
          fixture.detectChanges();
        });

        const input = fixture.nativeElement.querySelector('input[type="text"]') as HTMLInputElement;
        fixture.componentInstance.openAndFocus();
        fixture.detectChanges();
        expect(document.activeElement).toBe(input);
        expect(fixture.componentInstance.open()).toBe(true);

        // Simulate browser focus-shift behavior on mousedown over option text <span>:
        // if mousedown is NOT default-prevented, focus moves to the nearest focusable ancestor (dialog tabindex=-1).
        const optionLabel = fixture.nativeElement.querySelector(
          '[data-ms-option]',
        ) as HTMLLabelElement;
        const optionText = optionLabel.querySelector('span') as HTMLSpanElement;
        const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        optionText.dispatchEvent(mouseDown);
        expect(mouseDown.defaultPrevented).toBe(true);
        if (!mouseDown.defaultPrevented) {
          input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: dialog }));
          dialog.focus();
          fixture.detectChanges();
        }

        expect(fixture.componentInstance.open()).toBe(true);
        expect(document.activeElement).toBe(input);

        // Click on the option text toggles the nested checkbox and emits selection while keeping panel open
        optionText.click();
        fixture.detectChanges();
        expect(emitted.at(-1)).toEqual(['Косінов С.В.']);
        expect(fixture.componentInstance.open()).toBe(true);
        expect(document.activeElement).toBe(input);

        // Clicking count badge span also prevents focus loss and untoggles the checkbox
        const countSpan = optionLabel.querySelectorAll('span')[1] as HTMLSpanElement;
        const countMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        countSpan.dispatchEvent(countMouseDown);
        expect(countMouseDown.defaultPrevented).toBe(true);
        countSpan.click();
        fixture.detectChanges();
        expect(emitted.at(-1)).toEqual([]);
        expect(fixture.componentInstance.open()).toBe(true);

        // Direct checkbox mousedown + click also works without losing focus to the dialog
        const firstCheckbox = optionLabel.querySelector('input[type="checkbox"]') as HTMLInputElement;
        const cbMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        firstCheckbox.dispatchEvent(cbMouseDown);
        expect(cbMouseDown.defaultPrevented).toBe(true);
        firstCheckbox.click();
        fixture.detectChanges();
        expect(emitted.at(-1)).toEqual(['Косінов С.В.']);
        expect(fixture.componentInstance.open()).toBe(true);

        // Clicking chip text, wrapper padding, or field label keeps open() and query() intact,
        // while mousedown directly on #searchInput is NOT default-prevented (caret/selection works)
        input.value = 'Кос';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        const chipText = fixture.nativeElement.querySelector('[data-ms-chip] > span') as HTMLSpanElement;
        const chipMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        chipText.dispatchEvent(chipMouseDown);
        expect(chipMouseDown.defaultPrevented).toBe(true);
        expect(fixture.componentInstance.open()).toBe(true);
        expect(fixture.componentInstance.query()).toBe('Кос');

        const inputBox = input.parentElement as HTMLDivElement;
        const boxMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        inputBox.dispatchEvent(boxMouseDown);
        expect(boxMouseDown.defaultPrevented).toBe(true);

        const fieldLabel = fixture.nativeElement.querySelector(`label[for="${fixture.componentInstance.inputId}"]`) as HTMLLabelElement;
        const labelMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        fieldLabel.dispatchEvent(labelMouseDown);
        expect(labelMouseDown.defaultPrevented).toBe(true);

        const inputMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        input.dispatchEvent(inputMouseDown);
        expect(inputMouseDown.defaultPrevented).toBe(false);
        expect(fixture.componentInstance.query()).toBe('Кос');

        // Clear query so all checkboxes are visible for keyboard navigation test
        input.value = '';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        // Panel itself has explicit tabindex="-1" inside host so scrollbar drag / padding click stays focused inside host
        const panel = fixture.nativeElement.querySelector('[data-ms-panel]') as HTMLElement;
        expect(panel.getAttribute('tabindex')).toBe('-1');
        input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: panel }));
        panel.focus();
        fixture.detectChanges();
        expect(document.activeElement).toBe(panel);
        expect(fixture.componentInstance.open()).toBe(true);

        // Keyboard navigation still works from panel
        const checkboxes = Array.from(
          fixture.nativeElement.querySelectorAll(
            '[data-ms-option] input[type="checkbox"]',
          ) as NodeListOf<HTMLInputElement>,
        );
        panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.activeElement).toBe(checkboxes[0]);

        // Focusout to the enclosing dialog (outside MultiSelect) still closes the dropdown
        checkboxes[0].dispatchEvent(
          new FocusEvent('focusout', { bubbles: true, relatedTarget: dialog }),
        );
        dialog.focus();
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(false);

        // Re-open and verify outside click on dialog still closes the dropdown
        fixture.componentInstance.openAndFocus();
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(true);
        dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(false);
      } finally {
        dialog.remove();
      }
    });
  });

  describe('TablePagination', () => {
    it('computes page tokens with ellipsis for start, middle, end, and small page counts and emits valid changes only', () => {
      TestBed.configureTestingModule({ imports: [TablePagination] });
      const fixture = TestBed.createComponent(TablePagination);
      fixture.componentRef.setInput('pageSize', 25);
      fixture.componentRef.setInput('totalCount', 300);
      fixture.componentRef.setInput('rangeStart', 1);
      fixture.componentRef.setInput('rangeEnd', 25);
      fixture.componentRef.setInput('page', 1);
      fixture.detectChanges();

      expect(fixture.componentInstance.pageTokens()).toEqual([1, 2, 'ellipsis-right', 12]);
      const prevBtn = fixture.nativeElement.querySelector('[data-page-prev]') as HTMLButtonElement;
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
      const nextBtn = fixture.nativeElement.querySelector('[data-page-next]') as HTMLButtonElement;
      expect(nextBtn.disabled).toBe(true);

      // Small totalPages <= 7 renders all pages without ellipsis
      fixture.componentRef.setInput('totalCount', 100);
      fixture.componentRef.setInput('page', 2);
      fixture.detectChanges();
      expect(fixture.componentInstance.pageTokens()).toEqual([1, 2, 3, 4]);

      const pages: number[] = [];
      const sizes: number[] = [];
      fixture.componentInstance.pageChange.subscribe((p) => pages.push(p));
      fixture.componentInstance.pageSizeChange.subscribe((s) => sizes.push(s));

      // Clicking current page/size is a no-op
      fixture.componentInstance.goToPage(2);
      fixture.componentInstance.selectPageSize(25);
      expect(pages).toEqual([]);
      expect(sizes).toEqual([]);

      fixture.componentInstance.goToPage(3);
      fixture.componentInstance.selectPageSize(50);
      expect(pages).toEqual([3]);
      expect(sizes).toEqual([50]);
    });

    it('clamps out-of-range page, handles totalCount=0 / pageSize<=0, and disables all buttons when dimmed', () => {
      TestBed.configureTestingModule({ imports: [TablePagination] });
      const fixture = TestBed.createComponent(TablePagination);
      fixture.componentRef.setInput('pageSize', 0);
      fixture.componentRef.setInput('totalCount', 0);
      fixture.componentRef.setInput('rangeStart', 0);
      fixture.componentRef.setInput('rangeEnd', 0);
      fixture.componentRef.setInput('page', 5);
      fixture.detectChanges();

      expect(fixture.componentInstance.safePageSize()).toBe(1);
      expect(fixture.componentInstance.totalPages()).toBe(1);
      expect(fixture.componentInstance.currentPage()).toBe(1);
      // Out-of-range page (page=5 when totalPages=1) does not falsely mark page 1 active and allows clicking page 1 to recover
      const activeBtn = fixture.nativeElement.querySelector(
        '[data-page-number][aria-current="page"]',
      ) as HTMLButtonElement | null;
      expect(activeBtn).toBeNull();

      const recoveredPages: number[] = [];
      const recoverySub = fixture.componentInstance.pageChange.subscribe((p) =>
        recoveredPages.push(p),
      );
      (fixture.nativeElement.querySelector('[data-page-number]') as HTMLButtonElement).click();
      expect(recoveredPages).toEqual([1]);
      recoverySub.unsubscribe();

      // Out-of-range page=99 with totalCount=50, pageSize=25 (totalPages=2) allows clicking clamped last page 2
      fixture.componentRef.setInput('pageSize', 25);
      fixture.componentRef.setInput('totalCount', 50);
      fixture.componentRef.setInput('page', 99);
      fixture.detectChanges();
      const recoverLastSpy = vi.fn();
      const recoverLastSub = fixture.componentInstance.pageChange.subscribe(recoverLastSpy);
      const lastPageBtn = fixture.nativeElement.querySelectorAll(
        '[data-page-number]',
      )[1] as HTMLButtonElement;
      lastPageBtn.click();
      expect(recoverLastSpy).toHaveBeenCalledWith(2);
      recoverLastSub.unsubscribe();

      // Defensive NaN/Infinity guards
      fixture.componentRef.setInput('totalCount', Number.NaN);
      fixture.detectChanges();
      expect(fixture.componentInstance.totalPages()).toBe(1);

      // When dimmed, all page & size buttons are disabled and methods do not emit
      fixture.componentRef.setInput('pageSize', 25);
      fixture.componentRef.setInput('totalCount', 100);
      fixture.componentRef.setInput('page', 2);
      fixture.componentRef.setInput('dimmed', true);
      fixture.detectChanges();

      const pageBtns = Array.from(
        fixture.nativeElement.querySelectorAll('[data-page-number]') as NodeListOf<HTMLButtonElement>,
      );
      const sizeBtns = Array.from(
        fixture.nativeElement.querySelectorAll('[data-page-size]') as NodeListOf<HTMLButtonElement>,
      );
      const prevBtn = fixture.nativeElement.querySelector('[data-page-prev]') as HTMLButtonElement;
      const nextBtn = fixture.nativeElement.querySelector('[data-page-next]') as HTMLButtonElement;
      expect(pageBtns.every((b) => b.disabled)).toBe(true);
      expect(sizeBtns.every((b) => b.disabled)).toBe(true);
      expect(prevBtn.disabled).toBe(true);
      expect(nextBtn.disabled).toBe(true);

      const pageSpy = vi.fn();
      const sizeSpy = vi.fn();
      fixture.componentInstance.pageChange.subscribe(pageSpy);
      fixture.componentInstance.pageSizeChange.subscribe(sizeSpy);
      fixture.componentInstance.goToPage(3);
      fixture.componentInstance.goToPage(Number.NaN);
      fixture.componentInstance.selectPageSize(50);
      expect(pageSpy).not.toHaveBeenCalled();
      expect(sizeSpy).not.toHaveBeenCalled();
    });
  });

  describe('FilterSidebar', () => {
    it('shows active filter count badge and reset button only when activeCount > 0 and omits hardcoded border-l', () => {
      TestBed.configureTestingModule({ imports: [FilterSidebar] });
      const fixture = TestBed.createComponent(FilterSidebar);
      fixture.componentRef.setInput('activeCount', 0);
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).not.toContain('Скинути все');
      expect((fixture.nativeElement.firstElementChild as HTMLElement).className).not.toContain(
        'border-l',
      );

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

  describe('TableSkeleton & TableErrorState', () => {
    it('applies flex-1 host layout, renders skeleton rows, and supports error message fallback + retry', () => {
      TestBed.configureTestingModule({ imports: [TableSkeleton, TableErrorState] });

      const skelFixture = TestBed.createComponent(TableSkeleton);
      skelFixture.detectChanges();
      expect((skelFixture.nativeElement as HTMLElement).className).toContain('flex-1');
      expect(skelFixture.nativeElement.querySelectorAll('.table-skel').length).toBeGreaterThan(0);

      const errFixture = TestBed.createComponent(TableErrorState);
      errFixture.componentRef.setInput('message', null);
      const retrySpy = vi.fn();
      errFixture.componentInstance.retry.subscribe(retrySpy);
      errFixture.detectChanges();

      expect((errFixture.nativeElement as HTMLElement).className).toContain('flex-1');
      expect(errFixture.nativeElement.textContent).toContain('Сервер не відповідає');

      errFixture.componentRef.setInput('message', 'Тимчасова помилка');
      errFixture.detectChanges();
      expect(errFixture.nativeElement.textContent).toContain('Тимчасова помилка');

      (errFixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
      expect(retrySpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('CatalogContextMenu', () => {
    it('renders empty, codes-only, assets-only, and combined states and enforces printSaving/printSelectionReady disables', () => {
      TestBed.configureTestingModule({ imports: [CatalogContextMenu] });
      const fixture = TestBed.createComponent(CatalogContextMenu);
      fixture.componentRef.setInput('selectedCodeCount', 0);
      fixture.componentRef.setInput('selectedAssetCount', 0);
      fixture.detectChanges();

      expect((fixture.nativeElement as HTMLElement).className).toContain('block');
      expect(fixture.nativeElement.textContent).toContain('Оберіть рядки');

      // Codes-only state
      fixture.componentRef.setInput('selectedCodeCount', 2);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Коди (2)');
      expect(fixture.nativeElement.textContent).not.toContain('QR-об’єкти');

      // Assets-only state with printSelectionReady=false disables mark buttons but keeps print enabled
      fixture.componentRef.setInput('selectedCodeCount', 0);
      fixture.componentRef.setInput('selectedAssetCount', 3);
      fixture.componentRef.setInput('printSelectionReady', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).not.toContain('Коди (');
      const assetItems = Array.from(
        fixture.nativeElement.querySelectorAll('[role="menuitem"]') as NodeListOf<HTMLButtonElement>,
      );
      expect(assetItems.length).toBe(4);
      expect(assetItems[0].disabled).toBe(false); // Друк етикеток
      expect(assetItems[1].disabled).toBe(true); // Позначити надрукованими
      expect(assetItems[2].disabled).toBe(true); // Зняти позначку друку

      // printSaving=true disables all 3 asset actions
      fixture.componentRef.setInput('printSelectionReady', true);
      fixture.componentRef.setInput('printSaving', true);
      fixture.detectChanges();
      expect(assetItems[0].disabled).toBe(true);
      expect(assetItems[1].disabled).toBe(true);
      expect(assetItems[2].disabled).toBe(true);

      // Combined state emits all actions
      fixture.componentRef.setInput('printSaving', false);
      fixture.componentRef.setInput('selectedCodeCount', 2);
      fixture.componentRef.setInput('selectedAssetCount', 3);
      fixture.detectChanges();

      const registerSpy = vi.fn();
      const printSpy = vi.fn();
      const markSpy = vi.fn();
      const clearSpy = vi.fn();
      fixture.componentInstance.register.subscribe(registerSpy);
      fixture.componentInstance.printLabels.subscribe(printSpy);
      fixture.componentInstance.markPrinted.subscribe(markSpy);
      fixture.componentInstance.clearSelection.subscribe(clearSpy);

      const items = Array.from(
        fixture.nativeElement.querySelectorAll('[role="menuitem"]') as NodeListOf<HTMLButtonElement>,
      );
      expect(items.length).toBe(5);
      items.forEach((btn) => btn.click());

      expect(registerSpy).toHaveBeenCalledTimes(1);
      expect(printSpy).toHaveBeenCalledTimes(1);
      expect(markSpy).toHaveBeenCalledWith(true);
      expect(markSpy).toHaveBeenCalledWith(false);
      expect(clearSpy).toHaveBeenCalledTimes(1);
    });

    it('focuses first enabled menuitem on render, supports ArrowDown/ArrowUp/Home/End skipping disabled items, and stops arrow propagation', () => {
      TestBed.configureTestingModule({ imports: [CatalogContextMenu] });
      const fixture = TestBed.createComponent(CatalogContextMenu);
      document.body.appendChild(fixture.nativeElement);
      const windowKeySpy = vi.fn();
      window.addEventListener('keydown', windowKeySpy);

      try {
        fixture.componentRef.setInput('selectedCodeCount', 0);
        fixture.componentRef.setInput('selectedAssetCount', 2);
        fixture.componentRef.setInput('printSelectionReady', false);
        fixture.detectChanges();

        const menu = fixture.nativeElement.querySelector('[role="menu"]') as HTMLElement;
        const items = Array.from(
          fixture.nativeElement.querySelectorAll('[role="menuitem"]') as NodeListOf<HTMLButtonElement>,
        );
        // items: [0]=Друк етикеток (enabled), [1]=Позначити (disabled), [2]=Зняти (disabled), [3]=Скинути вибір (enabled)
        expect(document.activeElement).toBe(items[0]);

        // ArrowDown skips disabled items [1] and [2] -> lands on [3]
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.activeElement).toBe(items[3]);
        expect(windowKeySpy).not.toHaveBeenCalled();

        // ArrowDown wraps back to [0]
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.activeElement).toBe(items[0]);

        // End jumps to last enabled [3], Home jumps to first enabled [0], ArrowUp wraps to [3]
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        expect(document.activeElement).toBe(items[3]);
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        expect(document.activeElement).toBe(items[0]);
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        expect(document.activeElement).toBe(items[3]);
      } finally {
        window.removeEventListener('keydown', windowKeySpy);
        fixture.nativeElement.remove();
      }
    });
  });
});
