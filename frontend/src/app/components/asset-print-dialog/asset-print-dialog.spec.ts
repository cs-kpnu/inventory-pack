import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { PrintableLabelItem } from '../../models/printable-label.model';
import { AssetPrintService } from '../../services/asset-print.service';
import { AssetPrintDialog } from './asset-print-dialog';

function makeLabel(id: string, code: string, name: string, mvo: string | null = 'Косінов С.В.'): PrintableLabelItem {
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
      generateAllQrs: vi.fn(options?.generateImpl ?? ((items: PrintableLabelItem[]) => Promise.resolve(items))),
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
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('renders Split Workbench with open sidebar, count badge, presets, and label preview cards', async () => {
    const { el, serviceMock } = await setup();

    expect(serviceMock.ensureSelectedDetailsLoaded).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('Друк QR-етикеток');
    expect(el.textContent).toContain('2 шт');
    expect(el.querySelector('#print-settings-sidebar')).not.toBeNull();
    expect(el.querySelector('.d3-workbench-dots')).not.toBeNull();

    expect(el.textContent).toContain('72×40');
    expect(el.textContent).toContain('58×40');
    expect(el.textContent).toContain('50×30');
    expect(el.textContent).toContain('#1 · 10140001');
    expect(el.textContent).toContain('#2 · 10140002');
    expect(el.querySelectorAll('.label-preview-card').length).toBe(2);
    expect(el.textContent).toContain('Список PDF');
    expect(el.textContent).toContain('Друкувати (2)');
  });

  it('toggles settings sidebar and switches to 2-column grid when more than 1 label is shown', async () => {
    const { fixture, el, findButton } = await setup();
    const toggleBtn = findButton('Налаштування')!;

    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[data-preview-list]')!.className).toContain('flex-col');

    toggleBtn.click();
    fixture.detectChanges();

    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(toggleBtn.getAttribute('aria-controls')).toBeNull();
    expect(el.querySelector('#print-settings-sidebar')).toBeNull();
    expect(el.querySelector('[data-preview-list]')!.className).toContain('lg:grid-cols-2');

    toggleBtn.click();
    fixture.detectChanges();
    expect(toggleBtn.getAttribute('aria-controls')).toBe('print-settings-sidebar');
    expect(el.querySelector('#print-settings-sidebar')).not.toBeNull();
  });

  it('applies presets, toggles MVO/scaling, rounds manual dimensions, and resets to 72x40', async () => {
    const { fixture, el, findButton } = await setup();
    const preset58 = findButton('58×40')!;
    const resetBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Скинути розмір до 72 × 40 мм"]')!;
    const inputs = el.querySelectorAll<HTMLInputElement>('#print-settings-sidebar input[type="number"]');
    const checkboxes = el.querySelectorAll<HTMLInputElement>('#print-settings-sidebar input[type="checkbox"]');

    preset58.click();
    fixture.detectChanges();
    expect(preset58.getAttribute('aria-pressed')).toBe('true');
    expect(inputs[0].value).toBe('58');
    expect(inputs[1].value).toBe('40');
    expect(el.textContent).toContain('58×40 мм');

    // Manual width rounded to nearest 0.5; invalid value restored on blur
    inputs[0].value = '60.3';
    inputs[0].dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.textContent).toContain('60.5×40 мм');

    inputs[0].value = '999';
    inputs[0].dispatchEvent(new Event('input'));
    inputs[0].dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(inputs[0].value).toBe('60.5');

    // MVO and scaling toggles (check preview card & thermal print sheet, not hidden A4 checklist)
    expect(el.querySelector('.label-preview-card .label-mvo')).toBeNull();
    expect(el.querySelector('#thermal-print-output .label-mvo')).toBeNull();
    checkboxes[0].checked = true;
    checkboxes[0].dispatchEvent(new Event('change'));
    checkboxes[1].checked = true;
    checkboxes[1].dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(el.querySelector('.label-preview-card .label-mvo')?.textContent).toContain('Косінов С.В.');
    expect(el.querySelector('#thermal-print-output .label-mvo')?.textContent).toContain('Косінов С.В.');
    expect(el.querySelector('.label-preview-card.scale-label-content')).not.toBeNull();

    // Reset restores 72x40 and unchecks scaleContent (keeps showMvo)
    resetBtn.click();
    fixture.detectChanges();
    expect(inputs[0].value).toBe('72');
    expect(inputs[1].value).toBe('40');
    expect(checkboxes[1].checked).toBe(false);
    expect(checkboxes[0].checked).toBe(true);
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
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Позначку друку збережено');
  });

  it('handles Escape by stopping propagation, closing confirmation first, then dismissing', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, host, el, findButton } = await setup();
    const windowSpy = vi.fn();
    window.addEventListener('keydown', windowSpy);

    try {
      findButton('Друкувати (2)')!.click();
      await fixture.whenStable();
      window.dispatchEvent(new Event('afterprint'));
      fixture.detectChanges();

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(windowSpy).not.toHaveBeenCalled();
      expect(host.dismissCount).toBe(0);
      expect(el.textContent).toContain('Друкувати (2)');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(windowSpy).not.toHaveBeenCalled();
      expect(host.dismissCount).toBe(1);
    } finally {
      window.removeEventListener('keydown', windowSpy);
    }
  });

  it('focuses dialog on open, restores focus on close, and cleans up print layout on destroy', async () => {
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
  });

  it('keeps single-column layout when only 1 label or width exceeds 80mm', async () => {
    const { fixture, el, findButton } = await setup({ labels: [defaultLabels[0]] });
    findButton('Налаштування')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-preview-list]')!.className).not.toContain('lg:grid-cols-2');

    TestBed.resetTestingModule();
    const wide = await setup();
    const widthInput = wide.el.querySelector<HTMLInputElement>('#print-settings-sidebar input[type="number"]')!;
    widthInput.value = '100';
    widthInput.dispatchEvent(new Event('input'));
    wide.findButton('Налаштування')!.click();
    wide.fixture.detectChanges();
    expect(wide.el.querySelector('[data-preview-list]')!.className).not.toContain('lg:grid-cols-2');
  });

  it('supports confirming all, disabling partial confirm at 0 selected, failed save, and focus on partial toggle', async () => {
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

    // Partial: uncheck all -> disabled, focus kept on dialog
    findButton('Друкувати (2)')!.click();
    await fixture.whenStable();
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();

    findButton('Частково…')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el.querySelector('[role="dialog"]'));

    const boxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    for (const box of boxes) {
      box.checked = false;
      box.dispatchEvent(new Event('change'));
    }
    fixture.detectChanges();
    expect(findButton('Підтвердити (0)')!.disabled).toBe(true);

    // Failed save leaves confirmation open and displays error
    boxes[0].checked = true;
    boxes[0].dispatchEvent(new Event('change'));
    serviceMock.setPrintConfirmation.mockImplementationOnce(async () => {
      signals.error.set('Помилка збереження');
      return false;
    });
    fixture.detectChanges();

    findButton('Підтвердити (1)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain('Етикетки успішно надруковано?');
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Помилка збереження');
  });

  it('does not open confirmation on checklist afterprint and ignores spurious afterprint', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, el, findButton } = await setup();

    // Spurious afterprint without active print does not open confirmation or clear external state
    document.documentElement.setAttribute('data-print-kind', 'external');
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Етикетки успішно надруковано?');
    expect(document.documentElement.getAttribute('data-print-kind')).toBe('external');

    // Checklist print afterprint
    findButton('Список PDF')!.click();
    await fixture.whenStable();
    window.dispatchEvent(new Event('afterprint'));
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Етикетки успішно надруковано?');
  });

  it('blocks dismiss while busy and traps Tab even when no focusable controls exist', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const { fixture, host, el, signals, findButton } = await setup();

    findButton('Друкувати (2)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    // Busy during active print
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    el.querySelector<HTMLElement>('.print-dialog-backdrop')!.click();
    expect(el.querySelector<HTMLButtonElement>('button[aria-label="Закрити"]')!.disabled).toBe(true);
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

  it('guards against print() errors, mid-print destroy, spurious afterprint during await, and late confirmPrinted', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {
      throw new Error('Print failed');
    });
    const { fixture, el, findButton } = await setup();

    findButton('Друкувати (2)')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Не вдалося відкрити друк');
    expect(document.documentElement.hasAttribute('data-print-kind')).toBe(false);

    // Mid-print destroy with rejecting image.decode() must not wipe newer instance's data-print-kind
    const originalDecodeDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
    const setImageDecode = (fn: () => Promise<void>) => {
      Object.defineProperty(HTMLImageElement.prototype, 'decode', {
        configurable: true,
        writable: true,
        value: fn,
      });
    };

    try {
      TestBed.resetTestingModule();
      printSpy.mockReset();
      let rejectDecode!: (reason?: unknown) => void;
      const rejectPromise = new Promise<void>((_, reject) => {
        rejectDecode = reject;
      });
      setImageDecode(() => rejectPromise);

      const inst = await setup();
      inst.findButton('Друкувати (2)')!.click();
      inst.fixture.detectChanges();

      inst.host.open.set(false);
      inst.fixture.detectChanges();
      document.documentElement.setAttribute('data-print-kind', 'labels');

      rejectDecode(new Error('decode failed'));
      await Promise.resolve();
      await Promise.resolve();

      expect(printSpy).not.toHaveBeenCalled();
      expect(document.documentElement.getAttribute('data-print-kind')).toBe('labels');
      document.documentElement.removeAttribute('data-print-kind');

      // Spurious afterprint during pending decode prevents window.print()
      TestBed.resetTestingModule();
      let resolveDecode!: () => void;
      const resolvePromise = new Promise<void>((resolve) => {
        resolveDecode = resolve;
      });
      setImageDecode(() => resolvePromise);
      const race = await setup();
      race.findButton('Друкувати (2)')!.click();
      race.fixture.detectChanges();

      window.dispatchEvent(new Event('afterprint'));
      race.fixture.detectChanges();
      resolveDecode();
      await Promise.resolve();
      await Promise.resolve();
      expect(printSpy).not.toHaveBeenCalled();

      // confirmPrinted resolving after destroy does not throw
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
      expect(() => resolveConfirm(true)).not.toThrow();
      await Promise.resolve();
    } finally {
      if (originalDecodeDesc) {
        Object.defineProperty(HTMLImageElement.prototype, 'decode', originalDecodeDesc);
      } else {
        delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).decode;
      }
    }
  });
});
