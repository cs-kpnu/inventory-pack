import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import {
  InventoryReportExportOptions,
  ReportsApiService,
} from '../../services/reports-api.service';
import { ToastService } from '../../services/toast.service';
import { InventoryExportDialog } from './inventory-export-dialog';

@Component({
  imports: [InventoryExportDialog],
  template: `
    <app-inventory-export-dialog
      (dismiss)="onDismiss()"
      [sessionId]="sessionId()"
      [sessionTitle]="sessionTitle()"
    />
  `,
})
class TestHost {
  readonly sessionId = signal('11111111-2222-3333-4444-555555555555');
  readonly sessionTitle = signal('Річна інвентаризація — ауд. 204');
  dismissCount = 0;

  onDismiss(): void {
    this.dismissCount++;
  }
}

describe('InventoryExportDialog', () => {
  function setup(downloadImpl?: (id: string, opts: InventoryReportExportOptions) => Observable<string>) {
    const downloadSpy = vi.fn(
      downloadImpl ?? (() => of('inventory-report-11111111.xlsx')),
    );

    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [
        {
          provide: ReportsApiService,
          useValue: {
            downloadSessionReport: downloadSpy,
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(TestHost);
    const toast = TestBed.inject(ToastService);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const expandAccordion = () => {
      const toggle = el.querySelector<HTMLButtonElement>('[data-advanced-options-toggle]')!;
      if (toggle.getAttribute('aria-expanded') !== 'true') {
        toggle.click();
        fixture.detectChanges();
      }
      return toggle;
    };

    const getDownloadBtn = () =>
      Array.from(el.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Завантажити звіт'),
      )!;

    return {
      fixture,
      host: fixture.componentInstance,
      el,
      downloadSpy,
      toast,
      expandAccordion,
      getDownloadBtn,
    };
  }

  it('defaults to collapsed flat accordion with xlsx, status sort, excludeUnlabeled=true, and both detail sections enabled', () => {
    const { fixture, el, downloadSpy, toast, getDownloadBtn } = setup();

    expect(el.textContent).toContain('Річна інвентаризація — ауд. 204');

    const toggle = el.querySelector<HTMLButtonElement>('[data-advanced-options-toggle]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('report-advanced-options');
    expect(el.querySelector('[data-advanced-options-panel]')).toBeNull();
    expect(el.querySelector('[data-options-status]')?.textContent?.trim()).toBe('За замовчуванням');

    getDownloadBtn().click();
    fixture.detectChanges();

    expect(downloadSpy).toHaveBeenCalledWith('11111111-2222-3333-4444-555555555555', {
      format: 'xlsx',
      excludeUnlabeled: true,
      onlyDiscrepancies: false,
      includeMissingTags: true,
      includeOutOfScope: true,
      sortBy: 'status',
    });
    expect(el.querySelector('[role="status"]')).toBeNull();
    expect(toast.toasts()[0]).toMatchObject({
      kind: 'success',
      title: 'Звіт сформовано та завантажено',
      monoDetail: 'inventory-report-11111111.xlsx',
    });
  });

  it('expands accordion, tracks customized count, and passes selected format, sort order, and toggles to ReportsApiService', () => {
    const { fixture, el, downloadSpy, expandAccordion, getDownloadBtn } = setup(() =>
      of('inventory-report-11111111.pdf'),
    );

    const pdfRadio = el.querySelector<HTMLInputElement>('input[type="radio"][value="pdf"]')!;
    pdfRadio.checked = true;
    pdfRadio.dispatchEvent(new Event('change'));

    const toggle = expandAccordion();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[data-advanced-options-panel]')).not.toBeNull();
    expect(el.querySelector('[data-options-status]')?.textContent?.trim()).toBe('За замовчуванням');

    const sortSelect = el.querySelector<HTMLSelectElement>('select#report-sort-select')!;
    sortSelect.value = 'code';
    sortSelect.dispatchEvent(new Event('change'));

    const checkboxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    checkboxes[0].checked = false;
    checkboxes[0].dispatchEvent(new Event('change'));

    checkboxes[1].checked = true;
    checkboxes[1].dispatchEvent(new Event('change'));

    checkboxes[2].checked = false;
    checkboxes[2].dispatchEvent(new Event('change'));

    checkboxes[3].checked = false;
    checkboxes[3].dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(el.querySelector('[data-options-status]')?.textContent?.trim()).toBe('Змінено (5)');

    getDownloadBtn().click();
    fixture.detectChanges();

    expect(downloadSpy).toHaveBeenCalledWith('11111111-2222-3333-4444-555555555555', {
      format: 'pdf',
      excludeUnlabeled: false,
      onlyDiscrepancies: true,
      includeMissingTags: false,
      includeOutOfScope: false,
      sortBy: 'code',
    });
  });

  it('opens, positions, switches, and dismisses floating (i) info popup without toggling sibling checkbox', () => {
    const { fixture, host, el, expandAccordion } = setup();
    const toggle = expandAccordion();

    const checkboxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[1].checked).toBe(false);

    const infoFirst = el.querySelector<HTMLButtonElement>('[data-info-toggle="excludeUnlabeled"]')!;
    const infoSecond = el.querySelector<HTMLButtonElement>('[data-info-toggle="onlyDiscrepancies"]')!;
    expect(infoFirst.getAttribute('aria-expanded')).toBe('false');
    expect(infoFirst.closest('label')).toBeNull();

    // Stub button rect to simulate a desktop viewport button position
    vi.spyOn(infoFirst, 'getBoundingClientRect').mockReturnValue({
      top: 400,
      bottom: 428,
      left: 840,
      right: 868,
      width: 28,
      height: 28,
      x: 840,
      y: 400,
      toJSON: () => ({}),
    });

    // Open first floating popup -> checkbox state unchanged, rendered outside transformed section
    infoFirst.click();
    fixture.detectChanges();

    const popupFirst = el.querySelector<HTMLElement>('[data-info-popup="excludeUnlabeled"]')!;
    expect(popupFirst).not.toBeNull();
    expect(popupFirst.getAttribute('role')).toBe('tooltip');
    expect(popupFirst.closest('section')).toBeNull();
    expect(popupFirst.style.top).toMatch(/^\d+px$/);
    expect(popupFirst.style.left).toMatch(/^\d+px$/);
    expect(infoFirst.getAttribute('aria-expanded')).toBe('true');
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[0].getAttribute('aria-describedby')).toBe('report-option-info-excludeUnlabeled');

    // Clicking inside popup keeps it open
    popupFirst.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[data-info-popup="excludeUnlabeled"]')).not.toBeNull();

    // Switch to second floating popup -> first closes, checkboxes unchanged
    infoSecond.click();
    fixture.detectChanges();
    expect(infoFirst.getAttribute('aria-expanded')).toBe('false');
    expect(infoSecond.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[data-info-popup="excludeUnlabeled"]')).toBeNull();
    expect(el.querySelector('[data-info-popup="onlyDiscrepancies"]')).not.toBeNull();
    expect(checkboxes[1].checked).toBe(false);

    // Click second info button again -> closes
    infoSecond.click();
    fixture.detectChanges();
    expect(infoSecond.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('[data-info-popup="onlyDiscrepancies"]')).toBeNull();

    // Outside click inside dialog closes popup without dismissing dialog
    infoFirst.click();
    fixture.detectChanges();
    el.querySelector('[data-export-dialog-body]')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    fixture.detectChanges();
    expect(el.querySelector('[data-info-popup]')).toBeNull();
    expect(host.dismissCount).toBe(0);

    // Backdrop click while popup is open closes popup only (not the dialog)
    infoFirst.click();
    fixture.detectChanges();
    const backdrop = el.querySelector<HTMLElement>('[appBackdropDismiss]')!;
    backdrop.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    fixture.detectChanges();
    expect(el.querySelector('[data-info-popup]')).toBeNull();
    expect(host.dismissCount).toBe(0);

    // Escape closes popup first; second Escape dismisses dialog
    infoFirst.click();
    fixture.detectChanges();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(el.querySelector('[data-info-popup]')).toBeNull();
    expect(host.dismissCount).toBe(0);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(host.dismissCount).toBe(1);

    // Scrolling dialog body closes popup
    infoFirst.click();
    fixture.detectChanges();
    el.querySelector('[data-export-dialog-body]')!.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(el.querySelector('[data-info-popup]')).toBeNull();

    // Collapsing accordion closes popup cleanly
    infoFirst.click();
    fixture.detectChanges();
    toggle.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-advanced-options-panel]')).toBeNull();
    expect(el.querySelector('[data-info-popup]')).toBeNull();
    toggle.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-info-popup]')).toBeNull();
  });

  it('preserves selected sortBy value visually when collapsing and re-expanding the accordion', () => {
    const { fixture, el, expandAccordion } = setup();
    const toggle = expandAccordion();

    const sortSelect = el.querySelector<HTMLSelectElement>('select#report-sort-select')!;
    sortSelect.value = 'code';
    sortSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(sortSelect.value).toBe('code');

    toggle.click();
    fixture.detectChanges();
    expect(el.querySelector('select#report-sort-select')).toBeNull();

    toggle.click();
    fixture.detectChanges();
    const reopenedSelect = el.querySelector<HTMLSelectElement>('select#report-sort-select')!;
    expect(reopenedSelect.value).toBe('code');
  });

  it('parses Ukrainian error message from Blob HTTP error response and shows error toast (skipping 401)', async () => {
    const blob = new Blob(
      [JSON.stringify({ error: 'Сесію інвентаризації не знайдено.' })],
      { type: 'application/json' },
    );
    const httpError = new HttpErrorResponse({
      status: 404,
      error: blob,
    });

    const { fixture, el, downloadSpy, toast, getDownloadBtn } = setup(() =>
      throwError(() => httpError),
    );

    const downloadBtn = getDownloadBtn();
    downloadBtn.click();

    await new Promise((resolve) => setTimeout(resolve, 10));
    fixture.detectChanges();

    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(toast.toasts()[0]).toMatchObject({
      kind: 'error',
      title: 'Не вдалося сформувати звіт',
      detail: 'Сесію інвентаризації не знайдено.',
    });

    toast.clearAll();
    downloadSpy.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 401 })),
    );
    downloadBtn.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);
  });

  it('blocks dismiss while downloading and emits dismiss on Escape when idle', () => {
    const pending$ = new Subject<string>();
    const { fixture, host, getDownloadBtn } = setup(() => pending$.asObservable());

    getDownloadBtn().click();
    fixture.detectChanges();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(host.dismissCount).toBe(0);

    pending$.next('inventory-report-11111111.xlsx');
    pending$.complete();
    fixture.detectChanges();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(host.dismissCount).toBe(1);
  });

  it('disables includeOutOfScope when csv format is selected, ignores it in customized count, and sends includeOutOfScope=false', () => {
    const { fixture, el, downloadSpy, expandAccordion, getDownloadBtn } = setup(() =>
      of('inventory-report-11111111.csv'),
    );

    expandAccordion();
    const checkboxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    checkboxes[3].checked = false;
    checkboxes[3].dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(el.querySelector('[data-options-status]')?.textContent?.trim()).toBe('Змінено (1)');

    const csvRadio = el.querySelector<HTMLInputElement>('input[type="radio"][value="csv"]')!;
    csvRadio.checked = true;
    csvRadio.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(checkboxes[3].disabled).toBe(true);
    expect(checkboxes[3].checked).toBe(false);
    expect(el.querySelector('[data-options-status]')?.textContent?.trim()).toBe('За замовчуванням');

    // Info icon remains accessible even while CSV disables the checkbox
    const infoOutOfScope = el.querySelector<HTMLButtonElement>('[data-info-toggle="includeOutOfScope"]')!;
    expect(infoOutOfScope.disabled).toBe(false);
    infoOutOfScope.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-info-popup="includeOutOfScope"]')?.textContent).toContain(
      'У форматі CSV цей розділ недоступний.',
    );

    getDownloadBtn().click();
    fixture.detectChanges();

    expect(downloadSpy).toHaveBeenCalledWith('11111111-2222-3333-4444-555555555555', {
      format: 'csv',
      excludeUnlabeled: true,
      onlyDiscrepancies: false,
      includeMissingTags: true,
      includeOutOfScope: false,
      sortBy: 'status',
    });
  });
});
