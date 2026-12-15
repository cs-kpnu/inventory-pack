import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  RejectedRowListResponse,
  RejectionReasonFilter,
} from '../models/rejected-row.model';

export interface RejectedRowsQueryParams {
  page: number;
  pageSize: number;
  search?: string;
  reason?: RejectionReasonFilter;
}

@Injectable({
  providedIn: 'root',
})
export class RejectedRowsApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/rejected-rows';

  getRejectedRows(query: RejectedRowsQueryParams): Observable<RejectedRowListResponse> {
    let params = new HttpParams()
      .set('page', query.page.toString())
      .set('pageSize', query.pageSize.toString());

    if (query.search?.trim()) {
      params = params.set('search', query.search.trim());
    }

    if (query.reason && query.reason !== 'all') {
      params = params.set('reason', query.reason);
    }

    return this.http.get<RejectedRowListResponse>(this.baseUrl, { params });
  }
}
