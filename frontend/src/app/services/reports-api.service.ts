import { HttpClient, HttpParams, HttpResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';

export type InventoryReportFormat = 'xlsx' | 'pdf' | 'csv';
export type InventoryReportSortBy = 'status' | 'code' | 'name';

export interface InventoryReportExportOptions {
  format: InventoryReportFormat;
  excludeUnlabeled: boolean;
  onlyDiscrepancies: boolean;
  includeMissingTags: boolean;
  includeOutOfScope: boolean;
  sortBy: InventoryReportSortBy;
}

@Injectable({
  providedIn: 'root',
})
export class ReportsApiService {
  private readonly http = inject(HttpClient);

  downloadSessionReport(
    sessionId: string,
    options: InventoryReportExportOptions,
  ): Observable<string> {
    const params = new HttpParams()
      .set('format', options.format)
      .set('excludeUnlabeled', String(options.excludeUnlabeled))
      .set('onlyDiscrepancies', String(options.onlyDiscrepancies))
      .set('includeMissingTags', String(options.includeMissingTags))
      .set('includeOutOfScope', String(options.includeOutOfScope))
      .set('sortBy', options.sortBy);

    return this.http
      .get(`/api/inventory-sessions/${encodeURIComponent(sessionId)}/report/export`, {
        params,
        observe: 'response',
        responseType: 'blob',
      })
      .pipe(
        map((response) => {
          const blob = response.body;
          if (!blob) {
            throw new Error('Сервер повернув порожній файл звіту.');
          }

          const fileName = this.resolveFileName(response, sessionId, options.format);
          this.triggerBrowserDownload(blob, fileName);
          return fileName;
        }),
      );
  }

  private resolveFileName(
    response: HttpResponse<Blob>,
    sessionId: string,
    format: InventoryReportFormat,
  ): string {
    const disposition = response.headers.get('content-disposition');
    if (disposition) {
      const utf8Match = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
      if (utf8Match?.[1]) {
        try {
          return decodeURIComponent(utf8Match[1].trim());
        } catch {
          // Fall through to standard filename parsing
        }
      }

      const plainMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
      if (plainMatch?.[1]) {
        return plainMatch[1].trim();
      }
    }

    const shortId = sessionId.replace(/-/g, '').slice(0, 8) || 'session';
    return `inventory-report-${shortId}.${format}`;
  }

  private triggerBrowserDownload(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
