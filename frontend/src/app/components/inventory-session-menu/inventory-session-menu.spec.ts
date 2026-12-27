import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';
import {
  InventorySessionMenu,
  InventorySessionMenuSession,
} from './inventory-session-menu';

@Component({ template: '' })
class DummySessionRoute {}

const openSession: InventorySessionMenuSession = {
  id: 'session-open',
  title: 'Інвентаризація — Абросімова З.Б.',
  status: 'Open',
};

const completedSession: InventorySessionMenuSession = {
  id: 'session-done',
  title: 'Бібліотечний фонд',
  status: 'Completed',
};

@Component({
  imports: [InventorySessionMenu],
  template: `
    <div data-outside>
      <button data-trigger type="button">Тригер</button>
    </div>
    <div data-scrollable style="overflow: auto; height: 100px;">scroll container</div>
    @if (open()) {
      <app-inventory-session-menu
        (closed)="onClosed()"
        (completeSession)="onComplete($event)"
        (exportReport)="onExport($event)"
        [anchorElement]="anchor()"
        [position]="position()"
        [session]="session()"
      />
    }
  `,
})
class TestHost {
  readonly open = signal(true);
  readonly session = signal<InventorySessionMenuSession>(openSession);
  readonly position = signal<{ x: number; y: number } | null>({ x: 100, y: 120 });
  readonly anchor = signal<HTMLElement | null>(null);

  closedCount = 0;
  exportedSessions: InventorySessionMenuSession[] = [];
  completedSessions: InventorySessionMenuSession[] = [];

  onClosed(): void {
    this.closedCount += 1;
    this.open.set(false);
  }

  onExport(session: InventorySessionMenuSession): void {
    this.exportedSessions.push(session);
  }

  onComplete(session: InventorySessionMenuSession): void {
    this.completedSessions.push(session);
  }
}

