import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';
import { ToastService } from '../services/toast.service';
import { AssetImportService, ExcelImportProgress } from '../services/asset-import.service';
import { AuthService } from '../services/auth.service';
import { LedgerEntryService } from '../services/ledger-entry.service';
import { ToastContainer } from './toast-container/toast-container';
import { ExcelImportModal } from './excel-import-modal/excel-import-modal';

describe('D3 Toast & Excel Import', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ToastService auto-dismisses success, keeps error sticky, caps at 3 items, and clears timers on dismiss', () => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({});
    const toast = TestBed.inject(ToastService);

    const s1 = toast.showSuccess({ title: 'S1', durationMs: 5000 });
    toast.showError({ title: 'E1' });
    toast.showSuccess({ title: 'S2', durationMs: 5000 });
    toast.showSuccess({ title: 'S3', durationMs: 5000 });

    // Max 3 toasts: S1 was evicted
    expect(toast.toasts().map((t) => t.title)).toEqual(['S3', 'S2', 'E1']);

    toast.dismiss(s1);
    expect(toast.toasts().length).toBe(3);

    vi.advanceTimersByTime(5100);
    expect(toast.toasts().map((t) => t.title)).toEqual(['E1']);
    expect(toast.toasts()[0].kind).toBe('error');
  });

  it('ToastContainer navigates and dismisses when action button is clicked', () => {
    TestBed.configureTestingModule({
      imports: [ToastContainer],
      providers: [provideRouter([])],
    });
    const toast = TestBed.inject(ToastService);
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

    const fixture = TestBed.createComponent(ToastContainer);
    toast.showSuccess({
      title: 'Імпорт завершено',
      actionLabel: 'Переглянути відхилені →',
      actionRoute: '/rejected',
    });
    fixture.detectChanges();

    const actionBtn = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    actionBtn.click();
    fixture.detectChanges();

    expect(navSpy).toHaveBeenCalledWith('/rejected');
    expect(toast.toasts().length).toBe(0);
  });

  it('AssetImportService emits uploading, processing, and done stages and notifies imported$', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const service = TestBed.inject(AssetImportService);
    const httpMock = TestBed.inject(HttpTestingController);

    const file = new File([new Uint8Array(2048)], 'test.xlsx');
    const events: ExcelImportProgress[] = [];
    const imported: Array<{ importedLedgerEntries: number; rejectedRows: number }> = [];

    service.imported$.subscribe((res) => imported.push(res));
    service.importExcelWithProgress(file).subscribe((ev) => events.push(ev));

    const req = httpMock.expectOne('/api/assets/import');
    expect(req.request.reportProgress).toBe(true);

    req.event({ type: HttpEventType.UploadProgress, loaded: 1024, total: 2048 });
    req.event({ type: HttpEventType.UploadProgress, loaded: 2048, total: 2048 });
    req.flush({ importedLedgerEntries: 10, rejectedRows: 2 });

    expect(events.some((e) => e.stage === 'uploading')).toBe(true);
    expect(events.some((e) => e.stage === 'processing')).toBe(true);
    expect(events[events.length - 1]).toMatchObject({
      stage: 'done',
      percent: 100,
      response: { importedLedgerEntries: 10, rejectedRows: 2 },
    });
    expect(imported).toEqual([{ importedLedgerEntries: 10, rejectedRows: 2 }]);
    httpMock.verify();
  });

  it('AssetImportService maps HTTP error statuses to Ukrainian messages', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const service = TestBed.inject(AssetImportService);

    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 403 }))).toContain('адміністраторам');
    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 409 }))).toContain('вже імпортовано');
    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 415 }))).toContain('.xlsx');
    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 0 }))).toContain('зв’язатися');
    expect(
      service.getImportErrorMessage(new HttpErrorResponse({ status: 400, error: { detail: 'Некоректний файл' } })),
    ).toBe('Некоректний файл');
  });

  it('ExcelImportModal rejects non-.xlsx files with error toast and blocks Escape while busy', () => {
    const resetSpy = vi.fn();
    TestBed.configureTestingModule({
      imports: [ExcelImportModal],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { isAdmin: signal(true).asReadonly() } },
        { provide: LedgerEntryService, useValue: { resetAfterImport: resetSpy } },
      ],
    });

    const importService = TestBed.inject(AssetImportService);
    const toastService = TestBed.inject(ToastService);
    const httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ExcelImportModal);

    importService.openUploadModal();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();

    // Non-.xlsx file closes modal and emits sticky error toast
    fixture.componentInstance.handleFile(new File(['abc'], 'notes.txt'));
    fixture.detectChanges();
    expect(importService.uploadModalOpen()).toBe(false);
    expect(toastService.toasts()[0].kind).toBe('error');

    // Valid .xlsx starts upload and blocks Escape while busy
    vi.useFakeTimers();
    importService.openUploadModal();
    fixture.detectChanges();
    fixture.componentInstance.handleFile(new File([new Uint8Array(1024)], 'kpnu.xlsx'));
    fixture.detectChanges();
    expect(fixture.componentInstance.busy()).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(importService.uploadModalOpen()).toBe(true);

    const req = httpMock.expectOne('/api/assets/import');
    req.flush({ importedLedgerEntries: 5, rejectedRows: 1 });
    expect(resetSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(400);
    fixture.detectChanges();
    expect(importService.uploadModalOpen()).toBe(false);
    expect(toastService.toasts()[0]).toMatchObject({
      kind: 'success',
      actionRoute: '/rejected',
    });
    httpMock.verify();
  });
});
