import {
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  LucideCircleCheck,
  LucideDownload,
  LucideQrCode,
  LucideRotateCcw,
  LucideRotateCw,
  LucideTriangleAlert,
  LucideX,
} from '@lucide/angular';
import { InventorySessionDetailDto } from '../../models/inventory.model';
import { formatScopeFullList } from '../../utils/inventory-scope.util';
import { MobileScanSheet } from '../../utils/inventory-scan.util';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { SheetSwipeDismissDirective } from '../../directives/sheet-swipe-dismiss.directive';
import { InventoryMobileScanFeed } from '../inventory-mobile-scan-feed/inventory-mobile-scan-feed';
import { InventoryMobileRemainingList } from '../inventory-mobile-remaining-list/inventory-mobile-remaining-list';

@Component({
  selector: 'app-inventory-mobile-sheets',
  imports: [
    CommonModule,
    BackdropDismissDirective,
    SheetSwipeDismissDirective,
    InventoryMobileScanFeed,
    InventoryMobileRemainingList,
    LucideCircleCheck,
    LucideDownload,
    LucideQrCode,
    LucideRotateCcw,
    LucideRotateCw,
    LucideTriangleAlert,
    LucideX,
  ],
  templateUrl: './inventory-mobile-sheets.html',
})
export class InventoryMobileSheets {
  private readonly destroyRef = inject(DestroyRef);
  private readonly manualInputEl = viewChild<ElementRef<HTMLInputElement>>('mobileManualInputEl');
  private focusTimerId: ReturnType<typeof setTimeout> | null = null;

  readonly session = input.required<InventorySessionDetailDto>();
  readonly activeSheet = input<MobileScanSheet>(null);
  readonly confirmCompleteOpen = input(false);
  readonly totalScans = input(0);
  readonly scansSheetTab = input<'scans' | 'remaining'>('remaining');
  readonly remainingTagsCount = input<number>(0);
  readonly remainingRefreshVersion = input<number>(0);
  readonly lastSyncedAt = input<Date | null>(null);
  readonly scopeMvoList = input<readonly string[]>([]);
  readonly scopeSubaccountList = input<readonly string[]>([]);
  readonly manualPayloadInput = input('');
  readonly submittingScan = input(false);
  readonly canSubmitManualScan = input(false);
  readonly refreshing = input(false);
  readonly loading = input(false);
  readonly completing = input(false);
  readonly isAdmin = input<boolean>(false);
  readonly currentUserId = input<string | null>(null);
  readonly cancelingScanId = input<string | null>(null);

  readonly closeSheet = output<void>();
  readonly scansSheetTabChange = output<'scans' | 'remaining'>();
  readonly prefillManualPayload = output<string>();
  readonly cancelScan = output<string>();
  readonly manualPayloadChange = output<string>();
  readonly clearManualPayload = output<void>();
  readonly submitManualScan = output<Event>();
  readonly refreshNow = output<void>();
  readonly openExport = output<InventorySessionDetailDto>();
  readonly requestComplete = output<void>();
  readonly requestReopen = output<void>();
  readonly viewRemaining = output<void>();
  readonly cancelComplete = output<void>();
  readonly confirmComplete = output<void>();

  readonly remainingPercent = computed(() => {
    const total = this.session().registeredInScopeAssets;
    const remaining = this.remainingTagsCount();
    if (total <= 0 || remaining <= 0) {
      return 0;
    }
    return Math.min(100, Math.max(1, Math.round((remaining / total) * 100)));
  });

  readonly matchedPercent = computed(() => {
    const current = this.session();
    if (current.registeredInScopeAssets <= 0) {
      return 0;
    }
    const max = this.remainingTagsCount() > 0 ? 99 : 100;
    return Math.min(max, Math.round((current.matchedScans / current.registeredInScopeAssets) * 100));
  });

  readonly isFullyMatched = computed(() => {
    const current = this.session();
    return (
      current.registeredInScopeAssets > 0 &&
      current.matchedScans >= current.registeredInScopeAssets
    );
  });

  readonly progressPercent = computed(() => {
    const current = this.session();
    return current.registeredInScopeAssets > 0
      ? Math.min(100, Math.round((current.matchedScans / current.registeredInScopeAssets) * 100))
      : 0;
  });

  readonly scopeMvoSummary = computed(() => formatScopeFullList(this.scopeMvoList(), 'Усі МВО'));

  readonly scopeSubaccountSummary = computed(() =>
    formatScopeFullList(this.scopeSubaccountList(), 'Усі рахунки'),
  );

  constructor() {
    effect(() => {
      if (this.activeSheet() === 'manual') {
        this.focusManualInput();
      } else {
        this.clearFocusTimer();
      }
    });

    this.destroyRef.onDestroy(() => {
      this.clearFocusTimer();
    });
  }

  onClearManualClick(): void {
    this.clearManualPayload.emit();
    this.focusManualInput();
  }

  private focusManualInput(): void {
    this.clearFocusTimer();
    this.focusTimerId = setTimeout(() => {
      this.focusTimerId = null;
      const input = this.manualInputEl()?.nativeElement;
      if (input && !input.disabled) {
        input.focus({ preventScroll: true });
      }
    }, 30);
  }

  private clearFocusTimer(): void {
    if (this.focusTimerId !== null) {
      clearTimeout(this.focusTimerId);
      this.focusTimerId = null;
    }
  }
}
