import {
  InventoryItemTagsResponse,
  InventoryReconciliationItemDto,
  InventoryReconciliationListResponse,
  InventoryScanFeedItemDto,
  InventoryScanFeedResponse,
  InventorySessionProgressSummaryDto,
} from '../models/inventory.model';

export const makeSessionProgress = (
  over: Partial<InventorySessionProgressSummaryDto> = {},
): InventorySessionProgressSummaryDto => ({
  id: 'session-1', title: 'Інвентаризація — Іванчук М.І.', scopeMvo: 'Іванчук М.І.',
  scopeSubaccount: '1014', scopeMvos: ['Іванчук М.І.'], scopeSubaccounts: ['1014'],
  status: 'Open', createdByName: 'Адміністратор', startedAt: '2026-12-26T10:00:00Z',
  completedAt: null, expectedLedgerRows: 4, registeredInScopeAssets: 4,
  matchedScans: 2, outOfScopeScans: 1, totalScans: 3, ...over,
});

export const makeReconciliationItem = (
  over: Partial<InventoryReconciliationItemDto> = {},
): InventoryReconciliationItemDto => ({
  ledgerEntryId: 'entry-1', sourceRowNumber: 1, name: 'Ноутбук Lenovo ThinkPad',
  mvo: 'Іванчук М.І.', subaccount: '1014', quantity: 2, unit: 'шт',
  status: 'Partial', registeredTagCount: 2, scannedTagCount: 1,
  codes: [{ codeGroupId: 'cg-1', code: '10140001', registeredTagCount: 2, scannedTagCount: 1, sourceRowCount: 1 }],
  ...over,
});

export const makeReconciliationResponse = (
  over: Partial<InventoryReconciliationListResponse> = {},
): InventoryReconciliationListResponse => {
  const items = over.items ?? [makeReconciliationItem()];
  return {
    session: makeSessionProgress(), items, page: 1, pageSize: 25, totalCount: items.length,
    statusCounts: { all: items.length, missing: 0, partial: items.length, found: 0, unlabeled: 0 },
    facets: {
      mvos: [{ value: 'Іванчук М.І.', count: items.length }],
      subaccounts: [{ value: '1014', count: items.length }],
    },
    ...over,
  };
};

export const makeItemTagsResponse = (
  over: Partial<InventoryItemTagsResponse> = {},
): InventoryItemTagsResponse => ({
  ledgerEntryId: 'entry-1',
  codes: [{
    codeGroupId: 'cg-1', code: '10140001', sourceRowCount: 1, registeredTagCount: 2, scannedTagCount: 1,
    assets: [
      { assetId: 'asset-1', payload: 'UA1:11111111222233334444555566667777', isScanned: true, scannedByName: 'Коваль І.В.', scannedAt: '2026-12-26T10:15:30Z' },
      { assetId: 'asset-2', payload: 'UA1:AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD', isScanned: false, scannedByName: null, scannedAt: null },
    ],
  }],
  ...over,
});

export const makeScanFeedItem = (
  over: Partial<InventoryScanFeedItemDto> = {},
): InventoryScanFeedItemDto => ({
  scanId: 'scan-1', assetId: 'asset-1', ledgerEntryId: 'entry-1',
  payload: 'UA1:11111111222233334444555566667777', code: '10140001',
  name: 'Ноутбук Lenovo ThinkPad', actualMvo: 'Іванчук М.І.', subaccount: '1014',
  outcome: 'Matched', scannedByName: 'Коваль І.В.', scannedAt: '2026-12-26T10:15:30Z',
  ...over,
});

export const makeScanFeedResponse = (
  over: Partial<InventoryScanFeedResponse> = {},
): InventoryScanFeedResponse => {
  const items = over.items ?? [makeScanFeedItem()];
  return {
    session: makeSessionProgress(), items, page: 1, pageSize: 25, totalCount: items.length,
    outcomeCounts: { all: items.length, matched: items.length, outOfScope: 0 },
    facets: {
      scanners: [{ value: 'Коваль І.В.', count: items.length }],
      mvos: [{ value: 'Іванчук М.І.', count: items.length }],
      subaccounts: [{ value: '1014', count: items.length }],
    },
    ...over,
  };
};
