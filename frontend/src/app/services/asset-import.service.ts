import { HttpClient, HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { computed, inject, Injectable, linkedSignal } from '@angular/core';
import { filter, map, Observable, Subject, tap } from 'rxjs';
import { AuthService } from './auth.service';

export interface AssetImportResponse {
  importedLedgerEntries: number;
  rejectedRows: number;
}

export type ExcelImportStage = 'uploading' | 'processing' | 'done';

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
  private readonly authService = inject(AuthService, { optional: true });
  private readonly importedSubject = new Subject<AssetImportResponse>();
  private readonly adminSessionKey = computed(() => {
    if (!this.authService) {
      return null;
    }
    return this.authService.isAdmin() ? (this.authService.currentUser()?.id ?? null) : null;
  });

  readonly imported$ = this.importedSubject.asObservable();
  readonly uploadModalOpen = linkedSignal({
    source: this.adminSessionKey,
    computation: () => false,
  });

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
            if (ratio >= 1) {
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

          if (!event.body) {
            throw new Error('Сервер повернув порожню відповідь після імпорту.');
          }

          return {
            stage: 'done',
            percent: 100,
            loadedKb: totalKb,
            totalKb,
            fileName: file.name,
            response: event.body,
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
      if (error instanceof Error && error.message.trim().length > 0) {
        return error.message.trim();
      }
      return 'Не вдалося імпортувати файл.';
    }

    if (error.status === 401) {
      return 'Сесія завершилася. Увійдіть повторно.';
    }

    if (error.status === 403) {
      return 'Імпорт Excel доступний лише адміністраторам.';
    }

    if (error.status === 409) {
      return 'Дані вже імпортовано. Повторний імпорт не підтримується.';
    }

    if (error.status === 413) {
      return 'Файл занадто великий для завантаження на сервер.';
    }

    if (error.status === 415) {
      return 'Сервер підтримує лише файли Excel у форматі .xlsx.';
    }

    if (error.status === 0) {
      return 'Не вдалося зв’язатися із сервером. Перевірте з’єднання та спробуйте ще раз.';
    }

    const detail = (error.error as { detail?: unknown } | null)?.detail;
    return typeof detail === 'string' && detail.trim().length > 0
      ? detail.trim()
      : 'Не вдалося імпортувати файл. Перевірте файл і спробуйте ще раз.';
  }
}
