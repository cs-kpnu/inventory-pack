import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  LedgerEntryDetailDto,
  LedgerEntryListResponse,
  LedgerSortBy,
  MvoSummaryDto,
  SortDirection,
  StatusFilter,
  SubaccountSummaryDto,
} from '../models/ledger-entry.model';

export interface LedgerQueryParams {
  page: number;
  pageSize: number;
  search?: string;
  status?: StatusFilter;
  mvo?: readonly string[];
  subaccount?: readonly string[];
  sortBy?: LedgerSortBy;
  sortDir?: SortDirection;
}

@Injectable({
  providedIn: 'root',
})
export class LedgerApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/ledger-entries';

  getEntries(query: LedgerQueryParams): Observable<LedgerEntryListResponse> {
    let params = new HttpParams()
      .set('page', query.page.toString())
      .set('pageSize', query.pageSize.toString());

    const trimmedSearch = query.search?.trim();
    if (trimmedSearch) {
      params = params.set('search', trimmedSearch);
    }

    if (query.status && query.status !== 'all') {
      params = params.set('status', query.status);
    }

    if (query.mvo) {
      for (const value of query.mvo) {
        const trimmed = value.trim();
        if (trimmed) {
          params = params.append('mvo', trimmed);
        }
      }
    }

    if (query.subaccount) {
      for (const value of query.subaccount) {
        const trimmed = value.trim();
        if (trimmed) {
          params = params.append('subaccount', trimmed);
        }
      }
    }

    const sortBy = query.sortBy ?? 'rowNumber';
    const sortDir = query.sortDir ?? 'asc';
    if (sortBy !== 'rowNumber' || sortDir !== 'asc') {
      params = params.set('sortBy', sortBy).set('sortDir', sortDir);
    }

    return this.http.get<LedgerEntryListResponse>(this.baseUrl, { params });
  }

  getEntryDetail(id: string): Observable<LedgerEntryDetailDto> {
    return this.http.get<LedgerEntryDetailDto>(`${this.baseUrl}/${id}`);
  }

  getMvos(): Observable<MvoSummaryDto[]> {
    return this.http.get<MvoSummaryDto[]>('/api/mvos');
  }

  getSubaccounts(mvo?: string | readonly string[]): Observable<SubaccountSummaryDto[]> {
    let params = new HttpParams();
    if (typeof mvo === 'string') {
      const trimmed = mvo.trim();
      if (trimmed) {
        params = params.set('mvo', trimmed);
      }
    } else if (Array.isArray(mvo)) {
      for (const value of mvo) {
        const trimmed = value.trim();
        if (trimmed) {
          params = params.append('mvo', trimmed);
        }
      }
    }
    return this.http.get<SubaccountSummaryDto[]>('/api/subaccounts', { params });
  }
}