describe('InventorySessionMenu', () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;

  function setViewport(width: number, height: number): void {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: width,
    });
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      writable: true,
      value: height,
    });
  }

  afterEach(() => {
    setViewport(originalWidth, originalHeight);
    vi.restoreAllMocks();
  });

  function setup(options?: {
    open?: boolean;
    session?: InventorySessionMenuSession;
    position?: { x: number; y: number } | null;
    viewport?: { width: number; height: number };
  }) {
    if (options?.viewport) {
      setViewport(options.viewport.width, options.viewport.height);
    }

    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [provideRouter([{ path: 'inventory/:id', component: DummySessionRoute }])],
    });

    const fixture = TestBed.createComponent(TestHost);
    if (options?.session) {
      fixture.componentInstance.session.set(options.session);
    }
    if (options?.position !== undefined) {
      fixture.componentInstance.position.set(options.position);
    }
    if (options?.open !== undefined) {
      fixture.componentInstance.open.set(options.open);
    }
    fixture.detectChanges();

    return {
      fixture,
      host: fixture.componentInstance,
      el: fixture.nativeElement as HTMLElement,
    };
  }

  it('renders Відкрити link, Експорт звіту…, and divider + Завершити інвентаризацію for Open sessions', () => {
    const { el, host } = setup({ session: openSession });
    const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu).not.toBeNull();

    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items.length).toBe(3);

    const openLink = el.querySelector<HTMLAnchorElement>('[data-menu-open-session]')!;
    expect(openLink.tagName).toBe('A');
    expect(openLink.getAttribute('href')).toBe('/inventory/session-open');
    expect(openLink.textContent).toContain('Відкрити');

    const exportBtn = el.querySelector<HTMLButtonElement>('[data-menu-export]')!;
    expect(exportBtn.textContent).toContain('Експорт звіту…');

    expect(menu.querySelector('[role="separator"]')).not.toBeNull();
    const completeBtn = el.querySelector<HTMLButtonElement>('[data-menu-complete]')!;
    expect(completeBtn.textContent).toContain('Завершити інвентаризацію');

    exportBtn.click();
    completeBtn.click();
    expect(host.exportedSessions).toEqual([openSession]);
    expect(host.completedSessions).toEqual([openSession]);
  });

  it('omits divider and Завершити інвентаризацію for Completed sessions', () => {
    const { el } = setup({ session: completedSession });
    const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));

    expect(items.length).toBe(2);
    expect(el.querySelector('[data-menu-open-session]')?.getAttribute('href')).toBe(
      '/inventory/session-done',
    );
    expect(el.querySelector('[data-menu-export]')).not.toBeNull();
    expect(menu.querySelector('[role="separator"]')).toBeNull();
    expect(el.querySelector('[data-menu-complete]')).toBeNull();
  });

  it('clamps pointer coordinates inside viewport boundaries', () => {
    const { fixture, host, el } = setup({
      viewport: { width: 1000, height: 600 },
      position: { x: 960, y: 580 },
    });

    const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
    const left = parseFloat(menu.style.left);
    const top = parseFloat(menu.style.top);
    expect(left).toBeLessThanOrEqual(1000 - 240 - 8);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(top).toBeLessThanOrEqual(600 - 140 - 8);
    expect(top).toBeGreaterThanOrEqual(8);

    // Negative coords clamp to margin (8)
    host.position.set({ x: -20, y: -15 });
    fixture.detectChanges();
    expect(parseFloat(menu.style.left)).toBe(8);
    expect(parseFloat(menu.style.top)).toBe(8);
  });

  it('positions relative to anchorElement and flips above button near bottom viewport edge', () => {
    const { fixture, host, el } = setup({
      open: false,
      viewport: { width: 1200, height: 700 },
    });
    const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;

    // Trigger near top-right: menu opens below and right-aligned
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 1120,
      top: 100,
      right: 1148,
      bottom: 128,
      width: 28,
      height: 28,
      x: 1120,
      y: 100,
      toJSON: () => ({}),
    });

    host.position.set(null);
    host.anchor.set(trigger);
    host.open.set(true);
    fixture.detectChanges();

    const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
    expect(parseFloat(menu.style.left)).toBe(1148 - 240);
    expect(parseFloat(menu.style.top)).toBe(132);

    // Trigger near bottom edge: menu flips above button
    host.open.set(false);
    fixture.detectChanges();

    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 1120,
      top: 640,
      right: 1148,
      bottom: 668,
      width: 28,
      height: 28,
      x: 1120,
      y: 640,
      toJSON: () => ({}),
    });
    host.open.set(true);
    fixture.detectChanges();

    const flippedMenu = el.querySelector<HTMLElement>('[role="menu"]')!;
    expect(parseFloat(flippedMenu.style.top)).toBe(640 - 140 - 4);
  });

  it('focuses first menuitem, navigates with ArrowDown/ArrowUp/Home/End, and restores focus on Escape', () => {
    const { fixture, host, el } = setup({ open: false });
    document.body.appendChild(el);

    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      host.anchor.set(trigger);
      host.position.set(null);
      host.open.set(true);
      fixture.detectChanges();

      const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
      const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      expect(document.activeElement).toBe(items[0]);

      // ArrowDown cycles through all 3 items and wraps
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(document.activeElement).toBe(items[1]);
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(document.activeElement).toBe(items[2]);
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(document.activeElement).toBe(items[0]);

      // ArrowUp wraps to last, Home jumps to first, End jumps to last
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      expect(document.activeElement).toBe(items[2]);
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      expect(document.activeElement).toBe(items[0]);
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      expect(document.activeElement).toBe(items[2]);

      // Escape closes menu, calls stopImmediatePropagation, and restores focus to trigger
      const escEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      const stopSpy = vi.spyOn(escEvent, 'stopImmediatePropagation');
      document.dispatchEvent(escEvent);
      fixture.detectChanges();

      expect(stopSpy).toHaveBeenCalledTimes(1);
      expect(host.closedCount).toBe(1);
      expect(host.open()).toBe(false);
      expect(document.activeElement).toBe(trigger);
    } finally {
      el.remove();
    }
  });

  it('closes on outside click, ancestor scroll, window resize, and focusout, while ignoring clicks inside menu or anchor', () => {
    const { fixture, host, el } = setup({ open: false });
    document.body.appendChild(el);

    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      const outside = el.querySelector<HTMLElement>('[data-outside]')!;
      const scrollable = el.querySelector<HTMLElement>('[data-scrollable]')!;

      host.anchor.set(trigger);
      host.position.set(null);
      host.open.set(true);
      fixture.detectChanges();

      // Clicking anchor does NOT auto-close via document click (lets trigger toggle)
      trigger.click();
      fixture.detectChanges();
      expect(host.open()).toBe(true);

      // Clicking outside closes
      outside.click();
      fixture.detectChanges();
      expect(host.open()).toBe(false);

      // Reopen and scroll container -> closes
      host.open.set(true);
      fixture.detectChanges();
      scrollable.dispatchEvent(new Event('scroll'));
      fixture.detectChanges();
      expect(host.open()).toBe(false);

      // Reopen and resize window -> closes
      host.open.set(true);
      fixture.detectChanges();
      window.dispatchEvent(new Event('resize'));
      fixture.detectChanges();
      expect(host.open()).toBe(false);

      // Reopen and focusout to outside -> closes
      host.open.set(true);
      fixture.detectChanges();
      const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
      menu.dispatchEvent(
        new FocusEvent('focusout', { relatedTarget: outside, bubbles: true }),
      );
      fixture.detectChanges();
      expect(host.open()).toBe(false);
    } finally {
      el.remove();
    }
  });

  it('emits closed once on Escape in pointer mode and on Tab while restoring focus to return target', () => {
    const { fixture, host, el } = setup({ open: false });
    document.body.appendChild(el);

    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      // 1) Pointer mode (anchor = null): Escape must restore focus and emit closed exactly once (F1)
      host.anchor.set(null);
      host.position.set({ x: 140, y: 160 });
      host.open.set(true);
      fixture.detectChanges();

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();

      expect(host.closedCount).toBe(1);
      expect(host.open()).toBe(false);
      expect(document.activeElement).toBe(trigger);

      // 2) Tab restores focus near trigger without preventDefault and emits closed exactly once (R4 + F1)
      host.anchor.set(trigger);
      host.position.set(null);
      host.open.set(true);
      fixture.detectChanges();

      const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
      const tabEvent = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      menu.dispatchEvent(tabEvent);
      fixture.detectChanges();

      expect(tabEvent.defaultPrevented).toBe(false);
      expect(host.closedCount).toBe(2);
      expect(host.open()).toBe(false);
      expect(document.activeElement).toBe(trigger);
    } finally {
      el.remove();
    }
  });

  it('supports Відкрити click/auxclick/Space activation, internal focusout retention, Escape dialog yield, live status updates, and detached anchor fallback', async () => {
    const { fixture, host, el } = setup({ open: false });
    const router = TestBed.inject(Router);
    document.body.appendChild(el);

    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      host.anchor.set(trigger);
      host.position.set(null);
      host.open.set(true);
      fixture.detectChanges();

      const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
      const openLink = el.querySelector<HTMLAnchorElement>('[data-menu-open-session]')!;
      const exportBtn = el.querySelector<HTMLButtonElement>('[data-menu-export]')!;

      // focusout staying inside menu or moving to anchorElement keeps menu open
      menu.dispatchEvent(new FocusEvent('focusout', { relatedTarget: exportBtn, bubbles: true }));
      menu.dispatchEvent(new FocusEvent('focusout', { relatedTarget: trigger, bubbles: true }));
      fixture.detectChanges();
      expect(host.open()).toBe(true);

      // External [role="dialog"] blocks Escape from closing menu
      const extDialog = document.createElement('div');
      extDialog.setAttribute('role', 'dialog');
      document.body.appendChild(extDialog);
      try {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
        fixture.detectChanges();
        expect(host.open()).toBe(true);
      } finally {
        extDialog.remove();
      }

      // Live Open -> Completed update on same instance removes divider & complete action
      expect(el.querySelector('[data-menu-complete]')).not.toBeNull();
      host.session.set(completedSession);
      fixture.detectChanges();
      expect(el.querySelector('[role="separator"]')).toBeNull();
      expect(el.querySelector('[data-menu-complete]')).toBeNull();

      // Space key on Відкрити link prevents default and activates click (navigating and closing menu)
      const clickSpy = vi.spyOn(openLink, 'click');
      const spaceEvent = new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
      });
      openLink.dispatchEvent(spaceEvent);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(spaceEvent.defaultPrevented).toBe(true);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(host.open()).toBe(false);
      expect(router.url).toBe('/inventory/session-done');

      // Middle-click (auxclick) on Відкрити also closes menu
      host.open.set(true);
      fixture.detectChanges();
      const reopenedLink = el.querySelector<HTMLAnchorElement>('[data-menu-open-session]')!;
      reopenedLink.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }));
      fixture.detectChanges();
      expect(host.open()).toBe(false);

      // Detached anchorElement falls back to pointer position instead of (0,0,0,0) rect
      const detachedAnchor = document.createElement('button');
      host.anchor.set(detachedAnchor);
      host.position.set({ x: 180, y: 210 });
      host.open.set(true);
      fixture.detectChanges();
      const positionedMenu = el.querySelector<HTMLElement>('[role="menu"]')!;
      expect(parseFloat(positionedMenu.style.left)).toBe(180);
      expect(parseFloat(positionedMenu.style.top)).toBe(210);
    } finally {
      el.remove();
    }
  });
});
