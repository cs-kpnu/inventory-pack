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
  const defaultLabels = [
    makeLabel('a1', '10140001', 'Ноутбук Lenovo ThinkPad'),
    makeLabel('a2', '10140002', 'Проєктор Epson EB-X51', 'Придка В.О.'),
  ];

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
    expect(el.textContent).toContain('72×40');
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

  it('rounds manual dimensions, restores blank or invalid inputs on blur, toggles scaling, and resets to 72x40', async () => {
    const { fixture, el, findButton } = await setup();
    findButton('Налаштування')!.click();
    fixture.detectChanges();
    const resetBtn = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Скинути розмір до 72 × 40 мм"]',
    )!;
    const inputs = el.querySelectorAll<HTMLInputElement>(
      '#print-settings-sidebar input[type="number"]',
    );
    const scaleCheckbox = el.querySelector<HTMLInputElement>(
      '#print-settings-sidebar input[type="checkbox"]',
    )!;

    // Manual width rounded to nearest 0.5
    inputs[0].value = '60.3';
    inputs[0].dispatchEvent(new Event('input'));
    inputs[0].dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(inputs[0].value).toBe('60.5');
    expect(el.textContent).toContain('60.5×40 мм');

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
    expect(inputs[1].value).toBe('40');

    // Value that rounds to the current signal value still normalizes input text on blur
    inputs[0].value = '60.4';
    inputs[0].dispatchEvent(new Event('input'));
    inputs[0].dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(inputs[0].value).toBe('60.5');

    // Content scaling toggle
    expect(el.querySelector('.label-preview-card.scale-label-content')).toBeNull();
    scaleCheckbox.checked = true;
    scaleCheckbox.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(el.querySelector('.label-preview-card.scale-label-content')).not.toBeNull();

    // Reset restores 72x40 and unchecks scaleContent
    resetBtn.click();
    fixture.detectChanges();
    expect(inputs[0].value).toBe('72');
    expect(inputs[1].value).toBe('40');
    expect(scaleCheckbox.checked).toBe(false);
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

  it('runs label print, handles afterprint confirmation (all & partial), and displays saved message', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, el, serviceMock, findButton } = await setup();

    findButton('Друкувати (2)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(document.documentElement.getAttribute('data-print-kind')).toBe('labels');
    expect(document.documentElement.style.getPropertyValue('--thermal-label-width')).toBe('72mm');
    expect(printSpy).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();

    expect(document.documentElement.hasAttribute('data-print-kind')).toBe(false);
    expect(el.textContent).toContain('Етикетки успішно надруковано?');
    expect(el.querySelector('#print-settings-sidebar')).toBeNull();

    // Switch to partial confirmation and uncheck second label
    findButton('Частково…')!.click();
    fixture.detectChanges();
    const partialBoxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(partialBoxes.length).toBe(2);
    partialBoxes[1].checked = false;
    partialBoxes[1].dispatchEvent(new Event('change'));
    fixture.detectChanges();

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

  it('supports confirming all, disabling partial confirm at 0 selected, failed save, and fresh checklist snapshot', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, el, serviceMock, signals, findButton } = await setup();

    // Confirm all
    findButton('Друкувати (2)')!.click();
    await fixture.whenStable();
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();

    findButton('Так, усі надруковано')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(serviceMock.setPrintConfirmation).toHaveBeenCalledWith(['a1', 'a2'], true);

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

    // Partial: uncheck all -> disabled, failed save keeps confirmation open with alert
    findButton('Друкувати (1)')!.click();
    await fixture.whenStable();
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();

    findButton('Частково…')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el.querySelector('[role="dialog"]'));

    const box = el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(findButton('Підтвердити (0)')!.disabled).toBe(true);

    box.checked = true;
    box.dispatchEvent(new Event('change'));
    serviceMock.setPrintConfirmation.mockImplementationOnce(async () => {
      signals.error.set('Помилка збереження');
      return false;
    });
    fixture.detectChanges();

    findButton('Підтвердити (1)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain('Етикетки успішно надруковано?');
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(TestBed.inject(ToastService).toasts()[0]).toMatchObject({
      kind: 'error',
      detail: 'Помилка збереження',
    });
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
