import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideCopy,
  LucideExternalLink,
  LucideLocateFixed,
  LucideRotateCcw,
} from '@lucide/angular';
import { ScanOutcome } from '../../models/inventory.model';
import { getEnabledMenuItems, handleMenuNavKeydown } from '../../utils/menu-nav.util';

export type InventoryContextMenuTarget =
  | {
      readonly kind: 'ledgerEntry';
      readonly code: string;
    }
  | {
      readonly kind: 'codeGroup';
      readonly code: string;
    }
  | {
      readonly kind: 'asset';
      readonly code: string;
      readonly payload: string;
      readonly scanId?: string | null;
      readonly canCancelScan?: boolean;
    }
  | {
      readonly kind: 'scanFeed';
      readonly ledgerEntryId: string | null;
      readonly outcome: ScanOutcome;
      readonly code: string;
      readonly payload: string;
      readonly scanId?: string | null;
      readonly canCancelScan?: boolean;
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

const VIEWPORT_MARGIN = 8;
const FALLBACK_WIDTH = 240;
const FALLBACK_HEIGHT = 180;

@Component({
  selector: 'app-inventory-detail-context-menu',
  imports: [
    RouterLink,
    LucideCopy,
    LucideExternalLink,
    LucideLocateFixed,
    LucideRotateCcw,
  ],
  host: {
    class: 'block print:hidden',
    '(document:click)': 'onOutsidePointer($event)',
    '(document:contextmenu)': 'onOutsidePointer($event)',
    '(document:keydown.escape)': 'onEscapeKey($event)',
    '(window:resize)': 'closed.emit()',
  },
  template: `
    <div
      #menuEl
      (click)="$event.stopPropagation()"
      (contextmenu)="$event.preventDefault(); $event.stopPropagation()"
      (focusout)="onMenuFocusOut($event)"
      (keydown)="onMenuKeydown($event)"
      [style.left.px]="clampedPosition().left"
      [style.top.px]="clampedPosition().top"
      aria-label="Контекстні дії рядка"
      class="fixed z-40 w-60 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto rounded-md p-1.5 bg-white border border-[#E5E5E5] text-[#171717] shadow-xl animate-fade-in outline-none"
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
          (click)="onCopyCode(code)"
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
          (click)="onCopyPayload(payload)"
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
          (auxclick)="onCatalogAuxClick($event)"
          (click)="closed.emit()"
          (keydown.space)="onLinkSpaceKey($event)"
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

      @if (cancellableScanId(); as scanId) {
        @if (hasReconciliationOrSecondaryActions()) {
          <div class="my-1 border-t border-[#EFEFEF]" role="separator"></div>
        }
        @if (confirmingCancel()) {
          <button
            #confirmCancelBtn
            (click)="onConfirmCancelScan(scanId)"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] focus-visible:bg-[#FEE2E2] focus:outline-none cursor-pointer transition-colors"
            data-ctx-cancel-scan-confirm
            role="menuitem"
            type="button"
          >
            <svg [size]="15" aria-hidden="true" class="text-[#DC2626] shrink-0" lucideRotateCcw></svg>
            <span>Підтвердити скасування</span>
          </button>
        } @else {
          <button
            (click)="onRequestCancelScan()"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm text-[#DC2626] hover:bg-[#FEF2F2] focus-visible:bg-[#FEF2F2] focus:outline-none cursor-pointer transition-colors"
            data-ctx-cancel-scan
            role="menuitem"
            type="button"
          >
            <svg [size]="15" aria-hidden="true" class="text-[#DC2626] shrink-0" lucideRotateCcw></svg>
            <span>Скасувати скан</span>
          </button>
        }
      }
    </div>
  `,
})
export class InventoryDetailContextMenu {
  readonly target = input.required<InventoryContextMenuTarget>();
  readonly position = input<{ x: number; y: number }>({ x: VIEWPORT_MARGIN, y: VIEWPORT_MARGIN });
  readonly returnFocusTo = input<HTMLElement | null>(null);

  readonly copyCode = output<string>();
  readonly copyPayload = output<string>();
  readonly showInReconciliation = output<{ ledgerEntryId: string; code: string }>();
  readonly cancelScan = output<string>();
  readonly closed = output<void>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly menuEl = viewChild<ElementRef<HTMLElement>>('menuEl');
  private readonly confirmCancelBtn = viewChild<ElementRef<HTMLButtonElement>>('confirmCancelBtn');
  private readonly measuredSize = signal<{ width: number; height: number }>({ width: 0, height: 0 });
  readonly confirmingCancel = signal(false);
  private readonly capturedFocusTarget: HTMLElement | null =
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

  private lastFocusKey: string | null = null;
  private suppressFocusOutClose = false;
  private pendingConfirmFocus = false;

  private readonly onWindowScroll = (event: Event): void => {
    const menu = this.menuEl()?.nativeElement;
    if (menu && event.target instanceof Node && menu.contains(event.target)) {
      return;
    }
    this.closed.emit();
  };

  readonly clampedPosition = computed(() => {
    const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const measured = this.measuredSize();
    const width = measured.width > 0 ? measured.width : FALLBACK_WIDTH;
    const height = measured.height > 0 ? measured.height : FALLBACK_HEIGHT;
    const pos = this.position();
    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportW - width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, viewportH - height - VIEWPORT_MARGIN);
    return {
      left: Math.round(Math.max(VIEWPORT_MARGIN, Math.min(pos.x, maxLeft))),
      top: Math.round(Math.max(VIEWPORT_MARGIN, Math.min(pos.y, maxTop))),
    };
  });

  readonly reconciliationTarget = computed(() => {
    const t = this.target();
    return t.kind === 'scanFeed' && t.outcome === 'Matched' && t.ledgerEntryId
      ? { ledgerEntryId: t.ledgerEntryId, code: t.code.trim() }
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

  readonly cancellableScanId = computed(() => {
    const t = this.target();
    if ((t.kind === 'asset' || t.kind === 'scanFeed') && t.canCancelScan && t.scanId) {
      return t.scanId;
    }
    return null;
  });

  readonly hasSecondaryActions = computed(
    () => Boolean(this.codeToCopy() || this.payloadToCopy() || this.catalogCode()),
  );

  readonly hasReconciliationOrSecondaryActions = computed(
    () => Boolean(this.reconciliationTarget() || this.hasSecondaryActions()),
  );

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('scroll', this.onWindowScroll, true);
      this.destroyRef.onDestroy(() => {
        window.removeEventListener('scroll', this.onWindowScroll, true);
      });
    }

    afterRenderEffect(() => {
      const t = this.target();
      const pos = this.position();
      const isConfirming = this.confirmingCancel();
      const confirmBtn = this.confirmCancelBtn()?.nativeElement;
      const menu = this.menuEl()?.nativeElement;
      if (!menu?.isConnected) return;

      const rect = menu.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.ceil(rect.width);
        const nextH = Math.ceil(rect.height);
        const prev = untracked(() => this.measuredSize());
        if (prev.width !== nextW || prev.height !== nextH) {
          this.measuredSize.set({ width: nextW, height: nextH });
        }
      }

      const scanIdPart = t.kind === 'asset' || t.kind === 'scanFeed' ? (t.scanId ?? '') : '';
      const focusKey = `${t.kind}|${t.code ?? ''}|${scanIdPart}|${pos.x},${pos.y}`;
      if (focusKey !== this.lastFocusKey) {
        this.lastFocusKey = focusKey;
        this.pendingConfirmFocus = false;
        if (isConfirming) {
          this.confirmingCancel.set(false);
        }
        const items = getEnabledMenuItems(menu);
        (items[0] ?? menu).focus();
      } else if (this.pendingConfirmFocus && isConfirming && confirmBtn?.isConnected) {
        this.pendingConfirmFocus = false;
        confirmBtn.focus();
      }
    });
  }

  onRequestCancelScan(): void {
    this.suppressFocusOutClose = true;
    this.pendingConfirmFocus = true;
    this.confirmingCancel.set(true);
    this.menuEl()?.nativeElement.focus();
    this.suppressFocusOutClose = false;
  }

  onConfirmCancelScan(scanId: string): void {
    this.confirmingCancel.set(false);
    this.pendingConfirmFocus = false;
    this.focusReturnTarget();
    this.cancelScan.emit(scanId);
    this.closed.emit();
  }

  onCopyCode(code: string): void {
    this.focusReturnTarget();
    this.copyCode.emit(code);
  }

  onCopyPayload(payload: string): void {
    this.focusReturnTarget();
    this.copyPayload.emit(payload);
  }

  onCatalogAuxClick(event: MouseEvent): void {
    if (event.button === 1) {
      this.closed.emit();
    }
  }

  onLinkSpaceKey(event: Event): void {
    event.preventDefault();
    if (event.currentTarget instanceof HTMLElement) {
      event.currentTarget.click();
    }
  }

  onMenuKeydown(event: KeyboardEvent): void {
    if (event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      this.focusReturnTarget();
      this.closed.emit();
      return;
    }
    handleMenuNavKeydown(event, this.menuEl()?.nativeElement);
  }

  onMenuFocusOut(event: FocusEvent): void {
    if (this.suppressFocusOutClose) return;
    const menu = this.menuEl()?.nativeElement;
    if (menu && event.relatedTarget instanceof Node && !menu.contains(event.relatedTarget)) {
      this.closed.emit();
    }
  }

  onOutsidePointer(event: MouseEvent): void {
    const targetNode = event.target instanceof Node ? event.target : null;
    if (!targetNode || this.menuEl()?.nativeElement.contains(targetNode)) {
      return;
    }
    this.closed.emit();
  }

  onEscapeKey(event: Event): void {
    if (
      typeof document !== 'undefined' &&
      document.querySelector('[role="dialog"], [role="alertdialog"]') !== null
    ) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    this.focusReturnTarget();
    this.closed.emit();
  }

  private focusReturnTarget(): void {
    const target = this.returnFocusTo() ?? this.capturedFocusTarget;
    if (!target?.isConnected) return;
    this.suppressFocusOutClose = true;
    try {
      target.focus();
    } finally {
      this.suppressFocusOutClose = false;
    }
  }
}
