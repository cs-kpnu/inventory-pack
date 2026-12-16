import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SheetSwipeDismissDirective } from './sheet-swipe-dismiss.directive';

@Component({
  imports: [SheetSwipeDismissDirective],
  template: `
    <section
      (sheetDismiss)="dismissed.set(dismissed() + 1)"
      [sheetSwipeDisabled]="disabled()"
      appSheetSwipeDismiss
    >
      <div data-sheet-drag-handle>Handle</div>
      <button type="button">Close</button>
    </section>
  `,
})
class HostComponent {
  readonly dismissed = signal(0);
  readonly disabled = signal(false);
}

describe('SheetSwipeDismissDirective', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: originalMatchMedia,
    });
  });

  function dispatchTouch(target: EventTarget, type: string, clientY: number): void {
    const event = new Event(type, { bubbles: true, cancelable: true }) as unknown as {
      touches: Array<{ clientY: number }>;
    };
    event.touches = type === 'touchend' || type === 'touchcancel' ? [] : [{ clientY }];
    target.dispatchEvent(event as unknown as Event);
  }

  it('dismisses the sheet when dragged down past the threshold', () => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();

    const handle = (fixture.nativeElement as HTMLElement).querySelector('[data-sheet-drag-handle]')!;
    const section = (fixture.nativeElement as HTMLElement).querySelector('section')!;

    dispatchTouch(handle, 'touchstart', 100);
    dispatchTouch(handle, 'touchmove', 220);
    expect(section.style.transform).toBe('translateY(120px)');

    dispatchTouch(handle, 'touchend', 220);
    vi.advanceTimersByTime(160);

    expect(fixture.componentInstance.dismissed()).toBe(1);
  });

  it('snaps back without dismissing on a short slow drag', () => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();

    const handle = (fixture.nativeElement as HTMLElement).querySelector('[data-sheet-drag-handle]')!;
    const section = (fixture.nativeElement as HTMLElement).querySelector('section')!;

    dispatchTouch(handle, 'touchstart', 100);
    vi.advanceTimersByTime(400);
    dispatchTouch(handle, 'touchmove', 130);
    dispatchTouch(handle, 'touchend', 130);
    vi.advanceTimersByTime(200);

    expect(section.style.transform).toBe('translateY(0)');
    expect(fixture.componentInstance.dismissed()).toBe(0);

    // Inline transform/transition clear after snap-back transition completes
    vi.advanceTimersByTime(30);
    expect(section.style.transform).toBe('');
    expect(section.style.transition).toBe('');
  });

  it('keeps style.animation suppressed after snap-back to prevent replaying entrance animation', () => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();

    const handle = (fixture.nativeElement as HTMLElement).querySelector('[data-sheet-drag-handle]')!;
    const section = (fixture.nativeElement as HTMLElement).querySelector('section')!;
    section.classList.add('animate-sheet-up');

    dispatchTouch(handle, 'touchstart', 100);
    vi.advanceTimersByTime(400);
    dispatchTouch(handle, 'touchmove', 130);
    expect(section.style.animation).toBe('none');

    dispatchTouch(handle, 'touchend', 130);
    vi.advanceTimersByTime(230);

    expect(section.style.transform).toBe('');
    expect(section.style.transition).toBe('');
    expect(section.style.animation).toBe('none');
  });

  it('ignores drags when disabled or started on a button', () => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();

    const btn = (fixture.nativeElement as HTMLElement).querySelector('button')!;
    dispatchTouch(btn, 'touchstart', 100);
    dispatchTouch(btn, 'touchmove', 240);
    dispatchTouch(btn, 'touchend', 240);
    vi.advanceTimersByTime(200);
    expect(fixture.componentInstance.dismissed()).toBe(0);

    fixture.componentInstance.disabled.set(true);
    fixture.detectChanges();

    const handle = (fixture.nativeElement as HTMLElement).querySelector('[data-sheet-drag-handle]')!;
    dispatchTouch(handle, 'touchstart', 100);
    dispatchTouch(handle, 'touchmove', 240);
    dispatchTouch(handle, 'touchend', 240);
    vi.advanceTimersByTime(200);
    expect(fixture.componentInstance.dismissed()).toBe(0);
  });
});
