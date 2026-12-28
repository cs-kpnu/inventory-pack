import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryMobileRemainingList } from './inventory-mobile-remaining-list';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import {
  makeItemTagsResponse,
  makeReconciliationItem,
  makeReconciliationResponse,
} from '../../testing/inventory-workspace.fixtures';
import {
  InventoryItemTagsResponse,
  InventoryReconciliationListResponse,
} from '../../models/inventory.model';

describe('InventoryMobileRemainingList', () => {
  const partialItem = makeReconciliationItem({
    ledgerEntryId: 'entry-partial',
    name: 'Ноутбук Lenovo ThinkPad',
    status: 'Partial',
    registeredTagCount: 2,
    scannedTagCount: 1,
    mvo: 'Іванчук М.І.',
    subaccount: '1014',
    codes: [
      {
        codeGroupId: 'cg-1',
        code: '10140001',
        registeredTagCount: 2,
        scannedTagCount: 1,
        sourceRowCount: 1,
      },
    ],
  });

  const missingItem = makeReconciliationItem({
    ledgerEntryId: 'entry-missing',
    name: 'Монітор Dell 27"',
    status: 'Missing',
    registeredTagCount: 2,
    scannedTagCount: 0,
    mvo: 'Петренко О.О.',
    subaccount: '1113',
    codes: [
      {
        codeGroupId: 'cg-2',
        code: '11130009',
        registeredTagCount: 2,
        scannedTagCount: 0,
        sourceRowCount: 1,
      },
    ],
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(options?: {
    isOpen?: boolean;
    sessionId?: string;
    partialResponse?: InventoryReconciliationListResponse;
    missingResponse?: InventoryReconciliationListResponse;
    getSessionItemsImpl?: ReturnType<typeof vi.fn>;
    getItemTagsImpl?: ReturnType<typeof vi.fn>;
  }) {
    const partialResponse =
      options?.partialResponse ??
      makeReconciliationResponse({
        items: [partialItem],
        totalCount: 1,
        statusCounts: { all: 5, missing: 1, partial: 1, found: 1, unlabeled: 2 },
      });
    const missingResponse =
      options?.missingResponse ??
      makeReconciliationResponse({
        items: [missingItem],
        totalCount: 1,
        statusCounts: { all: 5, missing: 1, partial: 1, found: 1, unlabeled: 2 },
      });

    const getSessionItems =
      options?.getSessionItemsImpl ??
      vi.fn().mockImplementation((_sessionId: string, query: { status?: string }) => {
        if (query.status === 'partial') {
          return of(partialResponse);
        }
        return of(missingResponse);
      });

    const getItemTags =
      options?.getItemTagsImpl ??
      vi.fn().mockReturnValue(
        of(
          makeItemTagsResponse({
            ledgerEntryId: 'entry-partial',
          }),
        ),
      );

    TestBed.configureTestingModule({
      imports: [InventoryMobileRemainingList],
      providers: [
        {
          provide: InventoryApiService,
          useValue: {
            getSessionItems,
            getItemTags,
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(InventoryMobileRemainingList);
    fixture.componentRef.setInput('sessionId', options?.sessionId ?? 'session-1');
    if (options?.isOpen !== undefined) {
      fixture.componentRef.setInput('isOpen', options.isOpen);
    }
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      el: fixture.nativeElement as HTMLElement,
      spies: { getSessionItems, getItemTags },
    };
  }

  it('loads partial and missing items, renders badges, remaining counts, codes, MVO, and status hints', () => {
    const { el, spies } = setup({
      partialResponse: makeReconciliationResponse({
        items: [partialItem],
        totalCount: 3,
        statusCounts: { all: 10, missing: 2, partial: 3, found: 2, unlabeled: 3 },
      }),
      missingResponse: makeReconciliationResponse({
        items: [missingItem],
        totalCount: 2,
        statusCounts: { all: 10, missing: 2, partial: 3, found: 2, unlabeled: 3 },
      }),
    });

    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      status: 'partial',
      page: 1,
      pageSize: 100,
      sortBy: 'name',
      sortDir: 'asc',
    });
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      status: 'missing',
      page: 1,
      pageSize: 100,
      sortBy: 'name',
      sortDir: 'asc',
    });

    const rows = el.querySelectorAll('[data-mobile-remaining-item]');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Частково');
    expect(rows[0].textContent).toContain('1/2');
    expect(rows[0].textContent).toContain('залишилось 1');
    expect(rows[0].textContent).toContain('Ноутбук Lenovo ThinkPad');
    expect(rows[0].textContent).toContain('10140001');
    expect(rows[0].textContent).toContain('Іванчук М.І.');
    expect(rows[0].textContent).toContain('1014');

    expect(rows[1].textContent).toContain('Не знайдено');
    expect(rows[1].textContent).toContain('0/2');
    expect(rows[1].textContent).toContain('залишилось 2');
    expect(rows[1].textContent).toContain('Монітор Dell 27"');
    expect(rows[1].textContent).toContain('11130009');
    expect(rows[1].textContent).toContain('Петренко О.О.');

    // Status labels are plain text (no pill background) while inventory codes keep subtle mono chips
    const partialStatusLabel = rows[0].querySelector<HTMLElement>('[data-mobile-remaining-status-label]')!;
    expect(partialStatusLabel.className).not.toContain('bg-');
    expect(partialStatusLabel.className).toContain('text-[#171717]');
    const missingStatusLabel = rows[1].querySelector<HTMLElement>('[data-mobile-remaining-status-label]')!;
    expect(missingStatusLabel.className).not.toContain('bg-');
    expect(missingStatusLabel.className).toContain('text-[#525252]');
    const codeChip = rows[0].querySelector<HTMLElement>('[data-mobile-remaining-code-chip]')!;
    expect(codeChip.className).toContain('bg-[#F5F5F5]');
    expect(codeChip.className).toContain('font-mono');

    const statusStrip = el.querySelector('[data-mobile-remaining-status-strip]')?.textContent ?? '';
    expect(statusStrip).toContain('Показано 2 із 5 — уточніть пошуком');
    expect(statusStrip).toContain('Ще 3 позицій без QR-міток');
  });

  it('uses red plain text for Не знайдено on completed sessions (isOpen=false)', () => {
    const { el } = setup({ isOpen: false });
    const rows = el.querySelectorAll('[data-mobile-remaining-item]');
    const missingStatusLabel = rows[1].querySelector<HTMLElement>('[data-mobile-remaining-status-label]')!;
    expect(missingStatusLabel.className).not.toContain('bg-');
    expect(missingStatusLabel.className).toContain('text-[#DC2626]');
  });

  it('supports in-panel filters drawer for status, MVO, subaccount, reset, Escape precedence, and session reset', async () => {
    const { fixture, component, el, spies } = setup({
      partialResponse: makeReconciliationResponse({
        items: [partialItem],
        totalCount: 1,
        statusCounts: { all: 5, missing: 1, partial: 1, found: 1, unlabeled: 2 },
        facets: {
          mvos: [{ value: 'Іванчук М.І.', count: 1 }],
          subaccounts: [{ value: '1014', count: 1 }],
        },
      }),
      missingResponse: makeReconciliationResponse({
        items: [missingItem],
        totalCount: 1,
        statusCounts: { all: 5, missing: 1, partial: 1, found: 1, unlabeled: 2 },
        facets: {
          mvos: [{ value: 'Петренко О.О.', count: 1 }],
          subaccounts: [{ value: '1113', count: 1 }],
        },
      }),
    });
    document.body.appendChild(el);

    try {
      const filtersBtn = el.querySelector<HTMLButtonElement>('[data-mobile-remaining-filters-btn]')!;
      expect(filtersBtn).not.toBeNull();
      expect(filtersBtn.textContent?.trim()).toBe('Фільтри');
      filtersBtn.focus();
      filtersBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();

      const panel = el.querySelector<HTMLElement>('[data-mobile-remaining-filters-panel]')!;
      expect(panel).not.toBeNull();
      expect(document.activeElement).toBe(panel);
      expect(panel.querySelector('[data-mobile-remaining-status="all"]')?.textContent).toContain('2');
      expect(panel.querySelector('[data-mobile-remaining-status="missing"]')?.textContent).toContain('1');
      expect(panel.querySelector('[data-mobile-remaining-status="partial"]')?.textContent).toContain('1');
      expect(panel.querySelector('[data-mobile-remaining-filters-apply]')?.textContent?.trim()).toBe('Показати (2)');
      expect(component.mvoOptions()).toEqual([
        { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 1 },
        { value: 'Петренко О.О.', label: 'Петренко О.О.', count: 1 },
      ]);

      // Selecting 'missing' fetches only status: 'missing'
      spies.getSessionItems.mockClear();
      panel.querySelector<HTMLButtonElement>('[data-mobile-remaining-status="missing"]')!.click();
      fixture.detectChanges();
      expect(spies.getSessionItems).toHaveBeenCalledTimes(1);
      expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
        status: 'missing',
        page: 1,
        pageSize: 100,
        sortBy: 'name',
        sortDir: 'asc',
      });
      expect(filtersBtn.textContent?.replace(/\s+/g, ' ').trim()).toBe('Фільтри (1)');
      expect(panel.querySelector('[data-mobile-remaining-filters-apply]')?.textContent?.trim()).toBe('Показати (1)');

      // Filtering MVO & Subaccount passes arrays to API and keeps selected facets visible with count 0
      spies.getSessionItems.mockClear();
      component.setMvoFilter(['Іванчук М.І.']);
      component.setSubaccountFilter(['1113']);
      fixture.detectChanges();
      expect(spies.getSessionItems).toHaveBeenLastCalledWith('session-1', {
        status: 'missing',
        mvo: ['Іванчук М.І.'],
        subaccount: ['1113'],
        page: 1,
        pageSize: 100,
        sortBy: 'name',
        sortDir: 'asc',
      });
      expect(filtersBtn.textContent?.replace(/\s+/g, ' ').trim()).toBe('Фільтри (3)');
      expect(component.mvoOptions().find((o) => o.value === 'Іванчук М.І.')?.count).toBe(0);

      // Escape inside open MultiSelect closes only dropdown; second Escape closes panel and restores focus
      const mvoInput = panel.querySelector<HTMLInputElement>(
        '[data-mobile-remaining-filter-mvo] input[type="text"]',
      )!;
      mvoInput.focus();
      fixture.detectChanges();
      expect(panel.querySelector('[data-mobile-remaining-filter-mvo] [data-ms-panel]')).not.toBeNull();
      mvoInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(panel.querySelector('[data-mobile-remaining-filter-mvo] [data-ms-panel]')).toBeNull();
      expect(component.filtersOpen()).toBe(true);

      const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      const docSpy = vi.fn();
      document.addEventListener('keydown', docSpy);
      try {
        mvoInput.dispatchEvent(escEvent);
        fixture.detectChanges();
        expect(docSpy).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', docSpy);
      }
      expect(component.filtersOpen()).toBe(false);
      expect(document.activeElement).toBe(filtersBtn);

      // Background refreshVersion preserves active filters silently
      spies.getSessionItems.mockClear();
      fixture.componentRef.setInput('refreshVersion', 1);
      fixture.detectChanges();
      expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
        status: 'missing',
        mvo: ['Іванчук М.І.'],
        subaccount: ['1113'],
        page: 1,
        pageSize: 100,
        sortBy: 'name',
        sortDir: 'asc',
      });

      // Reset clears all filters
      component.openFilters();
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('[data-mobile-remaining-filters-reset]')!.click();
      fixture.detectChanges();
      expect(component.activeFilterCount()).toBe(0);
      expect(component.statusFilter()).toBe('all');

      // Changing sessionId resets filters and closes panel
      component.setStatusFilter('partial');
      fixture.componentRef.setInput('sessionId', 'session-2');
      fixture.detectChanges();
      expect(component.filtersOpen()).toBe(false);
      expect(component.statusFilter()).toBe('all');
      expect(component.selectedMvos()).toEqual([]);
      expect(component.selectedSubaccounts()).toEqual([]);
    } finally {
      el.remove();
    }
  });

  it('shows all-found empty state when there are no remaining items and no search query', () => {
    const emptyRes = makeReconciliationResponse({
      items: [],
      totalCount: 0,
      statusCounts: { all: 4, missing: 0, partial: 0, found: 4, unlabeled: 0 },
    });
    const { el } = setup({
      partialResponse: emptyRes,
      missingResponse: emptyRes,
    });

    const emptyAll = el.querySelector('[data-mobile-remaining-empty-all]');
    expect(emptyAll).not.toBeNull();
    expect(emptyAll?.textContent).toContain('Усі мітки знайдено!');
    expect(el.querySelector('[data-mobile-remaining-empty-search]')).toBeNull();
  });

  it('debounces typed search and reloads immediately when cleared via X or reset button', () => {
    vi.useFakeTimers();
    const { fixture, el, spies } = setup();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);

    const searchInput = el.querySelector('[data-mobile-remaining-search]') as HTMLInputElement;
    searchInput.value = '  dell  ';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Still debouncing
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);

    // Return empty results for search
    const emptyRes = makeReconciliationResponse({
      items: [],
      totalCount: 0,
      statusCounts: { all: 0, missing: 0, partial: 0, found: 0, unlabeled: 0 },
    });
    spies.getSessionItems.mockReturnValue(of(emptyRes));

    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    expect(spies.getSessionItems).toHaveBeenCalledTimes(4);
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      status: 'partial',
      search: 'dell',
      page: 1,
      pageSize: 100,
      sortBy: 'name',
      sortDir: 'asc',
    });
    expect(el.querySelector('[data-mobile-remaining-empty-search]')?.textContent).toContain(
      'За запитом нічого не знайдено',
    );

    // Clicking Очистити пошук triggers immediate reload without search parameter
    spies.getSessionItems.mockClear();
    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-reset-search]')!.click();
    fixture.detectChanges();

    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      status: 'partial',
      page: 1,
      pageSize: 100,
      sortBy: 'name',
      sortDir: 'asc',
    });

    // Clear X button also reloads immediately
    searchInput.value = 'thinkpad';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    spies.getSessionItems.mockClear();
    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-search-clear]')!.click();
    fixture.detectChanges();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
  });

  it('shows error card and retries on button click', () => {
    const getSessionItems = vi
      .fn()
      .mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));

    const { fixture, el } = setup({ getSessionItemsImpl: getSessionItems });
    expect(el.querySelector('[data-mobile-remaining-error]')).not.toBeNull();

    getSessionItems.mockImplementation((_sessionId: string, query: { status?: string }) =>
      of(
        makeReconciliationResponse({
          items: query.status === 'partial' ? [partialItem] : [],
          totalCount: query.status === 'partial' ? 1 : 0,
          statusCounts: { all: 1, missing: 0, partial: 1, found: 0, unlabeled: 0 },
        }),
      ),
    );

    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-retry]')!.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-mobile-remaining-error]')).toBeNull();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(1);
  });

  it('omits duplicate header manual button and renders full break-all UA1 payload with outlined Вручну button inside expanded tag rows', () => {
    const multiTagResponse: InventoryItemTagsResponse = {
      ledgerEntryId: 'entry-missing',
      codes: [
        {
          codeGroupId: 'cg-2',
          code: '11130009',
          sourceRowCount: 1,
          registeredTagCount: 2,
          scannedTagCount: 0,
          assets: [
            {
              assetId: 'asset-m1',
              payload: 'UA1:10000000000000000000000000000001',
              isScanned: false,
              scannedByName: null,
              scannedAt: null,
            },
            {
              assetId: 'asset-m2',
              payload: 'UA1:20000000000000000000000000000002',
              isScanned: false,
              scannedByName: null,
              scannedAt: null,
            },
          ],
        },
      ],
    };

    const { fixture, component, el, spies } = setup({
      getItemTagsImpl: vi.fn().mockReturnValue(of(multiTagResponse)),
    });

    // No solid black manual button in top-level card headers
    expect(el.querySelectorAll('[data-mobile-remaining-manual-btn]').length).toBe(0);

    const emitted: string[] = [];
    component.prefillManualPayload.subscribe((payload) => emitted.push(payload));

    const secondRow = el.querySelectorAll('[data-mobile-remaining-item]')[1];
    secondRow.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    fixture.detectChanges();

    expect(spies.getItemTags).toHaveBeenCalledWith('session-1', 'entry-missing');
    const tagsPanel = secondRow.querySelector('[data-mobile-remaining-tags]') as HTMLElement;
    expect(tagsPanel).not.toBeNull();
    expect(tagsPanel.className).toContain('bg-[#FAFAFA]');
    expect(tagsPanel.className).toContain('pl-7');
    expect(tagsPanel.querySelector('.divide-y')).not.toBeNull();

    const tagRow = tagsPanel.querySelector<HTMLElement>('[data-mobile-remaining-tag-row]')!;
    expect(tagRow.className).toContain('items-center');
    expect(tagRow.className).toContain('py-1.5');

    const payloads = Array.from(
      tagsPanel.querySelectorAll<HTMLElement>('[data-mobile-remaining-tag-payload]'),
    );
    expect(payloads.length).toBe(2);
    expect(payloads[0].textContent?.trim()).toBe('UA1:10000000000000000000000000000001');
    expect(payloads[0].className).toContain('text-[11px]');
    expect(payloads[0].className).toContain('break-all');
    expect(payloads[0].className).not.toContain('truncate');

    const tagButtons = tagsPanel.querySelectorAll<HTMLButtonElement>(
      '[data-mobile-remaining-tag-manual-btn]',
    );
    expect(tagButtons.length).toBe(2);
    expect(tagButtons[0].className).toContain('h-7');
    expect(tagButtons[0].className).toContain('bg-white');
    expect(tagButtons[0].className).toContain('border-[#D4D4D4]');
    expect(tagButtons[0].className).toContain('text-[#171717]');

    tagButtons[1].click();
    fixture.detectChanges();
    expect(emitted).toEqual(['UA1:20000000000000000000000000000002']);
  });

  it('hides Вручну buttons in read-only mode (isOpen=false) while allowing tag inspection', () => {
    const { fixture, el, spies } = setup({ isOpen: false });

    expect(el.querySelectorAll('[data-mobile-remaining-manual-btn]').length).toBe(0);

    const firstRow = el.querySelectorAll('[data-mobile-remaining-item]')[0];
    firstRow.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    fixture.detectChanges();

    expect(spies.getItemTags).toHaveBeenCalledWith('session-1', 'entry-partial');
    const tagsPanel = firstRow.querySelector('[data-mobile-remaining-tags]') as HTMLElement;
    expect(tagsPanel.textContent).toContain('UA1:AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD');
    expect(tagsPanel.querySelectorAll('[data-mobile-remaining-tag-manual-btn]').length).toBe(0);
  });

  it('silently refreshes on refreshVersion increment without loading flicker and re-fetches stale expanded item tags', () => {
    const refreshPartial$ = new Subject<InventoryReconciliationListResponse>();
    const refreshMissing$ = new Subject<InventoryReconciliationListResponse>();

    const getSessionItems = vi
      .fn()
      .mockImplementation((_sessionId: string, query: { status?: string }) =>
        of(
          makeReconciliationResponse({
            items: query.status === 'partial' ? [partialItem] : [missingItem],
            totalCount: 1,
            statusCounts: { all: 2, missing: 1, partial: 1, found: 0, unlabeled: 0 },
          }),
        ),
      );

    const getItemTags = vi.fn().mockReturnValue(
      of<InventoryItemTagsResponse>({
        ledgerEntryId: 'entry-missing',
        codes: [
          {
            codeGroupId: 'cg-2',
            code: '11130009',
            sourceRowCount: 1,
            registeredTagCount: 2,
            scannedTagCount: 0,
            assets: [
              {
                assetId: 'asset-m1',
                payload: 'UA1:10000000000000000000000000000001',
                isScanned: false,
                scannedByName: null,
                scannedAt: null,
              },
              {
                assetId: 'asset-m2',
                payload: 'UA1:20000000000000000000000000000002',
                isScanned: false,
                scannedByName: null,
                scannedAt: null,
              },
            ],
          },
        ],
      }),
    );

    const { fixture, component, el } = setup({
      getSessionItemsImpl: getSessionItems,
      getItemTagsImpl: getItemTags,
    });

    // Expand missing item so its tags are cached
    const secondRow = el.querySelectorAll('[data-mobile-remaining-item]')[1];
    secondRow.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    fixture.detectChanges();
    expect(getItemTags).toHaveBeenCalledTimes(1);

    // Prepare in-flight silent refresh
    getSessionItems.mockImplementation((_sessionId: string, query: { status?: string }) =>
      query.status === 'partial' ? refreshPartial$ : refreshMissing$,
    );

    fixture.componentRef.setInput('refreshVersion', 1);
    fixture.detectChanges();

    // Must not flicker loading state while refreshing silently
    expect(component.loading()).toBe(false);
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);

    // Complete silent refresh with updated scannedTagCount for entry-missing
    const updatedMissingItem = {
      ...missingItem,
      status: 'Partial' as const,
      scannedTagCount: 1,
    };
    getItemTags.mockReturnValueOnce(
      of({
        ledgerEntryId: 'entry-missing',
        codes: [
          {
            codeGroupId: 'cg-2',
            code: '11130009',
            sourceRowCount: 1,
            registeredTagCount: 2,
            scannedTagCount: 1,
            assets: [
              {
                assetId: 'asset-m1',
                payload: 'UA1:10000000000000000000000000000001',
                isScanned: true,
                scannedByName: 'Оператор',
                scannedAt: '2026-12-26T10:20:00Z',
              },
              {
                assetId: 'asset-m2',
                payload: 'UA1:20000000000000000000000000000002',
                isScanned: false,
                scannedByName: null,
                scannedAt: null,
              },
            ],
          },
        ],
      }),
    );

    refreshPartial$.next(
      makeReconciliationResponse({
        items: [partialItem, updatedMissingItem],
        totalCount: 2,
        statusCounts: { all: 2, missing: 0, partial: 2, found: 0, unlabeled: 0 },
      }),
    );
    refreshPartial$.complete();
    refreshMissing$.next(
      makeReconciliationResponse({
        items: [],
        totalCount: 0,
        statusCounts: { all: 2, missing: 0, partial: 2, found: 0, unlabeled: 0 },
      }),
    );
    refreshMissing$.complete();
    fixture.detectChanges();

    expect(getItemTags).toHaveBeenCalledTimes(2);
    expect(getItemTags).toHaveBeenLastCalledWith('session-1', 'entry-missing');
    expect(el.textContent).toContain('UA1:20000000000000000000000000000002');
    expect(el.textContent).not.toContain('UA1:10000000000000000000000000000001');
  });

  it('shows error toast on failed search with existing items and allows retrying or re-typing the same query', () => {
    vi.useFakeTimers();
    const { fixture, el, spies } = setup();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);

    // Next search fails
    spies.getSessionItems.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );

    const searchInput = el.querySelector('[data-mobile-remaining-search]') as HTMLInputElement;
    searchInput.value = 'dell';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    const toast = TestBed.inject(ToastService);

    // Existing items remain visible and error toast appears with retry action (no inline banner)
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);
    expect(el.querySelector('[data-mobile-remaining-error]')).toBeNull();
    expect(el.querySelector('[data-mobile-remaining-inline-error]')).toBeNull();
    expect(toast.toasts()[0]).toMatchObject({
      kind: 'error',
      title: 'Не вдалося оновити залишок',
      actionLabel: 'Повторити',
    });

    // Re-typing the exact same query is NOT suppressed after failure
    spies.getSessionItems.mockClear();
    spies.getSessionItems.mockImplementation((_sessionId: string, query: { status?: string }) =>
      of(
        makeReconciliationResponse({
          items: query.status === 'missing' ? [missingItem] : [],
          totalCount: query.status === 'missing' ? 1 : 0,
          statusCounts: { all: 1, missing: 1, partial: 0, found: 0, unlabeled: 0 },
        }),
      ),
    );
    searchInput.value = 'dell ';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(1);

    // Trigger another failure and invoke toast retry action directly
    toast.clearAll();
    spies.getSessionItems.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );
    searchInput.value = 'lenovo';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    vi.advanceTimersByTime(250);
    fixture.detectChanges();
    expect(toast.toasts()[0].actionLabel).toBe('Повторити');

    spies.getSessionItems.mockImplementation((_sessionId: string, query: { status?: string }) =>
      of(
        makeReconciliationResponse({
          items: query.status === 'partial' ? [partialItem] : [],
          totalCount: query.status === 'partial' ? 1 : 0,
          statusCounts: { all: 1, missing: 0, partial: 1, found: 0, unlabeled: 0 },
        }),
      ),
    );
    toast.toasts()[0].onAction?.();
    fixture.detectChanges();

    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(1);
    expect(el.textContent).toContain('Ноутбук Lenovo ThinkPad');
  });

  it('suppresses error toast on failing silent refreshVersion update and 401 when items are loaded', () => {
    const { fixture, el, spies } = setup();
    const toast = TestBed.inject(ToastService);
    toast.clearAll();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);

    // Silent refresh failure must NOT emit a toast or overwrite existing items
    spies.getSessionItems.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );
    fixture.componentRef.setInput('refreshVersion', 1);
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);
    expect(el.querySelector('[data-mobile-remaining-error]')).toBeNull();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);

    // Non-silent 401 must NOT emit a toast or set inline error
    spies.getSessionItems.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 401 })),
    );
    fixture.componentInstance.retryLoad();
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);
    expect(el.querySelector('[data-mobile-remaining-error]')).toBeNull();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);
  });

  it('deduplicates items appearing in both partial and missing responses, preferring partial', () => {
    const overlappingAsMissing = {
      ...partialItem,
      status: 'Missing' as const,
      scannedTagCount: 0,
    };

    const { component, el } = setup({
      partialResponse: makeReconciliationResponse({
        items: [partialItem],
        totalCount: 1,
        statusCounts: { all: 2, missing: 1, partial: 1, found: 0, unlabeled: 0 },
      }),
      missingResponse: makeReconciliationResponse({
        items: [overlappingAsMissing, missingItem],
        totalCount: 2,
        statusCounts: { all: 2, missing: 2, partial: 1, found: 0, unlabeled: 0 },
      }),
    });

    const rows = el.querySelectorAll('[data-mobile-remaining-item]');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Частково');
    expect(rows[0].textContent).toContain('1/2');
    expect(rows[1].textContent).toContain('Монітор Dell 27"');
    expect(component.totalRemainingItems()).toBe(2);
    expect(component.hasTruncatedItems()).toBe(false);
  });
});
