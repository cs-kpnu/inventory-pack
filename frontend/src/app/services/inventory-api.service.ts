import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { catchError, map, Observable, of } from 'rxjs';
import {
  CreateInventorySessionRequest,
  InventoryItemTagsResponse,
  InventoryReconciliationListResponse,
  InventoryScanFeedResponse,
  InventorySessionDetailDto,
  InventorySessionItemsQuery,
  InventorySessionScansQuery,
  InventorySessionSummaryDto,
  RecordInventoryScanRequest,
  RecordInventoryScanResponse,
} from '../models/inventory.model';

export interface MvoSummaryDto {
  mvo: string;
  ledgerEntryCount: number;
}

interface WorkspaceBaseQuery {
  search?: string;
  mvo?: readonly string[];
  subaccount?: readonly string[];
  sortBy?: string;
  sortDir?: string;
  page?: number;
  pageSize?: number;
}

function appendListParams(
  params: HttpParams,
  key: string,
  values?: readonly string[],
): HttpParams {
  if (!values) {
    return params;
  }
  let next = params;
  for (const raw of values) {
    const trimmed = raw.trim();
    if (trimmed) {
      next = next.append(key, trimmed);
    }
  }
  return next;
}

function buildWorkspaceBaseParams(query: WorkspaceBaseQuery): HttpParams {
  let params = new HttpParams();
  const search = query.search?.trim();
  if (search) {
    params = params.set('search', search);
  }
  params = appendListParams(params, 'mvo', query.mvo);
  params = appendListParams(params, 'subaccount', query.subaccount);
  if (query.sortBy) {
    params = params.set('sortBy', query.sortBy);
  }
  if (query.sortDir) {
    params = params.set('sortDir', query.sortDir);
  }
  if (query.page !== undefined) {
    params = params.set('page', String(query.page));
  }
  if (query.pageSize !== undefined) {
    params = params.set('pageSize', String(query.pageSize));
  }
  return params;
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

  getSessionItems(
    sessionId: string,
    query: InventorySessionItemsQuery = {},
  ): Observable<InventoryReconciliationListResponse> {
    let params = buildWorkspaceBaseParams(query);
    if (query.status && query.status !== 'all') {
      params = params.set('status', query.status);
    }
    return this.http.get<InventoryReconciliationListResponse>(
      `${this.baseUrl}/${sessionId}/items`,
      { params },
    );
  }

  getItemTags(sessionId: string, ledgerEntryId: string): Observable<InventoryItemTagsResponse> {
    return this.http.get<InventoryItemTagsResponse>(
      `${this.baseUrl}/${sessionId}/items/${ledgerEntryId}/tags`,
    );
  }

  getSessionScans(
    sessionId: string,
    query: InventorySessionScansQuery = {},
  ): Observable<InventoryScanFeedResponse> {
    let params = buildWorkspaceBaseParams(query);
    if (query.outcome && query.outcome !== 'all') {
      params = params.set('outcome', query.outcome);
    }
    params = appendListParams(params, 'scanner', query.scanner);
    return this.http.get<InventoryScanFeedResponse>(`${this.baseUrl}/${sessionId}/scans`, {
      params,
    });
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

  deleteScan(sessionId: string, scanId: string): Observable<InventorySessionSummaryDto> {
    return this.http.delete<InventorySessionSummaryDto>(
      `${this.baseUrl}/${sessionId}/scans/${scanId}`,
    );
  }

  completeSession(sessionId: string): Observable<InventorySessionSummaryDto> {
    return this.http.patch<InventorySessionSummaryDto>(
      `${this.baseUrl}/${sessionId}/complete`,
      {},
    );
  }

  reopenSession(sessionId: string): Observable<InventorySessionSummaryDto> {
    return this.http.post<InventorySessionSummaryDto>(`${this.baseUrl}/${sessionId}/reopen`, {});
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
