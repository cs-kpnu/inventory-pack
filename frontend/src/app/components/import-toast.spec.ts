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

describe('Toast & Excel Import', () => {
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

  it('ToastService auto-dismisses success, keeps error sticky across eviction, pauses on hover, and clears active timers', () => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({});
    const toast = TestBed.inject(ToastService);

    // Sticky error placed first survives 3 subsequent success toasts (oldest success is evicted instead)
    toast.showError({ title: 'E1' });
    toast.showSuccess({ title: 'S1', durationMs: 5000 });
    const s2 = toast.showSuccess({ title: 'S2', durationMs: 5000 });
    const s3 = toast.showSuccess({ title: 'S3', durationMs: 5000 });

    expect(toast.toasts().map((t) => t.title)).toEqual(['S3', 'S2', 'E1']);
    expect(vi.getTimerCount()).toBe(2);

    // Dismissing active S2 removes it and cancels its timer
    toast.dismiss(s2);
    expect(toast.toasts().map((t) => t.title)).toEqual(['S3', 'E1']);
    expect(vi.getTimerCount()).toBe(1);

    // Pausing S3 stops countdown until resumed
    vi.advanceTimersByTime(2000);
    toast.pause(s3);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(toast.toasts().map((t) => t.title)).toEqual(['S3', 'E1']);

    toast.resume(s3);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(3100);
    expect(toast.toasts().map((t) => t.title)).toEqual(['E1']);
    expect(toast.toasts()[0].kind).toBe('error');
    expect(vi.getTimerCount()).toBe(0);

    toast.clearAll();
    expect(toast.toasts()).toEqual([]);
  });

  it('ToastService supports info toasts, monoDetail, and evicts info before success, warning, and error', () => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      imports: [ToastContainer],
      providers: [provideRouter([])],
    });
    const toast = TestBed.inject(ToastService);
    const fixture = TestBed.createComponent(ToastContainer);

    toast.showError({ title: 'E1' });
    toast.showWarning({ title: 'W1', durationMs: 7000 });
    toast.showSuccess({ title: 'S1', durationMs: 5000 });
    toast.showInfo({
      title: 'Дублікат',
      detail: 'Ноутбук Lenovo',
      monoDetail: '10140001 · UA1:11111111222233334444555566667777',
      durationMs: 3500,
    });

    // Adding info evicts success before warning and error
    expect(toast.toasts().map((t) => t.title)).toEqual(['Дублікат', 'W1', 'E1']);
    fixture.detectChanges();

    const firstToast = fixture.nativeElement.querySelector('[data-toast-item]') as HTMLElement;
    expect(firstToast.className).toContain('border-sky-500/50');
    expect(firstToast.querySelector('svg[lucideInfo]')).not.toBeNull();
    expect(firstToast.querySelector('[data-toast-mono-detail]')?.textContent?.trim()).toBe(
      '10140001 · UA1:11111111222233334444555566667777',
    );

    // Adding another success evicts info before warning and error
    toast.showSuccess({ title: 'S2', durationMs: 5000 });
    expect(toast.toasts().map((t) => t.title)).toEqual(['S2', 'W1', 'E1']);

    vi.advanceTimersByTime(5100);
    expect(toast.toasts().map((t) => t.title)).toEqual(['W1', 'E1']);
    toast.clearAll();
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

    const actionBtn = fixture.nativeElement.querySelector('[data-toast-action]') as HTMLButtonElement;
    actionBtn.click();
    fixture.detectChanges();

    expect(navSpy).toHaveBeenCalledWith('/rejected');
    expect(toast.toasts().length).toBe(0);
  });

  it('ToastService and ToastContainer support warning toasts with independent hover/focus pause, eviction priority, and onAction callbacks', () => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      imports: [ToastContainer],
      providers: [provideRouter([])],
    });
    const toast = TestBed.inject(ToastService);
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const onAction = vi.fn();

    const fixture = TestBed.createComponent(ToastContainer);
    toast.showWarning({
      title: 'Скан поза межами',
      detail: 'Усього: 2',
      actionLabel: 'У стрічку →',
      onAction,
      durationMs: 4000,
    });
    fixture.detectChanges();

    const item = fixture.nativeElement.querySelector('[data-toast-item]') as HTMLElement;
    expect(item.className).toContain('border-amber-500/50');
    expect(item.querySelector('svg[lucideAlertTriangle]')).not.toBeNull();

    // Hover + focus pause independently: mouseleave while still focused keeps toast paused until focusout
    vi.advanceTimersByTime(2000);
    item.dispatchEvent(new MouseEvent('mouseenter'));
    item.dispatchEvent(new FocusEvent('focusin'));
    item.dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(5000);
    expect(toast.toasts().length).toBe(1);

    // Focusout resumes remaining timer (~2000ms), then mouseenter re-pauses before clicking action
    item.dispatchEvent(new FocusEvent('focusout', { relatedTarget: document.body }));
    vi.advanceTimersByTime(1000);
    expect(toast.toasts().length).toBe(1);
    item.dispatchEvent(new MouseEvent('mouseenter'));

    // Clicking callback action dismisses toast and invokes onAction without navigating
    const actionBtn = item.querySelector('[data-toast-action]') as HTMLButtonElement;
    actionBtn.click();
    fixture.detectChanges();
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(navSpy).not.toHaveBeenCalled();
    expect(toast.toasts().length).toBe(0);

    // Eviction priority: oldest success is evicted before warning, warning before error
    toast.showError({ title: 'E1' });
    toast.showWarning({ title: 'W1', durationMs: 7000 });
    toast.showSuccess({ title: 'S1', durationMs: 5000 });
    toast.showSuccess({ title: 'S2', durationMs: 5000 });
    expect(toast.toasts().map((t) => t.title)).toEqual(['S2', 'W1', 'E1']);

    toast.showWarning({ title: 'W2', durationMs: 7000 });
    expect(toast.toasts().map((t) => t.title)).toEqual(['W2', 'W1', 'E1']);

    toast.showWarning({ title: 'W3', durationMs: 7000 });
    expect(toast.toasts().map((t) => t.title)).toEqual(['W3', 'W2', 'E1']);

    // Hover mouseleave resumes auto-dismiss cleanly
    toast.clearAll();
    toast.showWarning({ title: 'Сесію завершено', durationMs: 3000 });
    fixture.detectChanges();
    const wItem = fixture.nativeElement.querySelector('[data-toast-item]') as HTMLElement;
    vi.advanceTimersByTime(1000);
    wItem.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(5000);
    expect(toast.toasts().length).toBe(1);
    wItem.dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(2100);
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

    expect(zeroEvents.length).toBeGreaterThanOrEqual(2);
    expect(zeroEvents.every((e) => Number.isFinite(e.percent) && Number.isFinite(e.loadedKb))).toBe(true);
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

    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 401 }))).toContain('Сесія');
    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 403 }))).toContain('адміністраторам');
    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 409 }))).toContain('вже імпортовано');
    expect(service.getImportErrorMessage(new HttpErrorResponse({ status: 413 }))).toContain('занадто великий');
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

  it('ExcelImportModal traps Tab focus, restores focus after render, validates files, and resets cleanly on external close', async () => {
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
      await fixture.whenStable();

      const dialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
      const closeBtn = fixture.nativeElement.querySelector('[data-import-close]') as HTMLButtonElement;
      const dropzoneBtn = fixture.nativeElement.querySelector('[data-import-dropzone]') as HTMLButtonElement;
      expect(dialog).not.toBeNull();
      expect(document.activeElement).toBe(dropzoneBtn);

      // Tab wraps from dropzone (last focusable) to close button (first focusable), and Shift+Tab wraps back
      const tabEv = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      dialog.dispatchEvent(tabEv);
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
      expect(document.activeElement).toBe(dropzoneBtn);

      // dragDepth keeps dragActive true while inside nested child elements
      const dragEv = { preventDefault: vi.fn() } as unknown as DragEvent;
      fixture.componentInstance.onDragEnter(dragEv);
      fixture.componentInstance.onDragEnter(dragEv);
      fixture.componentInstance.onDragLeave(dragEv);
      expect(fixture.componentInstance.dragActive()).toBe(true);
      fixture.componentInstance.onDragLeave(dragEv);
      expect(fixture.componentInstance.dragActive()).toBe(false);

      // Closing genuinely restores focus back from dropzone/closeBtn to trigger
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

      // 0-byte .xlsx file is rejected upfront without making an HTTP request
      importService.openUploadModal();
      fixture.detectChanges();
      fixture.componentInstance.handleFile(new File([], 'empty.xlsx'));
      fixture.detectChanges();
      httpMock.expectNone('/api/assets/import');
      expect(importService.uploadModalOpen()).toBe(false);
      expect(toastService.toasts()[0].title).toBe('Файл порожній');

      // 401 Unauthorized does not spawn a duplicate sticky toast (authErrorInterceptor handles redirect)
      toastService.clearAll();
      importService.openUploadModal();
      fixture.detectChanges();
      fixture.componentInstance.handleFile(new File([new Uint8Array(512)], 'expired.xlsx'));
      fixture.detectChanges();
      httpMock.expectOne('/api/assets/import').flush(null, { status: 401, statusText: 'Unauthorized' });
      fixture.detectChanges();
      expect(toastService.toasts().length).toBe(0);

      // 409 HTTP error resets busy/progress and shows error toast
      importService.openUploadModal();
      fixture.detectChanges();
      fixture.componentInstance.handleFile(new File([new Uint8Array(512)], 'dup.xlsx'));
      fixture.detectChanges();
      httpMock.expectOne('/api/assets/import').flush(null, { status: 409, statusText: 'Conflict' });
      fixture.detectChanges();
      expect(fixture.componentInstance.busy()).toBe(false);
      expect(importService.uploadModalOpen()).toBe(false);
      expect(toastService.toasts()[0].detail).toContain('вже імпортовано');

      // External closeUploadModal() mid-upload cancels request and resets busy() so modal can be reopened
      importService.openUploadModal();
      fixture.detectChanges();
      fixture.componentInstance.handleFile(new File([new Uint8Array(1024)], 'abort.xlsx'));
      fixture.detectChanges();
      const abortReq = httpMock.expectOne('/api/assets/import');
      expect(fixture.componentInstance.busy()).toBe(true);
      importService.closeUploadModal();
      fixture.detectChanges();
      expect(abortReq.cancelled).toBe(true);
      expect(fixture.componentInstance.busy()).toBe(false);
      expect(fixture.componentInstance.progress()).toBeNull();

      // Valid .xlsx with rejectedRows > 0 blocks Escape/backdrop/close while busy, emits toast with /rejected action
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

      httpMock.expectOne('/api/assets/import').flush({ importedLedgerEntries: 5, rejectedRows: 2 });
      expect(resetSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(importService.uploadModalOpen()).toBe(false);
      expect(toastService.toasts()[0].actionRoute).toBe('/rejected');
      expect(toastService.toasts()[0].actionLabel).toContain('Переглянути відхилені');
      httpMock.verify();
    } finally {
      trigger.remove();
    }
  });
});
