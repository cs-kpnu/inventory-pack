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
import { LucideArrowUpRight, LucideCircleCheck, LucideDownload } from '@lucide/angular';
import { InventorySessionStatus } from '../../models/inventory.model';

export interface InventorySessionMenuSession {
  readonly id: string;
  readonly title: string;
  readonly status: InventorySessionStatus;
}

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 4;
const FALLBACK_WIDTH = 240;
const FALLBACK_HEIGHT_OPEN = 140;
const FALLBACK_HEIGHT_COMPLETED = 92;

@Component({
  selector: 'app-inventory-session-menu',
  imports: [RouterLink, LucideArrowUpRight, LucideDownload, LucideCircleCheck],
  host: {
    class: 'block',
    '(document:click)': 'onDocumentClick($event)',
    '(document:keydown.escape)': 'onEscapeKey($event)',
    '(window:resize)': 'onWindowResize()',
  },
  template: `
    <div
      #menuEl
      (click)="$event.stopPropagation()"
      (focusout)="onMenuFocusOut($event)"
      (keydown)="onMenuKeydown($event)"
      [attr.aria-label]="'Дії з сесією: ' + session().title"
      [style.left.px]="clampedPosition().left"
      [style.top.px]="clampedPosition().top"
      class="fixed z-40 w-60 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto rounded-md border border-[#E5E5E5] bg-white p-1 text-[#171717] shadow-xl animate-fade-in outline-none"
      data-inventory-session-menu
      role="menu"
      tabindex="-1"
    >
      <a
        (auxclick)="onOpenLinkClick()"
        (click)="onOpenLinkClick()"
        (keydown.space)="onLinkSpaceKey($event)"
        [routerLink]="['/inventory', session().id]"
        class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm text-[#171717] hover:bg-[#F5F5F5] focus-visible:bg-[#F5F5F5] focus:outline-none whitespace-nowrap cursor-pointer transition-colors"
        data-menu-open-session
        role="menuitem"
      >
        <svg [size]="15" class="text-[#737373] shrink-0" lucideArrowUpRight></svg>
        <span>Відкрити</span>
      </a>

      <button
        (click)="onExportClick()"
        class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm text-[#171717] hover:bg-[#F5F5F5] focus-visible:bg-[#F5F5F5] focus:outline-none whitespace-nowrap cursor-pointer transition-colors"
        data-menu-export
        role="menuitem"
        type="button"
      >
        <svg [size]="15" class="text-[#737373] shrink-0" lucideDownload></svg>
        <span>Експорт звіту…</span>
      </button>

      @if (session().status === 'Open') {
        <div class="my-1 border-t border-[#EFEFEF]" role="separator"></div>
        <button
          (click)="onCompleteClick()"
          class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-left text-sm text-[#171717] hover:bg-[#F5F5F5] focus-visible:bg-[#F5F5F5] focus:outline-none whitespace-nowrap cursor-pointer transition-colors"
          data-menu-complete
          role="menuitem"
          type="button"
        >
          <svg [size]="15" class="text-[#059669] shrink-0" lucideCircleCheck></svg>
          <span>Завершити інвентаризацію</span>
        </button>
      }
    </div>
  `,
})
export class InventorySessionMenu {
  readonly session = input.required<InventorySessionMenuSession>();
  readonly position = input<{ x: number; y: number } | null>(null);
  readonly anchorElement = input<HTMLElement | null>(null);
  readonly returnFocusTo = input<HTMLElement | null>(null);

  readonly exportReport = output<InventorySessionMenuSession>();
  readonly completeSession = output<InventorySessionMenuSession>();
  readonly closed = output<void>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly menuEl = viewChild<ElementRef<HTMLElement>>('menuEl');
  private readonly measuredSize = signal<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  private readonly capturedFocusTarget: HTMLElement | null =
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

  private lastFocusKey: string | null = null;
  private suppressFocusOutClose = false;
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
    const fallbackH =
      this.session().status === 'Open' ? FALLBACK_HEIGHT_OPEN : FALLBACK_HEIGHT_COMPLETED;
    const height = measured.height > 0 ? measured.height : fallbackH;

    const anchor = this.anchorElement();
    const pos = this.position();

    let rawLeft = VIEWPORT_MARGIN;
    let rawTop = VIEWPORT_MARGIN;

