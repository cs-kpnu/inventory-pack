import { Component, computed, effect, input, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  LucideCircleCheck,
  LucideSearch,
  LucideTriangleAlert,
  LucideX,
} from '@lucide/angular';
import {
  InventoryScanFeedOutcomeFilter,
  InventoryScanItemDto,
} from '../../models/inventory.model';
import {
  getScanOutcomeLabel,
  isOutOfScopeScan,
  matchesScanFeedSearch,
  matchesScanOutcomeFilter,
} from '../../utils/inventory-scan.util';

@Component({
  selector: 'app-inventory-mobile-scan-feed',
  imports: [CommonModule, LucideCircleCheck, LucideSearch, LucideTriangleAlert, LucideX],
  templateUrl: './inventory-mobile-scan-feed.html',
  host: {
    class: 'flex flex-col flex-1 min-h-0 overflow-hidden bg-white',
  },
})
export class InventoryMobileScanFeed {
  readonly scans = input.required<readonly InventoryScanItemDto[]>();
  readonly emptySubtitle = input<string>('Наведіть камеру на QR-мітку UA1');
  readonly resetKey = input<string | null>(null);

  readonly searchQuery = signal<string>('');
  readonly outcomeFilter = signal<InventoryScanFeedOutcomeFilter>('all');

  private previousResetKey: string | null = null;

  readonly normalizedQuery = computed(() => this.searchQuery().trim());

  readonly hasActiveFilter = computed(
    () => this.normalizedQuery().length > 0 || this.outcomeFilter() !== 'all',
  );

  readonly searchMatchedScans = computed(() => {
    const query = this.normalizedQuery();
    const list = this.scans();
    if (!query) {
      return list;
    }
    return list.filter((scan) => matchesScanFeedSearch(scan, query));
  });

  readonly outcomeCounts = computed(() => {
    const list = this.searchMatchedScans();
    let matched = 0;
    let outofscope = 0;

    for (const scan of list) {
      if (scan.outcome === 'Matched') {
        matched += 1;
      } else if (isOutOfScopeScan(scan)) {
        outofscope += 1;
      }
    }

    return {
      all: list.length,
      matched,
      outofscope,
    };
  });

  readonly outcomeOptions = computed<
    readonly { value: InventoryScanFeedOutcomeFilter; label: string; count: number }[]
  >(() => {
    const counts = this.outcomeCounts();
    return [
      { value: 'all', label: 'Усі', count: counts.all },
      { value: 'matched', label: 'Знайдено', count: counts.matched },
      { value: 'outofscope', label: 'Поза межами', count: counts.outofscope },
    ];
  });

  readonly filteredScans = computed(() => {
    const filter = this.outcomeFilter();
    const list = this.searchMatchedScans();
    if (filter === 'all') {
      return list;
    }
    return list.filter((scan) => matchesScanOutcomeFilter(scan, filter));
  });

  constructor() {
    effect(() => {
      const key = this.resetKey();
      if (this.previousResetKey !== null && key !== this.previousResetKey) {
        untracked(() => this.resetFilters());
      }
      this.previousResetKey = key;
    });
  }

  onSearchInput(value: string): void {
    this.searchQuery.set(value);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  setOutcomeFilter(filter: InventoryScanFeedOutcomeFilter): void {
    this.outcomeFilter.set(filter);
  }

  resetFilters(): void {
    this.searchQuery.set('');
    this.outcomeFilter.set('all');
  }

  getFilterPillClasses(filter: InventoryScanFeedOutcomeFilter): string {
    if (this.outcomeFilter() !== filter) {
      return 'bg-[#F2F4F7] text-[#344054] hover:bg-[#E4E7EC]';
    }
    switch (filter) {
      case 'matched':
        return 'bg-emerald-700 text-white';
      case 'outofscope':
        return 'bg-amber-700 text-white';
      case 'all':
      default:
        return 'bg-[#202124] text-white';
    }
  }

  getOutcomeLabel(scan: InventoryScanItemDto): string {
    return getScanOutcomeLabel(scan);
  }

  isOutOfScope(scan: InventoryScanItemDto): boolean {
    return isOutOfScopeScan(scan);
  }
}
