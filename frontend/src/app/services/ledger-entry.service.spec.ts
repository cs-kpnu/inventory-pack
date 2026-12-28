import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import {
  EMPTY_PRINT_STATUS_COUNTS,
  EMPTY_STATUS_COUNTS,
  LedgerEntryListResponse,
  LedgerEntrySummaryDto,
} from '../models/ledger-entry.model';
import { LedgerApiService } from './ledger-api.service';
import { LedgerEntryService } from './ledger-entry.service';

function makeEntry(overrides: Partial<LedgerEntrySummaryDto> = {}): LedgerEntrySummaryDto {
  return {
    id: overrides.id ?? 'entry-1',
    sourceRowNumber: overrides.sourceRowNumber ?? 12,
    name: overrides.name ?? 'Ноутбук Lenovo',
    quantity: overrides.quantity ?? 2,
    unit: overrides.unit ?? 'шт',
    mvo: overrides.mvo !== undefined ? overrides.mvo : 'Косінов С.В.',
    subaccount: overrides.subaccount ?? '1014',
    codes: overrides.codes ?? [
      {
        id: 'code-1',
        code: '10140028',
        groupRegisteredAssetCount: 1,
        mvoRegisteredAssetCount: 1,
        unassignedAssetCount: 0,
        sourceRowCount: 1,
      },
    ],
  };
}

function makeResponse(
  items: LedgerEntrySummaryDto[] = [],
  overrides: Partial<LedgerEntryListResponse> = {},
): LedgerEntryListResponse {
  return {
    items,
    page: overrides.page ?? 1,
    pageSize: overrides.pageSize ?? 25,
    totalCount: overrides.totalCount ?? items.length,
    hasRejectedRows: overrides.hasRejectedRows ?? false,
    statusCounts: overrides.statusCounts ?? {
      all: items.length,
      unregistered: items.length,
      partial: 0,
      registered: 0,
    },
    printStatusCounts: overrides.printStatusCounts ?? {
      all: items.length,
      unprinted: 0,
      partial: 0,
      printed: 0,
    },
  };
}

describe('LedgerApiService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('appends repeated mvo/subaccount params, omits default sort, and supports string or array in getSubaccounts', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(LedgerApiService);
    const http = TestBed.inject(HttpTestingController);

    api
      .getEntries({
        page: 1,
        pageSize: 25,
        search: '  ноутбук  ',
        status: 'all',
        mvo: ['Косінов С.В.', ' ', 'Іванчук М.І.'],
        subaccount: ['1014', '1113'],
        sortBy: 'rowNumber',
        sortDir: 'asc',
      })
      .subscribe();

    const req1 = http.expectOne((r) => r.url === '/api/ledger-entries');
    expect(req1.request.params.get('search')).toBe('ноутбук');
    expect(req1.request.params.has('status')).toBe(false);
    expect(req1.request.params.getAll('mvo')).toEqual(['Косінов С.В.', 'Іванчук М.І.']);
    expect(req1.request.params.getAll('subaccount')).toEqual(['1014', '1113']);
    expect(req1.request.params.has('sortBy')).toBe(false);
    expect(req1.request.params.has('sortDir')).toBe(false);
    req1.flush(makeResponse());

    api
      .getEntries({
        page: 2,
        pageSize: 50,
        status: 'partial',
        printStatus: 'unprinted',
        sortBy: 'rowNumber',
        sortDir: 'desc',
      })
      .subscribe();
    const req2 = http.expectOne((r) => r.url === '/api/ledger-entries');
    expect(req2.request.params.get('status')).toBe('partial');
    expect(req2.request.params.get('printStatus')).toBe('unprinted');
    expect(req2.request.params.get('sortBy')).toBe('rowNumber');
    expect(req2.request.params.get('sortDir')).toBe('desc');
    req2.flush(makeResponse());

    api.getSubaccounts().subscribe();
    const subAll = http.expectOne((r) => r.url === '/api/subaccounts');
    expect(subAll.request.params.has('mvo')).toBe(false);
    subAll.flush([]);

    api.getSubaccounts(' Косінов С.В. ').subscribe();
    const subSingle = http.expectOne((r) => r.url === '/api/subaccounts');
    expect(subSingle.request.params.getAll('mvo')).toEqual(['Косінов С.В.']);
    subSingle.flush([]);

    api.getSubaccounts(['Косінов С.В.', '  ', 'Іванчук М.І.']).subscribe();
    const subMulti = http.expectOne((r) => r.url === '/api/subaccounts');
    expect(subMulti.request.params.getAll('mvo')).toEqual(['Косінов С.В.', 'Іванчук М.І.']);
    subMulti.flush([]);

    api
      .getMvos({
        search: '  ноутбук  ',
        status: 'registered',
        printStatus: 'printed',
        subaccount: ['1014', ' ', '1113'],
      })
      .subscribe();
    const mvoCross = http.expectOne((r) => r.url === '/api/mvos');
    expect(mvoCross.request.params.get('search')).toBe('ноутбук');
    expect(mvoCross.request.params.get('status')).toBe('registered');
    expect(mvoCross.request.params.get('printStatus')).toBe('printed');
    expect(mvoCross.request.params.getAll('subaccount')).toEqual(['1014', '1113']);
    mvoCross.flush([]);

    api
      .getSubaccounts({
        mvo: ['Косінов С.В.'],
        search: ' стіл ',
        status: 'partial',
        printStatus: 'partial',
      })
      .subscribe();
    const subCross = http.expectOne((r) => r.url === '/api/subaccounts');
    expect(subCross.request.params.getAll('mvo')).toEqual(['Косінов С.В.']);
    expect(subCross.request.params.get('search')).toBe('стіл');
    expect(subCross.request.params.get('status')).toBe('partial');
    expect(subCross.request.params.get('printStatus')).toBe('partial');
    subCross.flush([]);

    http.verify();
  });
});