    if (anchor && anchor.isConnected) {
      const rect = anchor.getBoundingClientRect();
      rawLeft = rect.right - width;
      const belowTop = rect.bottom + ANCHOR_GAP;
      const aboveTop = rect.top - height - ANCHOR_GAP;
      if (belowTop + height <= viewportH - VIEWPORT_MARGIN) {
        rawTop = belowTop;
      } else if (aboveTop >= VIEWPORT_MARGIN) {
        rawTop = aboveTop;
      } else {
        rawTop = belowTop;
      }
    } else if (pos) {
      rawLeft = pos.x;
      rawTop = pos.y;
    }

    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportW - width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, viewportH - height - VIEWPORT_MARGIN);

    return {
      left: Math.round(Math.max(VIEWPORT_MARGIN, Math.min(rawLeft, maxLeft))),
      top: Math.round(Math.max(VIEWPORT_MARGIN, Math.min(rawTop, maxTop))),
    };
  });

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('scroll', this.onWindowScroll, true);
      this.destroyRef.onDestroy(() => {
        window.removeEventListener('scroll', this.onWindowScroll, true);
      });
    }

    afterRenderEffect(() => {
      const currentSession = this.session();
      const pos = this.position();
      const anchor = this.anchorElement();
      const menu = this.menuEl()?.nativeElement;
      if (!menu || !menu.isConnected) {
        return;
      }

      const rect = menu.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextWidth = Math.ceil(rect.width);
        const nextHeight = Math.ceil(rect.height);
        const prev = untracked(() => this.measuredSize());
        if (prev.width !== nextWidth || prev.height !== nextHeight) {
          this.measuredSize.set({ width: nextWidth, height: nextHeight });
        }
      }

      const focusKey = `${currentSession.id}|${currentSession.status}|${pos ? `${pos.x},${pos.y}` : ''}|${anchor ? 'anchor' : ''}`;
      if (focusKey !== this.lastFocusKey) {
        this.lastFocusKey = focusKey;
        const items = this.getEnabledMenuItems();
        (items[0] ?? menu).focus();
      }
    });
  }

  onOpenLinkClick(): void {
    this.closed.emit();
  }

  onLinkSpaceKey(event: Event): void {
    event.preventDefault();
    if (event.currentTarget instanceof HTMLElement) {
      event.currentTarget.click();
    }
  }

  onExportClick(): void {
    this.exportReport.emit(this.session());
  }

  onCompleteClick(): void {
    this.completeSession.emit(this.session());
  }

  onMenuKeydown(event: KeyboardEvent): void {
    if (event.key === 'Tab') {
      this.focusReturnTarget();
      this.closed.emit();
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
    if (items.length === 0) {
      return;
    }

    const activeIndex = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Home') {
      items[0].focus();
      return;
    }
    if (event.key === 'End') {
      items[items.length - 1].focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      const nextIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % items.length;
      items[nextIndex].focus();
    } else {
      const prevIndex = activeIndex <= 0 ? items.length - 1 : activeIndex - 1;
      items[prevIndex].focus();
    }
  }

  onMenuFocusOut(event: FocusEvent): void {
    if (this.suppressFocusOutClose) {
      return;
    }
    const menu = this.menuEl()?.nativeElement;
    if (!menu) {
      return;
    }
    if (
      event.relatedTarget instanceof Node &&
      !menu.contains(event.relatedTarget) &&
      !(this.anchorElement()?.contains(event.relatedTarget) ?? false)
    ) {
      this.closed.emit();
    }
  }

  onDocumentClick(event: MouseEvent): void {
    const targetNode = event.target instanceof Node ? event.target : null;
    if (!targetNode) {
      return;
    }
    const menu = this.menuEl()?.nativeElement;
    if (menu?.contains(targetNode)) {
      return;
    }
    if (this.anchorElement()?.contains(targetNode)) {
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

  onWindowResize(): void {
    this.closed.emit();
  }

  private focusReturnTarget(): void {
    const returnTarget = this.resolveReturnFocus();
    if (!returnTarget || !returnTarget.isConnected) {
      return;
    }
    this.suppressFocusOutClose = true;
    try {
      returnTarget.focus();
    } finally {
      this.suppressFocusOutClose = false;
    }
  }

  private resolveReturnFocus(): HTMLElement | null {
    return this.returnFocusTo() ?? this.anchorElement() ?? this.capturedFocusTarget;
  }

  private getEnabledMenuItems(): HTMLElement[] {
    const menu = this.menuEl()?.nativeElement;
    if (!menu) {
      return [];
    }
    return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter((el) => {
      if (el instanceof HTMLButtonElement && el.disabled) {
        return false;
      }
      return el.getAttribute('aria-disabled') !== 'true';
    });
  }
}
