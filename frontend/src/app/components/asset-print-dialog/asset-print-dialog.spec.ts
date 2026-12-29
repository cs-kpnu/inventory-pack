import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { PrintableLabelItem } from '../../models/printable-label.model';
import { AssetPrintService } from '../../services/asset-print.service';
import { ToastService } from '../../services/toast.service';
import { AssetPrintDialog } from './asset-print-dialog';

function makeLabel(
  id: string,
  code: string,
  name: string,
  mvo: string | null = 'Косінов С.В.',
): PrintableLabelItem {
  return {
    assetId: id,
    payload: `UA1:${id.toUpperCase().padEnd(32, '0')}`,
    name,
    code,
    mvo,
    registeredForMvo: mvo,
    allocatedAt: '2026-12-18T12:00:00Z',
    subaccount: '1014',
    qrDataUrl: 'data:image/png;base64,AAAA',
  };
}

@Component({
  imports: [AssetPrintDialog],
  template: `
    <button #trigger type="button">Open Print</button>
    @if (open()) {
      <app-asset-print-dialog (dismiss)="onDismiss()" />
    }
  `,
})
class TestHost {
  readonly open = signal(true);
  dismissCount = 0;

  onDismiss(): void {
    this.dismissCount++;
    this.open.set(false);
  }
}