describe('LedgerEntryService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setupService(overrides?: {
    getEntries?: ReturnType<typeof vi.fn>;
    getMvos?: ReturnType<typeof vi.fn>;
    getSubaccounts?: ReturnType<typeof vi.fn>;
  }) {
    const apiMock = {
      getEntries: overrides?.getEntries ?? vi.fn().mockReturnValue(of(makeResponse())),
      getMvos: overrides?.getMvos ?? vi.fn().mockReturnValue(of([])),
      getSubaccounts: overrides?.getSubaccounts ?? vi.fn().mockReturnValue(of([])),
      getEntryDetail: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: LedgerApiService, useValue: apiMock }],
    });

    const service = TestBed.inject(LedgerEntryService);
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    return { service, router, navSpy, apiMock };
  }

  it('syncs multi-filters, cleans redundant URL params, cycles sort (asc -> desc -> default), and cancels stale requests', () => {
    const first$ = new Subject<LedgerEntryListResponse>();
    const second$ = new Subject<LedgerEntryListResponse>();
    let callIndex = 0;

    const { service, navSpy, apiMock } = setupService({
      getEntries: vi.fn().mockImplementation(() => (++callIndex === 1 ? first$ : second$)),
    });

    service.syncQueryParams({
      search: '  стіл ',
      mvo: ['Косінов С.В.', 'косінов с.в.', '  '],
      subaccount: ['1014', '1113'],
      sortBy: 'quantity',
      sortDir: 'desc',
      page: '2abc',
      pageSize: '50',
    });

    expect(service.search()).toBe('стіл');
    expect(service.selectedMvos()).toEqual(['Косінов С.В.']);
    expect(service.selectedSubaccounts()).toEqual(['1014', '1113']);
    expect(service.sortBy()).toBe('quantity');
    expect(service.sortDir()).toBe('desc');
    expect(service.page()).toBe(1);
    expect(service.pageSize()).toBe(50);
    expect(service.activeFilterCount()).toBe(3);
    expect(service.hasAnyFilterOrSearch()).toBe(true);
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: ['Косінов С.В.'],
      search: 'стіл',
      status: 'all',
      printStatus: 'all',
    });
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: {
        search: 'стіл',
        status: null,
        printStatus: null,
        mvo: ['Косінов С.В.'],
        subaccount: ['1014', '1113'],
        sortBy: 'quantity',
        sortDir: 'desc',
        page: null,
        pageSize: 50,
      },
      replaceUrl: true,
    });

    // Trigger a second load before first resolves; first must be unsubscribed/ignored.
    service.loadEntries();
    const freshEntry = makeEntry({ id: 'fresh' });
    second$.next(
      makeResponse([freshEntry], {
        statusCounts: { all: 5, unregistered: 2, partial: 1, registered: 2 },
      }),
    );
    first$.next(makeResponse([makeEntry({ id: 'stale' })]));

    expect(service.entries().map((e) => e.id)).toEqual(['fresh']);
    expect(service.statusCounts().registered).toBe(2);
    expect(service.hasLoadedOnce()).toBe(true);
    expect(service.loading()).toBe(false);

    // Sort cycle: currently quantity desc -> resets to rowNumber asc (omitted in URL).
    navSpy.mockClear();
    service.toggleSort('quantity');
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ sortBy: null, sortDir: null, page: null }),
    });

    // Clicking a different column starts ascending.
    navSpy.mockClear();
    service.toggleSort('name');
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ sortBy: 'name', sortDir: 'asc', page: null }),
    });

    // Clicking the same ascending column flips to descending.
    service.sortBy.set('name');
    service.sortDir.set('asc');
    navSpy.mockClear();
    service.toggleSort('name');
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ sortBy: 'name', sortDir: 'desc', page: null }),
    });
  });

  it('tracks isCatalogEmpty, handles errors cleanly, and supports resetFilters', () => {
    const { service, navSpy, apiMock } = setupService();

    service.syncQueryParams({});
    expect(service.hasLoadedOnce()).toBe(true);
    expect(service.statusCounts()).toEqual(EMPTY_STATUS_COUNTS);
    expect(service.printStatusCounts()).toEqual(EMPTY_PRINT_STATUS_COUNTS);
    expect(service.isCatalogEmpty()).toBe(true);

    // Filter active -> catalog is not considered empty even if 0 rows returned
    service.syncQueryParams({ status: 'partial' });
    expect(service.isCatalogEmpty()).toBe(false);

    // resetFilters clears active printStatus back to 'all'
    service.syncQueryParams({ printStatus: 'printed' });
    expect(service.printStatus()).toBe('printed');
    navSpy.mockClear();
    service.resetFilters();
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: {
        search: null,
        status: null,
        printStatus: null,
        mvo: null,
        subaccount: null,
        sortBy: null,
        sortDir: null,
        page: null,
        pageSize: null,
      },
    });

    // resetFilters clears search, status, printStatus, mvos, subaccounts while preserving sort/pageSize
    service.syncQueryParams({ status: 'partial', printStatus: 'unprinted' });
    service.sortBy.set('name');
    service.sortDir.set('desc');
    service.pageSize.set(50);
    navSpy.mockClear();
    service.resetFilters();
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: {
        search: null,
        status: null,
        printStatus: null,
        mvo: null,
        subaccount: null,
        sortBy: 'name',
        sortDir: 'desc',
        page: null,
        pageSize: 50,
      },
    });

    // HttpErrorResponse status 0 -> Ukrainian network error (not raw Angular message)
    apiMock.getEntries.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 0, statusText: 'Unknown Error', url: '/api/ledger-entries' })),
    );
    service.loadEntries();
    expect(service.loading()).toBe(false);
    expect(service.error()).toBe('Сервер не відповідає або зникло підключення до інтернету.');
    expect(service.isCatalogEmpty()).toBe(false);

    // HttpErrorResponse 400 with plain string body
    apiMock.getEntries.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 400, error: 'Page must be >= 1.' })),
    );
    service.loadEntries();
    expect(service.error()).toBe('Page must be >= 1.');

    // HttpErrorResponse 400 with ProblemDetails.detail
    apiMock.getEntries.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 400, error: { detail: 'Некоректний фільтр.' } })),
    );
    service.loadEntries();
    expect(service.error()).toBe('Некоректний фільтр.');

    // HttpErrorResponse 502 with empty or reverse-proxy HTML body -> Ukrainian generic load error
    apiMock.getEntries.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 502, statusText: 'Bad Gateway', error: null })),
    );
    service.loadEntries();
    expect(service.error()).toBe('Не вдалося завантажити каталог. Спробуйте ще раз.');

    apiMock.getEntries.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 502,
            statusText: 'Bad Gateway',
            error: '<html><body><h1>502 Bad Gateway</h1></body></html>',
          }),
      ),
    );
    service.loadEntries();
    expect(service.error()).toBe('Не вдалося завантажити каталог. Спробуйте ще раз.');

    // HttpErrorResponse 401 -> suppressed (handled by authErrorInterceptor) and resets initialized so post-login returnUrl reloads
    service.error.set(null);
    apiMock.getEntries.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 401, statusText: 'Unauthorized', error: 'Unauthorized' })),
    );
    service.syncQueryParams({ status: 'registered' });
    expect(service.loading()).toBe(false);
    expect(service.error()).toBeNull();

    apiMock.getEntries.mockClear();
    apiMock.getSubaccounts.mockClear();
    apiMock.getEntries.mockReturnValueOnce(of(makeResponse([makeEntry({ id: 'after-relogin' })])));
    service.syncQueryParams({ status: 'registered' });
    expect(apiMock.getSubaccounts).toHaveBeenCalledTimes(1);
    expect(apiMock.getEntries).toHaveBeenCalledTimes(1);
    expect(service.entries().map((e) => e.id)).toEqual(['after-relogin']);
  });

  it('caps distinct mvo/subaccount filters at 100 values, canonicalizes overflow URLs, and clears stale subaccounts on load error', () => {
    const { service, navSpy, apiMock } = setupService();

    const overflowMvos = Array.from({ length: 105 }, (_, i) => `МВО ${i + 1}`);
    const overflowSubs = Array.from({ length: 102 }, (_, i) => `10${i + 1}`);

    service.syncQueryParams({ mvo: overflowMvos, subaccount: overflowSubs, pageSize: '500' });
    expect(service.selectedMvos().length).toBe(100);
    expect(service.selectedMvos()[99]).toBe('МВО 100');
    expect(service.selectedSubaccounts().length).toBe(100);
    expect(service.pageSize()).toBe(25);
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({
        mvo: overflowMvos.slice(0, 100),
        subaccount: overflowSubs.slice(0, 100),
        pageSize: null,
      }),
      replaceUrl: true,
    });

    // Populate subaccounts, then fail the next loadSubaccounts -> clears stale options
    apiMock.getSubaccounts.mockReturnValueOnce(of([{ subaccount: '1014', ledgerEntryCount: 5 }]));
    service.loadSubaccounts(['А']);
    expect(service.subaccounts()).toEqual([{ subaccount: '1014', ledgerEntryCount: 5 }]);

    apiMock.getSubaccounts.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 500, statusText: 'Server Error' })),
    );
    service.loadSubaccounts(['Б']);
    expect(service.subaccountsLoading()).toBe(false);
    expect(service.subaccounts()).toEqual([]);
  });

  it('normalizes dirty/redundant URL params even when normalized state is unchanged and handles case-insensitive/Int32 bounds', () => {
    const { service, navSpy, apiMock } = setupService();

    // Initial clean load
    service.syncQueryParams({});
    expect(apiMock.getEntries).toHaveBeenCalledTimes(1);
    navSpy.mockClear();

    // Redundant defaults when state has not changed -> replaces URL without reloading entries
    service.syncQueryParams({ page: '1', status: 'all', printStatus: 'all', search: '   ' });
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: {
        search: null,
        status: null,
        printStatus: null,
        mvo: null,
        subaccount: null,
        sortBy: null,
        sortDir: null,
        page: null,
        pageSize: null,
      },
      replaceUrl: true,
    });
    expect(apiMock.getEntries).toHaveBeenCalledTimes(1);

    // Case-insensitive status/printStatus/sortBy/sortDir & page > Int32 max are canonicalized
    navSpy.mockClear();
    service.syncQueryParams({
      status: 'Partial',
      printStatus: 'UNPRINTED',
      sortBy: 'RowNumber',
      sortDir: 'DESC',
      page: '99999999999',
    });
    expect(service.status()).toBe('partial');
    expect(service.printStatus()).toBe('unprinted');
    expect(service.sortBy()).toBe('rowNumber');
    expect(service.sortDir()).toBe('desc');
    expect(service.page()).toBe(1);
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({
        status: 'partial',
        printStatus: 'unprinted',
        sortBy: 'rowNumber',
        sortDir: 'desc',
        page: null,
      }),
      replaceUrl: true,
    });

    // Invalid printStatus canonicalizes to 'all' (omitted in URL)
    navSpy.mockClear();
    service.syncQueryParams({ printStatus: 'invalid' });
    expect(service.printStatus()).toBe('all');
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({
        printStatus: null,
      }),
      replaceUrl: true,
    });

    // Prototype property names do not break lookup
    service.syncQueryParams({
      status: 'toString',
      printStatus: 'hasOwnProperty',
      sortBy: 'constructor',
      sortDir: 'valueOf',
    });
    expect(service.status()).toBe('all');
    expect(service.printStatus()).toBe('all');
    expect(service.sortBy()).toBe('rowNumber');
    expect(service.sortDir()).toBe('asc');

    // Duplicate case-variant MVO in URL when already filtered to that MVO cleans URL without reloading
    service.syncQueryParams({ mvo: ['Косінов С.В.'] });
    apiMock.getEntries.mockClear();
    navSpy.mockClear();
    service.syncQueryParams({ mvo: ['Косінов С.В.', 'косінов с.в.'] });
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ mvo: ['Косінов С.В.'] }),
      replaceUrl: true,
    });
    expect(apiMock.getEntries).not.toHaveBeenCalled();
  });

  it('cancels stale facet requests for loadMvos and loadSubaccounts', () => {
    const firstMvos$ = new Subject<{ mvo: string; ledgerEntryCount: number }[]>();
    const secondMvos$ = new Subject<{ mvo: string; ledgerEntryCount: number }[]>();
    const firstSubs$ = new Subject<{ subaccount: string; ledgerEntryCount: number }[]>();
    const secondSubs$ = new Subject<{ subaccount: string; ledgerEntryCount: number }[]>();
    let mvoCall = 0;
    let subCall = 0;

    const { service } = setupService({
      getMvos: vi.fn().mockImplementation(() => (++mvoCall === 1 ? firstMvos$ : secondMvos$)),
      getSubaccounts: vi.fn().mockImplementation(() => (++subCall === 1 ? firstSubs$ : secondSubs$)),
    });

    service.loadMvos();
    service.loadMvos();
    secondMvos$.next([{ mvo: 'Новий МВО', ledgerEntryCount: 4 }]);
    firstMvos$.next([{ mvo: 'Старий МВО', ledgerEntryCount: 1 }]);
    expect(service.mvos()).toEqual([{ mvo: 'Новий МВО', ledgerEntryCount: 4 }]);
    expect(service.mvosLoading()).toBe(false);

    service.loadSubaccounts(['А']);
    service.loadSubaccounts(['Б']);
    secondSubs$.next([{ subaccount: '1113', ledgerEntryCount: 3 }]);
    firstSubs$.next([{ subaccount: '1014', ledgerEntryCount: 1 }]);
    expect(service.subaccounts()).toEqual([{ subaccount: '1113', ledgerEntryCount: 3 }]);
    expect(service.subaccountsLoading()).toBe(false);
  });

  it('resets state cleanly after import both off and on /catalog', () => {
    const { service, router, navSpy, apiMock } = setupService();

    // Off /catalog: resets signals and stale cached data/facets without navigating
    const populatedEntry = makeEntry({ id: 'old-1' });
    apiMock.getEntries.mockReturnValueOnce(
      of(
        makeResponse([populatedEntry], {
          totalCount: 5,
          hasRejectedRows: true,
          statusCounts: { all: 5, unregistered: 2, partial: 1, registered: 2 },
        }),
      ),
    );
    apiMock.getSubaccounts.mockReturnValueOnce(of([{ subaccount: '1014', ledgerEntryCount: 5 }]));

    vi.spyOn(router, 'url', 'get').mockReturnValue('/rejected');
    service.syncQueryParams({ search: 'стіл', mvo: ['А'] });
    service.expansion.expandRow('old-1');
    expect(service.entries().length).toBe(1);
    expect(service.subaccounts().length).toBe(1);
    expect(service.selectedId()).toBe('old-1');

    apiMock.getEntries.mockClear();
    apiMock.getMvos.mockClear();
    navSpy.mockClear();

    service.resetAfterImport();
    expect(service.search()).toBe('');
    expect(service.selectedMvos()).toEqual([]);
    expect(service.entries()).toEqual([]);
    expect(service.totalCount()).toBe(0);
    expect(service.statusCounts()).toEqual(EMPTY_STATUS_COUNTS);
    expect(service.printStatusCounts()).toEqual(EMPTY_PRINT_STATUS_COUNTS);
    expect(service.hasRejectedRows()).toBe(false);
    expect(service.subaccounts()).toEqual([]);
    expect(service.selectedId()).toBeNull();
    expect(service.expansion.isRowExpanded('old-1')).toBe(false);
    expect(service.hasLoadedOnce()).toBe(false);
    expect(service.mvos()).toEqual([]);
    expect(apiMock.getMvos).not.toHaveBeenCalled();
    expect(navSpy).not.toHaveBeenCalled();
    expect(apiMock.getEntries).not.toHaveBeenCalled();

    // On /catalog with active filters: navigates to clean /catalog
    vi.spyOn(router, 'url', 'get').mockReturnValue('/catalog?mvo=%D0%90');
    service.syncQueryParams({ mvo: ['А'], sortBy: 'name', sortDir: 'desc' });
    apiMock.getSubaccounts.mockClear();
    navSpy.mockClear();

    service.resetAfterImport();
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: {
        search: null,
        status: null,
        printStatus: null,
        mvo: null,
        subaccount: null,
        sortBy: null,
        sortDir: null,
        page: null,
        pageSize: null,
      },
    });
    // Subaccount reload is deferred to syncQueryParams once URL clears mvo
    expect(apiMock.getSubaccounts).not.toHaveBeenCalled();
    apiMock.getEntries.mockClear();

    // Once router settles on clean /catalog, syncQueryParams reloads subaccounts and entries
    service.syncQueryParams({});
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: [],
      search: '',
      status: 'all',
      printStatus: 'all',
    });
    expect(apiMock.getEntries).toHaveBeenCalledTimes(1);

    // On /catalog with already-default state: reloads mvos, subaccounts, and entries directly
    apiMock.getEntries.mockClear();
    apiMock.getMvos.mockClear();
    apiMock.getSubaccounts.mockClear();
    navSpy.mockClear();

    service.resetAfterImport();
    expect(navSpy).not.toHaveBeenCalled();
    expect(apiMock.getMvos).toHaveBeenCalledWith({
      search: '',
      status: 'all',
      printStatus: 'all',
      subaccount: [],
    });
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: [],
      search: '',
      status: 'all',
      printStatus: 'all',
    });
    expect(apiMock.getEntries).toHaveBeenCalledTimes(1);

    // On /catalog with ONLY printStatus active: navigates to clean /catalog and defers facet reloads to syncQueryParams
    service.syncQueryParams({ printStatus: 'printed' });
    apiMock.getMvos.mockClear();
    apiMock.getSubaccounts.mockClear();
    apiMock.getEntries.mockClear();
    navSpy.mockClear();

    service.resetAfterImport();
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: {
        search: null,
        status: null,
        printStatus: null,
        mvo: null,
        subaccount: null,
        sortBy: null,
        sortDir: null,
        page: null,
        pageSize: null,
      },
    });
    expect(apiMock.getMvos).not.toHaveBeenCalled();
    expect(apiMock.getSubaccounts).not.toHaveBeenCalled();
    expect(apiMock.getEntries).not.toHaveBeenCalled();

    service.syncQueryParams({});
    expect(apiMock.getMvos).toHaveBeenCalledWith({
      search: '',
      status: 'all',
      printStatus: 'all',
      subaccount: [],
    });
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: [],
      search: '',
      status: 'all',
      printStatus: 'all',
    });
    expect(apiMock.getEntries).toHaveBeenCalledTimes(1);
  });

  it('cross-filters mvo and subaccount facets disjunctively when relevant filters change', () => {
    const { service, apiMock } = setupService();

    // Initial sync loads both facets with active params
    service.syncQueryParams({ status: 'registered', search: 'ноутбук' });
    expect(apiMock.getMvos).toHaveBeenCalledWith({
      search: 'ноутбук',
      status: 'registered',
      printStatus: 'all',
      subaccount: [],
    });
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: [],
      search: 'ноутбук',
      status: 'registered',
      printStatus: 'all',
    });

    // Changing only printStatus refreshes both facets
    apiMock.getMvos.mockClear();
    apiMock.getSubaccounts.mockClear();
    service.syncQueryParams({
      status: 'registered',
      printStatus: 'unprinted',
      search: 'ноутбук',
    });
    expect(apiMock.getMvos).toHaveBeenCalledWith({
      search: 'ноутбук',
      status: 'registered',
      printStatus: 'unprinted',
      subaccount: [],
    });
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: [],
      search: 'ноутбук',
      status: 'registered',
      printStatus: 'unprinted',
    });

    // Changing only MVO refreshes subaccounts (not MVOs)
    apiMock.getMvos.mockClear();
    apiMock.getSubaccounts.mockClear();
    service.syncQueryParams({
      status: 'registered',
      printStatus: 'unprinted',
      search: 'ноутбук',
      mvo: ['Косінов С.В.'],
    });
    expect(apiMock.getMvos).not.toHaveBeenCalled();
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: ['Косінов С.В.'],
      search: 'ноутбук',
      status: 'registered',
      printStatus: 'unprinted',
    });

    // Changing only subaccount refreshes MVOs (not subaccounts)
    apiMock.getMvos.mockClear();
    apiMock.getSubaccounts.mockClear();
    service.syncQueryParams({
      status: 'registered',
      printStatus: 'unprinted',
      search: 'ноутбук',
      mvo: ['Косінов С.В.'],
      subaccount: ['1014'],
    });
    expect(apiMock.getSubaccounts).not.toHaveBeenCalled();
    expect(apiMock.getMvos).toHaveBeenCalledWith({
      search: 'ноутбук',
      status: 'registered',
      printStatus: 'unprinted',
      subaccount: ['1014'],
    });

    // Changing only page/sort does not re-fetch either facet
    apiMock.getMvos.mockClear();
    apiMock.getSubaccounts.mockClear();
    service.syncQueryParams({
      status: 'registered',
      printStatus: 'unprinted',
      search: 'ноутбук',
      mvo: ['Косінов С.В.'],
      subaccount: ['1014'],
      sortBy: 'name',
      sortDir: 'desc',
      page: '2',
    });
    expect(apiMock.getMvos).not.toHaveBeenCalled();
    expect(apiMock.getSubaccounts).not.toHaveBeenCalled();
  });

  it('retries failed facet and entry loads when re-entering /catalog with unchanged query params', () => {
    const { service, apiMock } = setupService();

    apiMock.getMvos.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 503, statusText: 'Service Unavailable' })),
    );
    apiMock.getSubaccounts.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 503, statusText: 'Service Unavailable' })),
    );
    apiMock.getEntries.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 503, statusText: 'Service Unavailable' })),
    );

    service.syncQueryParams({ status: 'registered' });
    expect(service.mvos()).toEqual([]);
    expect(service.subaccounts()).toEqual([]);
    expect(service.error()).not.toBeNull();

    // Re-entering /catalog with identical query params retries failed facets and entries
    apiMock.getMvos.mockReturnValueOnce(of([{ mvo: 'Косінов С.В.', ledgerEntryCount: 2 }]));
    apiMock.getSubaccounts.mockReturnValueOnce(of([{ subaccount: '1014', ledgerEntryCount: 2 }]));
    apiMock.getEntries.mockReturnValueOnce(of(makeResponse([makeEntry()])));

    service.syncQueryParams({ status: 'registered' });
    expect(service.mvos()).toEqual([{ mvo: 'Косінов С.В.', ledgerEntryCount: 2 }]);
    expect(service.subaccounts()).toEqual([{ subaccount: '1014', ledgerEntryCount: 2 }]);
    expect(service.error()).toBeNull();
  });
});
