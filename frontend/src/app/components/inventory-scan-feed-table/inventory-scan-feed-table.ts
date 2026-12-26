import { Component, input, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { LucideChevronDown, LucideChevronUp } from '@lucide/angular';
import {
  InventoryScanFeedItemDto,
  InventorySortDirection,
  ScanOutcome,
} from '../../models/inventory.model';
import {
  InventoryContextMenuRequest,
  resolveRowContextMenuPos,
} from '../inventory-detail-context-menu/inventory-detail-context-menu';

@Component({
  selector: 'app-inventory-scan-feed-table',
  imports: [DatePipe, LucideChevronUp, LucideChevronDown],
  templateUrl: './inventory-scan-feed-table.html',
  host: {
    class: 'flex-1 min-h-0 flex flex-col',
  },
})
export class InventoryScanFeedTable {
  readonly items = input.required<readonly InventoryScanFeedItemDto[]>();
  readonly loading = input<boolean>(false);
  readonly sortDir = input<InventorySortDirection>('desc');

  readonly sortToggle = output<void>();
  readonly rowContextMenu = output<InventoryContextMenuRequest>();
  readonly tableScroll = output<void>();

  ariaSort(): 'ascending' | 'descending' {
    return this.sortDir() === 'asc' ? 'ascending' : 'descending';
  }

  onScanContextMenu(event: MouseEvent, scan: InventoryScanFeedItemDto): void {
    const pos = resolveRowContextMenuPos(event);
    if (!pos) return;
    this.rowContextMenu.emit({
      ...pos,
      target: {
        kind: 'scanFeed',
        ledgerEntryId: scan.ledgerEntryId,
        outcome: scan.outcome,
        code: scan.code,
        payload: scan.payload,
      },
    });
  }

  outcomeLabel(outcome: ScanOutcome): string {
    switch (outcome) {
      case 'Matched':
        return 'Збіг';
      case 'OutOfScopeMvo':
        return 'Поза МВО';
      case 'OutOfScopeSubaccount':
        return 'Поза рахунком';
      case 'Duplicate':
        return 'Дублікат';
    }
  }
}
