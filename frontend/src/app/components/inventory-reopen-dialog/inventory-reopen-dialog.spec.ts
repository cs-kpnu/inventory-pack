import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventorySessionSummaryDto } from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import {
  InventoryReopenDialog,
  InventoryReopenDialogSession,
} from './inventory-reopen-dialog';

const baseSession: InventorySessionSummaryDto = {
  id: 'session-1',
  title: 'Інвентаризація — Абросімова З.Б.',
  scopeMvo: 'Абросімова З.Б.',
  scopeSubaccount: '1014',
  scopeMvos: ['Абросімова З.Б.'],
  scopeSubaccounts: ['1014'],
  status: 'Completed',
  createdByName: 'Пусьок О.М.',
  startedAt: '2026-12-26T10:00:00Z',
  completedAt: '2026-12-26T14:00:00Z',
  totalScans: 25,
  matchedScans: 23,
  outOfScopeScans: 2,
  registeredInScopeAssets: 39,
  expectedLedgerRows: 22,
};

@Component({
  imports: [InventoryReopenDialog],
  template: `
    <button data-trigger type="button">Відкрити</button>
    <button data-custom-return type="button">Повернути фокус</button>
    @if (open()) {
      <app-inventory-reopen-dialog
        (closed)="onClosed()"
        (reopened)="onReopened($event)"
        [returnFocusTo]="returnFocusTo()"
        [session]="session()"
      />
    }
  `,
})
class TestHost {
  readonly open = signal(true);
  readonly session = signal<InventoryReopenDialogSession>(baseSession);
  readonly returnFocusTo = signal<HTMLElement | null>(null);
  closedCount = 0;
  reopenedEvents: InventorySessionSummaryDto[] = [];

  onClosed(): void {
    this.closedCount += 1;
    this.open.set(false);
  }

  onReopened(updated: InventorySessionSummaryDto): void {
    this.reopenedEvents.push(updated);
    this.open.set(false);
  }
}

