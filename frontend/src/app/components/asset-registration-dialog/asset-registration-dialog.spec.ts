import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import {
  LedgerEntrySummaryDto,
  RegisterAssetsRequest,
  RegisteredAssetDto,
} from '../../models/ledger-entry.model';
import { AssetRegistrationService } from '../../services/asset-registration.service';
import { ToastService } from '../../services/toast.service';
import { AssetRegistrationDialog } from './asset-registration-dialog';

function makeEntry(overrides: Partial<LedgerEntrySummaryDto> = {}): LedgerEntrySummaryDto {
  return {
    id: 'entry-1',
    sourceRowNumber: 1,
    name: 'Ноутбук Lenovo ThinkPad',
    quantity: 3,
    unit: 'шт',
    mvo: 'Косінов С.В.',
    subaccount: '1014',
    codes: [
      {
        id: 'code-1',
        code: '10140001',
        groupRegisteredAssetCount: 0,
        mvoRegisteredAssetCount: 0,
        unassignedAssetCount: 0,
        sourceRowCount: 1,
      },
    ],
    ...overrides,
  };
}

function makeAsset(id: string): RegisteredAssetDto {
  return {
    id,
    payload: `UA1:${id.padEnd(32, '0')}`,
    allocatedAt: '2026-12-18T12:00:00Z',
    registeredForMvo: 'Косінов С.В.',
    printConfirmedAt: null,
  };
}

@Component({
  imports: [AssetRegistrationDialog],
  template: `
    <button #trigger type="button">Open</button>
    @if (open()) {
      <app-asset-registration-dialog
        (dismiss)="onDismiss()"
        (registered)="onRegistered($event)"
        [entries]="entries()"
        [selectedCodeIdsByEntry]="selection()"
        [unlistedCodeCount]="unlisted()"
      />
    }
  `,
})
class TestHost {
  readonly open = signal(true);
  readonly entries = signal<LedgerEntrySummaryDto[]>([makeEntry()]);
  readonly selection = signal<Map<string, Set<string>>>(
    new Map([['entry-1', new Set(['code-1'])]]),
  );
  readonly unlisted = signal(0);
  dismissCount = 0;
  registeredEvents: Array<{
    requests: RegisterAssetsRequest[];
    results: RegisteredAssetDto[][];
    completed?: boolean;
  }> = [];
  clearSelectionOnRegister = false;
  closeOnRegister = false;

  onDismiss(): void {
    this.dismissCount++;
    this.open.set(false);
  }

  onRegistered(event: {
    requests: RegisterAssetsRequest[];
    results: RegisteredAssetDto[][];
    completed?: boolean;
  }): void {
    this.registeredEvents.push(event);
    if (this.clearSelectionOnRegister) {
      this.selection.set(new Map());
    }
    if (this.closeOnRegister) {
      this.open.set(false);
    }
  }
}

