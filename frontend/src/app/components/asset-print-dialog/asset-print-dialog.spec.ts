import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { PrintableLabelItem } from '../../models/printable-label.model';
import { AssetPrintService } from '../../services/asset-print.service';
import { AssetPrintDialog } from './asset-print-dialog';

function makeLabel(id: string, code: string, name: string, mvo: string | null = 'Косінов С.В.'): PrintableLabelItem {
  return {
    assetId: id,
    payload: `UA1:${id.padEnd(32, '0')}`,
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
    expect(el.querySelector('#print-settings-sidebar')).toBeNull();
    expect(el.querySelector('[data-preview-list]')!.className).toContain('lg:grid-cols-2');

    toggleBtn.click();
    fixture.detectChanges();
    expect(el.querySelector('#print-settings-sidebar')).not.toBeNull();
  });

  it('applies presets, toggles MVO/scaling, rounds manual dimensions, and resets to 72x40', async () => {
    const { fixture, el, findButton } = await setup();
    const preset58 = findButton('58×40')!;
    const resetBtn = el.querySelector<HTMLButtonElement>('button[title="Скинути до 72 × 40 мм"]')!;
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
});
