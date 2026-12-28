import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { LedgerTable } from './ledger-table';
import {
  DetailState,
  LedgerEntrySummaryDto,
  RegisteredAssetDto,
} from '../../models/ledger-entry.model';
import { LedgerDragSelectionService } from '../../services/ledger-drag-selection.service';
import { LedgerEntryService } from '../../services/ledger-entry.service';
import { LedgerExpansionService } from '../../services/ledger-expansion.service';
import { LedgerSelectionService } from '../../services/ledger-selection.service';

describe('LedgerTable (BUG-06)', () => {
  const sampleAssets: RegisteredAssetDto[] = [
    {
      id: 'asset-1',
      payload: 'UA1:0C36EDA36DE8426EAAE4A268086F0529',
      allocatedAt: '2026-12-28T10:00:00Z',
      registeredForMvo: 'Абросімова З.Б.',
      printConfirmedAt: null,
    },
    {
      id: 'asset-2',
      payload: 'UA1:2462B16EA13B40B68CDFDC7A9A22AB96',
      allocatedAt: '2026-12-28T10:05:00Z',
      registeredForMvo: 'Абросімова З.Б.',
      printConfirmedAt: '2026-12-28T12:30:00Z',
    },
  ];

  const sampleEntry: LedgerEntrySummaryDto = {
    id: 'entry-1',
    sourceRowNumber: 10576,
    name: 'Подушка з кантом 70x70',
    quantity: 2,
    unit: 'шт.',
    mvo: 'Абросімова З.Б.',
    subaccount: '1114',
    codes: [
      {
        id: 'code-1',
        code: '111413243',
        groupRegisteredAssetCount: 2,
        mvoRegisteredAssetCount: 2,
        unassignedAssetCount: 0,
        sourceRowCount: 5,
      },
      {
        id: 'code-2',
        code: '111413244',
        groupRegisteredAssetCount: 0,
        mvoRegisteredAssetCount: 0,
        unassignedAssetCount: 0,
        sourceRowCount: 1,
      },
    ],
  };

  function setup() {
    const detailStates = signal<Map<string, DetailState>>(
      new Map([
        [
          'entry-1',
          {
            loading: false,
            error: null,
            entry: {
              ...sampleEntry,
              sourceTitle: 'Подушка з кантом 70x70',
              codes: [
                { ...sampleEntry.codes[0], assets: sampleAssets },
                { ...sampleEntry.codes[1], assets: [] },
              ],
            },
          },
        ],
      ]),
    );

    TestBed.configureTestingModule({
      imports: [LedgerTable],
      providers: [
        {
          provide: LedgerEntryService,
          useValue: {
            entries: signal([sampleEntry]),
            loading: signal(false),
            sortBy: signal('rowNumber' as const),
            sortDir: signal('asc' as const),
            selectedId: signal<string | null>(null),
            toggleSort: vi.fn(),
            selectEntry: vi.fn(),
            selectNext: vi.fn(),
            selectPrevious: vi.fn(),
          },
        },
        {
          provide: LedgerSelectionService,
          useValue: {
            hasSelection: () => false,
            isAssetChecked: () => false,
            isCodeChecked: () => false,
            isCodeIndeterminate: () => false,
            isRowChecked: () => false,
            isRowPartiallyChecked: () => false,
            areAllVisibleRowsChecked: () => false,
            areAnyVisibleRowsChecked: () => false,
            setAssetChecked: vi.fn(),
            setCodeChecked: vi.fn(),
            setRowChecked: vi.fn(),
            setAllVisibleRowsChecked: vi.fn(),
          },
        },
        {
          provide: LedgerExpansionService,
          useValue: {
            detailStates,
            isRowExpanded: (id: string) => id === 'entry-1',
            isCodeExpanded: (entryId: string, codeId: string) =>
              entryId === 'entry-1' && codeId === 'code-1',
            areAllVisibleRowsExpanded: () => true,
            toggleVisibleRows: vi.fn(),
            toggleRow: vi.fn(),
            toggleCode: vi.fn(),
            loadDetail: vi.fn(),
            assetsFor: (entryId: string, codeId: string) =>
              entryId === 'entry-1' && codeId === 'code-1' ? sampleAssets : [],
          },
        },
        {
          provide: LedgerDragSelectionService,
          useValue: {
            suppressSelectionClick: false,
            onRowPointerDown: vi.fn(),
            onRowPointerEnter: vi.fn(),
            onCodePointerDown: vi.fn(),
            onCodePointerEnter: vi.fn(),
            onAssetPointerDown: vi.fn(),
            onAssetPointerEnter: vi.fn(),
            endDrag: vi.fn(),
            cancelDrag: vi.fn(),
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(LedgerTable);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('left-aligns Зареєстрованих кодів and print status without justify-between or green count text', () => {
    const { el } = setup();

    const codeRow = el.querySelector<HTMLElement>('[data-code-row="code-1"]')!;
    expect(codeRow.className).not.toContain('justify-between');
    expect(codeRow.className).toContain('gap-3');
    expect(codeRow.firstElementChild?.className).not.toContain('w-[400px]');
    expect(codeRow.querySelector<HTMLElement>('span.font-mono')?.getAttribute('title')).toBe(
      '111413243',
    );

    const countLabel = codeRow.querySelector<HTMLElement>('[data-code-registered-count]')!;
    expect(countLabel.textContent?.trim()).toBe('Зареєстрованих кодів: 2');
    expect(countLabel.textContent).not.toContain('QR-об’єктів');
    expect(countLabel.className).toContain('text-[#525252]');
    expect(countLabel.className).not.toContain('text-[#059669]');

    const unregisteredRow = el.querySelector<HTMLElement>('[data-code-row="code-2"]')!;
    const unregisteredLabel = unregisteredRow.querySelector<HTMLElement>(
      '[data-code-registered-count]',
    )!;
    expect(unregisteredLabel.textContent?.trim()).toBe('Не зареєстровано');
    expect(unregisteredLabel.className).toContain('text-[#737373]');

    const assetRowUnprinted = el.querySelector<HTMLElement>('[data-asset-row="asset-1"]')!;
    expect(assetRowUnprinted.className).not.toContain('justify-between');
    expect(assetRowUnprinted.className).toContain('gap-4');
    expect(assetRowUnprinted.querySelector('[data-asset-checkbox]')?.className).not.toContain(
      'w-[356px]',
    );

    const unprintedStatus = assetRowUnprinted.querySelector<HTMLElement>(
      '[data-asset-print-status]',
    )!;
    expect(unprintedStatus.textContent?.trim()).toBe('Очікує друку');
    expect(unprintedStatus.className).toContain('text-[#B45309]');

    const assetRowPrinted = el.querySelector<HTMLElement>('[data-asset-row="asset-2"]')!;
    const printedStatus = assetRowPrinted.querySelector<HTMLElement>('[data-asset-print-status]')!;
    expect(printedStatus.textContent).toContain('✓');
    expect(printedStatus.className).toContain('text-[#059669]');
  });
});
