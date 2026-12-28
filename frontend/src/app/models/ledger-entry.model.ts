export interface LedgerEntryCodeDto {
  id: string;
  code: string;
  groupRegisteredAssetCount: number;
  mvoRegisteredAssetCount: number;
  unassignedAssetCount: number;
  sourceRowCount: number;
}

export interface LedgerEntrySummaryDto {
  id: string;
  sourceRowNumber: number;
  name: string;
  quantity: number;
  unit: string | null;
  mvo: string | null;
  subaccount: string;
  codes: LedgerEntryCodeDto[];
}

export interface LedgerEntryStatusCounts {
  all: number;
  unregistered: number;
  partial: number;
  registered: number;
}

export const EMPTY_STATUS_COUNTS: LedgerEntryStatusCounts = {
  all: 0,
  unregistered: 0,
  partial: 0,
  registered: 0,
};

export interface LedgerEntryPrintStatusCounts {
  all: number;
  unprinted: number;
  partial: number;
  printed: number;
}

export const EMPTY_PRINT_STATUS_COUNTS: LedgerEntryPrintStatusCounts = {
  all: 0,
  unprinted: 0,
  partial: 0,
  printed: 0,
};

export type LedgerSortBy = 'rowNumber' | 'subaccount' | 'name' | 'mvo' | 'quantity';
export type SortDirection = 'asc' | 'desc';

export interface LedgerEntryListResponse {
  items: LedgerEntrySummaryDto[];
  page: number;
  pageSize: number;
  totalCount: number;
  hasRejectedRows: boolean;
  statusCounts: LedgerEntryStatusCounts;
  printStatusCounts: LedgerEntryPrintStatusCounts;
}

export interface MvoSummaryDto {
  mvo: string;
  ledgerEntryCount: number;
}

export interface SubaccountSummaryDto {
  subaccount: string;
  ledgerEntryCount: number;
}

export interface RegisteredAssetDto {
  id: string;
  payload: string;
  allocatedAt: string;
  registeredForMvo: string | null;
  printConfirmedAt: string | null;
}

export interface AssetPrintConfirmationDto {
  id: string;
  printConfirmedAt: string | null;
}

export interface LedgerEntryDetailCodeDto {
  id: string;
  code: string;
  groupRegisteredAssetCount: number;
  mvoRegisteredAssetCount: number;
  unassignedAssetCount: number;
  sourceRowCount: number;
  assets: RegisteredAssetDto[];
}

export interface LedgerEntryDetailDto {
  id: string;
  sourceRowNumber: number;
  sourceTitle: string;
  name: string;
  quantity: number;
  unit: string | null;
  mvo: string | null;
  subaccount: string;
  codes: LedgerEntryDetailCodeDto[];
}

export interface RegisterAssetsRequest {
  ledgerEntryId: string;
  codeGroupId: string;
  requestId: string;
  count: number;
}

export type StatusFilter = 'all' | 'unregistered' | 'partial' | 'registered';
export type LedgerPrintStatusFilter = 'all' | 'unprinted' | 'partial' | 'printed';

export interface DetailState {
  entry: LedgerEntryDetailDto | null;
  loading: boolean;
  error: string | null;
}

export type SelectionTarget =
  | { kind: 'row'; key: string; entry: LedgerEntrySummaryDto }
  | {
      kind: 'code';
      key: string;
      entry: LedgerEntrySummaryDto;
      code: LedgerEntryCodeDto;
    }
  | {
      kind: 'asset';
      key: string;
      entry: LedgerEntrySummaryDto;
      code: LedgerEntryCodeDto;
      assetId: string;
    };
