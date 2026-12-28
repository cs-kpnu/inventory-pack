import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  LedgerEntryDetailDto,
  LedgerEntryListResponse,
  LedgerPrintStatusFilter,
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
  printStatus?: LedgerPrintStatusFilter;
  mvo?: readonly string[];
  subaccount?: readonly string[];
  sortBy?: LedgerSortBy;
  sortDir?: SortDirection;
}

export interface LedgerMvoFacetQuery {
  search?: string;
  status?: StatusFilter;
  printStatus?: LedgerPrintStatusFilter;
  subaccount?: readonly string[];
}

export interface LedgerSubaccountFacetQuery {
  mvo?: readonly string[];
  search?: string;
  status?: StatusFilter;
  printStatus?: LedgerPrintStatusFilter;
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

    if (query.printStatus && query.printStatus !== 'all') {
      params = params.set('printStatus', query.printStatus);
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

  getMvos(filters?: LedgerMvoFacetQuery): Observable<MvoSummaryDto[]> {
    let params = new HttpParams();

    const trimmedSearch = filters?.search?.trim();
    if (trimmedSearch) {
      params = params.set('search', trimmedSearch);
    }

    if (filters?.status && filters.status !== 'all') {
      params = params.set('status', filters.status);
    }

    if (filters?.printStatus && filters.printStatus !== 'all') {
      params = params.set('printStatus', filters.printStatus);
    }

    if (filters?.subaccount) {
      for (const value of filters.subaccount) {
        const trimmed = value.trim();
        if (trimmed) {
          params = params.append('subaccount', trimmed);
        }
      }
    }

    return this.http.get<MvoSummaryDto[]>('/api/mvos', { params });
  }

  getSubaccounts(
    mvoOrFilters?: string | readonly string[] | LedgerSubaccountFacetQuery,
  ): Observable<SubaccountSummaryDto[]> {
    let params = new HttpParams();
    if (typeof mvoOrFilters === 'string') {
      const trimmed = mvoOrFilters.trim();
      if (trimmed) {
        params = params.set('mvo', trimmed);
      }
    } else if (isStringArray(mvoOrFilters)) {
      for (const value of mvoOrFilters) {
        const trimmed = value.trim();
        if (trimmed) {
          params = params.append('mvo', trimmed);
        }
      }
    } else if (mvoOrFilters) {
      const trimmedSearch = mvoOrFilters.search?.trim();
      if (trimmedSearch) {
        params = params.set('search', trimmedSearch);
      }

      if (mvoOrFilters.status && mvoOrFilters.status !== 'all') {
        params = params.set('status', mvoOrFilters.status);
      }

      if (mvoOrFilters.printStatus && mvoOrFilters.printStatus !== 'all') {
        params = params.set('printStatus', mvoOrFilters.printStatus);
      }

      if (mvoOrFilters.mvo) {
        for (const value of mvoOrFilters.mvo) {
          const trimmed = value.trim();
          if (trimmed) {
            params = params.append('mvo', trimmed);
          }
        }
      }
    }
    return this.http.get<SubaccountSummaryDto[]>('/api/subaccounts', { params });
  }
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value);
}
