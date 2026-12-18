import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { RejectedRowsPage } from './rejected-rows-page';
import { RejectedRowsApiService } from '../../services/rejected-rows-api.service';
import { AssetImportResponse, AssetImportService } from '../../services/asset-import.service';
import { RejectedRowListResponse } from '../../models/rejected-row.model';

describe('RejectedRowsApiService', () => {
  it('serializes multi mvo/subaccount params, omits default sort, and calls facet endpoints', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(RejectedRowsApiService);
    const http = TestBed.inject(HttpTestingController);

    api
      .getRejectedRows({
        page: 1,
        pageSize: 25,
        search: '  #42  ',
        reason: 'InvalidQuantity',
        mvo: ['Косінов С.В.', ' ', 'Іванчук М.І.'],
        subaccount: ['1014', '1113'],
        sortBy: 'rowNumber',
        sortDir: 'asc',
      })
      .subscribe();

    const req1 = http.expectOne((r) => r.url === '/api/rejected-rows');
    expect(req1.request.params.get('search')).toBe('#42');
    expect(req1.request.params.get('reason')).toBe('InvalidQuantity');
    expect(req1.request.params.getAll('mvo')).toEqual(['Косінов С.В.', 'Іванчук М.І.']);
    expect(req1.request.params.getAll('subaccount')).toEqual(['1014', '1113']);
    expect(req1.request.params.has('sortBy')).toBe(false);
    expect(req1.request.params.has('sortDir')).toBe(false);
    req1.flush({
      items: [],
      page: 1,
      pageSize: 25,
      totalCount: 0,
      totalRejectedCount: 0,
      totalReasonCounts: {},
      matchingWithoutReasonCount: 0,
      reasonCounts: {},
    });

    api
      .getRejectedRows({ page: 2, pageSize: 50, sortBy: 'quantity', sortDir: 'desc' })
      .subscribe();
    const req2 = http.expectOne((r) => r.url === '/api/rejected-rows');
    expect(req2.request.params.get('sortBy')).toBe('quantity');
    expect(req2.request.params.get('sortDir')).toBe('desc');
    req2.flush({
      items: [],
      page: 2,
      pageSize: 50,
      totalCount: 0,
      totalRejectedCount: 0,
      totalReasonCounts: {},
      matchingWithoutReasonCount: 0,
      reasonCounts: {},
    });

    api.getMvos().subscribe();
    http.expectOne((r) => r.url === '/api/rejected-rows/mvos').flush([]);

    api.getSubaccounts(['Косінов С.В.', ' ', 'Іванчук М.І.']).subscribe();
    const subReq = http.expectOne((r) => r.url === '/api/rejected-rows/subaccounts');
    expect(subReq.request.params.getAll('mvo')).toEqual(['Косінов С.В.', 'Іванчук М.І.']);
    subReq.flush([]);

    http.verify();
  });
});

