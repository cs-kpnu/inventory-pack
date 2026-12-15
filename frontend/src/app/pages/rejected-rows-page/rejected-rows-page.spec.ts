import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { RejectedRowsPage } from './rejected-rows-page';
import { RejectedRowsApiService } from '../../services/rejected-rows-api.service';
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

  it('renders rejected rows, reason chips with counts, and updates URL on reason filter', async () => {
    const getRejectedRows = vi.fn().mockReturnValue(of(sampleResponse));

    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'rejected', component: RejectedRowsPage }]),
        {
          provide: RejectedRowsApiService,
          useValue: { getRejectedRows },
        },
      ],
    });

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
});
