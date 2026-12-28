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

    return {
      fixture,
      host: fixture.componentInstance,
      el,
      downloadSpy,
      toast,
    };
  }

  it('defaults to xlsx, status sort, excludeUnlabeled=true, and both detail sections enabled', () => {
    const { fixture, el, downloadSpy, toast } = setup();

    expect(el.textContent).toContain('Річна інвентаризація — ауд. 204');

    const downloadBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Завантажити звіт'),
    )!;
    downloadBtn.click();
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

  it('passes selected format, sort order, and section toggles to ReportsApiService', () => {
    const { fixture, el, downloadSpy } = setup(() => of('inventory-report-11111111.pdf'));

    const pdfRadio = el.querySelector<HTMLInputElement>('input[type="radio"][value="pdf"]')!;
    pdfRadio.checked = true;
    pdfRadio.dispatchEvent(new Event('change'));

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

    const downloadBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Завантажити звіт'),
    )!;
    downloadBtn.click();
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

  it('parses Ukrainian error message from Blob HTTP error response and shows error toast (skipping 401)', async () => {
    const blob = new Blob(
      [JSON.stringify({ error: 'Сесію інвентаризації не знайдено.' })],
      { type: 'application/json' },
    );
    const httpError = new HttpErrorResponse({
      status: 404,
      error: blob,
    });

    const { fixture, el, downloadSpy, toast } = setup(() => throwError(() => httpError));

    const downloadBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Завантажити звіт'),
    )!;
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
    const { fixture, host, el } = setup(() => pending$.asObservable());

    const downloadBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Завантажити звіт'),
    )!;
    downloadBtn.click();
    fixture.detectChanges();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(host.dismissCount).toBe(0);

    pending$.next('inventory-report-11111111.xlsx');
    pending$.complete();
    fixture.detectChanges();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(host.dismissCount).toBe(1);
  });

  it('disables includeOutOfScope when csv format is selected and sends includeOutOfScope=false', () => {
    const { fixture, el, downloadSpy } = setup(() => of('inventory-report-11111111.csv'));

    const csvRadio = el.querySelector<HTMLInputElement>('input[type="radio"][value="csv"]')!;
    csvRadio.checked = true;
    csvRadio.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    const checkboxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes[3].disabled).toBe(true);
    expect(checkboxes[3].checked).toBe(false);

    const downloadBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Завантажити звіт'),
    )!;
    downloadBtn.click();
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
