import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideChevronsDownUp,
  LucideChevronsUpDown,
  LucideCopy,
  LucideExternalLink,
  LucideLocateFixed,
} from '@lucide/angular';
import { ScanOutcome } from '../../models/inventory.model';

export type InventoryContextMenuTarget =
  | {
      readonly kind: 'ledgerEntry';
      readonly ledgerEntryId: string;
      readonly code: string | null;
      readonly expanded: boolean;
      readonly expandable: boolean;
    }
  | {
      readonly kind: 'codeGroup';
      readonly code: string;
    }
  | {
      readonly kind: 'asset';
      readonly code: string;
      readonly payload: string;
    }
  | {
      readonly kind: 'scanFeed';
      readonly ledgerEntryId: string | null;
      readonly outcome: ScanOutcome;
      readonly code: string;
      readonly payload: string;
    };

export interface InventoryContextMenuRequest {
  readonly x: number;
  readonly y: number;
  readonly target: InventoryContextMenuTarget;
}

export function resolveRowContextMenuPos(event: MouseEvent): { x: number; y: number } | null {
  if (typeof window !== 'undefined' && window.getSelection()?.toString().trim()) {
    return null;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.clientX === 0 && event.clientY === 0 && event.currentTarget instanceof HTMLElement) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(rect.left + Math.min(24, rect.width / 2)),
      y: Math.round(rect.bottom),
    };
  }
  return { x: event.clientX, y: event.clientY };
}

@Component({
  selector: 'app-inventory-detail-context-menu',
  imports: [
    RouterLink,
    LucideCopy,
    LucideExternalLink,
    LucideLocateFixed,
    LucideChevronsUpDown,
    LucideChevronsDownUp,
  ],
  host: { class: 'block' },
  template: `
    <div
      #menuEl
      (click)="$event.stopPropagation()"
      (contextmenu)="$event.preventDefault(); $event.stopPropagation()"
      (keydown)="onMenuKeydown($event)"
      aria-label="Контекстні дії рядка"
      class="w-60 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto rounded-md p-1.5 bg-white border border-[#E5E5E5] text-[#171717] shadow-xl animate-fade-in outline-none"
      data-detail-context-menu
      role="menu"
      tabindex="-1"
    >
      @if (reconciliationTarget(); as rec) {
        <button
          (click)="showInReconciliation.emit(rec)"
          class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm font-medium text-[#171717] hover:bg-[#F5F5F5] focus-visible:bg-[#F5F5F5] focus:outline-none cursor-pointer transition-colors"
          data-ctx-show-in-reconciliation
          role="menuitem"
          type="button"
        >
          <svg [size]="15" aria-hidden="true" class="text-[#059669] shrink-0" lucideLocateFixed></svg>
          <span>Показати у «Звірці»</span>
        </button>
        @if (hasSecondaryActions()) {
          <div class="my-1 border-t border-[#EFEFEF]" role="separator"></div>
        }
      }

      @if (codeToCopy(); as code) {
        <button
          (click)="copyCode.emit(code)"
          class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm text-[#171717] hover:bg-[#F5F5F5] focus-visible:bg-[#F5F5F5] focus:outline-none cursor-pointer transition-colors"
          data-ctx-copy-code
          role="menuitem"
          type="button"
        >
          <svg [size]="15" aria-hidden="true" class="text-[#737373] shrink-0" lucideCopy></svg>
          <span>Копіювати код</span>
        </button>
      }

      @if (payloadToCopy(); as payload) {
        <button
          (click)="copyPayload.emit(payload)"
          class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm text-[#171717] hover:bg-[#F5F5F5] focus-visible:bg-[#F5F5F5] focus:outline-none cursor-pointer transition-colors"
          data-ctx-copy-payload
          role="menuitem"
          type="button"
        >
          <svg [size]="15" aria-hidden="true" class="text-[#737373] shrink-0" lucideCopy></svg>
          <span>Копіювати QR-мітку</span>
        </button>
      }

      @if (catalogCode(); as code) {
        <a
          (click)="dismissed.emit(false)"
          [queryParams]="{ search: code }"
          class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm text-[#171717] hover:bg-[#F5F5F5] focus-visible:bg-[#F5F5F5] focus:outline-none cursor-pointer transition-colors"
          data-ctx-open-catalog
          role="menuitem"
          routerLink="/catalog"
        >
          <svg [size]="15" aria-hidden="true" class="text-[#737373] shrink-0" lucideExternalLink></svg>
          <span>Відкрити в каталозі</span>
        </a>
      }

      @if (expandTarget(); as exp) {
        @if (hasSecondaryActions()) {
          <div class="my-1 border-t border-[#EFEFEF]" role="separator"></div>
        }
        <button
          (click)="toggleExpand.emit(exp.ledgerEntryId)"
          class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm text-[#171717] hover:bg-[#F5F5F5] focus-visible:bg-[#F5F5F5] focus:outline-none cursor-pointer transition-colors"
          data-ctx-toggle-expand
          role="menuitem"
          type="button"
        >
          @if (exp.expanded) {
            <svg [size]="15" aria-hidden="true" class="text-[#737373] shrink-0" lucideChevronsDownUp></svg>
            <span>Згорнути мітки</span>
          } @else {
            <svg [size]="15" aria-hidden="true" class="text-[#737373] shrink-0" lucideChevronsUpDown></svg>
            <span>Розгорнути мітки</span>
          }
        </button>
      }
    </div>
  `,
})
export class InventoryDetailContextMenu {
  readonly target = input.required<InventoryContextMenuTarget>();

