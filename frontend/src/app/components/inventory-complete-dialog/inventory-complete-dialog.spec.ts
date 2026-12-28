import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventorySessionSummaryDto } from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import {
  InventoryCompleteDialog,
  InventoryCompleteDialogSession,
} from './inventory-complete-dialog';

const baseSession: InventorySessionSummaryDto = {
  id: 'session-1',
  title: 'Інвентаризація — Абросімова З.Б.',
  scopeMvo: 'Абросімова З.Б.',
  scopeSubaccount: '1014',
  scopeMvos: ['Абросімова З.Б.'],
  scopeSubaccounts: ['1014'],
  status: 'Open',
  createdByName: 'Пусьок О.М.',
  startedAt: '2026-12-26T13:20:00Z',
  completedAt: null,
  totalScans: 25,
  matchedScans: 23,
  outOfScopeScans: 2,
  registeredInScopeAssets: 39,
  expectedLedgerRows: 22,
};

@Component({
  imports: [InventoryCompleteDialog],
  template: `
    <button data-trigger type="button">Відкрити</button>
    <button data-custom-return type="button">Повернути фокус</button>
    @if (open()) {
      <app-inventory-complete-dialog
        (closed)="onClosed()"
        (completed)="onCompleted($event)"
        (viewUnscanned)="onViewUnscanned()"
        [returnFocusTo]="returnFocusTo()"
        [session]="session()"
        [showViewUnscanned]="showViewUnscanned()"
      />
    }
  `,
})
class TestHost {
  readonly open = signal(true);
  readonly session = signal<InventoryCompleteDialogSession>(baseSession);
  readonly returnFocusTo = signal<HTMLElement | null>(null);
  readonly showViewUnscanned = signal(true);
  closedCount = 0;
  viewUnscannedCount = 0;
  completedEvents: InventorySessionSummaryDto[] = [];

  onClosed(): void {
    this.closedCount += 1;
    this.open.set(false);
  }

  onViewUnscanned(): void {
    this.viewUnscannedCount += 1;
  }

  onCompleted(updated: InventorySessionSummaryDto): void {
    this.completedEvents.push(updated);
    this.open.set(false);
  }
}

