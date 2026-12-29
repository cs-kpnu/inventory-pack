import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import {
  LucideChevronDown,
  LucideChevronRight,
  LucideChevronsUpDown,
  LucideChevronUp,
} from '@lucide/angular';
import {
  InventoryItemCodeTagsDto,
  InventoryItemTagDto,
  InventoryItemTagsState,
  InventoryReconciliationItemDto,
  InventoryReconciliationSortBy,
  InventorySessionStatus,
  InventorySortDirection,
} from '../../models/inventory.model';
import { canCancelInventoryScan } from '../../utils/inventory-scan.util';
import {
  InventoryContextMenuRequest,
  resolveRowContextMenuPos,
} from '../inventory-detail-context-menu/inventory-detail-context-menu';

interface ReconciliationColumn {
  readonly key: InventoryReconciliationSortBy;
  readonly label: string;
  readonly thClass: string;
  readonly btnAlignClass: string;
}

const RECONCILIATION_COLUMNS: readonly ReconciliationColumn[] = [
  {
    key: 'code',
    label: 'Код',
    thClass: 'w-32 min-[1440px]:w-36 2xl:w-40 px-2.5 py-2.5',
    btnAlignClass: 'justify-start',
  },
  {
    key: 'status',
    label: 'Статус',
    thClass: 'w-[116px] min-[1440px]:w-32 px-2 py-2.5',
    btnAlignClass: 'justify-start',
  },
  {
    key: 'progress',
    label: 'Прогрес',
    thClass: 'w-[100px] min-[1440px]:w-28 px-2 py-2.5 text-right',
    btnAlignClass: 'justify-end',
  },
  {
    key: 'name',
    label: 'Найменування',
    thClass: 'px-3 py-2.5',
    btnAlignClass: 'justify-start',
  },
  {
    key: 'mvo',
    label: 'МВО',
    thClass: 'w-36 min-[1440px]:w-44 2xl:w-52 px-2.5 py-2.5',
    btnAlignClass: 'justify-start',
  },
  {
    key: 'subaccount',
    label: 'Рах.',
    thClass: 'w-[78px] min-[1440px]:w-20 px-2 py-2.5',
    btnAlignClass: 'justify-start',
  },
  {
    key: 'quantity',
    label: 'К-сть',
    thClass: 'w-[88px] min-[1440px]:w-24 pl-2 pr-4 py-2.5 text-center',
    btnAlignClass: 'justify-center',
  },
];

@Component({
  selector: 'app-inventory-reconciliation-table',
  imports: [
    DatePipe,
    DecimalPipe,
    LucideChevronRight,
    LucideChevronUp,
    LucideChevronDown,
    LucideChevronsUpDown,
  ],
  templateUrl: './inventory-reconciliation-table.html',
  host: {
    class: 'flex-1 min-h-0 flex flex-col',
  },
})
export class InventoryReconciliationTable {
  readonly items = input.required<readonly InventoryReconciliationItemDto[]>();
  readonly loading = input<boolean>(false);
  readonly sessionStatus = input<InventorySessionStatus>('Open');
  readonly isAdmin = input<boolean>(false);
  readonly currentUserId = input<string | null>(null);
  readonly sortBy = input<InventoryReconciliationSortBy>('status');
  readonly sortDir = input<InventorySortDirection>('asc');
  readonly expandedIds = input<ReadonlySet<string>>(new Set());
  readonly flashedIds = input<ReadonlySet<string>>(new Set());
  readonly tagsByEntryId = input<ReadonlyMap<string, InventoryItemTagsState>>(new Map());

  readonly sortChange = output<InventoryReconciliationSortBy>();
  readonly toggleExpand = output<string>();
  readonly toggleExpandAll = output<void>();
  readonly retryTags = output<string>();
  readonly rowContextMenu = output<InventoryContextMenuRequest>();

  readonly columns = RECONCILIATION_COLUMNS;
  private readonly collapsedCodeKeys = signal<ReadonlySet<string>>(new Set());