describe('AssetRegistrationDialog', () => {
  function setup(options?: {
    entries?: LedgerEntrySummaryDto[];
    selection?: Map<string, Set<string>>;
    unlisted?: number;
    drafts?: Record<string, string>;
    registerImpl?: (req: RegisterAssetsRequest) => Observable<RegisteredAssetDto[]>;
    openInitially?: boolean;
  }) {
    const drafts = new Map<string, string>(Object.entries(options?.drafts ?? {}));
    const requestIds = new Map<string, string>();
    const serviceMock = {
      quantityFor: vi.fn((eId: string, cId: string) => drafts.get(`${eId}:${cId}`)),
      setQuantity: vi.fn((eId: string, cId: string, qty: string) => {
        drafts.set(`${eId}:${cId}`, qty);
      }),
      requestIdFor: vi.fn((eId: string, cId: string, count: number) => {
        const key = `${eId}:${cId}:${count}`;
        const existing = requestIds.get(key);
        if (existing) return existing;
        const created = `req-${eId}-${cId}-${count}`;
        requestIds.set(key, created);
        return created;
      }),
      markAttempted: vi.fn(),
      complete: vi.fn(),
      register: vi.fn(
        options?.registerImpl ??
          ((req: RegisterAssetsRequest) =>
            of(Array.from({ length: req.count }, (_, i) => makeAsset(`${req.codeGroupId}${i}`)))),
      ),
    };

    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [{ provide: AssetRegistrationService, useValue: serviceMock }],
    });

    const fixture = TestBed.createComponent(TestHost);
    const host = fixture.componentInstance;
    if (options?.entries) host.entries.set(options.entries);
    if (options?.selection) host.selection.set(options.selection);
    if (options?.unlisted !== undefined) host.unlisted.set(options.unlisted);
    if (options?.openInitially !== undefined) host.open.set(options.openInitially);

    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const findButton = (text: string) =>
      Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim().includes(text));

    return { fixture, host, el, serviceMock, findButton };
  }

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('renders grouped entries, codes, status labels, and auto-fills piece-unit quantity', () => {
    const entry = makeEntry({
      quantity: 2,
      unit: 'шт.',
      mvo: null,
      codes: [
        {
          id: 'c1',
          code: '10140001',
          groupRegisteredAssetCount: 2,
          mvoRegisteredAssetCount: 2,
          unassignedAssetCount: 0,
          sourceRowCount: 3,
        },
        {
          id: 'c2',
          code: '10140002',
          groupRegisteredAssetCount: 0,
          mvoRegisteredAssetCount: 0,
          unassignedAssetCount: 0,
          sourceRowCount: 1,
        },
      ],
    });

    const { el } = setup({
      entries: [entry],
      selection: new Map([['entry-1', new Set(['c1', 'c2'])]]),
    });

    expect(el.textContent).toContain('Реєстрація активів');
    expect(el.textContent).toContain('Ноутбук Lenovo ThinkPad');
    expect(el.textContent).toContain('10140001');
    expect(el.textContent).toContain('Вже зареєстровано: 2');
    expect(el.textContent).toContain('· У 3 рядках');
    expect(el.textContent).toContain('10140002');
    expect(el.textContent).toContain('Ще не зареєстровано');
    expect(el.textContent).toContain('Кодів: 2');
    expect(el.textContent).toContain('Створиться: 2 об’єкти');

    const inputs = el.querySelectorAll<HTMLInputElement>('input[type="number"]');
    expect(inputs.length).toBe(2);
    expect(inputs[0].value).toBe('1');
    expect(inputs[1].value).toBe('1');
  });

  it('leaves quantity empty for non-piece units and steps from empty to 1 on plus', () => {
    const entry = makeEntry({ quantity: 5, unit: 'компл' });
    const { fixture, el, serviceMock, findButton } = setup({ entries: [entry] });

    const input = el.querySelector<HTMLInputElement>('input[type="number"]')!;
    const minusBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Зменшити кількість для коду 10140001"]',
    )!;
    const plusBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Збільшити кількість для коду 10140001"]',
    )!;

    expect(input.value).toBe('');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(minusBtn.disabled).toBe(true);
    expect(plusBtn.disabled).toBe(false);
    expect(findButton('Зареєструвати')!.disabled).toBe(true);

    plusBtn.click();
    fixture.detectChanges();

    expect(input.value).toBe('1');
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(minusBtn.disabled).toBe(true);
    expect(serviceMock.setQuantity).toHaveBeenCalledWith('entry-1', 'code-1', '1');
    expect(findButton('Зареєструвати (1)')!.disabled).toBe(false);
  });

  it('clamps stepper within 1..50 and updates totals', () => {
    const entry = makeEntry({ quantity: 49, unit: 'шт' });
    const { fixture, el } = setup({ entries: [entry] });

    const input = el.querySelector<HTMLInputElement>('input[type="number"]')!;
    const minusBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Зменшити кількість для коду 10140001"]',
    )!;
    const plusBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Збільшити кількість для коду 10140001"]',
    )!;

    plusBtn.click();
    fixture.detectChanges();
    expect(input.value).toBe('50');
    expect(plusBtn.disabled).toBe(true);
    expect(minusBtn.disabled).toBe(false);

    // Manually type out-of-range value 60 and step down to clamp at 50
    input.value = '60';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(plusBtn.disabled).toBe(true);
    expect(minusBtn.disabled).toBe(false);

    minusBtn.click();
    fixture.detectChanges();
    expect(input.value).toBe('50');
    expect(input.getAttribute('aria-invalid')).toBe('false');
  });

  it('runs confirm -> submitting -> success flow and preserves snapshot code count', async () => {
    const subject = new Subject<RegisteredAssetDto[]>();
    const { fixture, host, el, serviceMock, findButton } = setup({
      registerImpl: () => subject.asObservable(),
    });
    host.clearSelectionOnRegister = true;

    findButton('Зареєструвати (3)')!.click();
    fixture.detectChanges();

    expect(el.textContent).toContain('Створити 3 об’єкти?');
    const confirmBtn = findButton('Підтвердити')!;
    confirmBtn.click();
    fixture.detectChanges();

    expect(el.textContent).toContain('Реєстрація…');
    expect(serviceMock.markAttempted).toHaveBeenCalledTimes(1);

    // Escape and backdrop click are ignored while submitting
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    el.querySelector<HTMLElement>('.fixed.inset-0')!.click();
    fixture.detectChanges();
    expect(host.dismissCount).toBe(0);

    // Complete request
    subject.next([makeAsset('a'), makeAsset('b'), makeAsset('c')]);
    subject.complete();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(serviceMock.complete).toHaveBeenCalledTimes(1);
    expect(host.registeredEvents.length).toBe(1);
    expect(host.registeredEvents[0].completed).toBe(true);
    expect(el.textContent).toContain('Активи успішно зареєстровано');
    expect(el.textContent?.replace(/\s+/g, ' ')).toContain(
      'Створено 3 QR-об’єкти для 1 коду.',
    );

    const doneBtn = findButton('Повернутися до каталогу')!;
    expect(document.activeElement).toBe(doneBtn);

    doneBtn.click();
    fixture.detectChanges();
    expect(host.dismissCount).toBe(1);
  });

  it('shows API error toast on failure and allows retry with same idempotency key', () => {
    let shouldFail = true;
    const { fixture, el, serviceMock, findButton } = setup({
      registerImpl: () =>
        shouldFail
          ? throwError(() => ({ error: { error: 'Сервер тимчасово недоступний' } }))
          : of([makeAsset('a')]),
    });
    const toast = TestBed.inject(ToastService);

    findButton('Зареєструвати (3)')!.click();
    fixture.detectChanges();
    findButton('Підтвердити')!.click();
    fixture.detectChanges();

    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(toast.toasts()[0].kind).toBe('error');
    expect(toast.toasts()[0].detail).toContain('Сервер тимчасово недоступний');
    expect(toast.toasts()[0].detail).toContain('Повторна спроба з тими самими кількостями безпечна');
    expect(serviceMock.complete).not.toHaveBeenCalled();

    shouldFail = false;
    findButton('Підтвердити')!.click();
    fixture.detectChanges();

    expect(serviceMock.register).toHaveBeenCalledTimes(2);
    const firstReq = serviceMock.register.mock.calls[0][0];
    const secondReq = serviceMock.register.mock.calls[1][0];
    expect(firstReq).toEqual(secondReq);
    expect(firstReq).toEqual({
      ledgerEntryId: 'entry-1',
      codeGroupId: 'code-1',
      requestId: 'req-entry-1-code-1-3',
      count: 3,
    });
    expect(serviceMock.markAttempted).toHaveBeenCalledWith([firstReq]);
    expect(serviceMock.complete).toHaveBeenCalledWith([firstReq]);
    expect(el.textContent).toContain('Активи успішно зареєстровано');
  });

  it('shows unlisted codes banner and disables registration', () => {
    const { el, findButton } = setup({ unlisted: 2 });

    expect(el.textContent).toContain('Не вдалося завантажити дані для 2 вибраних кодів');
    expect(findButton('Зареєструвати (3)')!.disabled).toBe(true);
  });

  it('renders empty state when no codes are selected', () => {
    const { el, findButton } = setup({ selection: new Map() });

    expect(el.textContent).toContain('Немає вибраних кодів для реєстрації');
    expect(findButton('Зареєструвати (0)')!.disabled).toBe(true);
  });

  it('handles Escape by stopping immediate propagation on document, cancelling confirmation first, then dismissing', async () => {
    const { fixture, host, el, findButton } = setup();
    const docSpy = vi.fn();
    document.addEventListener('keydown', docSpy);

    try {
      findButton('Зареєструвати (3)')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(document.activeElement).toBe(findButton('Підтвердити'));

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      await fixture.whenStable();
      expect(docSpy).not.toHaveBeenCalled();
      expect(host.dismissCount).toBe(0);
      expect(el.textContent).toContain('Зареєструвати (3)');
      expect(document.activeElement).toBe(findButton('Зареєструвати (3)'));

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(docSpy).not.toHaveBeenCalled();
      expect(host.dismissCount).toBe(1);
    } finally {
      document.removeEventListener('keydown', docSpy);
    }
  });

  it('focuses dialog on open and restores focus to trigger on close', async () => {
    const { fixture, host, el, findButton } = setup({ openInitially: false });
    const trigger = el.querySelector<HTMLButtonElement>('button')!;
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    host.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();

    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(document.activeElement).toBe(dialog);

    findButton('Скасувати')!.click();
    fixture.detectChanges();
    expect(document.activeElement).toBe(trigger);
  });

  it('respects draft quantities including explicit empty string overriding auto-fill', () => {
    const { el, findButton } = setup({ drafts: { 'entry-1:code-1': '' } });
    const input = el.querySelector<HTMLInputElement>('input[type="number"]')!;
    expect(input.value).toBe('');
    expect(input.getAttribute('aria-describedby')).toBe('registration-quantity-error');
    expect(findButton('Зареєструвати')!.disabled).toBe(true);
  });

  it('handles decrement, negative/decimal input, clearing confirm/error on edit, and reactive canRegister while confirming', () => {
    const { fixture, host, el, findButton } = setup({
      registerImpl: () => throwError(() => new Error('Network error')),
    });

    const input = el.querySelector<HTMLInputElement>('input[type="number"]')!;
    const minusBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Зменшити кількість для коду 10140001"]',
    )!;
    const plusBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Збільшити кількість для коду 10140001"]',
    )!;

    const toast = TestBed.inject(ToastService);

    // Trigger error toast while confirming
    findButton('Зареєструвати (3)')!.click();
    fixture.detectChanges();
    findButton('Підтвердити')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(toast.toasts()[0].detail).toContain('Network error');

    // Editing quantity clears confirming without adding inline alert
    minusBtn.click();
    fixture.detectChanges();
    expect(input.value).toBe('2');
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent).toContain('Зареєструвати (2)');

    // Decrement to 1 disables minus
    minusBtn.click();
    fixture.detectChanges();
    expect(input.value).toBe('1');
    expect(minusBtn.disabled).toBe(true);

    // Decimal is invalid; negative -5 + plus clamps to 1
    input.value = '1.5';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('true');

    input.value = '-5';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    plusBtn.click();
    fixture.detectChanges();
    expect(input.value).toBe('1');

    // Confirm button disables reactively if unlistedCodeCount becomes > 0
    findButton('Зареєструвати (1)')!.click();
    fixture.detectChanges();
    expect(findButton('Підтвердити')!.disabled).toBe(false);

    host.unlisted.set(1);
    fixture.detectChanges();
    expect(findButton('Підтвердити')!.disabled).toBe(true);
  });

  it('unsubscribes from in-flight registration and restores focus on unexpected destroy', async () => {
    const subject = new Subject<RegisteredAssetDto[]>();
    const { fixture, host, el, findButton } = setup({
      openInitially: false,
      registerImpl: () => subject.asObservable(),
    });

    const trigger = el.querySelector<HTMLButtonElement>('button')!;
    trigger.focus();

    host.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();

    findButton('Зареєструвати (3)')!.click();
    fixture.detectChanges();
    findButton('Підтвердити')!.click();
    fixture.detectChanges();

    expect(subject.observed).toBe(true);

    host.open.set(false);
    fixture.detectChanges();

    expect(subject.observed).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('does not throw when parent synchronously closes dialog inside (registered)', async () => {
    const { fixture, host, findButton } = setup();
    host.closeOnRegister = true;

    findButton('Зареєструвати (3)')!.click();
    fixture.detectChanges();

    expect(() => {
      findButton('Підтвердити')!.click();
      fixture.detectChanges();
    }).not.toThrow();

    await fixture.whenStable();
    expect(host.open()).toBe(false);
  });

  it('recovers cleanly from partial-batch failure without re-submitting already-committed codes', async () => {
    const entry = makeEntry({
      quantity: 5,
      unit: 'шт',
      codes: [
        {
          id: 'c1',
          code: '10140001',
          groupRegisteredAssetCount: 0,
          mvoRegisteredAssetCount: 0,
          unassignedAssetCount: 0,
          sourceRowCount: 1,
        },
        {
          id: 'c2',
          code: '10140002',
          groupRegisteredAssetCount: 0,
          mvoRegisteredAssetCount: 0,
          unassignedAssetCount: 0,
          sourceRowCount: 1,
        },
      ],
    });

    let failSecond = true;
    const { fixture, host, el, serviceMock, findButton } = setup({
      entries: [entry],
      selection: new Map([['entry-1', new Set(['c1', 'c2'])]]),
      drafts: { 'entry-1:c1': '2', 'entry-1:c2': '3' },
      registerImpl: (req) => {
        if (req.codeGroupId === 'c2' && failSecond) {
          return throwError(
            () =>
              new HttpErrorResponse({
                status: 500,
                error: { error: 'Тимчасова помилка бази даних' },
              }),
          );
        }
        return of(Array.from({ length: req.count }, (_, i) => makeAsset(`${req.codeGroupId}-${i}`)));
      },
    });

    findButton('Зареєструвати (5)')!.click();
    fixture.detectChanges();
    findButton('Підтвердити')!.click();
    fixture.detectChanges();
    await fixture.whenStable();

    // c1 succeeded and was immediately synced to parent & locked; c2 failed and remains retryable
    const toast = TestBed.inject(ToastService);
    expect(host.registeredEvents.length).toBe(1);
    expect(host.registeredEvents[0].completed).toBe(false);
    expect(host.registeredEvents[0].requests.map((r) => r.codeGroupId)).toEqual(['c1']);
    expect(el.textContent).toContain('Зареєстровано: +2');
    expect(el.querySelectorAll('input[type="number"]').length).toBe(1);
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(toast.toasts()[0].detail).toContain('Тимчасова помилка бази даних');
    expect(toast.toasts()[0].detail).toContain('Повторна спроба з тими самими кількостями безпечна');
    expect(el.textContent).toContain('Створити 3 об’єкти?');
    expect(document.activeElement).toBe(findButton('Підтвердити'));

    // Retrying only submits pending c2 (does NOT re-submit c1)
    failSecond = false;
    findButton('Підтвердити')!.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(serviceMock.register).toHaveBeenCalledTimes(3);
    expect(serviceMock.register.mock.calls.map((c) => c[0].codeGroupId)).toEqual(['c1', 'c2', 'c2']);
    expect(host.registeredEvents.length).toBe(2);
    expect(host.registeredEvents[1].completed).toBe(true);
    expect(el.textContent?.replace(/\s+/g, ' ')).toContain(
      'Створено 5 QR-об’єктів для 2 кодів.',
    );
  });

  it('traps Tab/Shift+Tab inside dialog, blocks ArrowDown leak to window, and suppresses 401/409 retry hints', async () => {
    let statusToThrow = 409;
    const { fixture, el, findButton } = setup({
      registerImpl: () =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: statusToThrow,
              error: { error: 'Конфлікт ідемпотентності' },
            }),
        ),
    });

    await fixture.whenStable();
    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!;
    const closeBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Закрити"]')!;
    const registerBtn = findButton('Зареєструвати (3)')!;

    // ArrowDown inside dialog does not bubble to window listeners (e.g. LedgerTable)
    const windowKeySpy = vi.fn();
    window.addEventListener('keydown', windowKeySpy);
    try {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(windowKeySpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', windowKeySpy);
    }

    // Tab wraps from last focusable (registerBtn) to first (closeBtn), and Shift+Tab wraps back
    registerBtn.focus();
    expect(document.activeElement).toBe(registerBtn);
    const tabEv = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    registerBtn.dispatchEvent(tabEv);
    expect(tabEv.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(closeBtn);

    const shiftTabEv = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    dialog.dispatchEvent(shiftTabEv);
    expect(shiftTabEv.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(registerBtn);

    // 409 Conflict hides the misleading retry-safety hint
    const toast = TestBed.inject(ToastService);
    registerBtn.click();
    fixture.detectChanges();
    findButton('Підтвердити')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(toast.toasts()[0].detail).toContain('Конфлікт ідемпотентності');
    expect(toast.toasts()[0].detail).not.toContain('Повторна спроба з тими самими кількостями безпечна');

    // 401 Unauthorized suppresses error toast (handled by authErrorInterceptor)
    toast.clearAll();
    statusToThrow = 401;
    findButton('Підтвердити')!.click();
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);
  });
});
