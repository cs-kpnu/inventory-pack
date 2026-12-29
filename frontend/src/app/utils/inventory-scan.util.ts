import {
  InventoryScanFeedOutcomeFilter,
  InventoryScanItemDto,
  InventorySessionStatus,
} from '../models/inventory.model';

export const UA1_PAYLOAD_REGEX = /^UA1:[0-9A-Fa-f]{32}$/i;
export const OPERATOR_SCAN_UNDO_WINDOW_MS = 30_000;

export interface CanCancelInventoryScanParams {
  sessionStatus: InventorySessionStatus | null | undefined;
  isAdmin: boolean;
  currentUserId: string | null | undefined;
  scannedByUserId: string | null | undefined;
  scannedAt: string | null | undefined;
  nowMs: number;
}

export function canCancelInventoryScan(params: CanCancelInventoryScanParams): boolean {
  if (params.sessionStatus !== 'Open') {
    return false;
  }
  if (params.isAdmin) {
    return true;
  }
  if (!params.currentUserId || !params.scannedByUserId || params.scannedByUserId !== params.currentUserId) {
    return false;
  }
  if (!params.scannedAt) {
    return false;
  }
  const scannedAtMs = Date.parse(params.scannedAt);
  if (!Number.isFinite(scannedAtMs)) {
    return false;
  }
  return params.nowMs - scannedAtMs <= OPERATOR_SCAN_UNDO_WINDOW_MS;
}

export type MobileScanSheet = 'scans' | 'manual' | 'actions' | null;

export type ScanFeedbackBanner =
  | {
      kind: 'Matched' | 'Duplicate' | 'OutOfScopeMvo' | 'OutOfScopeSubaccount';
      scan: InventoryScanItemDto;
    }
  | {
      kind: 'Error';
      message: string;
      payload?: string;
    };

export function getScanOutcomeLabel(scan: InventoryScanItemDto): string {
  switch (scan.outcome) {
    case 'Matched':
      return 'Знайдено';
    case 'OutOfScopeMvo':
      return `Чужа МВО: ${scan.registeredForMvo || 'Не вказано'}`;
    case 'OutOfScopeSubaccount':
      return 'Інший субрахунок';
    case 'Duplicate':
      return 'Дублікат';
  }
}

export function isOutOfScopeScan(scan: InventoryScanItemDto): boolean {
  return scan.outcome === 'OutOfScopeMvo' || scan.outcome === 'OutOfScopeSubaccount';
}

export function matchesScanFeedSearch(scan: InventoryScanItemDto, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return true;
  }

  return (
    scan.name.toLowerCase().includes(normalized) ||
    scan.code.toLowerCase().includes(normalized) ||
    scan.payload.toLowerCase().includes(normalized) ||
    (scan.registeredForMvo ?? '').toLowerCase().includes(normalized)
  );
}

export function matchesScanOutcomeFilter(
  scan: InventoryScanItemDto,
  filter: InventoryScanFeedOutcomeFilter,
): boolean {
  switch (filter) {
    case 'matched':
      return scan.outcome === 'Matched';
    case 'outofscope':
      return isOutOfScopeScan(scan);
    case 'all':
    default:
      return true;
  }
}
