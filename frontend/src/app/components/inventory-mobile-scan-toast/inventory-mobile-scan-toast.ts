import { Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  LucideAlertCircle,
  LucideCircleCheck,
  LucideRotateCw,
  LucideTriangleAlert,
  LucideX,
} from '@lucide/angular';
import { ScanFeedbackBanner } from '../../utils/inventory-scan.util';

@Component({
  selector: 'app-inventory-mobile-scan-toast',
  imports: [
    CommonModule,
    LucideAlertCircle,
    LucideCircleCheck,
    LucideRotateCw,
    LucideTriangleAlert,
    LucideX,
  ],
  templateUrl: './inventory-mobile-scan-toast.html',
  host: {
    class: 'block pointer-events-auto',
  },
})
export class InventoryMobileScanToast {
  readonly feedback = input.required<ScanFeedbackBanner>();
  readonly canUndo = input<boolean>(false);
  readonly undoing = input<boolean>(false);
  readonly dismiss = output<void>();
  readonly undo = output<void>();
}
