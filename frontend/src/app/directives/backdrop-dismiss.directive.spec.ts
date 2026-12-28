import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BackdropDismissDirective } from './backdrop-dismiss.directive';

@Component({
  imports: [BackdropDismissDirective],
  template: `
    <div (backdropDismiss)="dismissCount = dismissCount + 1" appBackdropDismiss data-backdrop>
      <section (click)="$event.stopPropagation()" data-dialog>
        <input data-input type="text" />
      </section>
    </div>
  `,
})
class TestHost {
  dismissCount = 0;
}

describe('BackdropDismissDirective', () => {
  function setup() {
    TestBed.configureTestingModule({ imports: [TestHost] });
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return {
      host: fixture.componentInstance,
      backdrop: el.querySelector<HTMLElement>('[data-backdrop]')!,
      dialog: el.querySelector<HTMLElement>('[data-dialog]')!,
      input: el.querySelector<HTMLElement>('[data-input]')!,
    };
  }

  it('emits on synthetic click directly on backdrop without prior mousedown', () => {
    const { host, backdrop } = setup();

    backdrop.click();
    expect(host.dismissCount).toBe(1);
  });

  it('ignores click on backdrop when mousedown started inside dialog, then allows next direct backdrop click', () => {
    const { host, backdrop, input } = setup();

    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    backdrop.click();
    expect(host.dismissCount).toBe(0);

    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    backdrop.click();
    expect(host.dismissCount).toBe(1);
  });

  it('ignores click on backdrop when pointerdown started inside dialog', () => {
    const { host, backdrop, dialog } = setup();

    dialog.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    backdrop.click();
    expect(host.dismissCount).toBe(0);
  });

  it('does not emit when mousedown starts on backdrop and click lands inside dialog', () => {
    const { host, backdrop, dialog } = setup();

    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(host.dismissCount).toBe(0);
  });

  it('resets ignore flag when click inside child calls stopPropagation so next backdrop click dismisses', () => {
    const { host, backdrop, input } = setup();

    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    input.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    backdrop.click();
    expect(host.dismissCount).toBe(1);
  });

  it('resets ignore flag on pointercancel and window blur', () => {
    const { host, backdrop, dialog } = setup();

    dialog.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    dialog.dispatchEvent(new Event('pointercancel', { bubbles: true }));
    backdrop.click();
    expect(host.dismissCount).toBe(1);

    dialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    window.dispatchEvent(new Event('blur'));
    backdrop.click();
    expect(host.dismissCount).toBe(2);
  });

  it('ignores non-primary mouse buttons (button !== 0)', () => {
    const { host, backdrop, input } = setup();

    input.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true }));
    backdrop.click();
    expect(host.dismissCount).toBe(1);
  });

  it('resets ignore flag immediately in capture even if stopPropagation runs on backdrop click itself', () => {
    const { host, backdrop, input } = setup();

    const stopOnce = (event: MouseEvent) => {
      event.stopPropagation();
    };
    backdrop.addEventListener('click', stopOnce, { once: true });

    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    backdrop.click();
    expect(host.dismissCount).toBe(0);

    backdrop.click();
    expect(host.dismissCount).toBe(1);
  });

  it('suppresses the captured backdrop click even after a microtask checkpoint before bubble phase', async () => {
    const { host, backdrop, input } = setup();

    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const syntheticClick = new MouseEvent('click', { bubbles: true });
    Object.defineProperty(syntheticClick, 'target', { value: backdrop });
    Object.defineProperty(syntheticClick, 'currentTarget', { value: backdrop });

    // Simulate Blink invoking capture listener, flushing microtasks, then invoking bubble listener
    let capturedDirectiveClick = false;
    const probe = () => {
      capturedDirectiveClick = true;
    };
    backdrop.addEventListener('click', probe, { once: true, capture: true });
    backdrop.dispatchEvent(syntheticClick);
    expect(capturedDirectiveClick).toBe(true);
    expect(host.dismissCount).toBe(0);

    await Promise.resolve();
    // Re-invoking bubble handler with the exact same MouseEvent after microtasks must still be suppressed
    const dir = backdrop.dispatchEvent(syntheticClick);
    expect(dir).toBe(true);
    expect(host.dismissCount).toBe(0);

    // A fresh click event dismisses normally
    backdrop.click();
    expect(host.dismissCount).toBe(1);
  });
});
