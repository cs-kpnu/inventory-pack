import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';
import { ToastService } from '../services/toast.service';
import { AssetImportService, ExcelImportProgress } from '../services/asset-import.service';
import { AuthService } from '../services/auth.service';
import { LedgerEntryService } from '../services/ledger-entry.service';
import { AuthUserDto } from '../models/auth.model';
import { ToastContainer } from './toast-container/toast-container';
import { ExcelImportModal } from './excel-import-modal/excel-import-modal';

describe('D3 Toast & Excel Import', () => {
  const adminUser: AuthUserDto = {
    id: '11111111-1111-1111-1111-111111111111',
    email: 'admin@kpnu.edu.ua',
    displayName: 'Адмін',
    role: 'Admin',
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ToastService auto-dismisses success, keeps error sticky, caps at 3 items, and clears active timers on dismiss', () => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({});
    const toast = TestBed.inject(ToastService);

    toast.showSuccess({ title: 'S1', durationMs: 5000 });
    toast.showError({ title: 'E1' });
    const s2 = toast.showSuccess({ title: 'S2', durationMs: 5000 });
    toast.showSuccess({ title: 'S3', durationMs: 5000 });

    // Max 3 toasts: S1 evicted along with its timer (only S2 and S3 timers remain)
    expect(toast.toasts().map((t) => t.title)).toEqual(['S3', 'S2', 'E1']);
    expect(vi.getTimerCount()).toBe(2);

    // Dismissing active S2 removes it and cancels its timer
    toast.dismiss(s2);
    expect(toast.toasts().map((t) => t.title)).toEqual(['S3', 'E1']);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(5100);
    expect(toast.toasts().map((t) => t.title)).toEqual(['E1']);
    expect(toast.toasts()[0].kind).toBe('error');
    expect(vi.getTimerCount()).toBe(0);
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

  it('AssetImportService emits uploading, processing, and done stages and handles total=0/empty body', () => {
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

    // 0-byte file with undefined/0 total does not produce NaN, and null body preserves error message
    const zeroEvents: ExcelImportProgress[] = [];
    let caughtError: unknown;
    service.importExcelWithProgress(new File([], 'empty.xlsx')).subscribe({
      next: (ev) => zeroEvents.push(ev),
      error: (err) => (caughtError = err),
    });

    const req2 = httpMock.expectOne('/api/assets/import');
    req2.event({ type: HttpEventType.UploadProgress, loaded: 0, total: 0 });
    req2.event({ type: HttpEventType.UploadProgress, loaded: 0 });
    req2.flush(null);

    expect(zeroEvents.every((e) => Number.isFinite(e.percent))).toBe(true);
    expect(service.getImportErrorMessage(caughtError)).toBe(
      'Сервер повернув порожню відповідь після імпорту.',
    );
    httpMock.verify();
  });

  it('AssetImportService maps HTTP error statuses and auto-closes uploadModalOpen on session loss', () => {
    const userSig = signal<AuthUserDto | null>(adminUser);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            currentUser: userSig.asReadonly(),
            isAdmin: computed(() => userSig()?.role === 'Admin'),
          },
        },
      ],
    });
    const service = TestBed.inject(AssetImportService);

    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 403 }))).toContain('адміністраторам');
    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 409 }))).toContain('вже імпортовано');
    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 415 }))).toContain('.xlsx');
    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 0 }))).toContain('зв’язатися');
    expect(
      service.getImportErrorMessage(new HttpErrorResponse({ status: 400, error: { detail: 'Некоректний файл' } })),
    ).toBe('Некоректний файл');

    service.openUploadModal();
    expect(service.uploadModalOpen()).toBe(true);
    userSig.set(null);
    expect(service.uploadModalOpen()).toBe(false);
  });

  it('ExcelImportModal validates .xlsx, tracks dragDepth, blocks dismiss while busy, handles errors, and restores focus', () => {
    const resetSpy = vi.fn();
    const userSig = signal<AuthUserDto | null>(adminUser);
    TestBed.configureTestingModule({
      imports: [ExcelImportModal],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            currentUser: userSig.asReadonly(),
            isAdmin: computed(() => userSig()?.role === 'Admin'),
          },
        },
        { provide: LedgerEntryService, useValue: { resetAfterImport: resetSpy } },
      ],
    });

    const importService = TestBed.inject(AssetImportService);
    const toastService = TestBed.inject(ToastService);
    const httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ExcelImportModal);

    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();

    try {
      importService.openUploadModal();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();

      // dragDepth keeps dragActive true while inside nested child elements
      const dragEv = { preventDefault: vi.fn() } as unknown as DragEvent;
      fixture.componentInstance.onDragEnter(dragEv);
      fixture.componentInstance.onDragEnter(dragEv);
      fixture.componentInstance.onDragLeave(dragEv);
      expect(fixture.componentInstance.dragActive()).toBe(true);
      fixture.componentInstance.onDragLeave(dragEv);
      expect(fixture.componentInstance.dragActive()).toBe(false);

      // Closing restores focus to previous activeElement
      fixture.componentInstance.requestClose();
      fixture.detectChanges();
      expect(document.activeElement).toBe(trigger);

      // Non-.xlsx file closes modal and emits sticky error toast
      importService.openUploadModal();
      fixture.detectChanges();
      fixture.componentInstance.handleFile(new File(['abc'], 'notes.txt'));
      fixture.detectChanges();
      expect(importService.uploadModalOpen()).toBe(false);
      expect(toastService.toasts()[0].kind).toBe('error');

      // HTTP error resets busy/progress and shows error toast
      importService.openUploadModal();
      fixture.detectChanges();
      fixture.componentInstance.handleFile(new File([new Uint8Array(512)], 'dup.xlsx'));
      fixture.detectChanges();
      httpMock.expectOne('/api/assets/import').flush(null, { status: 409, statusText: 'Conflict' });
      fixture.detectChanges();
      expect(fixture.componentInstance.busy()).toBe(false);
      expect(importService.uploadModalOpen()).toBe(false);
      expect(toastService.toasts()[0].detail).toContain('вже імпортовано');

      // Valid .xlsx with rejectedRows === 0 blocks Escape/backdrop/close while busy, emits toast without action button
      vi.useFakeTimers();
      importService.openUploadModal();
      fixture.detectChanges();
      fixture.componentInstance.handleFile(new File([new Uint8Array(1024)], 'kpnu.xlsx'));
      fixture.detectChanges();
      expect(fixture.componentInstance.busy()).toBe(true);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      (fixture.nativeElement.querySelector('[data-import-backdrop]') as HTMLElement).click();
      (fixture.nativeElement.querySelector('[data-import-close]') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(importService.uploadModalOpen()).toBe(true);

      httpMock.expectOne('/api/assets/import').flush({ importedLedgerEntries: 5, rejectedRows: 0 });
      expect(resetSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(importService.uploadModalOpen()).toBe(false);
      expect(toastService.toasts()[0].actionRoute).toBeUndefined();
      httpMock.verify();
    } finally {
      trigger.remove();
    }
  });
});