  constructor() {
    effect(() => {
      const expanded = this.expandedIds();
      const tags = this.tagsByEntryId();
      untracked(() => {
        const current = this.collapsedCodeKeys();
        if (current.size === 0) {
          return;
        }
        let changed = false;
        const next = new Set<string>();
        for (const key of current) {
          const sepIdx = key.indexOf('::');
          const entryId = sepIdx >= 0 ? key.slice(0, sepIdx) : key;
          if (expanded.has(entryId) && tags.has(entryId)) {
            next.add(key);
          } else {
            changed = true;
          }
        }
        if (changed) {
          this.collapsedCodeKeys.set(next);
        }
      });
    });
  }

  readonly allVisibleExpanded = computed(() => {
    const list = this.items();
    const expanded = this.expandedIds();
    return list.length > 0 && list.every((item) => expanded.has(item.ledgerEntryId));
  });

  ariaSortFor(col: InventoryReconciliationSortBy): 'ascending' | 'descending' | 'none' {
    if (this.sortBy() !== col) {
      return 'none';
    }
    return this.sortDir() === 'asc' ? 'ascending' : 'descending';
  }

  isSortActive(col: InventoryReconciliationSortBy): boolean {
    return this.sortBy() === col;
  }

  isExpanded(entryId: string): boolean {
    return this.expandedIds().has(entryId);
  }

  isFlashed(entryId: string): boolean {
    return this.flashedIds().has(entryId);
  }

  isRowGreen(item: InventoryReconciliationItemDto): boolean {
    return item.status === 'Found';
  }

  isRowCompletedMissing(item: InventoryReconciliationItemDto): boolean {
    return item.status === 'Missing' && this.sessionStatus() === 'Completed';
  }

  isRowUnlabeled(item: InventoryReconciliationItemDto): boolean {
    return item.status === 'Unlabeled';
  }

  isCodeComplete(code: InventoryItemCodeTagsDto): boolean {
    return (
      code.assets.length > 0 &&
      code.registeredTagCount > 0 &&
      code.scannedTagCount >= code.registeredTagCount
    );
  }

  tagsStateFor(entryId: string): InventoryItemTagsState | undefined {
    return this.tagsByEntryId().get(entryId);
  }

  isCodeExpanded(entryId: string, codeGroupId: string, assetCount: number): boolean {
    return assetCount > 0 && !this.collapsedCodeKeys().has(`${entryId}::${codeGroupId}`);
  }

  toggleCode(entryId: string, codeGroupId: string, assetCount: number): void {
    if (assetCount <= 0) {
      return;
    }
    const key = `${entryId}::${codeGroupId}`;
    this.collapsedCodeKeys.update((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  onRowClick(entryId: string): void {
    if (typeof window !== 'undefined' && window.getSelection()?.toString().trim()) {
      return;
    }
    this.toggleExpand.emit(entryId);
  }

  onEntryContextMenu(event: MouseEvent, item: InventoryReconciliationItemDto): void {
    const code = item.codes[0]?.code?.trim() || null;
    if (!code) {
      return;
    }
    const pos = resolveRowContextMenuPos(event);
    if (!pos) return;
    this.rowContextMenu.emit({
      ...pos,
      target: {
        kind: 'ledgerEntry',
        code,
      },
    });
  }

  onCodeContextMenu(event: MouseEvent, code: InventoryItemCodeTagsDto): void {
    const pos = resolveRowContextMenuPos(event);
    if (!pos) return;
    this.rowContextMenu.emit({ ...pos, target: { kind: 'codeGroup', code: code.code } });
  }

  onAssetContextMenu(event: MouseEvent, code: string, asset: InventoryItemTagDto): void {
    const pos = resolveRowContextMenuPos(event);
    if (!pos) return;
    const scanId = asset.isScanned ? (asset.scanId ?? null) : null;
    const canCancelScan =
      scanId !== null &&
      canCancelInventoryScan({
        sessionStatus: this.sessionStatus(),
        isAdmin: this.isAdmin(),
        currentUserId: this.currentUserId(),
        scannedByUserId: asset.scannedByUserId ?? null,
        scannedAt: asset.scannedAt,
        nowMs: Date.now(),
      });
    this.rowContextMenu.emit({
      ...pos,
      target: {
        kind: 'asset',
        code,
        payload: asset.payload,
        scanId,
        canCancelScan,
      },
    });
  }

  remainingCodesTooltip(item: InventoryReconciliationItemDto): string {
    return item.codes
      .slice(1)
      .map((code) => code.code)
      .join(', ');
  }
}