describe('InventoryCompleteDialog', () => {
  function setup(options?: {
    session?: InventoryCompleteDialogSession;
    open?: boolean;
    completeImpl?: (id: string) => Observable<InventorySessionSummaryDto>;
  }) {
    const completedDto: InventorySessionSummaryDto = {
      ...baseSession,
      status: 'Completed',
      completedAt: '2026-12-26T14:00:00Z',
    };
    const completeSession = vi.fn(options?.completeImpl ?? (() => of(completedDto)));

    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [
        {
          provide: InventoryApiService,
          useValue: {
            completeSession,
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
      completeSession,
      completedDto,
      toast,
    };
  }

  it('renders heading, session title, scanning closure note, borderless unscanned warning, and viewUnscanned shortcut', () => {
    const { fixture, host, el } = setup();
    const dialog = el.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.getAttribute('aria-modal')).toBe('true');
    expect(dialog!.getAttribute('aria-labelledby')).toBe('inventory-complete-dialog-title');

    const heading = el.querySelector('#inventory-complete-dialog-title');
    expect(heading?.textContent?.trim()).toBe('Завершити інвентаризацію?');
    expect(el.textContent).toContain('Інвентаризація — Абросімова З.Б.');
    expect(el.textContent).toContain('сканування');

    const warning = el.querySelector<HTMLElement>('[data-complete-unscanned-warning]')!;
    expect(warning).not.toBeNull();
    expect(warning.classList.contains('border-l-2')).toBe(true);
    expect(warning.classList.contains('border')).toBe(false);
    expect(warning.textContent).toContain('Не відскановано 16 із 39 QR-міток');

    const summary = el.querySelector('[data-complete-summary]')?.textContent ?? '';
    expect(summary).toContain('Знайдено:');
    expect(summary).toContain('23/39');

    const viewBtn = el.querySelector<HTMLButtonElement>('[data-complete-view-unscanned-btn]')!;
    expect(viewBtn.textContent).toContain('Переглянути невідскановані');
    viewBtn.click();
    expect(host.viewUnscannedCount).toBe(1);

    const cancelBtn = el.querySelector<HTMLButtonElement>('[data-complete-cancel-btn]')!;
    const step1Btn = el.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!;
    expect(cancelBtn.className).toContain('h-9');
    expect(step1Btn.className).toContain('h-9');

    host.showViewUnscanned.set(false);
    fixture.detectChanges();
    expect(el.querySelector('[data-complete-view-unscanned-btn]')).toBeNull();
  });

  it('clamps missing count at 0 when matchedScans exceeds registeredInScopeAssets and hides warning', () => {
    const { el } = setup({
      session: {
        ...baseSession,
        matchedScans: 12,
        registeredInScopeAssets: 10,
      },
    });
    expect(el.querySelector('[data-complete-unscanned-warning]')).toBeNull();
    const summary = el.querySelector('[data-complete-summary]')?.textContent ?? '';
    expect(summary).toContain('12/10');
    expect(summary).toContain('Не знайдено:');
    expect(summary).toContain('0');
    expect(summary).not.toContain('-2');
  });

  it('handles 0 registered assets gracefully with expectedLedgerRows when > 0 and without it when 0/absent', () => {
    const { fixture, host, el } = setup({
      session: {
        ...baseSession,
        matchedScans: 0,
        registeredInScopeAssets: 0,
        expectedLedgerRows: 7,
      },
    });

    let summary = el.querySelector('[data-complete-summary]')?.textContent ?? '';
    expect(summary).toContain('Без зареєстрованих QR-міток');
    expect(summary).toContain('7');
    expect(summary).not.toContain('Знайдено:');

    host.session.set({
      ...baseSession,
      matchedScans: 0,
      registeredInScopeAssets: 0,
      expectedLedgerRows: 0,
    });
    fixture.detectChanges();

    summary = el.querySelector('[data-complete-summary]')?.textContent ?? '';
    expect(summary).toContain('Без зареєстрованих QR-міток');
    expect(summary).not.toContain('Позицій в обліку');

    host.session.set({
      id: 'session-no-expected',
      title: 'Без поля expectedLedgerRows',
      matchedScans: 0,
      registeredInScopeAssets: 0,
      expectedLedgerRows: undefined,
    });
    fixture.detectChanges();

    summary = el.querySelector('[data-complete-summary]')?.textContent ?? '';
    expect(summary).toContain('Без зареєстрованих QR-міток');
    expect(summary).not.toContain('Позицій в обліку');
  });

  it('uses 2-step confirmation, focuses confirm/back buttons, handles Escape step-back, and calls API only on step 2', async () => {
    const pending$ = new Subject<InventorySessionSummaryDto>();
    const { fixture, host, el, completeSession, completedDto } = setup({
      completeImpl: () => pending$.asObservable(),
    });
    document.body.appendChild(el);
    try {
      // Step 1: clicking Завершити reveals inline confirmation without calling API
      const step1Btn = el.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!;
      expect(el.querySelector('[data-complete-confirm-btn]')).toBeNull();
      step1Btn.click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(completeSession).not.toHaveBeenCalled();
      expect(el.querySelector('[data-complete-confirm-prompt]')?.textContent?.trim()).toBe(
        'Завершити сесію?',
      );
      const confirmBtn = el.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!;
      const backBtn = el.querySelector<HTMLButtonElement>('[data-complete-back-btn]')!;
      const closeBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Закрити"]')!;
      const backdrop = el.querySelector<HTMLElement>('[data-complete-dialog-backdrop]')!;
      expect(document.activeElement).toBe(confirmBtn);

      // Escape during step 2 returns to step 1 instead of closing dialog
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      await fixture.whenStable();
      expect(host.closedCount).toBe(0);
      expect(el.querySelector('[data-complete-confirm-btn]')).toBeNull();
      expect(document.activeElement).toBe(el.querySelector('[data-complete-step1-btn]'));

      // Enter step 2 again and click Back -> returns to step 1
      el.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!.click();
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('[data-complete-back-btn]')!.click();
      fixture.detectChanges();
      expect(el.querySelector('[data-complete-confirm-btn]')).toBeNull();

      // Enter step 2 and confirm -> calls API and blocks dismiss while submitting
      el.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!.click();
      fixture.detectChanges();
      const activeConfirmBtn = el.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!;
      const activeBackBtn = el.querySelector<HTMLButtonElement>('[data-complete-back-btn]')!;

      activeConfirmBtn.click();
      fixture.detectChanges();

      expect(completeSession).toHaveBeenCalledTimes(1);
      expect(completeSession).toHaveBeenCalledWith('session-1');
      expect(activeConfirmBtn.disabled).toBe(true);
      expect(activeBackBtn.disabled).toBe(true);
      expect(closeBtn.disabled).toBe(true);
      expect(activeConfirmBtn.textContent).toContain('Завершення…');
      expect(backBtn).not.toBeNull();

      // Backdrop click, Escape, back, and double-click are blocked while submitting
      backdrop.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      activeBackBtn.click();
      activeConfirmBtn.click();
      fixture.detectChanges();

      expect(host.closedCount).toBe(0);
      expect(completeSession).toHaveBeenCalledTimes(1);

      pending$.next(completedDto);
      pending$.complete();
      fixture.detectChanges();

      expect(host.completedEvents).toEqual([completedDto]);
      expect(host.open()).toBe(false);
    } finally {
      el.remove();
    }
  });

  it('shows error toast on failure, restores focus to confirm button, allows retry, and suppresses 401 errors', async () => {
    const { fixture, el, completeSession, completedDto, toast } = setup({
      completeImpl: () =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: 400,
              error: { error: 'Сесію вже завершено.' },
            }),
        ),
    });
    document.body.appendChild(el);
    try {
      el.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!.click();
      fixture.detectChanges();
      const confirmBtn = el.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!;
      confirmBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(el.querySelector('[role="alert"]')).toBeNull();
      expect(toast.toasts()[0]).toMatchObject({
        kind: 'error',
        title: 'Не вдалося завершити інвентаризацію',
        detail: 'Сесію вже завершено.',
      });
      expect(confirmBtn.disabled).toBe(false);
      expect(document.activeElement).toBe(confirmBtn);

      // 401 does not emit error toast
      toast.clearAll();
      completeSession.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 401, error: { error: 'Unauthorized' } })),
      );
      confirmBtn.click();
      fixture.detectChanges();
      expect(toast.toasts().length).toBe(0);

      // Retry succeeds
      completeSession.mockReturnValueOnce(of(completedDto));
      confirmBtn.click();
      fixture.detectChanges();
      expect(el.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      el.remove();
    }
  });

  it('maps 403, 404, 409, 500, offline (status 0), and HTML error responses safely to error toasts', () => {
    const { fixture, el, completeSession, toast } = setup();
    el.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!.click();
    fixture.detectChanges();
    const confirmBtn = el.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!;

    const cases: Array<{ err: HttpErrorResponse; expected: string }> = [
      {
        err: new HttpErrorResponse({ status: 409, error: { error: 'Конфлікт стану сесії.' } }),
        expected: 'Конфлікт стану сесії.',
      },
      {
        err: new HttpErrorResponse({ status: 403 }),
        expected: 'У вас немає прав для завершення цієї сесії.',
      },
      {
        err: new HttpErrorResponse({ status: 404 }),
        expected: 'Сесію інвентаризації не знайдено.',
      },
      {
        err: new HttpErrorResponse({ status: 0 }),
        expected: 'Сервер не відповідає або зникло підключення до інтернету.',
      },
      {
        err: new HttpErrorResponse({ status: 500, error: { detail: 'Internal stack trace' } }),
        expected: 'Не вдалося завершити інвентаризацію. Спробуйте ще раз.',
      },
      {
        err: new HttpErrorResponse({ status: 400, error: '<html><body>Bad Request</body></html>' }),
        expected: 'Не вдалося завершити інвентаризацію. Спробуйте ще раз.',
      },
    ];

    for (const testCase of cases) {
      toast.clearAll();
      completeSession.mockReturnValueOnce(throwError(() => testCase.err));
      confirmBtn.click();
      fixture.detectChanges();
      const latest = toast.toasts()[0];
      expect(latest.kind).toBe('error');
      expect(`${latest.title} ${latest.detail ?? ''}`).toContain(testCase.expected);
    }
  });

  it('restores focus to explicit returnFocusTo input on unmount when provided', async () => {
    const { fixture, host, el } = setup({ open: false });
    document.body.appendChild(el);

    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      const customReturn = el.querySelector<HTMLButtonElement>('[data-custom-return]')!;
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      host.returnFocusTo.set(customReturn);
      host.open.set(true);
      fixture.detectChanges();
      await fixture.whenStable();

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();

      expect(host.open()).toBe(false);
      expect(document.activeElement).toBe(customReturn);

      // viewUnscanned suppresses focus restoration to returnFocusTo on unmount
      trigger.focus();
      host.returnFocusTo.set(customReturn);
      host.open.set(true);
      fixture.detectChanges();
      await fixture.whenStable();

      el.querySelector<HTMLButtonElement>('[data-complete-view-unscanned-btn]')!.click();
      host.open.set(false);
      fixture.detectChanges();
      expect(document.activeElement).not.toBe(customReturn);
    } finally {
      el.remove();
    }
  });

  it('manages initial focus, Tab/Shift+Tab focus trap, Escape/backdrop close, and focus restoration', async () => {
    const { fixture, host, el } = setup({ open: false });
    document.body.appendChild(el);

    try {
      const trigger = el.querySelector<HTMLButtonElement>('[data-trigger]')!;
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      host.open.set(true);
      fixture.detectChanges();
      await fixture.whenStable();

      const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(document.activeElement).toBe(dialog);

      const closeBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Закрити"]')!;
      const step1Btn = dialog.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!;

      // Non-Escape keydown does not leak to document
      const docKeySpy = vi.fn();
      document.addEventListener('keydown', docKeySpy);
      try {
        dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        expect(docKeySpy).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', docKeySpy);
      }

      // Shift+Tab from dialog wraps to last button (step1Btn)
      dialog.focus();
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(step1Btn);

      // Tab from last button wraps to first (closeBtn)
      step1Btn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(closeBtn);

      // Escape dismisses and restores focus to trigger
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();

      expect(host.closedCount).toBe(1);
      expect(host.open()).toBe(false);
      expect(document.activeElement).toBe(trigger);

      // Backdrop click dismisses and restores focus
      host.open.set(true);
      fixture.detectChanges();
      await fixture.whenStable();

      const backdrop = el.querySelector<HTMLElement>('[data-complete-dialog-backdrop]')!;
      backdrop.click();
      fixture.detectChanges();

      expect(host.closedCount).toBe(2);
      expect(document.activeElement).toBe(trigger);
    } finally {
      el.remove();
    }
  });
});
