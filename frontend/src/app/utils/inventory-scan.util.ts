import { InventoryScanItemDto } from '../models/inventory.model';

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
