import { Component, input, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { LucideChevronDown, LucideChevronUp } from '@lucide/angular';
import {
  InventoryScanFeedItemDto,
  InventorySortDirection,
  ScanOutcome,
} from '../../models/inventory.model';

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

  ariaSort(): 'ascending' | 'descending' {
    return this.sortDir() === 'asc' ? 'ascending' : 'descending';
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
