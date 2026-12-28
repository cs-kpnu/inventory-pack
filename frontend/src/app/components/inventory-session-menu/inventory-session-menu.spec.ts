import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import {
  InventorySessionMenu,
  InventorySessionMenuSession,
} from './inventory-session-menu';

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
        (reopen)="onReopen($event)"
        [anchorElement]="anchor()"
        [canReopen]="canReopen()"
        [position]="position()"
        [session]="session()"
      />
    }
  `,
})
class TestHost {
  readonly open = signal(true);
  readonly session = signal<InventorySessionMenuSession>(openSession);
  readonly canReopen = signal(false);
  readonly position = signal<{ x: number; y: number } | null>({ x: 100, y: 120 });
  readonly anchor = signal<HTMLElement | null>(null);

  closedCount = 0;
  exportedSessions: InventorySessionMenuSession[] = [];
  completedSessions: InventorySessionMenuSession[] = [];
  reopenedSessions: InventorySessionMenuSession[] = [];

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

  onReopen(session: InventorySessionMenuSession): void {
    this.reopenedSessions.push(session);
  }
}

describe('InventorySessionMenu (BUG-26)', () => {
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
    canReopen?: boolean;
    position?: { x: number; y: number } | null;
    viewport?: { width: number; height: number };
  }) {
    if (options?.viewport) {
      setViewport(options.viewport.width, options.viewport.height);
    }

    TestBed.configureTestingModule({
      imports: [TestHost],
    });

    const fixture = TestBed.createComponent(TestHost);
    if (options?.session) {
      fixture.componentInstance.session.set(options.session);
    }
    if (options?.canReopen !== undefined) {
      fixture.componentInstance.canReopen.set(options.canReopen);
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

  it('removes Відкрити and shows Експорт звіту… + Завершити інвентаризацію for Open sessions', () => {
    const { el, host } = setup({ session: openSession, canReopen: true });
    const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));

    expect(items.length).toBe(2);
    expect(el.querySelector('[data-menu-open-session]')).toBeNull();
    expect(el.querySelector('[data-menu-reopen]')).toBeNull();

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

  it('shows Відкрити знову only for Completed sessions when canReopen is true and emits reopen', () => {
    const { fixture, el, host } = setup({ session: completedSession, canReopen: false });
    const menu = el.querySelector<HTMLElement>('[role="menu"]')!;

    // Non-admin: only 1 item (Експорт звіту…), no separator, no reopen
    expect(menu.querySelectorAll('[role="menuitem"]').length).toBe(1);
    expect(el.querySelector('[data-menu-open-session]')).toBeNull();
    expect(el.querySelector('[data-menu-export]')).not.toBeNull();
    expect(menu.querySelector('[role="separator"]')).toBeNull();
    expect(el.querySelector('[data-menu-reopen]')).toBeNull();
    expect(el.querySelector('[data-menu-complete]')).toBeNull();

    // Admin: 2 items (Експорт звіту… + divider + Відкрити знову)
    host.canReopen.set(true);
    fixture.detectChanges();
    expect(menu.querySelectorAll('[role="menuitem"]').length).toBe(2);
    expect(menu.querySelector('[role="separator"]')).not.toBeNull();

    const reopenBtn = el.querySelector<HTMLButtonElement>('[data-menu-reopen]')!;
    expect(reopenBtn.textContent).toContain('Відкрити знову');
    reopenBtn.click();
    expect(host.reopenedSessions).toEqual([completedSession]);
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
    expect(top).toBeLessThanOrEqual(600 - 96 - 8);
    expect(top).toBeGreaterThanOrEqual(8);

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
    expect(parseFloat(flippedMenu.style.top)).toBe(640 - 96 - 4);
  });

  it('supports keyboard navigation for both 2-item and 1-item menus and restores focus on Escape', () => {
    const { fixture, host, el } = setup({ open: false, session: openSession });
    document.body.appendChild(el);

    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      trigger.focus();

      host.anchor.set(trigger);
      host.position.set(null);
      host.open.set(true);
      fixture.detectChanges();

      const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
      const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      expect(items.length).toBe(2);
      expect(document.activeElement).toBe(items[0]);

      // ArrowDown cycles across 2 items and wraps
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(document.activeElement).toBe(items[1]);
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(document.activeElement).toBe(items[0]);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      expect(document.activeElement).toBe(items[1]);
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      expect(document.activeElement).toBe(items[0]);
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      expect(document.activeElement).toBe(items[1]);

      // 1-item completed non-admin menu keeps focus cleanly on ArrowDown/ArrowUp/Home/End
      host.session.set(completedSession);
      host.canReopen.set(false);
      fixture.detectChanges();
      const singleItems = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      expect(singleItems.length).toBe(1);
      expect(document.activeElement).toBe(singleItems[0]);

      for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
        menu.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        expect(document.activeElement).toBe(singleItems[0]);
      }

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

      trigger.click();
      fixture.detectChanges();
      expect(host.open()).toBe(true);

      outside.click();
      fixture.detectChanges();
      expect(host.open()).toBe(false);

      host.open.set(true);
      fixture.detectChanges();
      scrollable.dispatchEvent(new Event('scroll'));
      fixture.detectChanges();
      expect(host.open()).toBe(false);

      host.open.set(true);
      fixture.detectChanges();
      window.dispatchEvent(new Event('resize'));
      fixture.detectChanges();
      expect(host.open()).toBe(false);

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

  it('retains focusout internally, yields Escape to external dialogs, handles live Open->Completed switch, and falls back when anchor is detached', () => {
    const { fixture, host, el } = setup({ open: false, canReopen: true });
    document.body.appendChild(el);

    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      host.anchor.set(trigger);
      host.position.set(null);
      host.open.set(true);
      fixture.detectChanges();

      const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
      const exportBtn = el.querySelector<HTMLButtonElement>('[data-menu-export]')!;

      menu.dispatchEvent(new FocusEvent('focusout', { relatedTarget: exportBtn, bubbles: true }));
      menu.dispatchEvent(new FocusEvent('focusout', { relatedTarget: trigger, bubbles: true }));
      fixture.detectChanges();
      expect(host.open()).toBe(true);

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

      // Live Open -> Completed switch swaps Завершити інвентаризацію for Відкрити знову (when canReopen=true)
      expect(el.querySelector('[data-menu-complete]')).not.toBeNull();
      host.session.set(completedSession);
      fixture.detectChanges();
      expect(el.querySelector('[data-menu-complete]')).toBeNull();
      expect(el.querySelector('[data-menu-reopen]')).not.toBeNull();

      // Detached anchor falls back to pointer position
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
