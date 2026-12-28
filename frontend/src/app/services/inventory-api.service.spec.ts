import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { InventoryApiService } from './inventory-api.service';
import {
  makeItemTagsResponse,
  makeReconciliationResponse,
  makeScanFeedResponse,
} from '../testing/inventory-workspace.fixtures';

describe('InventoryApiService workspace endpoints', () => {
  let service: InventoryApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(InventoryApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
  });

  it('requests session reconciliation items with normalized query params', () => {
    const mockResp = makeReconciliationResponse();
    let result: unknown;

    service
      .getSessionItems('session-1', {
        search: '  Lenovo ',
        status: 'missing',
        mvo: ['Іванчук М.І.', ' ', 'Коваль І.В.'],
        subaccount: ['1014'],
        sortBy: 'progress',
        sortDir: 'desc',
        page: 2,
        pageSize: 50,
      })
      .subscribe((resp) => (result = resp));

    const req = http.expectOne((r) => r.url === '/api/inventory-sessions/session-1/items');
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('search')).toBe('Lenovo');
    expect(req.request.params.get('status')).toBe('missing');
    expect(req.request.params.getAll('mvo')).toEqual(['Іванчук М.І.', 'Коваль І.В.']);
    expect(req.request.params.getAll('subaccount')).toEqual(['1014']);
    expect(req.request.params.get('sortBy')).toBe('progress');
    expect(req.request.params.get('sortDir')).toBe('desc');
    expect(req.request.params.get('page')).toBe('2');
    expect(req.request.params.get('pageSize')).toBe('50');

    req.flush(mockResp);
    expect(result).toEqual(mockResp);
  });

  it('omits status/outcome params when set to all or search is blank', () => {
    service.getSessionItems('s1', { search: '   ', status: 'all' }).subscribe();
    const itemsReq = http.expectOne('/api/inventory-sessions/s1/items');
    expect(itemsReq.request.params.keys()).toEqual([]);
    itemsReq.flush(makeReconciliationResponse());

    service.getSessionScans('s1', { search: '', outcome: 'all' }).subscribe();
    const scansReq = http.expectOne('/api/inventory-sessions/s1/scans');
    expect(scansReq.request.params.keys()).toEqual([]);
    scansReq.flush(makeScanFeedResponse());
  });

  it('requests item tags and scan feed with scanner/mvo/subaccount filters', () => {
    service.getItemTags('s1', 'entry-9').subscribe();
    const tagsReq = http.expectOne('/api/inventory-sessions/s1/items/entry-9/tags');
    expect(tagsReq.request.method).toBe('GET');
    tagsReq.flush(makeItemTagsResponse());

    service
      .getSessionScans('s1', {
        outcome: 'outofscope',
        scanner: ['Коваль І.В.'],
        mvo: ['Петров П.П.'],
        subaccount: ['1016'],
        sortBy: 'scannedAt',
        sortDir: 'asc',
        page: 1,
        pageSize: 25,
      })
      .subscribe();
    const scansReq = http.expectOne((r) => r.url === '/api/inventory-sessions/s1/scans');
    expect(scansReq.request.params.get('outcome')).toBe('outofscope');
    expect(scansReq.request.params.getAll('scanner')).toEqual(['Коваль І.В.']);
    expect(scansReq.request.params.getAll('mvo')).toEqual(['Петров П.П.']);
    expect(scansReq.request.params.getAll('subaccount')).toEqual(['1016']);
    expect(scansReq.request.params.get('sortDir')).toBe('asc');
    scansReq.flush(makeScanFeedResponse());
  });

  it('posts empty body to reopen endpoint', () => {
    let result: unknown;
    service.reopenSession('s1').subscribe((resp) => (result = resp));

    const req = http.expectOne('/api/inventory-sessions/s1/reopen');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({});

    const summary = {
      id: 's1',
      title: 'Сесія 1',
      scopeMvo: null,
      scopeSubaccount: null,
      status: 'Open' as const,
      createdByName: 'Адміністратор',
      startedAt: '2026-12-26T10:00:00Z',
      completedAt: null,
      totalScans: 2,
      matchedScans: 1,
      outOfScopeScans: 1,
      registeredInScopeAssets: 4,
    };
    req.flush(summary);
    expect(result).toEqual(summary);
  });
});
