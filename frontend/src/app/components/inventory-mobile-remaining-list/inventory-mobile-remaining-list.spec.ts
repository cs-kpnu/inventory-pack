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
  const foundItem = makeReconciliationItem({
    ledgerEntryId: 'entry-found',
    name: 'Крісло ергономічне',
    status: 'Found',
    registeredTagCount: 1,
    scannedTagCount: 1,
    mvo: 'Іванчук М.І.',
    subaccount: '1014',
    codes: [
      {
        codeGroupId: 'cg-0',
        code: '10140000',
        registeredTagCount: 1,
        scannedTagCount: 1,
        sourceRowCount: 1,
      },
    ],
  });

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

  const unlabeledItem = makeReconciliationItem({
    ledgerEntryId: 'entry-unlabeled',
    name: 'Стіл письмовий без міток',
    status: 'Unlabeled',
    registeredTagCount: 0,
    scannedTagCount: 0,
    mvo: 'Петренко О.О.',
    subaccount: '1113',
    codes: [
      {
        codeGroupId: 'cg-3',
        code: '11130010',
        registeredTagCount: 0,
        scannedTagCount: 0,
        sourceRowCount: 1,
      },
    ],
  });

  const defaultAllItems = [foundItem, partialItem, missingItem, unlabeledItem];

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(options?: {
    isOpen?: boolean;
    sessionId?: string;
    response?: InventoryReconciliationListResponse;
    getSessionItemsImpl?: ReturnType<typeof vi.fn>;
    getItemTagsImpl?: ReturnType<typeof vi.fn>;
  }) {
    const response =
      options?.response ??
      makeReconciliationResponse({
        items: defaultAllItems,
        totalCount: defaultAllItems.length,
        statusCounts: { all: 4, missing: 1, partial: 1, found: 1, unlabeled: 1 },
        facets: {
          mvos: [
            { value: 'Іванчук М.І.', count: 2 },
            { value: 'Петренко О.О.', count: 2 },
          ],
          subaccounts: [
            { value: '1014', count: 2 },
            { value: '1113', count: 2 },
          ],
        },
      });

    const getSessionItems = options?.getSessionItemsImpl ?? vi.fn().mockReturnValue(of(response));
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

  it('fetches all items in a single PC getSessionItems call with status desc sort and renders 2-line cards without status noise', () => {
    const { el, spies } = setup();

    expect(spies.getSessionItems).toHaveBeenCalledTimes(1);
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      page: 1,
      pageSize: 50,
      sortBy: 'status',
      sortDir: 'desc',
    });

    // No status strip, no redundant status words or "залишилось N"
    expect(el.querySelector('[data-mobile-remaining-status-strip]')).toBeNull();
    expect(el.textContent).not.toContain('без QR-міток');
    expect(el.textContent).not.toContain('залишилось');
    expect(el.textContent).not.toContain('Частково');
    expect(el.textContent).not.toContain('Не знайдено');

    // Compact h-8 search (16px on mobile to avoid iOS zoom) + icon-only filter trigger
    const searchInput = el.querySelector<HTMLInputElement>('[data-mobile-remaining-search]')!;
    expect(searchInput.placeholder).toBe('Пошук…');
    expect(searchInput.className).toContain('h-8');
    expect(searchInput.className).toContain('text-base');
    expect(searchInput.className).toContain('md:text-sm');
    expect(searchInput.className).toContain('placeholder:text-sm');
    const filterBtn = el.querySelector<HTMLButtonElement>('[data-mobile-remaining-filters-btn]')!;
    expect(filterBtn.className).toContain('w-8');
    expect(filterBtn.textContent?.trim()).toBe('');

    const rows = el.querySelectorAll('[data-mobile-remaining-item]');
    expect(rows.length).toBe(4);

    // Found item: green progress & code chip
    expect(rows[0].getAttribute('data-item-status')).toBe('Found');
    expect(rows[0].querySelector('[data-mobile-remaining-progress]')?.textContent?.trim()).toBe('1/1');
    expect(rows[0].querySelector('[data-mobile-remaining-progress]')?.className).toContain('text-[#15803D]');
    expect(rows[0].querySelector('[data-mobile-remaining-code-chip]')?.className).toContain('text-[#15803D]');

    // Partial & Missing items: clean dark progress & neutral code chips
    expect(rows[1].querySelector('[data-mobile-remaining-progress]')?.textContent?.trim()).toBe('1/2');
    expect(rows[1].querySelector('[data-mobile-remaining-code-chip]')?.className).toContain('bg-[#F5F5F5]');
    expect(rows[2].querySelector('[data-mobile-remaining-progress]')?.textContent?.trim()).toBe('0/2');
    expect(rows[2].querySelector('[data-mobile-remaining-progress]')?.className).toContain('text-[#171717]');

    // Unlabeled item: grayed out, non-expandable (no button), dash instead of ratio
    expect(rows[3].getAttribute('data-item-status')).toBe('Unlabeled');
    expect(rows[3].querySelector('[data-mobile-remaining-unlabeled]')).not.toBeNull();
    expect(rows[3].querySelector('button[aria-expanded]')).toBeNull();
    expect(rows[3].textContent).toContain('—');
    expect(rows[3].querySelector('[data-mobile-remaining-code-chip]')?.className).toContain('text-[#A3A3A3]');
  });

  it('uses red progress for Missing items on completed sessions (isOpen=false)', () => {
    const { el } = setup({ isOpen: false });
    const rows = el.querySelectorAll('[data-mobile-remaining-item]');
    expect(rows[2].querySelector('[data-mobile-remaining-progress]')?.className).toContain('text-[#DC2626]');
  });

  it('supports all 5 desktop statuses, MVO/subaccount filters, Escape precedence, and session reset in the in-panel drawer', async () => {
    const { fixture, component, el, spies } = setup();
    document.body.appendChild(el);

    try {
      const filtersBtn = el.querySelector<HTMLButtonElement>('[data-mobile-remaining-filters-btn]')!;
      filtersBtn.focus();
      filtersBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();

      const panel = el.querySelector<HTMLElement>('[data-mobile-remaining-filters-panel]')!;
      expect(panel).not.toBeNull();
      expect(document.activeElement).toBe(panel);
      expect(panel.querySelector('[data-mobile-remaining-status="all"]')?.textContent).toContain('Усі позиції');
      expect(panel.querySelector('[data-mobile-remaining-status="all"]')?.textContent).toContain('4');
      expect(panel.querySelector('[data-mobile-remaining-status="missing"]')?.textContent).toContain('Не знайдено');
      expect(panel.querySelector('[data-mobile-remaining-status="partial"]')?.textContent).toContain('Частково');
      expect(panel.querySelector('[data-mobile-remaining-status="found"]')?.textContent).toContain('Знайдено');
      expect(panel.querySelector('[data-mobile-remaining-status="unlabeled"]')?.textContent).toContain('Без QR-міток');
      expect(panel.querySelector('[data-mobile-remaining-filters-apply]')?.textContent?.trim()).toBe('Показати (4)');

      // Selecting 'found' sends single call with status: 'found'
      spies.getSessionItems.mockClear();
      panel.querySelector<HTMLButtonElement>('[data-mobile-remaining-status="found"]')!.click();
      fixture.detectChanges();
      expect(spies.getSessionItems).toHaveBeenCalledTimes(1);
      expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
        status: 'found',
        page: 1,
        pageSize: 50,
        sortBy: 'status',
        sortDir: 'desc',
      });
      expect(filtersBtn.textContent?.trim()).toBe('1');
      expect(filtersBtn.className).toContain('bg-[#171717]');

      // MVO & subaccount filters
      spies.getSessionItems.mockClear();
      component.setMvoFilter(['Сидоренко А.А.']);
      component.setSubaccountFilter(['1014']);
      fixture.detectChanges();
      expect(spies.getSessionItems).toHaveBeenLastCalledWith('session-1', {
        status: 'found',
        mvo: ['Сидоренко А.А.'],
        subaccount: ['1014'],
        page: 1,
        pageSize: 50,
        sortBy: 'status',
        sortDir: 'desc',
      });
      expect(filtersBtn.textContent?.trim()).toBe('3');
      expect(component.mvoOptions().find((o) => o.value === 'Сидоренко А.А.')?.count).toBe(0);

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

      const docSpy = vi.fn();
      document.addEventListener('keydown', docSpy);
      try {
        mvoInput.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
        fixture.detectChanges();
        expect(docSpy).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', docSpy);
      }
      expect(component.filtersOpen()).toBe(false);
      expect(document.activeElement).toBe(filtersBtn);

      // Silent refresh preserves active filters (uses pageSize: 100)
      spies.getSessionItems.mockClear();
      fixture.componentRef.setInput('refreshVersion', 1);
      fixture.detectChanges();
      expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
        status: 'found',
        mvo: ['Сидоренко А.А.'],
        subaccount: ['1014'],
        page: 1,
        pageSize: 100,
        sortBy: 'status',
        sortDir: 'desc',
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

  it('expands all tags (scanned with checkmark + unscanned with Вручну) and emits prefillManualPayload only for unscanned', () => {
    const mixedTagsResponse: InventoryItemTagsResponse = {
      ledgerEntryId: 'entry-partial',
      codes: [
        {
          codeGroupId: 'cg-1',
          code: '10140001',
          sourceRowCount: 1,
          registeredTagCount: 2,
          scannedTagCount: 1,
          assets: [
            {
              assetId: 'asset-s1',
              payload: 'UA1:10000000000000000000000000000001',
              isScanned: true,
              scannedByName: 'Іванчук М.І.',
              scannedAt: '2026-12-26T10:15:00Z',
            },
            {
              assetId: 'asset-u1',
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
      getItemTagsImpl: vi.fn().mockReturnValue(of(mixedTagsResponse)),
    });

    const emitted: string[] = [];
    component.prefillManualPayload.subscribe((payload) => emitted.push(payload));

    const partialRow = el.querySelectorAll('[data-mobile-remaining-item]')[1];
    partialRow.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    fixture.detectChanges();

    expect(spies.getItemTags).toHaveBeenCalledWith('session-1', 'entry-partial');
    const tagRows = Array.from(
      partialRow.querySelectorAll<HTMLElement>('[data-mobile-remaining-tag-row]'),
    );
    expect(tagRows.length).toBe(2);

    // Scanned tag row: checkmark, green full break-all payload, code · scannedByName, NO Вручну button
    expect(tagRows[0].getAttribute('data-tag-scanned')).toBe('true');
    expect(tagRows[0].textContent).toContain('✓');
    expect(tagRows[0].textContent).toContain('10140001 · Іванчук М.І.');
    const scannedPayload = tagRows[0].querySelector<HTMLElement>('[data-mobile-remaining-tag-payload]')!;
    expect(scannedPayload.className).toContain('text-[#15803D]');
    expect(scannedPayload.className).toContain('break-all');
    expect(tagRows[0].querySelector('[data-mobile-remaining-tag-manual-btn]')).toBeNull();

    // Unscanned tag row: ○, full break-all payload, h-7 outlined Вручну button
    expect(tagRows[1].getAttribute('data-tag-scanned')).toBe('false');
    expect(tagRows[1].textContent).toContain('○');
    const manualBtn = tagRows[1].querySelector<HTMLButtonElement>(
      '[data-mobile-remaining-tag-manual-btn]',
    )!;
    expect(manualBtn).not.toBeNull();
    expect(manualBtn.className).toContain('h-7');
    manualBtn.click();
    expect(emitted).toEqual(['UA1:20000000000000000000000000000002']);
  });

  it('hides Вручну buttons in read-only mode (isOpen=false)', () => {
    const { fixture, el } = setup({ isOpen: false });
    const partialRow = el.querySelectorAll('[data-mobile-remaining-item]')[1];
    partialRow.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    fixture.detectChanges();
    expect(partialRow.querySelectorAll('[data-mobile-remaining-tag-manual-btn]').length).toBe(0);
  });

  it('appends page 2 with Завантажити ще, queues silent refresh during append, clamps currentPage on shrink, and refreshes multi-page sequentially with pageSize 100', () => {
    const appendPage2$ = new Subject<InventoryReconciliationListResponse>();
    const silentPage1$ = new Subject<InventoryReconciliationListResponse>();
    const silentPage2$ = new Subject<InventoryReconciliationListResponse>();

    const makeItems = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) =>
        makeReconciliationItem({
          ledgerEntryId: `${prefix}-${i + 1}`,
          name: `${prefix} ${i + 1}`,
        }),
      );

    const initialPage1 = makeReconciliationResponse({
      items: makeItems('p1', 50),
      page: 1,
      pageSize: 50,
      totalCount: 120,
      statusCounts: { all: 120, missing: 0, partial: 120, found: 0, unlabeled: 0 },
    });

    const getSessionItems = vi.fn().mockReturnValue(of(initialPage1));
    const { fixture, component, el } = setup({ getSessionItemsImpl: getSessionItems });
    expect(component.currentPage()).toBe(1);

    // 1. Start append (page 2), trigger silent refresh mid-flight -> append must NOT be cancelled
    getSessionItems.mockReset();
    getSessionItems.mockReturnValueOnce(appendPage2$).mockReturnValueOnce(silentPage1$);

    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-load-more]')!.click();
    fixture.detectChanges();
    expect(getSessionItems).toHaveBeenCalledTimes(1);
    expect(getSessionItems).toHaveBeenLastCalledWith('session-1', {
      page: 2,
      pageSize: 50,
      sortBy: 'status',
      sortDir: 'desc',
    });

    fixture.componentRef.setInput('refreshVersion', 1);
    fixture.detectChanges();
    expect(appendPage2$.observed).toBe(true);
    expect(getSessionItems).toHaveBeenCalledTimes(1);

    appendPage2$.next(
      makeReconciliationResponse({
        items: makeItems('p2', 50),
        page: 2,
        pageSize: 50,
        totalCount: 120,
      }),
    );
    appendPage2$.complete();
    fixture.detectChanges();

    // Queued silent refresh runs right after append finishes using pageSize: 100
    expect(getSessionItems).toHaveBeenCalledTimes(2);
    expect(getSessionItems).toHaveBeenLastCalledWith('session-1', {
      page: 1,
      pageSize: 100,
      sortBy: 'status',
      sortDir: 'desc',
    });
    expect(component.currentPage()).toBe(2);

    silentPage1$.next(
      makeReconciliationResponse({
        items: makeItems('s1', 100),
        page: 1,
        pageSize: 100,
        totalCount: 120,
      }),
    );
    silentPage1$.complete();
    fixture.detectChanges();
    expect(component.items().length).toBe(100);

    // 2. Append page 3 -> totalCount = 120, then silent refresh for 3*50=150 fetches 2 pages sequentially at pageSize: 100
    getSessionItems.mockReset();
    getSessionItems.mockReturnValueOnce(
      of(
        makeReconciliationResponse({
          items: makeItems('p3', 20),
          page: 3,
          pageSize: 50,
          totalCount: 120,
        }),
      ),
    );
    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-load-more]')!.click();
    fixture.detectChanges();
    expect(component.currentPage()).toBe(3);

    const seqPage1$ = new Subject<InventoryReconciliationListResponse>();
    getSessionItems.mockReset();
    getSessionItems.mockReturnValueOnce(seqPage1$).mockReturnValueOnce(silentPage2$);

    fixture.componentRef.setInput('refreshVersion', 2);
    fixture.detectChanges();
    expect(getSessionItems).toHaveBeenCalledTimes(1);
    expect(getSessionItems).toHaveBeenLastCalledWith('session-1', {
      page: 1,
      pageSize: 100,
      sortBy: 'status',
      sortDir: 'desc',
    });

    // Page 2 is NOT subscribed until page 1 finishes; totalCount shrinks to 40 -> currentPage clamps to 1
    seqPage1$.next(
      makeReconciliationResponse({
        items: makeItems('shrunk', 40),
        page: 1,
        pageSize: 100,
        totalCount: 40,
      }),
    );
    seqPage1$.complete();
    fixture.detectChanges();
    expect(getSessionItems).toHaveBeenCalledTimes(2);
    expect(getSessionItems).toHaveBeenLastCalledWith('session-1', {
      page: 2,
      pageSize: 100,
      sortBy: 'status',
      sortDir: 'desc',
    });

    silentPage2$.next(
      makeReconciliationResponse({
        items: [],
        page: 2,
        pageSize: 100,
        totalCount: 40,
      }),
    );
    silentPage2$.complete();
    fixture.detectChanges();
    expect(component.currentPage()).toBe(1);
    expect(component.items().length).toBe(40);
  });

  it('debounces typed search, clears immediately, and handles empty search & error retry cleanly', () => {
    vi.useFakeTimers();
    const { fixture, el, spies } = setup();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(1);

    const searchInput = el.querySelector<HTMLInputElement>('[data-mobile-remaining-search]')!;
    searchInput.value = '  dell  ';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(1);

    spies.getSessionItems.mockReturnValue(
      of(
        makeReconciliationResponse({
          items: [],
          totalCount: 0,
          statusCounts: { all: 0, missing: 0, partial: 0, found: 0, unlabeled: 0 },
        }),
      ),
    );
    vi.advanceTimersByTime(250);
    fixture.detectChanges();
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      search: 'dell',
      page: 1,
      pageSize: 50,
      sortBy: 'status',
      sortDir: 'desc',
    });
    expect(el.querySelector('[data-mobile-remaining-empty-search]')).not.toBeNull();

    spies.getSessionItems.mockClear();
    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-reset-search]')!.click();
    fixture.detectChanges();
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      page: 1,
      pageSize: 50,
      sortBy: 'status',
      sortDir: 'desc',
    });

    // Failed search with loaded items emits error toast; silent refresh failure & 401 suppress toast
    spies.getSessionItems.mockReturnValue(
      of(makeReconciliationResponse({ items: [partialItem], totalCount: 1 })),
    );
    searchInput.value = 'lenovo';
    searchInput.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    const toast = TestBed.inject(ToastService);
    toast.clearAll();
    spies.getSessionItems.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    searchInput.value = 'fail';
    searchInput.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(250);
    fixture.detectChanges();
    expect(toast.toasts()[0]).toMatchObject({
      kind: 'error',
      title: 'Не вдалося оновити звірку',
      actionLabel: 'Повторити',
    });

    toast.clearAll();
    fixture.componentRef.setInput('refreshVersion', 1);
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);

    spies.getSessionItems.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 })));
    fixture.componentInstance.retryLoad();
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);
  });

  it('shows empty state when session has zero positions and error card with retry on initial load failure', () => {
    const emptyRes = makeReconciliationResponse({
      items: [],
      totalCount: 0,
      statusCounts: { all: 0, missing: 0, partial: 0, found: 0, unlabeled: 0 },
    });
    const empty = setup({ response: emptyRes });
    expect(empty.el.querySelector('[data-mobile-remaining-empty-all]')?.textContent).toContain(
      'Позицій у цій сесії немає',
    );

    TestBed.resetTestingModule();
    const getSessionItems = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })))
      .mockReturnValueOnce(
        of(makeReconciliationResponse({ items: [partialItem], totalCount: 1 })),
      );
    const failed = setup({ getSessionItemsImpl: getSessionItems });
    expect(failed.el.querySelector('[data-mobile-remaining-error]')).not.toBeNull();
    failed.el.querySelector<HTMLButtonElement>('[data-mobile-remaining-retry]')!.click();
    failed.fixture.detectChanges();
    expect(failed.el.querySelector('[data-mobile-remaining-error]')).toBeNull();
    expect(failed.el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(1);
  });

  it('refetches stale expanded item tags silently on refreshVersion update', () => {
    const refresh$ = new Subject<InventoryReconciliationListResponse>();
    const getSessionItems = vi.fn().mockReturnValue(
      of(makeReconciliationResponse({ items: [missingItem], totalCount: 1 })),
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
            ],
          },
        ],
      }),
    );

    const { fixture, component, el } = setup({
      getSessionItemsImpl: getSessionItems,
      getItemTagsImpl: getItemTags,
    });

    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-item] button[aria-expanded]')!.click();
    fixture.detectChanges();
    expect(getItemTags).toHaveBeenCalledTimes(1);

    getSessionItems.mockReturnValueOnce(refresh$);
    fixture.componentRef.setInput('refreshVersion', 1);
    fixture.detectChanges();
    expect(component.loading()).toBe(false);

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
            ],
          },
        ],
      }),
    );
    refresh$.next(
      makeReconciliationResponse({
        items: [{ ...missingItem, status: 'Partial', scannedTagCount: 1 }],
        totalCount: 1,
      }),
    );
    refresh$.complete();
    fixture.detectChanges();

    expect(getItemTags).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[data-mobile-remaining-tag-row]')?.getAttribute('data-tag-scanned')).toBe('true');
  });
});
