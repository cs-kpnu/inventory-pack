import { Component, DestroyRef, ElementRef, inject, output } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import {
  LucideChevronDown,
  LucideChevronRight,
  LucideChevronsUpDown,
  LucideChevronUp,
} from '@lucide/angular';
import {
  LedgerEntryCodeDto,
  LedgerEntrySummaryDto,
  LedgerSortBy,
  RegisteredAssetDto,
} from '../../models/ledger-entry.model';
import { LedgerDragSelectionService } from '../../services/ledger-drag-selection.service';
import { LedgerEntryService } from '../../services/ledger-entry.service';
import { LedgerExpansionService } from '../../services/ledger-expansion.service';
import { LedgerSelectionService } from '../../services/ledger-selection.service';

@Component({
  selector: 'app-ledger-table',
  imports: [
    DatePipe,
    DecimalPipe,
    LucideChevronRight,
    LucideChevronUp,
    LucideChevronDown,
    LucideChevronsUpDown,
  ],
  templateUrl: './ledger-table.html',
  host: {
    '(window:pointerup)': 'endSelectionDrag()',
    '(window:pointercancel)': 'cancelSelectionDrag()',
    '(window:keydown)': 'handleKeyDown($event)',
  },
})
export class LedgerTable {
  readonly ledgerService = inject(LedgerEntryService);
  readonly selection = inject(LedgerSelectionService);
  readonly expansion = inject(LedgerExpansionService);
  readonly drag = inject(LedgerDragSelectionService);

  readonly tableContextMenu = output<{ x: number; y: number }>();
  readonly tableScroll = output<void>();

