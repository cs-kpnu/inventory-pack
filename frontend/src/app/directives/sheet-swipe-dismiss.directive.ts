import { DestroyRef, Directive, ElementRef, inject, input, output } from '@angular/core';

const MOBILE_MAX_WIDTH_QUERY = '(max-width: 767px)';
const DISMISS_DISTANCE_PX = 88;
const FLICK_DISTANCE_PX = 36;
const FLICK_VELOCITY_PX_PER_MS = 0.45;
const DRAG_ACTIVATION_PX = 6;
const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, label';

@Directive({
  selector: '[appSheetSwipeDismiss]',
  standalone: true,
})
export class SheetSwipeDismissDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  readonly sheetSwipeDisabled = input(false);
  readonly sheetDismiss = output<void>();

  private tracking = false;
  private dragging = false;
  private startY = 0;
  private startTime = 0;
  private lastDeltaY = 0;
  private dismissTimerId: ReturnType<typeof setTimeout> | null = null;
  private snapBackTimerId: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const el = this.host.nativeElement;

    const onTouchStart = (event: TouchEvent) => this.handleTouchStart(event);
    const onTouchMove = (event: TouchEvent) => this.handleTouchMove(event);
    const onTouchEnd = () => this.handleTouchEnd();

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    this.destroyRef.onDestroy(() => {
      this.clearTimers();
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    });
  }

  private handleTouchStart(event: TouchEvent): void {
    if (
      this.dismissTimerId !== null ||
      this.sheetSwipeDisabled() ||
      event.touches.length !== 1 ||
      !this.isMobileViewport()
    ) {
      return;
    }

    const target = event.target as HTMLElement | null;
    if (!target || target.closest(INTERACTIVE_SELECTOR)) {
      return;
    }

    const inHandle = Boolean(target.closest('[data-sheet-drag-handle]'));
    if (!inHandle && !this.isScrollAtTop(target)) {
      return;
    }

    if (this.snapBackTimerId !== null) {
      clearTimeout(this.snapBackTimerId);
      this.snapBackTimerId = null;
    }

    this.tracking = true;
    this.dragging = false;
    this.startY = event.touches[0].clientY;
    this.startTime = Date.now();
    this.lastDeltaY = 0;
  }

  private handleTouchMove(event: TouchEvent): void {
    if (!this.tracking || event.touches.length !== 1) {
      return;
    }

    if (this.sheetSwipeDisabled()) {
      this.tracking = false;
      if (this.dragging) {
        this.dragging = false;
        this.lastDeltaY = 0;
        this.resetInlineStyles();
      }
      return;
    }

    const dy = event.touches[0].clientY - this.startY;
    if (!this.dragging) {
      if (dy < -DRAG_ACTIVATION_PX) {
        // User is scrolling up inside the sheet
        this.tracking = false;
        return;
      }
      if (dy < DRAG_ACTIVATION_PX) {
        return;
      }
      this.dragging = true;
      const el = this.host.nativeElement;
      el.style.animation = 'none';
      el.style.transition = 'none';
    }

    if (event.cancelable) {
      event.preventDefault();
    }

    const clamped = Math.max(0, dy);
    this.lastDeltaY = clamped;
    this.host.nativeElement.style.transform = `translateY(${clamped}px)`;
  }

  private handleTouchEnd(): void {
    if (!this.tracking) {
      return;
    }

    const wasDragging = this.dragging;
    const dy = this.lastDeltaY;
    const elapsed = Math.max(1, Date.now() - this.startTime);
    const velocity = dy / elapsed;

    this.tracking = false;
    this.dragging = false;
    this.lastDeltaY = 0;

    if (!wasDragging) {
      return;
    }

    const el = this.host.nativeElement;
    const shouldDismiss =
      !this.sheetSwipeDisabled() &&
      (dy >= DISMISS_DISTANCE_PX ||
        (dy >= FLICK_DISTANCE_PX && velocity >= FLICK_VELOCITY_PX_PER_MS));

    if (shouldDismiss) {
      el.style.transition = 'transform 160ms ease-out';
      el.style.transform = 'translateY(100%)';
      this.dismissTimerId = setTimeout(() => {
        this.dismissTimerId = null;
        this.sheetDismiss.emit();
      }, 150);
    } else {
      el.style.transition = 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1)';
      el.style.transform = 'translateY(0)';
      this.snapBackTimerId = setTimeout(() => {
        this.snapBackTimerId = null;
        this.resetInlineStyles();
      }, 210);
    }
  }

  private resetInlineStyles(): void {
    const el = this.host.nativeElement;
    el.style.transform = '';
    el.style.transition = '';
    // Keep animation: 'none' so CSS entrance animations (e.g. .animate-sheet-up)
    // do not replay after snapping back from a partial drag.
  }

  private clearTimers(): void {
    if (this.dismissTimerId !== null) {
      clearTimeout(this.dismissTimerId);
      this.dismissTimerId = null;
    }
    if (this.snapBackTimerId !== null) {
      clearTimeout(this.snapBackTimerId);
      this.snapBackTimerId = null;
    }
  }

  private isScrollAtTop(target: HTMLElement): boolean {
    const hostEl = this.host.nativeElement;
    let node: HTMLElement | null = target;
    while (node && node !== hostEl) {
      if (node.scrollHeight > node.clientHeight && node.scrollTop > 0) {
        return false;
      }
      node = node.parentElement;
    }
    return hostEl.scrollTop <= 0;
  }

  private isMobileViewport(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true;
    }
    return window.matchMedia(MOBILE_MAX_WIDTH_QUERY).matches;
  }
}
