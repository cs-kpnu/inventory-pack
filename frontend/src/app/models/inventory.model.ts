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
