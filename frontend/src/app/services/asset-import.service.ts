import { HttpClient, HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { filter, map, Observable, Subject, tap } from 'rxjs';

export interface AssetImportResponse {
  importedLedgerEntries: number;
  rejectedRows: number;
}

export type ExcelImportStage = 'idle' | 'uploading' | 'processing' | 'done';

export interface ExcelImportProgress {
  stage: ExcelImportStage;
  percent: number;
  loadedKb: number;
  totalKb: number;
  fileName: string;
  response?: AssetImportResponse;
}

@Injectable({
  providedIn: 'root',
})
export class AssetImportService {
  private readonly http = inject(HttpClient);
  private readonly importedSubject = new Subject<AssetImportResponse>();

  readonly imported$ = this.importedSubject.asObservable();
  readonly uploadModalOpen = signal(false);

  openUploadModal(): void {
    this.uploadModalOpen.set(true);
  }

  closeUploadModal(): void {
    this.uploadModalOpen.set(false);
  }

  importExcel(file: File): Observable<AssetImportResponse> {
    const formData = new FormData();
    formData.append('file', file, file.name);

    return this.http
      .post<AssetImportResponse>('/api/assets/import', formData)
      .pipe(tap((result) => this.importedSubject.next(result)));
  }

  importExcelWithProgress(file: File): Observable<ExcelImportProgress> {
    const formData = new FormData();
    formData.append('file', file, file.name);
    const totalKb = Math.max(1, Math.round(file.size / 1024));

    return this.http
      .post<AssetImportResponse>('/api/assets/import', formData, {
        reportProgress: true,
        observe: 'events',
      })
      .pipe(
        filter(
          (event) =>
            event.type === HttpEventType.Sent ||
            event.type === HttpEventType.UploadProgress ||
            event.type === HttpEventType.Response,
        ),
        map((event): ExcelImportProgress => {
          if (event.type === HttpEventType.Sent) {
            return {
              stage: 'uploading',
              percent: 5,
              loadedKb: 0,
              totalKb,
              fileName: file.name,
            };
          }

          if (event.type === HttpEventType.UploadProgress) {
            const total = event.total && event.total > 0 ? event.total : file.size;
            const ratio = total > 0 ? Math.min(1, event.loaded / total) : 0;
            const loadedKb = Math.min(totalKb, Math.round(ratio * totalKb));
            const rawPercent = Math.round(ratio * 100);
            if (rawPercent >= 100) {
              return {
                stage: 'processing',
                percent: 88,
                loadedKb: totalKb,
                totalKb,
                fileName: file.name,
              };
            }
            return {
              stage: 'uploading',
              percent: Math.max(5, Math.min(82, Math.round(ratio * 82))),
              loadedKb,
              totalKb,
              fileName: file.name,
            };
          }

          const response = event.body!;
          return {
            stage: 'done',
            percent: 100,
            loadedKb: totalKb,
            totalKb,
            fileName: file.name,
            response,
          };
        }),
        tap((progress) => {
          if (progress.stage === 'done' && progress.response) {
            this.importedSubject.next(progress.response);
          }
        }),
      );
  }

  getImportErrorMessage(error: unknown): string {
    if (!(error instanceof HttpErrorResponse)) {
      return 'Не вдалося імпортувати файл.';
    }

    if (error.status === 403) {
      return 'Імпорт Excel доступний лише адміністраторам.';
    }

    if (error.status === 409) {
      return 'Дані вже імпортовано. Повторний імпорт не підтримується.';
    }

    if (error.status === 415) {
      return 'Сервер підтримує лише файли Excel у форматі .xlsx.';
    }

    if (error.status === 0) {
      return 'Не вдалося зв’язатися із сервером. Перевірте з’єднання та спробуйте ще раз.';
    }

    const detail = (error.error as { detail?: unknown; error?: unknown } | null)?.detail;
    if (typeof detail === 'string' && detail.trim().length > 0) {
      return detail;
    }

    return 'Не вдалося імпортувати файл. Перевірте файл і спробуйте ще раз.';
  }
}