describe('RejectedRowsPage (PR 8B)', () => {
  const sampleResponse: RejectedRowListResponse = {
    items: [
      {
        id: 'row-1',
        rowNumber: 42,
        rawText: 'Стіл письмовий (10140001)',
        quantity: null,
        unit: 'шт',
        mvo: 'Іванчук М.І.',
        subaccount: '1014',
        parsedName: 'Стіл письмовий',
        parsedCodeCount: 1,
        issues: [
          {
            id: 'issue-1',
            reason: 'InvalidQuantity',
            code: null,
            relatedRowNumbers: [42],
          },
          {
            id: 'issue-2',
            reason: 'ConflictingNamesForCode',
            code: '10140001',
            relatedRowNumbers: [42, 99],
          },
        ],
      },
    ],
    page: 1,
    pageSize: 25,
    totalCount: 1,
    totalRejectedCount: 3,
    totalReasonCounts: {
      InvalidQuantity: 1,
      ConflictingNamesForCode: 2,
    },
    matchingWithoutReasonCount: 3,
    reasonCounts: {
      InvalidQuantity: 1,
      ConflictingNamesForCode: 2,
    },
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(overrides?: {
    getRejectedRows?: ReturnType<typeof vi.fn>;
    getMvos?: ReturnType<typeof vi.fn>;
    getSubaccounts?: ReturnType<typeof vi.fn>;
    response?: RejectedRowListResponse;
  }) {
    const response = overrides?.response ?? sampleResponse;
    const getRejectedRows = overrides?.getRejectedRows ?? vi.fn().mockReturnValue(of(response));
    const getMvos =
      overrides?.getMvos ??
      vi.fn().mockReturnValue(
        of([
          { mvo: 'Іванчук М.І.', rejectedRowCount: 2 },
          { mvo: 'Косінов С.В.', rejectedRowCount: 1 },
        ]),
      );
    const getSubaccounts =
      overrides?.getSubaccounts ??
      vi.fn().mockReturnValue(
        of([
          { subaccount: '1014', rejectedRowCount: 2 },
          { subaccount: '1113', rejectedRowCount: 1 },
        ]),
      );
    const imported$ = new Subject<AssetImportResponse>();

    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'rejected', component: RejectedRowsPage }]),
        {
          provide: RejectedRowsApiService,
          useValue: { getRejectedRows, getMvos, getSubaccounts },
        },
        {
          provide: AssetImportService,
          useValue: { imported$: imported$.asObservable() },
        },
      ],
    });

    return { getRejectedRows, getMvos, getSubaccounts, imported$ };
  }

  it('renders TB1 table, RB2 reasons, RF1 sidebar with border-l, DesktopOnlyGate, and updates URL on filters & sort', async () => {
    const { getRejectedRows, getSubaccounts } = setup();

    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/rejected', RejectedRowsPage);
    const router = TestBed.inject(Router);
    component.sidebarOpen.set(true);
    harness.detectChanges();

    const el = harness.fixture.nativeElement as HTMLElement;
    const text = el.textContent ?? '';

    expect(el.querySelector('app-desktop-only-gate')).not.toBeNull();
    const sidebar = el.querySelector('[data-filter-sidebar]') as HTMLElement;
    expect(sidebar.className).toContain('border-l');
    expect(sidebar.className).toContain('border-[#E5E5E5]');

    expect(getRejectedRows).toHaveBeenCalledWith({
      page: 1,
      pageSize: 25,
      search: '',
      reason: 'all',
      mvo: [],
      subaccount: [],
      sortBy: 'rowNumber',
      sortDir: 'asc',
    });
    expect(text).toContain('#42');
    expect(text).toContain('Стіл письмовий (10140001)');
    expect(text).toContain('Некоректна кількість');
    expect(text).toContain('Конфлікт назв коду');
    expect(text).toContain('10140001');
    expect(text).toContain('#99');

    // Reason filter
    component.setReason('InvalidQuantity');
    await harness.fixture.whenStable();
    expect(router.url).toBe('/rejected?reason=InvalidQuantity');

    // Multi-MVO cascades subaccounts and updates URL
    getSubaccounts.mockClear();
    component.onMvosChange(['Іванчук М.І.', 'іванчук м.і.']);
    await harness.fixture.whenStable();
    expect(component.selectedMvos()).toEqual(['Іванчук М.І.']);
    expect(getSubaccounts).toHaveBeenCalledWith(['Іванчук М.І.']);
    expect(component.activeFilterCount()).toBe(2);

    // Multi-subaccount
    component.onSubaccountsChange(['1014', '1113']);
    await harness.fixture.whenStable();
    expect(component.selectedSubaccounts()).toEqual(['1014', '1113']);
    expect(component.activeFilterCount()).toBe(4);

    // Sorting cycle: name asc -> desc -> default (rowNumber asc omitted from URL)
    component.toggleSort('name');
    await harness.fixture.whenStable();
    expect(router.url).toContain('sortBy=name&sortDir=asc');
    expect(component.ariaSortFor('name')).toBe('ascending');

    component.toggleSort('name');
    await harness.fixture.whenStable();
    expect(router.url).toContain('sortBy=name&sortDir=desc');
    expect(component.ariaSortFor('name')).toBe('descending');

    component.toggleSort('name');
    await harness.fixture.whenStable();
    expect(router.url).not.toContain('sortBy=');
    expect(component.ariaSortFor('rowNumber')).toBe('ascending');
  });

  it('normalizes dirty/case-variant/Int32-overflow URL params even when state is unchanged', async () => {
    const { getRejectedRows } = setup();

    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl(
      '/rejected?reason=invalidquantity&sortBy=Quantity&sortDir=DESC&page=99999999999',
      RejectedRowsPage,
    );
    const router = TestBed.inject(Router);
    await harness.fixture.whenStable();

    expect(component.reason()).toBe('InvalidQuantity');
    expect(component.sortBy()).toBe('quantity');
    expect(component.sortDir()).toBe('desc');
    expect(component.page()).toBe(1);
    expect(router.url).toBe('/rejected?reason=InvalidQuantity&sortBy=quantity&sortDir=desc');

    // Redundant params with unchanged state clean URL without reloading rows
    const callsBefore = getRejectedRows.mock.calls.length;
    await harness.navigateByUrl(
      '/rejected?reason=InvalidQuantity&sortBy=quantity&sortDir=desc&page=1',
      RejectedRowsPage,
    );
    await harness.fixture.whenStable();
    expect(router.url).toBe('/rejected?reason=InvalidQuantity&sortBy=quantity&sortDir=desc');
    expect(getRejectedRows.mock.calls.length).toBe(callsBefore);
  });

  it('supports debounced search, cancels pending search on clear/filter, and clickable #rowNumber & code reset filters', async () => {
    const { getRejectedRows } = setup();
    const waitDebounce = () => new Promise((resolve) => setTimeout(resolve, 350));

    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/rejected?mvo=%D0%86%D0%B2%D0%B0%D0%BD%D1%87%D1%83%D0%BA', RejectedRowsPage);
    const router = TestBed.inject(Router);
    harness.detectChanges();

    const input = harness.fixture.nativeElement.querySelector(
      '[data-rejected-search]',
    ) as HTMLInputElement;

    // Type and wait 300ms
    input.value = 'zzzznotfound';
    input.dispatchEvent(new Event('input'));
    await waitDebounce();
    await harness.fixture.whenStable();
    expect(component.search()).toBe('zzzznotfound');

    // Type again, then click clear before 300ms -> pending term must not fire
    input.value = 'stale';
    input.dispatchEvent(new Event('input'));
    component.clearSearch();
    await waitDebounce();
    await harness.fixture.whenStable();
    expect(component.search()).toBe('');

    // Clicking related row resets reason/mvo/subaccount and searches #99
    component.searchRowNumber(99);
    await harness.fixture.whenStable();
    expect(router.url).toBe('/rejected?search=%2399');
    expect(component.selectedMvos()).toEqual([]);
    expect(getRejectedRows).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: '#99', reason: 'all', mvo: [], subaccount: [] }),
    );

    // Clicking issue code searches that code
    component.searchCode('10140001');
    await harness.fixture.whenStable();
    expect(component.search()).toBe('10140001');
  });

  it('renders S1 skeleton without pagination flash, retries all endpoints on error, handles HttpErrorResponse variants, and restores focus', async () => {
    const first$ = new Subject<RejectedRowListResponse>();
    const second$ = new Subject<RejectedRowListResponse>();
    let callIndex = 0;
    const getRejectedRows = vi.fn().mockImplementation(() => (++callIndex === 1 ? first$ : second$));
    const { getMvos, getSubaccounts, imported$ } = setup({ getRejectedRows });

    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/rejected', RejectedRowsPage);
    component.sidebarOpen.set(true);
    harness.detectChanges();

    const el = harness.fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-d3-table-skeleton')).not.toBeNull();
    // Pagination must not flash while initial skeleton is visible
    expect(el.querySelector('app-d3-pagination')).toBeNull();
    // Reason counts show "—" before initial load
    const initialCounts = Array.from(
      el.querySelectorAll('[data-reason-count]') as NodeListOf<HTMLElement>,
    ).map((n) => n.textContent?.trim());
    expect(initialCounts.every((v) => v === '—')).toBe(true);

    // Out-of-order response protection: trigger second load, resolve second then stale first
    component.loadRows();
    second$.next(sampleResponse);
    first$.next({ ...sampleResponse, items: [], totalCount: 0, matchingWithoutReasonCount: 0 });
    harness.detectChanges();
    expect(component.items().length).toBe(1);
    expect(el.querySelector('app-d3-pagination')).not.toBeNull();

    const loadedCounts = Array.from(
      el.querySelectorAll('[data-reason-count]') as NodeListOf<HTMLElement>,
    ).map((n) => n.textContent?.trim());
    expect(loadedCounts[0]).toBe('3');
    expect(loadedCounts[5]).toBe('1'); // InvalidQuantity
    expect(loadedCounts[6]).toBe('2'); // ConflictingNamesForCode

    // HttpErrorResponse variants: status 0, 400 plain string, JSON detail, 502 HTML fallback
    getRejectedRows.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' })),
    );
    component.loadRows();
    harness.detectChanges();
    expect(el.querySelector('app-d3-error-state')).not.toBeNull();
    expect(el.textContent).toContain('Сервер не відповідає або зникло підключення до інтернету.');
    expect(
      (el.querySelector('[data-reason-count]') as HTMLElement).textContent?.trim(),
    ).toBe('—');

    // Retry button triggers refreshAll (reloading mvos, subaccounts, and rows)
    getMvos.mockClear();
    getSubaccounts.mockClear();
    getRejectedRows.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 400, error: 'Invalid query.' })),
    );
    (el.querySelector('app-d3-error-state button') as HTMLButtonElement).click();
    harness.detectChanges();
    expect(getMvos).toHaveBeenCalledTimes(1);
    expect(getSubaccounts).toHaveBeenCalledTimes(1);
    expect(component.error()).toBe('Invalid query.');

    getRejectedRows.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 400, error: { detail: 'Некоректна причина' } })),
    );
    component.loadRows();
    expect(component.error()).toBe('Некоректна причина');

    getRejectedRows.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 502, error: '<html><body>502 Bad Gateway</body></html>' })),
    );
    component.loadRows();
    expect(component.error()).toBe('Не вдалося завантажити відхилені рядки імпорту.');

    // Completely empty state (0 rejected rows total)
    getRejectedRows.mockReturnValueOnce(
      of({
        items: [],
        page: 1,
        pageSize: 25,
        totalCount: 0,
        totalRejectedCount: 0,
        totalReasonCounts: {},
        matchingWithoutReasonCount: 0,
        reasonCounts: {},
      }),
    );
    component.loadRows();
    harness.detectChanges();
    expect(el.querySelector('[data-rejected-empty]')).not.toBeNull();
    expect(el.textContent).toContain('Відхилених рядків немає');

    // closeSidebar returns focus to toggle button; clearSearch button returns focus to search input
    const toggleBtn = el.querySelector('[data-toggle-filters]') as HTMLButtonElement;
    component.closeSidebar();
    harness.detectChanges();
    expect(document.activeElement).toBe(toggleBtn);

    const searchInput = el.querySelector('[data-rejected-search]') as HTMLInputElement;
    searchInput.value = 'abc';
    searchInput.dispatchEvent(new Event('input'));
    harness.detectChanges();
    (el.querySelector('[data-clear-search]') as HTMLButtonElement).click();
    harness.detectChanges();
    expect(document.activeElement).toBe(searchInput);

    // Import clears pending searchDraft even when URL has no active filters
    searchInput.value = 'draft';
    searchInput.dispatchEvent(new Event('input'));
    getRejectedRows.mockReturnValue(of(sampleResponse));
    imported$.next({ importedLedgerEntries: 100, rejectedRows: 5 });
    await harness.fixture.whenStable();
    expect(component.searchDraft()).toBe('');
  });

  it('handles out-of-range page WITH active filters via "На першу сторінку" and filtered-empty via "Скинути фільтри"', async () => {
    const { getRejectedRows } = setup({
      response: {
        items: [],
        page: 5,
        pageSize: 25,
        totalCount: 10,
        totalRejectedCount: 10,
        totalReasonCounts: {},
        matchingWithoutReasonCount: 10,
        reasonCounts: {},
      },
    });

    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl(
      '/rejected?mvo=%D0%9A%D0%BE%D1%81%D1%96%D0%BD%D0%BE%D0%B2&page=5',
      RejectedRowsPage,
    );
    const router = TestBed.inject(Router);
    harness.detectChanges();

    const el = harness.fixture.nativeElement as HTMLElement;
    expect(component.rangeStart()).toBe(0);
    expect(component.rangeEnd()).toBe(0);
    expect(el.textContent).toContain('На цій сторінці рядків немає');

    // Clicking "На першу сторінку" navigates to page 1 while keeping active MVO filter
    const goFirstBtn = el.querySelector('[data-go-first-page]') as HTMLButtonElement;
    expect(goFirstBtn).not.toBeNull();
    goFirstBtn.click();
    await harness.fixture.whenStable();
    expect(router.url).toBe('/rejected?mvo=%D0%9A%D0%BE%D1%81%D1%96%D0%BD%D0%BE%D0%B2');
    expect(component.selectedMvos()).toEqual(['Косінов']);

    // Mid-debounce filter change cancels pending search and resets searchDraft
    const searchInput = el.querySelector('[data-rejected-search]') as HTMLInputElement;
    searchInput.value = 'uncommitted';
    searchInput.dispatchEvent(new Event('input'));
    component.setReason('InvalidQuantity');
    await harness.fixture.whenStable();
    expect(component.searchDraft()).toBe('');

    // Filtered-empty (totalCount === 0 with active filters) -> "Скинути фільтри" clears URL
    getRejectedRows.mockReturnValue(
      of({
        items: [],
        page: 1,
        pageSize: 25,
        totalCount: 0,
        totalRejectedCount: 10,
        totalReasonCounts: {},
        matchingWithoutReasonCount: 0,
        reasonCounts: {},
      }),
    );
    component.loadRows();
    harness.detectChanges();
    expect(el.textContent).toContain('Рядків не знайдено');
    const resetBtn = el.querySelector('[data-reset-filters-empty]') as HTMLButtonElement;
    expect(resetBtn).not.toBeNull();
    resetBtn.click();
    await harness.fixture.whenStable();
    expect(router.url).toBe('/rejected');
  });
});
