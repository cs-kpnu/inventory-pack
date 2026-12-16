import { TestBed } from '@angular/core/testing';
import { HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { ToastService } from '../services/toast.service';
import { AssetImportService, ExcelImportProgress } from '../services/asset-import.service';

describe('D3 Shared Components & Services', () => {
  it('ToastService auto-dismisses success toasts and keeps error toasts sticky', () => {
    vi.useFakeTimers();
    try {
      TestBed.configureTestingModule({});
      const toast = TestBed.inject(ToastService);

      toast.showSuccess({ title: 'Збережено', durationMs: 5000 });
      toast.showError({ title: 'Помилка мережі' });
      expect(toast.toasts().length).toBe(2);

      vi.advanceTimersByTime(5100);
      expect(toast.toasts().length).toBe(1);
      expect(toast.toasts()[0].kind).toBe('error');
    } finally {
      vi.useRealTimers();
    }
  });

  it('AssetImportService emits uploading, processing, and done progress stages', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const service = TestBed.inject(AssetImportService);
    const httpMock = TestBed.inject(HttpTestingController);

    const file = new File([new Uint8Array(2048)], 'test.xlsx');
    const events: ExcelImportProgress[] = [];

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
    httpMock.verify();
  });
});