  readonly copyCode = output<string>();
  readonly copyPayload = output<string>();
  readonly toggleExpand = output<string>();
  readonly showInReconciliation = output<{ ledgerEntryId: string; code: string }>();
  readonly dismissed = output<boolean>();

  private readonly injector = inject(Injector);
  private readonly menuEl = viewChild<ElementRef<HTMLElement>>('menuEl');

  readonly reconciliationTarget = computed(() => {
    const t = this.target();
    return t.kind === 'scanFeed' && t.outcome === 'Matched' && t.ledgerEntryId
      ? { ledgerEntryId: t.ledgerEntryId, code: t.code }
      : null;
  });

  readonly codeToCopy = computed(() => {
    const t = this.target();
    return t.kind === 'asset' ? null : t.code?.trim() || null;
  });

  readonly payloadToCopy = computed(() => {
    const t = this.target();
    return t.kind === 'asset' || t.kind === 'scanFeed' ? t.payload.trim() || null : null;
  });

  readonly catalogCode = computed(() => this.target().code?.trim() || null);

  readonly expandTarget = computed(() => {
    const t = this.target();
    return t.kind === 'ledgerEntry' && t.expandable ? t : null;
  });

  readonly hasSecondaryActions = computed(
    () => Boolean(this.codeToCopy() || this.payloadToCopy() || this.catalogCode()),
  );

  constructor() {
    effect(() => {
      this.target();
      afterNextRender(
        () => {
          const menu = this.menuEl()?.nativeElement;
          if (!menu?.isConnected) return;
          const items = this.getEnabledMenuItems();
          (items[0] ?? menu).focus();
        },
        { injector: this.injector },
      );
    });
  }

  onMenuKeydown(event: KeyboardEvent): void {
    if (event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      this.dismissed.emit(true);
      return;
    }

    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const items = this.getEnabledMenuItems();
    if (items.length === 0) return;

    const activeIndex = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Home') {
      items[0].focus();
    } else if (event.key === 'End') {
      items[items.length - 1].focus();
    } else if (event.key === 'ArrowDown') {
      items[activeIndex < 0 ? 0 : (activeIndex + 1) % items.length].focus();
    } else {
      items[activeIndex <= 0 ? items.length - 1 : activeIndex - 1].focus();
    }
  }

  private getEnabledMenuItems(): HTMLElement[] {
    const menu = this.menuEl()?.nativeElement;
    if (!menu) return [];
    return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter(
      (el) => !(el as HTMLButtonElement).disabled,
    );
  }
}