describe('InventoryReopenDialog', () => {
  function mockMobileViewport(isMobile: boolean): void {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: isMobile && query.includes('max-width'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }

  function setup(options?: {
    session?: InventoryReopenDialogSession;
    open?: boolean;
    reopenImpl?: (id: string) => Observable<InventorySessionSummaryDto>;
  }) {
    const reopenedDto: InventorySessionSummaryDto = {
      ...baseSession,
      status: 'Open',
      completedAt: null,
    };
    const reopenSession = vi.fn(options?.reopenImpl ?? (() => of(reopenedDto)));

    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [
        {
          provide: InventoryApiService,
          useValue: {
            reopenSession,
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(TestHost);
    const toast = TestBed.inject(ToastService);
    if (options?.session) {
      fixture.componentInstance.session.set(options.session);
    }
    if (options?.open !== undefined) {
      fixture.componentInstance.open.set(options.open);
    }
    fixture.detectChanges();

    return {
      fixture,
      host: fixture.componentInstance,
      el: fixture.nativeElement as HTMLElement,
      reopenSession,
      reopenedDto,
      toast,
    };
  }

  it('renders adaptive D3 dialog with heading, session title, context line, explanation, and drag handle without nested borders', () => {
    const { fixture, host, el } = setup();

    const dialog = el.querySelector<HTMLElement>('[data-reopen-dialog]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('inventory-reopen-dialog-title');

    expect(el.querySelector('#inventory-reopen-dialog-title')?.textContent?.trim()).toBe(
      'Відкрити сесію знову',
    );
    expect(el.textContent).toContain('Інвентаризація — Абросімова З.Б.');
    expect(el.textContent).toContain('Триває');
    expect(el.textContent).toContain('Сканування та ручна відмітка знову стануть доступними');

    const summary = el.querySelector('[data-reopen-summary]')!;
    expect(summary).not.toBeNull();
    expect(summary.textContent).toContain('23/39 міток');
    expect(summary.textContent).toContain('Завершено');

    expect(el.querySelector('[data-sheet-drag-handle]')).not.toBeNull();
    expect(el.querySelector('[data-reopen-cancel-btn]')?.textContent?.trim()).toBe('Скасувати');
    expect(el.querySelector('[data-reopen-confirm-btn]')?.textContent?.trim()).toBe(
      'Відкрити знову',
    );
    expect(el.querySelector('[data-reopen-close-btn]')).not.toBeNull();

    // No nested bordered card inside the body
    const body = dialog.querySelector('div.px-5.py-4')!;
    expect(body.querySelector('[class*="border"]')).toBeNull();

    // Minimal session hides context line cleanly
    host.session.set({ id: 'session-min', title: 'Мінімальна сесія' });
    fixture.detectChanges();
    expect(el.querySelector('[data-reopen-summary]')).toBeNull();
    expect(el.textContent).toContain('Мінімальна сесія');

    // Progress-only session renders progress without leading dot
    host.session.set({
      id: 'session-prog',
      title: 'Прогрес',
      matchedScans: 5,
      registeredInScopeAssets: 10,
      completedAt: null,
    });
    fixture.detectChanges();
    expect(el.querySelector('[data-reopen-summary]')?.textContent?.trim()).toBe('5/10 міток');
  });

  it('confirms reopen in one step, emits reopened without resetting submitting, and blocks all dismiss actions while in flight', () => {
    vi.useFakeTimers();
    mockMobileViewport(true);
    const pending$ = new Subject<InventorySessionSummaryDto>();
    const { fixture, host, el, reopenSession, reopenedDto } = setup({
      reopenImpl: () => pending$.asObservable(),
    });
    try {
      const confirmBtn = el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!;
      const cancelBtn = el.querySelector<HTMLButtonElement>('[data-reopen-cancel-btn]')!;
      const closeBtn = el.querySelector<HTMLButtonElement>('[data-reopen-close-btn]')!;
      const backdrop = el.querySelector<HTMLElement>('[data-reopen-dialog-backdrop]')!;
      const dialog = el.querySelector<HTMLElement>('[data-reopen-dialog]')!;
      const handle = dialog.querySelector<HTMLElement>('[data-sheet-drag-handle]')!;

      confirmBtn.click();
      fixture.detectChanges();

      expect(reopenSession).toHaveBeenCalledTimes(1);
      expect(reopenSession).toHaveBeenCalledWith('session-1');
      expect(confirmBtn.disabled).toBe(true);
      expect(cancelBtn.disabled).toBe(true);
      expect(closeBtn.disabled).toBe(true);
      expect(confirmBtn.textContent).toContain('Відкриття…');

      // Double-click, cancel, close, Escape, backdrop, and swipe are blocked while submitting
      confirmBtn.click();
      cancelBtn.click();
      closeBtn.click();
      backdrop.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      handle.dispatchEvent(
        new TouchEvent('touchstart', { touches: [{ clientY: 100 } as Touch], bubbles: true }),
      );
      handle.dispatchEvent(
        new TouchEvent('touchmove', {
          touches: [{ clientY: 260 } as Touch],
          bubbles: true,
          cancelable: true,
        }),
      );
      handle.dispatchEvent(new TouchEvent('touchend', { bubbles: true }));
      vi.advanceTimersByTime(250);
      fixture.detectChanges();

      expect(reopenSession).toHaveBeenCalledTimes(1);
      expect(host.closedCount).toBe(0);
      expect(host.open()).toBe(true);

      // Keep host open briefly on emission to verify submitting stays true until parent unmounts
      let submittingDuringEmit = false;
      const origOnReopened = host.onReopened.bind(host);
      host.onReopened = (dto) => {
        submittingDuringEmit = confirmBtn.disabled;
        origOnReopened(dto);
      };

      pending$.next(reopenedDto);
      pending$.complete();
      fixture.detectChanges();

      expect(submittingDuringEmit).toBe(true);
      expect(host.reopenedEvents).toEqual([reopenedDto]);
      expect(host.open()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('dismisses via cancel, close button, Escape, backdrop, and mobile swipe without calling API', () => {
    vi.useFakeTimers();
    mockMobileViewport(true);
    const { fixture, host, el, reopenSession } = setup();
    try {
      // Cancel button
      el.querySelector<HTMLButtonElement>('[data-reopen-cancel-btn]')!.click();
      fixture.detectChanges();
      expect(host.closedCount).toBe(1);

      // Close (×) button
      host.open.set(true);
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('[data-reopen-close-btn]')!.click();
      fixture.detectChanges();
      expect(host.closedCount).toBe(2);

      // Escape key
      host.open.set(true);
      fixture.detectChanges();
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(host.closedCount).toBe(3);

      // Backdrop click
      host.open.set(true);
      fixture.detectChanges();
      el.querySelector<HTMLElement>('[data-reopen-dialog-backdrop]')!.click();
      fixture.detectChanges();
      expect(host.closedCount).toBe(4);

      // Mobile swipe dismiss on drag handle
      host.open.set(true);
      fixture.detectChanges();
      const handle = el.querySelector<HTMLElement>('[data-sheet-drag-handle]')!;
      handle.dispatchEvent(
        new TouchEvent('touchstart', { touches: [{ clientY: 100 } as Touch], bubbles: true }),
      );
      handle.dispatchEvent(
        new TouchEvent('touchmove', {
          touches: [{ clientY: 260 } as Touch],
          bubbles: true,
          cancelable: true,
        }),
      );
      handle.dispatchEvent(new TouchEvent('touchend', { bubbles: true }));
      vi.advanceTimersByTime(200);
      fixture.detectChanges();
      expect(host.closedCount).toBe(5);

      expect(reopenSession).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows error toast on failure, restores confirm button focus, allows retry, and suppresses 401 errors', async () => {
    const { fixture, el, reopenSession, reopenedDto, toast } = setup({
      reopenImpl: () =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: 400,
              error: { error: 'Сесію вже відкрито.' },
            }),
        ),
    });
    document.body.appendChild(el);
    try {
      const confirmBtn = el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!;
      confirmBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(toast.toasts()[0]).toMatchObject({
        kind: 'error',
        title: 'Не вдалося відкрити сесію знову',
        detail: 'Сесію вже відкрито.',
      });
      expect(confirmBtn.disabled).toBe(false);
      expect(document.activeElement).toBe(confirmBtn);

      // 500 uses clean fallback title without server stack detail
      toast.clearAll();
      reopenSession.mockReturnValueOnce(
        throwError(
          () => new HttpErrorResponse({ status: 500, error: { detail: 'Internal error' } }),
        ),
      );
      confirmBtn.click();
      fixture.detectChanges();
      expect(toast.toasts()[0]).toMatchObject({
        kind: 'error',
        title: 'Не вдалося відкрити сесію знову.',
      });

      // 403 maps via extractApiErrorMessage
      toast.clearAll();
      reopenSession.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 403 })),
      );
      confirmBtn.click();
      fixture.detectChanges();
      expect(toast.toasts()[0]).toMatchObject({
        kind: 'error',
        title: 'Не вдалося відкрити сесію знову',
        detail: 'У вас немає прав для виконання цієї дії.',
      });

      // 401 does not emit error toast
      toast.clearAll();
      reopenSession.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 401, error: { error: 'Unauthorized' } })),
      );
      confirmBtn.click();
      fixture.detectChanges();
      expect(toast.toasts().length).toBe(0);

      // Retry succeeds
      reopenSession.mockReturnValueOnce(of(reopenedDto));
      confirmBtn.click();
      fixture.detectChanges();
      expect(el.querySelector('[data-reopen-dialog]')).toBeNull();
    } finally {
      el.remove();
    }
  });

  it('unsubscribes in-flight reopen request when dialog is destroyed', () => {
    const pending$ = new Subject<InventorySessionSummaryDto>();
    const { fixture, host, el, toast } = setup({
      reopenImpl: () => pending$.asObservable(),
    });

    el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
    fixture.detectChanges();
    expect(pending$.observed).toBe(true);

    host.open.set(false);
    fixture.detectChanges();
    expect(pending$.observed).toBe(false);

    pending$.next({ ...baseSession, status: 'Open', completedAt: null });
    pending$.complete();
    expect(host.reopenedEvents).toEqual([]);
    expect(toast.toasts().length).toBe(0);
  });

  it('manages initial focus, Tab/Shift+Tab focus trap, stops non-Escape keys, and restores focus to returnFocusTo', async () => {
    const { fixture, host, el } = setup({ open: false });
    document.body.appendChild(el);
    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      const customReturn = el.querySelector<HTMLButtonElement>('[data-custom-return]')!;
      trigger.focus();

      host.returnFocusTo.set(customReturn);
      host.open.set(true);
      fixture.detectChanges();
      await fixture.whenStable();

      const dialog = el.querySelector<HTMLElement>('[data-reopen-dialog]')!;
      expect(document.activeElement).toBe(dialog);

      const closeBtn = dialog.querySelector<HTMLButtonElement>('[data-reopen-close-btn]')!;
      const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!;

      // Non-Escape keydown does not leak to document
      const docKeySpy = vi.fn();
      document.addEventListener('keydown', docKeySpy);
      try {
        dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        expect(docKeySpy).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', docKeySpy);
      }

      // Shift+Tab from dialog wraps to last button (confirmBtn)
      dialog.focus();
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(document.activeElement).toBe(confirmBtn);

      // Tab from last button wraps to first button (closeBtn)
      confirmBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(closeBtn);

      // Shift+Tab from first button wraps to last button (confirmBtn)
      closeBtn.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(document.activeElement).toBe(confirmBtn);

      // Escape dismisses and restores focus to explicit returnFocusTo
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(host.closedCount).toBe(1);
      expect(document.activeElement).toBe(customReturn);

      // Falls back to previously active trigger when returnFocusTo is null
      host.returnFocusTo.set(null);
      trigger.focus();
      host.open.set(true);
      fixture.detectChanges();
      await fixture.whenStable();
      el.querySelector<HTMLButtonElement>('[data-reopen-cancel-btn]')!.click();
      fixture.detectChanges();
      expect(document.activeElement).toBe(trigger);
    } finally {
      el.remove();
    }
  });

  it('does not override parent focus on destroy when reopened succeeds', async () => {
    const { fixture, host, el } = setup({ open: false });
    document.body.appendChild(el);
    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      const customReturn = el.querySelector<HTMLButtonElement>('[data-custom-return]')!;
      trigger.focus();
      host.returnFocusTo.set(customReturn);
      host.open.set(true);
      fixture.detectChanges();
      await fixture.whenStable();

      el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
      fixture.detectChanges();

      expect(host.reopenedEvents.length).toBe(1);
      expect(document.activeElement).not.toBe(customReturn);
    } finally {
      el.remove();
    }
  });
});
