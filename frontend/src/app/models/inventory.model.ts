export type InventorySessionStatus = 'Open' | 'Completed';

export type InventorySessionSortBy = 'title' | 'matched' | 'startedAt';

export type InventorySortDirection = 'asc' | 'desc';

export type ScanOutcome =
  | 'Matched'
  | 'Duplicate'
  | 'OutOfScopeMvo'
  | 'OutOfScopeSubaccount';

export interface CreateInventorySessionRequest {
  title: string;
  scopeMvo?: string | null;
  scopeSubaccount?: string | null;
  scopeMvos?: readonly string[] | null;
  scopeSubaccounts?: readonly string[] | null;
}

export interface InventorySessionSummaryDto {
  id: string;
  title: string;
  scopeMvo: string | null;
  scopeSubaccount: string | null;
  scopeMvos?: readonly string[] | null;
  scopeSubaccounts?: readonly string[] | null;
  status: InventorySessionStatus;
  createdByName: string;
  startedAt: string;
  completedAt: string | null;
  totalScans: number;
  matchedScans: number;
  outOfScopeScans: number;
  registeredInScopeAssets: number;
  expectedLedgerRows?: number;
}

export interface InventoryScanItemDto {
  scanId: string;
  assetId: string;
  payload: string;
  code: string;
  name: string;
  registeredForMvo: string | null;
  outcome: ScanOutcome;
  scannedByName: string;
  scannedAt: string;
  subaccount?: string | null;
  scannedByUserId?: string | null;
}

export interface InventorySessionDetailDto {
  id: string;
  title: string;
  scopeMvo: string | null;
  scopeSubaccount: string | null;
  scopeMvos?: readonly string[] | null;
  scopeSubaccounts?: readonly string[] | null;
  status: InventorySessionStatus;
  createdByName: string;
  startedAt: string;
  completedAt: string | null;
  expectedLedgerRows: number;
  registeredInScopeAssets: number;
  matchedScans: number;
  outOfScopeScans: number;
  scans: InventoryScanItemDto[];
}

export interface RecordInventoryScanRequest {
  payload: string;
}

export interface RecordInventoryScanResponse {
  outcome: ScanOutcome;
  scan: InventoryScanItemDto;
}

export type InventoryWorkspaceTab = 'reconciliation' | 'feed';

export type InventoryReconciliationStatus = 'Missing' | 'Partial' | 'Found' | 'Unlabeled';

export type InventoryReconciliationStatusFilter =
  | 'all'
  | 'missing'
  | 'partial'
  | 'found'
  | 'unlabeled';

export type InventoryReconciliationSortBy =
  | 'status'
  | 'code'
  | 'progress'
  | 'name'
  | 'mvo'
  | 'subaccount'
  | 'quantity';

export type InventoryScanFeedOutcomeFilter = 'all' | 'matched' | 'outofscope';

export type InventoryScanFeedSortBy = 'scannedAt';

export interface InventorySessionProgressSummaryDto {
  id: string;
  title: string;
  scopeMvo: string | null;
  scopeSubaccount: string | null;
  scopeMvos: readonly string[];
  scopeSubaccounts: readonly string[];
  status: InventorySessionStatus;
  createdByName: string;
  startedAt: string;
  completedAt: string | null;
  expectedLedgerRows: number;
  registeredInScopeAssets: number;
  matchedScans: number;
  outOfScopeScans: number;
  totalScans: number;
}

export interface InventoryFacetOptionDto {
  value: string;
  count: number;
}

export interface InventoryReconciliationCodeDto {
  codeGroupId: string;
  code: string;
  registeredTagCount: number;
  scannedTagCount: number;
  sourceRowCount: number;
}

export interface InventoryReconciliationItemDto {
  ledgerEntryId: string;
  sourceRowNumber: number;
  name: string;
  mvo: string | null;
  subaccount: string;
  quantity: number;
  unit: string | null;
  status: InventoryReconciliationStatus;
  registeredTagCount: number;
  scannedTagCount: number;
  codes: readonly InventoryReconciliationCodeDto[];
}

export interface InventoryReconciliationStatusCountsDto {
  all: number;
  missing: number;
  partial: number;
  found: number;
  unlabeled: number;
}

export interface InventoryReconciliationFacetsDto {
  mvos: readonly InventoryFacetOptionDto[];
  subaccounts: readonly InventoryFacetOptionDto[];
}

export interface InventoryReconciliationListResponse {
  session: InventorySessionProgressSummaryDto;
  items: readonly InventoryReconciliationItemDto[];
  page: number;
  pageSize: number;
  totalCount: number;
  statusCounts: InventoryReconciliationStatusCountsDto;
  facets: InventoryReconciliationFacetsDto;
}

export interface InventoryItemTagDto {
  assetId: string;
  payload: string;
  isScanned: boolean;
  scannedByName: string | null;
  scannedAt: string | null;
  scanId?: string | null;
  scannedByUserId?: string | null;
}

export interface InventoryItemCodeTagsDto {
  codeGroupId: string;
  code: string;
  sourceRowCount: number;
  registeredTagCount: number;
  scannedTagCount: number;
  assets: readonly InventoryItemTagDto[];
}

export interface InventoryItemTagsResponse {
  ledgerEntryId: string;
  codes: readonly InventoryItemCodeTagsDto[];
}

export interface InventoryItemTagsState {
  loading: boolean;
  error: string | null;
  data: InventoryItemTagsResponse | null;
}

export interface InventoryScanFeedItemDto {
  scanId: string;
  assetId: string;
  ledgerEntryId: string | null;
  payload: string;
  code: string;
  name: string;
  actualMvo: string | null;
  subaccount: string | null;
  outcome: ScanOutcome;
  scannedByName: string;
  scannedAt: string;
  scannedByUserId?: string | null;
}

export interface InventoryScanOutcomeCountsDto {
  all: number;
  matched: number;
  outOfScope: number;
}

export interface InventoryScanFeedFacetsDto {
  scanners: readonly InventoryFacetOptionDto[];
  mvos: readonly InventoryFacetOptionDto[];
  subaccounts: readonly InventoryFacetOptionDto[];
}

export interface InventoryScanFeedResponse {
  session: InventorySessionProgressSummaryDto;
  items: readonly InventoryScanFeedItemDto[];
  page: number;
  pageSize: number;
  totalCount: number;
  outcomeCounts: InventoryScanOutcomeCountsDto;
  facets: InventoryScanFeedFacetsDto;
}

export interface InventorySessionItemsQuery {
  search?: string;
  status?: InventoryReconciliationStatusFilter;
  mvo?: readonly string[];
  subaccount?: readonly string[];
  sortBy?: InventoryReconciliationSortBy;
  sortDir?: InventorySortDirection;
  page?: number;
  pageSize?: number;
}

export interface InventorySessionScansQuery {
  search?: string;
  outcome?: InventoryScanFeedOutcomeFilter;
  scanner?: readonly string[];
  mvo?: readonly string[];
  subaccount?: readonly string[];
  sortBy?: InventoryScanFeedSortBy;
  sortDir?: InventorySortDirection;
  page?: number;
  pageSize?: number;
}
