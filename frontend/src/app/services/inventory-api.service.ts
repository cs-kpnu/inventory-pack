import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, map, Observable, of } from 'rxjs';
import {
  CreateInventorySessionRequest,
  InventorySessionDetailDto,
  InventorySessionSummaryDto,
  RecordInventoryScanRequest,
  RecordInventoryScanResponse,
} from '../models/inventory.model';

export interface MvoSummaryDto {
  mvo: string;
  ledgerEntryCount: number;
}

@Injectable({
  providedIn: 'root',
})
export class InventoryApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/inventory-sessions';

  getSessions(): Observable<InventorySessionSummaryDto[]> {
    return this.http.get<InventorySessionSummaryDto[]>(this.baseUrl);
  }

  getSession(id: string): Observable<InventorySessionDetailDto> {
    return this.http.get<InventorySessionDetailDto>(`${this.baseUrl}/${id}`);
  }

  createSession(request: CreateInventorySessionRequest): Observable<InventorySessionSummaryDto> {
    return this.http.post<InventorySessionSummaryDto>(this.baseUrl, request);
  }

  recordScan(
    sessionId: string,
    request: RecordInventoryScanRequest,
  ): Observable<RecordInventoryScanResponse> {
    return this.http.post<RecordInventoryScanResponse>(
      `${this.baseUrl}/${sessionId}/scans`,
      request,
    );
  }

  completeSession(sessionId: string): Observable<InventorySessionSummaryDto> {
    return this.http.patch<InventorySessionSummaryDto>(
      `${this.baseUrl}/${sessionId}/complete`,
      {},
    );
  }

  /**
   * Loads distinct MVOs from GET /api/mvos.
   * Returns null if the endpoint is unavailable (e.g., before PR #2A merges),
   * allowing the UI to fall back gracefully to a plain text MVO input.
   */
  getMvos(): Observable<MvoSummaryDto[] | null> {
    return this.http.get<unknown>('/api/mvos').pipe(
      map((response) => (Array.isArray(response) ? (response as MvoSummaryDto[]) : null)),
      catchError(() => of(null)),
    );
  }
}