  private readonly elRef = inject(ElementRef<HTMLElement>);
  private scrollTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.scrollTimer !== null) {
        clearTimeout(this.scrollTimer);
        this.scrollTimer = null;
      }
    });
  }

  get detailStates() {
    return this.expansion.detailStates;
  }

  toggleSort(column: LedgerSortBy): void {
    this.ledgerService.toggleSort(column);
  }

  ariaSortFor(column: LedgerSortBy): 'ascending' | 'descending' | 'none' {
    if (this.ledgerService.sortBy() !== column) {
      return 'none';
    }
    return this.ledgerService.sortDir() === 'asc' ? 'ascending' : 'descending';
  }

  isSortActive(column: LedgerSortBy): boolean {
    return this.ledgerService.sortBy() === column;
  }

  onTableScroll(): void {
    this.tableScroll.emit();
  }

  onContextMenu(event: MouseEvent): void {
    if (window.getSelection()?.toString().trim()) {
      return;
    }
    if (!(event.target instanceof Element) || !event.target.closest('tbody')) {
      return;
    }
    this.emitContextMenuAt(event);
  }

  onRowContextMenu(item: LedgerEntrySummaryDto, event: MouseEvent): void {
    if (window.getSelection()?.toString().trim()) {
      return;
    }
    if (!this.selection.hasSelection() && item.codes.length > 0) {
      this.selection.setRowChecked(item, true);
    }
    event.stopPropagation();
    this.emitContextMenuAt(event);
  }

  onCodeContextMenu(
    item: LedgerEntrySummaryDto,
    code: LedgerEntryCodeDto,
    event: MouseEvent,
  ): void {
    if (window.getSelection()?.toString().trim()) {
      return;
    }
    if (!this.selection.hasSelection()) {
      this.selection.setCodeChecked(item, code, true);
    }
    event.stopPropagation();
    this.emitContextMenuAt(event);
  }

  onAssetContextMenu(
    item: LedgerEntrySummaryDto,
    code: LedgerEntryCodeDto,
    assetId: string,
    event: MouseEvent,
  ): void {
    if (window.getSelection()?.toString().trim()) {
      return;
    }
    if (!this.selection.hasSelection()) {
      this.selection.setAssetChecked(item.id, code.id, assetId, true, item);
    }
    event.stopPropagation();
    this.emitContextMenuAt(event);
  }

  private emitContextMenuAt(event: MouseEvent): void {
    event.preventDefault();
    if (event.clientX === 0 && event.clientY === 0) {
      const anchor =
        event.target instanceof HTMLElement
          ? event.target
          : event.currentTarget instanceof HTMLElement
            ? event.currentTarget
            : null;
      if (anchor) {
        const rect = anchor.getBoundingClientRect();
        this.tableContextMenu.emit({
          x: Math.round(rect.left + Math.min(24, rect.width / 2)),
          y: Math.round(rect.bottom),
        });
        return;
      }
    }
    this.tableContextMenu.emit({ x: event.clientX, y: event.clientY });
  }

  isAssetChecked(assetId: string): boolean {
    return this.selection.isAssetChecked(assetId);
  }

  isFocused(id: string): boolean {
    return this.ledgerService.selectedId() === id;
  }

  remainingCodesTooltip(item: LedgerEntrySummaryDto): string {
    return item.codes
      .slice(1)
      .map((code) => code.code)
      .join(', ');
  }

  isCodeChecked(entryId: string, code: LedgerEntryCodeDto): boolean {
    return this.selection.isCodeChecked(entryId, code);
  }

  isCodeIndeterminate(entryId: string, code: LedgerEntryCodeDto): boolean {
    return this.selection.isCodeIndeterminate(entryId, code);
  }

  isRowChecked(entry: LedgerEntrySummaryDto): boolean {
    return this.selection.isRowChecked(entry);
  }

  isRowPartiallyChecked(entry: LedgerEntrySummaryDto): boolean {
    return this.selection.isRowPartiallyChecked(entry);
  }

  areAllVisibleRowsChecked(): boolean {
    return this.selection.areAllVisibleRowsChecked(this.ledgerService.entries());
  }

  areAnyVisibleRowsChecked(): boolean {
    return this.selection.areAnyVisibleRowsChecked(this.ledgerService.entries());
  }

  setAssetChecked(
    entryId: string,
    codeId: string,
    assetId: string,
    checked: boolean,
    entry?: LedgerEntrySummaryDto,
  ): void {
    this.selection.setAssetChecked(entryId, codeId, assetId, checked, entry);
  }

  onAssetCheck(
    item: LedgerEntrySummaryDto,
    code: LedgerEntryCodeDto,
    assetId: string,
    event: Event,
  ): void {
    if (this.drag.suppressSelectionClick) {
      (event.target as HTMLInputElement).checked = this.isAssetChecked(assetId);
      return;
    }
    const checked = (event.target as HTMLInputElement).checked;
    this.setAssetChecked(item.id, code.id, assetId, checked, item);
  }

  onAssetCheckboxClick(event: MouseEvent): void {
    event.stopPropagation();
    if (this.drag.suppressSelectionClick) event.preventDefault();
  }

  onAssetRowClick(
    item: LedgerEntrySummaryDto,
    code: LedgerEntryCodeDto,
    assetId: string,
    event: MouseEvent,
  ): void {
    if (this.drag.suppressSelectionClick || window.getSelection()?.toString()) {
      event.preventDefault();
      return;
    }
    this.setAssetChecked(item.id, code.id, assetId, !this.isAssetChecked(assetId), item);
  }

  setCodeChecked(item: LedgerEntrySummaryDto, code: LedgerEntryCodeDto, checked: boolean): void {
    this.selection.setCodeChecked(item, code, checked);
  }

  onCodeCheck(item: LedgerEntrySummaryDto, code: LedgerEntryCodeDto, event: Event): void {
    if (this.drag.suppressSelectionClick) {
      (event.target as HTMLInputElement).checked = this.isCodeChecked(item.id, code);
      return;
    }
    const checked = (event.target as HTMLInputElement).checked;
    this.setCodeChecked(item, code, checked);
  }

  setRowChecked(item: LedgerEntrySummaryDto, checked: boolean): void {
    this.selection.setRowChecked(item, checked);
  }

  onRowCheck(item: LedgerEntrySummaryDto, event: Event): void {
    if (this.drag.suppressSelectionClick) {
      (event.target as HTMLInputElement).checked = this.isRowChecked(item);
      return;
    }
    const checked = (event.target as HTMLInputElement).checked;
    this.setRowChecked(item, checked);
  }

  onVisibleRowsCheck(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.selection.setAllVisibleRowsChecked(this.ledgerService.entries(), checked);
  }

  onRowCheckboxClick(event: MouseEvent): void {
    event.stopPropagation();
    if (this.drag.suppressSelectionClick) event.preventDefault();
  }

  onLedgerRowClick(item: LedgerEntrySummaryDto, event: MouseEvent): void {
    if (this.drag.suppressSelectionClick || window.getSelection()?.toString()) {
      event.preventDefault();
      return;
    }
    this.toggleRow(item);
  }

  onRowPointerDown(item: LedgerEntrySummaryDto, event: PointerEvent): void {
    this.drag.onRowPointerDown(item, event);
  }

  onRowPointerEnter(item: LedgerEntrySummaryDto, event: PointerEvent): void {
    this.drag.onRowPointerEnter(item, event);
  }

  endSelectionDrag(): void {
    this.drag.endDrag();
  }

  cancelSelectionDrag(): void {
    this.drag.cancelDrag();
  }

  onCodeCheckboxClick(event: MouseEvent): void {
    event.stopPropagation();
    if (this.drag.suppressSelectionClick) event.preventDefault();
  }

  onCodeRowClick(entryId: string, code: LedgerEntryCodeDto, event: MouseEvent): void {
    if (this.drag.suppressSelectionClick || window.getSelection()?.toString()) {
      event.preventDefault();
      return;
    }
    if (code.groupRegisteredAssetCount <= 0) {
      const entry = this.ledgerService.entries().find((e) => e.id === entryId);
      if (entry) {
        this.setCodeChecked(entry, code, !this.isCodeChecked(entryId, code));
      }
      return;
    }
    this.toggleCode(entryId, code.id);
  }

  onCodePointerDown(
    item: LedgerEntrySummaryDto,
    code: LedgerEntryCodeDto,
    event: PointerEvent,
  ): void {
    this.drag.onCodePointerDown(item, code, event);
  }

  onCodePointerEnter(
    item: LedgerEntrySummaryDto,
    code: LedgerEntryCodeDto,
    event: PointerEvent,
  ): void {
    this.drag.onCodePointerEnter(item, code, event);
  }

  onAssetPointerDown(
    item: LedgerEntrySummaryDto,
    code: LedgerEntryCodeDto,
    assetId: string,
    event: PointerEvent,
  ): void {
    this.drag.onAssetPointerDown(item, code, assetId, event);
  }

  onAssetPointerEnter(
    item: LedgerEntrySummaryDto,
    code: LedgerEntryCodeDto,
    assetId: string,
    event: PointerEvent,
  ): void {
    this.drag.onAssetPointerEnter(item, code, assetId, event);
  }

  isRowExpanded(id: string): boolean {
    return this.expansion.isRowExpanded(id);
  }

  areAllVisibleRowsExpanded(): boolean {
    return this.expansion.areAllVisibleRowsExpanded(this.ledgerService.entries());
  }

  toggleVisibleRows(): void {
    this.expansion.toggleVisibleRows(this.ledgerService.entries());
  }

  toggleRow(item: LedgerEntrySummaryDto): void {
    this.ledgerService.selectEntry(item.id);
    this.expansion.toggleRow(item);
  }

  loadDetail(id: string): void {
    this.expansion.loadDetail(id);
  }

  isCodeExpanded(entryId: string, codeId: string): boolean {
    return this.expansion.isCodeExpanded(entryId, codeId);
  }

  toggleCode(entryId: string, codeId: string): void {
    const entry = this.ledgerService.entries().find((e) => e.id === entryId);
    const code = entry?.codes.find((c) => c.id === codeId);
    if (code && code.groupRegisteredAssetCount <= 0) return;
    this.expansion.toggleCode(entryId, codeId, code?.groupRegisteredAssetCount ?? 0);
  }

  assetsFor(entryId: string, codeId: string): RegisteredAssetDto[] {
    return this.expansion.assetsFor(entryId, codeId);
  }

  handleKeyDown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }

    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'BUTTON' ||
        target.tagName === 'A' ||
        target.isContentEditable)
    ) {
      return;
    }

    if (
      (target instanceof Element &&
        target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) ||
      document.querySelector('[role="dialog"], [role="alertdialog"]')
    ) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.ledgerService.selectNext();
      this.scrollSelectedIntoView();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.ledgerService.selectPrevious();
      this.scrollSelectedIntoView();
    }
  }

  private scrollSelectedIntoView(): void {
    if (this.scrollTimer !== null) {
      clearTimeout(this.scrollTimer);
    }
    this.scrollTimer = setTimeout(() => {
      this.scrollTimer = null;
      const selectedEl = this.elRef.nativeElement.querySelector('tr[data-focused="true"]');
      if (selectedEl) {
        selectedEl.scrollIntoView({ block: 'nearest' });
      }
    });
  }
}
