import { DestroyRef, Directive, ElementRef, inject, output } from '@angular/core';

@Directive({
  selector: '[appBackdropDismiss]',
  standalone: true,
  host: {
    '(pointerdown)': 'onPointerDown($event)',
    '(mousedown)': 'onPointerDown($event)',
    '(pointercancel)': 'resetIgnore()',
    '(click)': 'onClick($event)',
    '(window:blur)': 'resetIgnore()',
  },
})
export class BackdropDismissDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  readonly backdropDismiss = output<void>();

  private ignoreNextClick = false;
  private readonly suppressedClicks = new WeakSet<Event>();

  constructor() {
    const el = this.host.nativeElement;
    const onClickCapture = (event: MouseEvent): void => {
      if (!this.ignoreNextClick) {
        return;
      }
      this.ignoreNextClick = false;
      if (event.target === el) {
        this.suppressedClicks.add(event);
      }
    };

    el.addEventListener('click', onClickCapture, { capture: true });
    this.destroyRef.onDestroy(() => {
      el.removeEventListener('click', onClickCapture, { capture: true });
    });
  }

  onPointerDown(event: Event): void {
    if (event instanceof MouseEvent && event.button !== 0) {
      return;
    }
    this.ignoreNextClick = event.target !== event.currentTarget;
  }

  resetIgnore(): void {
    this.ignoreNextClick = false;
  }

  onClick(event: MouseEvent): void {
    if (this.suppressedClicks.has(event)) {
      return;
    }

    if (event.target === event.currentTarget) {
      this.backdropDismiss.emit();
    }
  }
}
