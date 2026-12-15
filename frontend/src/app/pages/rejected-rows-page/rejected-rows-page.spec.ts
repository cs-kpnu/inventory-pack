import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { RejectedRowsPage } from './rejected-rows-page';
import { RejectedRowsApiService } from '../../services/rejected-rows-api.service';
import { AssetImportResponse, AssetImportService } from '../../services/asset-import.service';
import { RejectedRowListResponse } from '../../models/rejected-row.model';

describe('RejectedRowsPage', () => {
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
  };

  function setup(response: RejectedRowListResponse = sampleResponse) {
    const getRejectedRows = vi.fn().mockReturnValue(of(response));
    const imported$ = new Subject<AssetImportResponse>();

    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'rejected', component: RejectedRowsPage }]),
        {
          provide: RejectedRowsApiService,
          useValue: { getRejectedRows },
        },
        {
          provide: AssetImportService,
          useValue: { imported$: imported$.asObservable() },
        },
      ],
    });

    return { getRejectedRows, imported$ };
  }

  it('renders rejected rows, reason chips with counts, and updates URL on reason filter', async () => {
    const { getRejectedRows } = setup();

    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/rejected', RejectedRowsPage);
    const router = TestBed.inject(Router);
    const text = (harness.fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(getRejectedRows).toHaveBeenCalledWith({
      page: 1,
      pageSize: 25,
      search: '',
      reason: 'all',
    });
    expect(text).toContain('42');
    expect(text).toContain('Стіл письмовий (10140001)');
    expect(text).toContain('Некоректна кількість');
    expect(text).toContain('Конфлікт назв коду');
    expect(text).toContain('10140001');
    expect(text).toContain('99');

    component.setReason('InvalidQuantity');
    await harness.fixture.whenStable();

    expect(router.url).toBe('/rejected?reason=InvalidQuantity');
    expect(getRejectedRows).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 25,
      search: '',
      reason: 'InvalidQuantity',
    });
  });

  it('shows totalRejectedCount on the All chip when opening a filtered URL directly', async () => {
    setup();

    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/rejected?reason=InvalidQuantity', RejectedRowsPage);

    expect(component.reasonChips()[0]).toEqual({
      value: 'all',
      label: 'Усі',
      count: 3,
    });
  });

  it('supports exact #rowNumber search, code search, and re-entering the same term after resetFilters', async () => {
    const { getRejectedRows } = setup();
    const waitDebounce = () => new Promise((resolve) => setTimeout(resolve, 350));

    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/rejected', RejectedRowsPage);
    const router = TestBed.inject(Router);

    // Type a search query and wait for debounce
    component.onSearchInput('zzzznotfound');
    await waitDebounce();
    await harness.fixture.whenStable();

    expect(router.url).toBe('/rejected?search=zzzznotfound');
    expect(getRejectedRows).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 25,
      search: 'zzzznotfound',
      reason: 'all',
    });

    // Reset filters and re-enter the exact same query
    component.resetFilters();
    await harness.fixture.whenStable();
    expect(router.url).toBe('/rejected');

    component.onSearchInput('zzzznotfound');
    await waitDebounce();
    await harness.fixture.whenStable();

    expect(router.url).toBe('/rejected?search=zzzznotfound');
    expect(getRejectedRows).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 25,
      search: 'zzzznotfound',
      reason: 'all',
    });

    // Related row click uses exact #rowNumber search
    component.searchRowNumber(99);
    await harness.fixture.whenStable();
    expect(component.search()).toBe('#99');
    expect(getRejectedRows).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 25,
      search: '#99',
      reason: 'all',
    });

    // Clicking offending code searches that code
    component.searchCode('10140001');
    await harness.fixture.whenStable();
    expect(component.search()).toBe('10140001');
  });

  it('reports 0-0 range for out-of-range empty pages and reloads after Excel import', async () => {
    const { getRejectedRows, imported$ } = setup({
      items: [],
      page: 99,
      pageSize: 25,
      totalCount: 10,
      totalRejectedCount: 10,
      totalReasonCounts: {},
    });

    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/rejected?page=99', RejectedRowsPage);

    expect(component.rangeStart()).toBe(0);
    expect(component.rangeEnd()).toBe(0);

    imported$.next({ importedLedgerEntries: 100, rejectedRows: 5 });
    await harness.fixture.whenStable();

    expect(getRejectedRows).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 25,
      search: '',
      reason: 'all',
    });
  });
});
