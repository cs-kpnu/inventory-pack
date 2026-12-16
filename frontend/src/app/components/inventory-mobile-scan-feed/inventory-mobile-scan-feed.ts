import { Component, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideCircleCheck, LucideTriangleAlert } from '@lucide/angular';
import { InventoryScanItemDto } from '../../models/inventory.model';
import { getScanOutcomeLabel, isOutOfScopeScan } from '../../utils/inventory-scan.util';

@Component({
  selector: 'app-inventory-mobile-scan-feed',
  imports: [CommonModule, LucideCircleCheck, LucideTriangleAlert],
  templateUrl: './inventory-mobile-scan-feed.html',
  host: {
    class: 'block flex-1 min-h-0 overflow-y-auto bg-white divide-y divide-[#F0F2F5] no-scrollbar',
  },
})
export class InventoryMobileScanFeed {
  readonly scans = input.required<readonly InventoryScanItemDto[]>();
  readonly emptySubtitle = input<string>('Наведіть камеру на QR-мітку UA1');

  getOutcomeLabel(scan: InventoryScanItemDto): string {
    return getScanOutcomeLabel(scan);
  }

  isOutOfScope(scan: InventoryScanItemDto): boolean {
    return isOutOfScopeScan(scan);
  }
}