describe('AssetPrintDialog', () => {
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
  const defaultLabels = [
    makeLabel('a1', '10140001', 'Ноутбук Lenovo ThinkPad'),
    makeLabel('a2', '10140002', 'Проєктор Epson EB-X51', 'Придка В.О.'),
  ];

  function mockLocalStorage(initial?: Record<string, string>): Storage {
    const store = new Map<string, string>(Object.entries(initial ?? {}));
    const storage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => {
        store.delete(key);
      },
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
    };
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
    return storage;
  }

  async function setup(options?: {
    labels?: PrintableLabelItem[];
    selectionReady?: boolean;
    selectionError?: boolean;
    saving?: boolean;
    error?: string | null;
    message?: string | null;
    generateImpl?: (labels: PrintableLabelItem[]) => Promise<PrintableLabelItem[]>;
    confirmImpl?: (ids: string[], printed: boolean) => Promise<boolean>;
    openInitially?: boolean;
  }) {
    const selectedLabels = signal<PrintableLabelItem[]>(options?.labels ?? defaultLabels);
    const selectionReady = signal(options?.selectionReady ?? true);
    const selectionError = signal(options?.selectionError ?? false);
    const saving = signal(options?.saving ?? false);
    const error = signal<string | null>(options?.error ?? null);
    const message = signal<string | null>(options?.message ?? null);

    const serviceMock = {
      selectedLabels,
      selectionReady,
      selectionError,
      saving,
      error,
      message,
      ensureSelectedDetailsLoaded: vi.fn(),
      generateAllQrs: vi.fn(
        options?.generateImpl ?? ((items: PrintableLabelItem[]) => Promise.resolve(items)),
      ),
      setPrintConfirmation: vi.fn(
        options?.confirmImpl ??
          (async () => {
            message.set('Друк підтверджено.');
            return true;
          }),
      ),
    };

    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [{ provide: AssetPrintService, useValue: serviceMock }],
    });

    const fixture = TestBed.createComponent(TestHost);
    const host = fixture.componentInstance;
    if (options?.openInitially !== undefined) host.open.set(options.openInitially);

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const findButton = (text: string) =>
      Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim().includes(text));

    return {
      fixture,
      host,
      el,
      serviceMock,
      signals: { selectedLabels, selectionReady, selectionError, saving, error, message },
      findButton,
    };
  }

  afterEach(() => {
    document.documentElement.removeAttribute('data-print-kind');
    document.documentElement.style.removeProperty('--thermal-label-width');
    document.documentElement.style.removeProperty('--thermal-label-height');
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(window, 'localStorage', originalLocalStorageDescriptor);
    }
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('renders Split Workbench with settings hidden by default, without presets or MVO toggle', async () => {
    const { fixture, el, serviceMock, findButton } = await setup();
    const toggleBtn = findButton('Налаштування')!;

    expect(serviceMock.ensureSelectedDetailsLoaded).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('Друк QR-етикеток (2)');
    expect(el.querySelector('[data-print-label-count]')).toBeNull();
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('#print-settings-sidebar')).toBeNull();
    expect(el.querySelector('.print-workbench-dots')).not.toBeNull();
    expect(el.querySelector('[data-preview-list]')!.className).toContain('lg:grid-cols-2');
    expect(el.textContent).toContain('#1 · 10140001');
    expect(el.textContent).toContain('#2 · 10140002');
    expect(el.querySelectorAll('.label-preview-card').length).toBe(2);
    expect(el.textContent).toContain('Список PDF');
    expect(el.textContent).toContain('Друкувати (2)');

    // Open settings to verify presets and Show MVO toggle are completely removed
    toggleBtn.click();
    fixture.detectChanges();
    expect(el.querySelector('#print-settings-sidebar')).not.toBeNull();
    expect(findButton('58×40')).toBeUndefined();
    expect(findButton('50×30')).toBeUndefined();
    expect(el.textContent).not.toContain('Показувати МВО');
    expect(el.querySelector('.label-mvo')).toBeNull();
    expect(el.textContent).toContain('58×30');
    expect(el.textContent).toContain('Масштабувати вміст');
  });

  it('toggles settings sidebar between default 2-column grid and open single-column stack', async () => {
    const { fixture, el, findButton } = await setup();
    const toggleBtn = findButton('Налаштування')!;

    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(toggleBtn.getAttribute('aria-controls')).toBeNull();
    expect(el.querySelector('#print-settings-sidebar')).toBeNull();
    expect(el.querySelector('[data-preview-list]')!.className).toContain('lg:grid-cols-2');

    toggleBtn.click();
    fixture.detectChanges();

    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(toggleBtn.getAttribute('aria-controls')).toBe('print-settings-sidebar');
    expect(el.querySelector('#print-settings-sidebar')).not.toBeNull();
    expect(el.querySelector('[data-preview-list]')!.className).toContain('flex-col');

    toggleBtn.click();
    fixture.detectChanges();
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(toggleBtn.getAttribute('aria-controls')).toBeNull();
    expect(el.querySelector('#print-settings-sidebar')).toBeNull();
  });

  it('rounds manual dimensions, restores blank or invalid inputs on blur, toggles scaling, persists to localStorage, and resets to 58x30', async () => {
    const storage = mockLocalStorage();
    const { fixture, el, findButton } = await setup();
    findButton('Налаштування')!.click();
    fixture.detectChanges();
    const resetBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Скинути розмір до 58 × 30 мм"]',
    )!;
    const inputs = el.querySelectorAll<HTMLInputElement>(
      '#print-settings-sidebar input[type="number"]',
    );
    const scaleCheckbox = el.querySelector<HTMLInputElement>(
      '#print-settings-sidebar input[type="checkbox"]',
    )!;

    // Defaults to 58x30 with content scaling enabled
    expect(inputs[0].value).toBe('58');
    expect(inputs[1].value).toBe('30');
    expect(scaleCheckbox.checked).toBe(true);
    expect(el.querySelector('.label-preview-card.scale-label-content')).not.toBeNull();

    // Manual width rounded to nearest 0.5
    inputs[0].value = '60.3';
    inputs[0].dispatchEvent(new Event('input'));
    inputs[0].dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(inputs[0].value).toBe('60.5');
    expect(el.textContent).toContain('60.5×30 мм');

    // Out-of-range value restored on blur
    inputs[0].value = '999';
    inputs[0].dispatchEvent(new Event('input'));
    inputs[0].dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(inputs[0].value).toBe('60.5');

    // Empty ("") width & height inputs restored to active dimensions on blur
    inputs[0].value = '';
    inputs[0].dispatchEvent(new Event('input'));
    inputs[0].dispatchEvent(new Event('blur'));
    inputs[1].value = '';
    inputs[1].dispatchEvent(new Event('input'));
    inputs[1].dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(inputs[0].value).toBe('60.5');
    expect(inputs[1].value).toBe('30');

    // Value that rounds to the current signal value still normalizes input text on blur
    inputs[0].value = '60.4';
    inputs[0].dispatchEvent(new Event('input'));
    inputs[0].dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(inputs[0].value).toBe('60.5');

    // Content scaling toggle off and persists across dialog reopen
    scaleCheckbox.checked = false;
    scaleCheckbox.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(el.querySelector('.label-preview-card.scale-label-content')).toBeNull();

    TestBed.resetTestingModule();
    const reopened = await setup();
    reopened.findButton('Налаштування')!.click();
    reopened.fixture.detectChanges();
    const reopenedInputs = reopened.el.querySelectorAll<HTMLInputElement>(
      '#print-settings-sidebar input[type="number"]',
    );
    const reopenedScale = reopened.el.querySelector<HTMLInputElement>(
      '#print-settings-sidebar input[type="checkbox"]',
    )!;
    expect(reopenedInputs[0].value).toBe('60.5');
    expect(reopenedInputs[1].value).toBe('30');
    expect(reopenedScale.checked).toBe(false);

    // Reset restores 58x30 and re-enables scaleContent, and persists defaults
    reopened.el
      .querySelector<HTMLButtonElement>('button[aria-label="Скинути розмір до 58 × 30 мм"]')!
      .click();
    reopened.fixture.detectChanges();
    expect(reopenedInputs[0].value).toBe('58');
    expect(reopenedInputs[1].value).toBe('30');
    expect(reopenedScale.checked).toBe(true);
    expect(JSON.parse(storage.getItem('inventorypack.print.labelSettings')!)).toEqual({
      widthMm: 58,
      heightMm: 30,
      scaleContent: true,
    });
  });

  it('renders loading, preparation error (with retry), and empty states', async () => {
    const { fixture, el, signals, serviceMock, findButton } = await setup({
      selectionReady: false,
      labels: [],
    });

    expect(el.textContent).toContain('Підготовка етикеток…');
    expect(findButton('Друкувати (0)')!.disabled).toBe(true);

    signals.selectionError.set(true);
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Не вдалося підготувати');
    findButton('Спробувати ще раз')!.click();
    expect(serviceMock.ensureSelectedDetailsLoaded).toHaveBeenCalledTimes(2);

    signals.selectionError.set(false);
    signals.selectionReady.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain('Немає вибраних об’єктів для друку.');
  });

  it('runs label print, handles afterprint confirmation (all & partial), shows post-confirm prompt, and displays saved toast', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, host, el, serviceMock, findButton } = await setup();

    findButton('Друкувати (2)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(document.documentElement.getAttribute('data-print-kind')).toBe('labels');
    expect(document.documentElement.style.getPropertyValue('--thermal-label-width')).toBe('58mm');
    expect(document.documentElement.style.getPropertyValue('--thermal-label-height')).toBe('30mm');
    expect(printSpy).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();

    expect(document.documentElement.hasAttribute('data-print-kind')).toBe(false);
    expect(el.textContent).toContain('Етикетки успішно надруковано?');
    expect(el.querySelector('#print-settings-sidebar')).toBeNull();

    // Switch to full-area partial confirmation and uncheck second label
    findButton('Частково…')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-workspace]')).not.toBeNull();
    const partialBoxes = el.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]');
    expect(partialBoxes.length).toBe(2);
    partialBoxes[1].click();
    fixture.detectChanges();

    expect(el.querySelector('[data-confirm-summary]')?.textContent).toContain('Непідтверджених:\u00a01');

    const confirmBtn = findButton('Підтвердити (1)')!;
    confirmBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(serviceMock.setPrintConfirmation).toHaveBeenCalledWith(['a1'], true);
    expect(el.querySelector('[role="status"]')).toBeNull();
    const toast = TestBed.inject(ToastService);
    expect(toast.toasts()[0]).toMatchObject({
      kind: 'success',
      title: 'Позначку друку збережено',
    });

    // BUG-11 Case 2: partial confirmation shows post-confirm reprint prompt instead of closing
    expect(host.dismissCount).toBe(0);
    expect(el.querySelector('[data-post-confirm-prompt]')).not.toBeNull();
    expect(el.textContent).toContain('Підтверджено\u00a01 етикеток');
    expect(el.textContent).toContain('Залишилося непідтверджених:\u00a01.');

    // Keep remaining label -> filters header, preview, and checklist exclusively to 'a2'
    findButton('Залишити 1 для повторного друку')!.click();
    fixture.detectChanges();
    expect(el.querySelector('#print-dialog-title')?.textContent?.trim()).toBe(
      'Друк QR-етикеток (1)',
    );
    expect(el.textContent).toContain('10140002');
    expect(el.textContent).not.toContain('10140001');
    expect(findButton('Друкувати (1)')).toBeDefined();

    // Confirm the remaining 1 of 1 -> auto-closes dialog (BUG-11 Case 1)
    findButton('Друкувати (1)')!.click();
    await fixture.whenStable();
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();
    findButton('Так, усі надруковано')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(serviceMock.setPrintConfirmation).toHaveBeenCalledWith(['a2'], true);
    expect(host.dismissCount).toBe(1);
  });

  it('ignores backdrop click after mousedown inside dialog and marks checklist numbers with checklist-number class', async () => {
    const { fixture, host, el } = await setup();

    const titleEl = el.querySelector<HTMLElement>('#print-dialog-title');
    expect(titleEl?.textContent?.trim()).toBe('Друк QR-етикеток (2)');
    expect(el.querySelector('[data-print-label-count]')).toBeNull();

    const checklistNumCells = el.querySelectorAll<HTMLElement>(
      '#checklist-print-output tbody tr td.checklist-number',
    );
    expect(checklistNumCells.length).toBe(2);
    expect(checklistNumCells[0].textContent?.trim()).toBe('1');
    expect(checklistNumCells[1].textContent?.trim()).toBe('2');

    const backdrop = el.querySelector<HTMLElement>('.print-dialog-backdrop')!;
    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!;

    dialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    backdrop.click();
    fixture.detectChanges();
    expect(host.dismissCount).toBe(0);

    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    backdrop.click();
    fixture.detectChanges();
    expect(host.dismissCount).toBe(1);
  });

  it('stops immediate Escape propagation on document, traps Tab/Shift+Tab, and contains ArrowDown', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, host, el, findButton } = await setup();

    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!;
    const settingsBtn = findButton('Налаштування')!;
    const printBtn = findButton('Друкувати (2)')!;

    // Real Tab / Shift+Tab wrapping across enabled controls
    dialog.focus();
    const tabFromDialog = new KeyboardEvent('keydown', {
      key: 'Tab',
      cancelable: true,
      bubbles: true,
    });
    dialog.dispatchEvent(tabFromDialog);
    expect(tabFromDialog.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(settingsBtn);

    const shiftTabFromFirst = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      cancelable: true,
      bubbles: true,
    });
    settingsBtn.dispatchEvent(shiftTabFromFirst);
    expect(shiftTabFromFirst.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(printBtn);

    const tabFromLast = new KeyboardEvent('keydown', {
      key: 'Tab',
      cancelable: true,
      bubbles: true,
    });
    printBtn.dispatchEvent(tabFromLast);
    expect(tabFromLast.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(settingsBtn);

    // Non-Escape keys (ArrowDown) do not bubble to window listeners
    const windowKeySpy = vi.fn();
    const docEscapeSpy = vi.fn();
    window.addEventListener('keydown', windowKeySpy);
    document.addEventListener('keydown', docEscapeSpy);

    try {
      dialog.focus();
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(windowKeySpy).not.toHaveBeenCalled();

      findButton('Друкувати (2)')!.click();
      await fixture.whenStable();
      window.dispatchEvent(new Event('afterprint'));
      fixture.detectChanges();

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(docEscapeSpy).not.toHaveBeenCalled();
      expect(host.dismissCount).toBe(0);
      expect(el.textContent).toContain('Друкувати (2)');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(docEscapeSpy).not.toHaveBeenCalled();
      expect(host.dismissCount).toBe(1);
    } finally {
      window.removeEventListener('keydown', windowKeySpy);
      document.removeEventListener('keydown', docEscapeSpy);
    }
  });

  it('focuses dialog on open, restores focus on close, cleans active print layout, and preserves external print state on idle destroy', async () => {
    const originalTitle = document.title;
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, host, el, findButton } = await setup({ openInitially: false });
    const trigger = el.querySelector<HTMLButtonElement>('button')!;
    trigger.focus();

    host.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();

    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(document.activeElement).toBe(dialog);

    // Start checklist print then destroy dialog before afterprint
    findButton('Список PDF')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(document.title).toContain('Перелік для наклеювання етикеток');

    host.open.set(false);
    fixture.detectChanges();

    expect(document.title).toBe(originalTitle);
    expect(document.documentElement.hasAttribute('data-print-kind')).toBe(false);
    expect(document.activeElement).toBe(trigger);

    // Reopen idle dialog while external data-print-kind exists, then destroy without printing
    document.documentElement.setAttribute('data-print-kind', 'external');
    host.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    host.open.set(false);
    fixture.detectChanges();
    expect(document.documentElement.getAttribute('data-print-kind')).toBe('external');
  });

  it('keeps single-column layout when only 1 label or width exceeds 80mm', async () => {
    const { el } = await setup({ labels: [defaultLabels[0]] });
    expect(el.querySelector('[data-preview-list]')!.className).not.toContain('lg:grid-cols-2');

    TestBed.resetTestingModule();
    const wide = await setup();
    wide.findButton('Налаштування')!.click();
    wide.fixture.detectChanges();
    const widthInput = wide.el.querySelector<HTMLInputElement>(
      '#print-settings-sidebar input[type="number"]',
    )!;
    widthInput.value = '100';
    widthInput.dispatchEvent(new Event('input'));
    wide.findButton('Налаштування')!.click();
    wide.fixture.detectChanges();
    expect(wide.el.querySelector('[data-preview-list]')!.className).not.toContain('lg:grid-cols-2');
  });

  it('supports confirming all (auto-close), disabling partial confirm at 0 selected, failed save, post-confirm close/escape, and fresh checklist snapshot', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, host, el, serviceMock, signals, findButton } = await setup();

    // Selection updates to 1 label -> Checklist PDF snapshots fresh preparedLabels()
    signals.selectedLabels.set([makeLabel('a3', '10149999', 'Новий монітор Dell')]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    findButton('Список PDF')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('#checklist-print-output')?.textContent).toContain('10149999');
    expect(el.querySelector('#checklist-print-output')?.textContent).not.toContain('10140001');
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Етикетки успішно надруковано?');

    // Partial: uncheck all -> disabled, failed save keeps confirmation open with error toast
    findButton('Друкувати (1)')!.click();
    await fixture.whenStable();
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();

    findButton('Частково…')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el.querySelector('[role="dialog"]'));

    const box = el.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!;
    box.click();
    fixture.detectChanges();
    expect(findButton('Підтвердити (0)')!.disabled).toBe(true);

    box.click();
    serviceMock.setPrintConfirmation.mockImplementationOnce(async () => {
      signals.error.set('Помилка збереження');
      return false;
    });
    fixture.detectChanges();

    findButton('Підтвердити (1)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-workspace]')).not.toBeNull();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(TestBed.inject(ToastService).toasts()[0]).toMatchObject({
      kind: 'error',
      detail: 'Помилка збереження',
    });
    expect(host.dismissCount).toBe(0);

    // Confirming 100% (1 of 1) auto-closes dialog
    findButton('Підтвердити (1)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(serviceMock.setPrintConfirmation).toHaveBeenCalledWith(['a3'], true);
    expect(host.dismissCount).toBe(1);

    // Reopen with 2 labels, confirm 1, verify Escape on post-confirm prompt closes dialog
    host.open.set(true);
    signals.selectedLabels.set([...defaultLabels]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    findButton('Друкувати (2)')!.click();
    await fixture.whenStable();
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();
    findButton('Частково…')!.click();
    fixture.detectChanges();
    el.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]')[1].click();
    fixture.detectChanges();
    findButton('Підтвердити (1)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(el.querySelector('[data-post-confirm-prompt]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(host.dismissCount).toBe(2);
  });

  it('supports tabular layout, search preserving hidden selections, printed-through range, bulk toggles, Shift+Click, and 3-action row context menu (BUG-10)', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const fiveLabels = [
      makeLabel('a1', '10140001', 'Водонагрівач'),
      makeLabel('a2', '10140002', 'Лічильник тепла'),
      makeLabel('a3', '10140003', 'Шкаф 3 х ств'),
      makeLabel('a4', '10140004', 'Стіл письмовий'),
      makeLabel('a5', '10140005', 'Монітор Dell'),
    ];
    const { fixture, el, findButton } = await setup({ labels: fiveLabels });

    findButton('Друкувати (5)')!.click();
    await fixture.whenStable();
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();
    findButton('Частково…')!.click();
    fixture.detectChanges();

    // Native table structure with dedicated columns and NO hover quick button
    const headers = Array.from(el.querySelectorAll('[data-confirm-list] table thead th')).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual(['', '№', 'Код', 'Найменування', 'QR-мітка', 'Дії']);
    expect(el.querySelector('[data-confirm-only-through]')).toBeNull();
    expect(el.querySelector<HTMLInputElement>('[data-confirm-search]')!.placeholder).toBe(
      'Пошук: №, код, назва, UA1…',
    );

    const headerCheckbox = el.querySelector<HTMLInputElement>('[data-confirm-header-checkbox]')!;
    expect(headerCheckbox.checked).toBe(true);
    expect(headerCheckbox.indeterminate).toBe(false);

    // 1. Quick range "Надруковано до №" via Enter selects 1..2 and unchecks 3..5
    const rangeInput = el.querySelector<HTMLInputElement>('[data-confirm-range-input]')!;
    rangeInput.value = '2';
    rangeInput.dispatchEvent(new Event('input'));
    rangeInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-summary]')?.textContent).toContain('Обрано 2 з 5');
    expect(el.querySelector('[data-confirm-summary]')?.textContent).toContain('Непідтверджених:\u00a03');

    // Out-of-range input disables Apply button
    rangeInput.value = '9';
    rangeInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector<HTMLButtonElement>('[data-confirm-range-apply]')!.disabled).toBe(true);

    // 2. Search preserves hidden selections and scopes bulk toggles to found items
    const searchInput = el.querySelector<HTMLInputElement>('[data-confirm-search]')!;
    searchInput.value = '10140005';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-match-count]')?.textContent?.trim()).toBe('Показано 1 з 5');
    expect(el.querySelectorAll('[data-confirm-row]').length).toBe(1);
    expect(findButton('Обрати знайдені (1)')).toBeDefined();

    findButton('Обрати знайдені (1)')!.click();
    fixture.detectChanges();
    // Hidden a1 and a2 stay checked + newly checked a5 = 3
    expect(el.querySelector('[data-confirm-summary]')?.textContent).toContain('Обрано 3 з 5');

    // Search by #number works
    searchInput.value = '#4';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-confirm-row]').length).toBe(1);
    expect(el.querySelector('[data-confirm-row="4"]')).not.toBeNull();

    // Non-matching search shows empty message with clear button
    searchInput.value = 'неіснуючий-код';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.textContent).toContain('Нічого не знайдено за запитом');
    findButton('Очистити пошук')!.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-confirm-row]').length).toBe(5);

    // 3. Indeterminate header checkbox selects all (3/5 -> 5/5), then clears all (5/5 -> 0/5)
    expect(headerCheckbox.indeterminate).toBe(true);
    headerCheckbox.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-summary]')?.textContent).toContain('Обрано 5 з 5');
    expect(headerCheckbox.checked).toBe(true);
    expect(headerCheckbox.indeterminate).toBe(false);

    headerCheckbox.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-summary]')?.textContent).toContain('Обрано 0 з 5');
    expect(headerCheckbox.checked).toBe(false);
    expect(headerCheckbox.indeterminate).toBe(false);

    // 4. Shift+Click range selection on checkboxes (check row 2, then Shift+Click row 4 -> rows 2, 3, 4 checked)
    const checkboxes = () =>
      Array.from(
        el.querySelectorAll<HTMLInputElement>('[data-confirm-list] tbody input[type="checkbox"]'),
      );
    checkboxes()[1].click();
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-summary]')?.textContent).toContain('Обрано 1 з 5');
    expect(headerCheckbox.indeterminate).toBe(true);

    checkboxes()[3].dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }),
    );
    fixture.detectChanges();
    expect(checkboxes().map((c) => c.checked)).toEqual([false, true, true, true, false]);

    // 4b. Clicking & Shift+Clicking anywhere on row text toggles selection & range
    findButton('Зняти всі')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLElement>('[data-confirm-row="1"] td:nth-child(4)')!.click();
    fixture.detectChanges();
    expect(checkboxes().map((c) => c.checked)).toEqual([true, false, false, false, false]);

    el.querySelector<HTMLElement>('[data-confirm-row="3"] td:nth-child(4)')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }),
    );
    fixture.detectChanges();
    expect(checkboxes().map((c) => c.checked)).toEqual([true, true, true, false, false]);

    // 4c. Shift+mousedown on <td> prevents native text highlight; normal mousedown does not;
    //     Shift+Click toggles range even when selection is non-empty, plain click respects selection,
    //     and clicking empty space in the actions <td> does not toggle the row
    const row4NameCell = el.querySelector<HTMLElement>('[data-confirm-row="4"] td:nth-child(4)')!;
    const shiftDown = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      shiftKey: true,
    });
    row4NameCell.dispatchEvent(shiftDown);
    expect(shiftDown.defaultPrevented).toBe(true);

    const normalDown = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      shiftKey: false,
    });
    row4NameCell.dispatchEvent(normalDown);
    expect(normalDown.defaultPrevented).toBe(false);

    const selSpy = vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => 'Стіл',
    } as Selection);
    try {
      row4NameCell.click();
      fixture.detectChanges();
      expect(checkboxes().map((c) => c.checked)).toEqual([true, true, true, false, false]);

      row4NameCell.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }),
      );
      fixture.detectChanges();
      expect(checkboxes().map((c) => c.checked)).toEqual([true, true, true, true, false]);
    } finally {
      selSpy.mockRestore();
    }

    el.querySelector<HTMLElement>('[data-confirm-row="5"] td:last-child')!.click();
    fixture.detectChanges();
    expect(checkboxes().map((c) => c.checked)).toEqual([true, true, true, true, false]);

    // 5. Right-click context menu opens (3 distinct actions), clamps with 8px margin, navigates with arrows, and executes actions
    const row2 = el.querySelector<HTMLElement>('[data-confirm-row="2"]')!;
    row2.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 9999, clientY: 9999, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    const menu = el.querySelector<HTMLElement>('[data-confirm-row-menu]')!;
    expect(menu).not.toBeNull();
    expect(menu.style.left).toBe(`${Math.max(8, window.innerWidth - 264 - 8)}px`);
    expect(menu.style.top).toBe(`${Math.max(8, window.innerHeight - 148 - 8)}px`);
    expect(menu.className).toContain('max-w-[calc(100vw-1rem)]');
    expect(menu.className).toContain('max-h-[calc(100vh-1rem)]');
    expect(menu.className).toContain('overflow-y-auto');

    const menuItems = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(menuItems.map((b) => b.textContent?.trim())).toEqual([
      'Обрати лише до №2',
      'Зняти всі нижче (3–5)',
      'Обрати всі нижче (2–5)',
    ]);

    // Keyboard nav inside menu
    menuItems[0].focus();
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(menuItems[1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(menuItems[2]);

    // "Обрати всі нижче (2–5)" adds 2..5 keeping 1 checked -> all 5 checked
    menuItems[2].click();
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-row-menu]')).toBeNull();
    expect(checkboxes().map((c) => c.checked)).toEqual([true, true, true, true, true]);

    // Open via "⋯" button on row 2 -> "Зняти всі нижче (3–5)"
    el.querySelector<HTMLButtonElement>('[data-confirm-row="2"] [data-confirm-row-menu-trigger]')!.click();
    fixture.detectChanges();
    const menu2 = el.querySelector<HTMLElement>('[data-confirm-row-menu]')!;
    Array.from(menu2.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))[1].click();
    fixture.detectChanges();
    expect(checkboxes().map((c) => c.checked)).toEqual([true, true, false, false, false]);

    // "Обрати лише до №3" selects 1..3 and unchecks 4..5
    el.querySelector<HTMLButtonElement>('[data-confirm-row="3"] [data-confirm-row-menu-trigger]')!.click();
    fixture.detectChanges();
    const menu3 = el.querySelector<HTMLElement>('[data-confirm-row-menu]')!;
    Array.from(menu3.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))[0].click();
    fixture.detectChanges();
    expect(checkboxes().map((c) => c.checked)).toEqual([true, true, true, false, false]);

    // On row 4 (penultimate), single-item range below uses "(5)" instead of "(5–5)"
    el.querySelector<HTMLButtonElement>('[data-confirm-row="4"] [data-confirm-row-menu-trigger]')!.click();
    fixture.detectChanges();
    const row4Menu = el.querySelector<HTMLElement>('[data-confirm-row-menu]')!;
    expect(row4Menu.textContent).toContain('Зняти всі нижче (5)');
    expect(row4Menu.textContent).not.toContain('Зняти всі нижче (5–5)');

    // On last row (5), "Зняти всі нижче" is disabled with no inverted range, and "Обрати всі нижче" uses "(5)"
    el.querySelector<HTMLButtonElement>('[data-confirm-row="5"] [data-confirm-row-menu-trigger]')!.click();
    fixture.detectChanges();
    const lastRowMenu = el.querySelector<HTMLElement>('[data-confirm-row-menu]')!;
    const lastMenuItems = Array.from(lastRowMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(lastMenuItems[1].disabled).toBe(true);
    expect(lastMenuItems[1].textContent?.trim()).toBe('Зняти всі нижче');
    expect(lastMenuItems[2].textContent?.trim()).toBe('Обрати всі нижче (5)');

    // Right-clicking another row while menu is open preserves original return focus (not menuitem inside menu)
    const row1Trigger = el.querySelector<HTMLButtonElement>(
      '[data-confirm-row="1"] [data-confirm-row-menu-trigger]',
    )!;
    row1Trigger.focus();
    el.querySelector<HTMLElement>('[data-confirm-row="1"]')!.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 120, clientY: 160, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    const openMenuFirstItem = el.querySelector<HTMLButtonElement>(
      '[data-confirm-row-menu] [role="menuitem"]',
    )!;
    openMenuFirstItem.focus();
    el.querySelector<HTMLElement>('[data-confirm-row="3"]')!.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 140, clientY: 220, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    const row3Menu = el.querySelector<HTMLElement>('[data-confirm-row-menu]')!;
    expect(row3Menu.textContent).toContain('Обрати лише до №3');

    // Escape closes row menu WITHOUT closing confirmation workspace and restores focus to row1Trigger
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-row-menu]')).toBeNull();
    expect(el.querySelector('[data-confirm-workspace]')).not.toBeNull();
    expect(document.activeElement).toBe(row1Trigger);

    // On row 1, first item reads "Обрати лише №1"
    row1Trigger.click();
    fixture.detectChanges();
    const row1Menu = el.querySelector<HTMLElement>('[data-confirm-row-menu]')!;
    expect(row1Menu.querySelector('[role="menuitem"]')?.textContent?.trim()).toBe('Обрати лише №1');
    el.querySelector<HTMLElement>('[data-confirm-list]')!.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(el.querySelector('[data-confirm-row-menu]')).toBeNull();
  });

  it('disables settings and dismiss while busy, and traps Tab when no focusable controls exist', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, host, el, signals, findButton } = await setup();

    findButton('Налаштування')!.click();
    fixture.detectChanges();

    findButton('Друкувати (2)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    // Busy during active print disables close button, settings toggle, and sidebar controls
    expect(findButton('Налаштування')!.disabled).toBe(true);
    expect(
      el.querySelector<HTMLInputElement>('#print-settings-sidebar input[type="number"]')!.disabled,
    ).toBe(true);
    expect(
      el.querySelector<HTMLInputElement>('#print-settings-sidebar input[type="checkbox"]')!
        .disabled,
    ).toBe(true);
    expect(el.querySelector<HTMLButtonElement>('button[aria-label="Закрити"]')!.disabled).toBe(
      true,
    );

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    el.querySelector<HTMLElement>('.print-dialog-backdrop')!.click();
    expect(host.dismissCount).toBe(0);

    // Move to confirmation and simulate saving() = true (all controls disabled)
    window.dispatchEvent(new Event('afterprint'));
    signals.saving.set(true);
    fixture.detectChanges();

    const dialog = el.querySelector<HTMLElement>('[role="dialog"]')!;
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true, bubbles: true });
    dialog.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(dialog);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.dismissCount).toBe(0);
  });

  it('guards against print() errors, early afterprint before window.print, stale decode rejection, and post-destroy confirmPrinted', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {
      throw new Error('Print failed');
    });
    const { fixture, el, findButton } = await setup();

    findButton('Друкувати (2)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(TestBed.inject(ToastService).toasts()[0]).toMatchObject({
      kind: 'error',
      title: 'Не вдалося відкрити друк. Спробуйте ще раз.',
    });
    expect(document.documentElement.hasAttribute('data-print-kind')).toBe(false);

    const originalDecodeDesc = Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      'decode',
    );
    const setImageDecode = (fn: () => Promise<void>) => {
      Object.defineProperty(HTMLImageElement.prototype, 'decode', {
        configurable: true,
        writable: true,
        value: fn,
      });
    };

    try {
      // 1. Spurious afterprint during pending decode aborts print WITHOUT opening false confirmation
      //    and a stale decode rejection from run #1 does not clobber run #2.
      TestBed.resetTestingModule();
      printSpy.mockReset();
      printSpy.mockImplementation(() => {});

      let rejectFirstDecode!: (reason?: unknown) => void;
      setImageDecode(
        () =>
          new Promise<void>((_, reject) => {
            rejectFirstDecode = reject;
          }),
      );

      const race = await setup();
      const firstPrintPromise = (
        race.fixture.debugElement.children[1].componentInstance as AssetPrintDialog
      ).print('labels');
      race.fixture.detectChanges();

      window.dispatchEvent(new Event('afterprint'));
      race.fixture.detectChanges();
      expect(race.el.textContent).not.toContain('Етикетки успішно надруковано?');

      // Start second print run with resolving decode
      setImageDecode(() => Promise.resolve());
      const secondPrintPromise = (
        race.fixture.debugElement.children[1].componentInstance as AssetPrintDialog
      ).print('labels');

      rejectFirstDecode(new Error('stale decode failed'));
      await firstPrintPromise;
      await secondPrintPromise;
      race.fixture.detectChanges();

      expect(printSpy).toHaveBeenCalledTimes(1);
      expect(document.documentElement.getAttribute('data-print-kind')).toBe('labels');
      expect(race.el.querySelector('[role="alert"]')).toBeNull();

      // Finish second print normally and verify post-destroy confirmPrinted resolution awaits cleanly
      window.dispatchEvent(new Event('afterprint'));
      race.fixture.detectChanges();
      expect(race.el.textContent).toContain('Етикетки успішно надруковано?');

      let resolveConfirm!: (ok: boolean) => void;
      race.serviceMock.setPrintConfirmation.mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveConfirm = resolve;
          }),
      );
      race.findButton('Так, усі надруковано')!.click();
      race.host.open.set(false);
      race.fixture.detectChanges();
      resolveConfirm(true);
      await race.fixture.whenStable();
    } finally {
      if (originalDecodeDesc) {
        Object.defineProperty(HTMLImageElement.prototype, 'decode', originalDecodeDesc);
      } else {
        delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).decode;
      }
    }
  });
});

describe('AssetPrintService.setPrintConfirmation', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('suppresses error signal on 401 while reporting non-401 HTTP failures', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });

    const service = TestBed.inject(AssetPrintService);
    const httpMock = TestBed.inject(HttpTestingController);

    const p401 = service.setPrintConfirmation(['asset-1'], true);
    httpMock
      .expectOne('/api/assets/print-confirmation')
      .flush({ error: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });
    expect(await p401).toBe(false);
    expect(service.error()).toBeNull();

    const p500 = service.setPrintConfirmation(['asset-1'], true);
    httpMock
      .expectOne('/api/assets/print-confirmation')
      .flush({ error: 'Server error' }, { status: 500, statusText: 'Internal Server Error' });
    expect(await p500).toBe(false);
    expect(service.error()).toContain('Не вдалося зберегти позначки');

    httpMock.verify();
  });
});
