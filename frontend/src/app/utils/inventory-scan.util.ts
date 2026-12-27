import { InventoryScanItemDto } from '../models/inventory.model';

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
