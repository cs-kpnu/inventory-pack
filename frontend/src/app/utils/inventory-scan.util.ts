import {
  InventoryScanFeedOutcomeFilter,
  InventoryScanItemDto,
} from '../models/inventory.model';

export const UA1_PAYLOAD_REGEX = /^UA1:[0-9A-Fa-f]{32}$/i;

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
