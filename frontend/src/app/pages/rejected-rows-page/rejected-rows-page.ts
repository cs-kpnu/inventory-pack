import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, map, Subject, Subscription, switchMap, timer } from 'rxjs';
import {
  LucideCheckCircle2,
  LucideChevronLeft,
  LucideChevronRight,
  LucideChevronsLeft,
  LucideChevronsRight,
  LucideInbox,
  LucideRotateCw,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import {
  REJECTION_REASON_LABELS,
  REJECTION_REASON_ORDER,
  RejectedRowDto,
  RejectionReason,
  RejectionReasonFilter,
} from '../../models/rejected-row.model';
import { RejectedRowsApiService } from '../../services/rejected-rows-api.service';
import { AssetImportService } from '../../services/asset-import.service';
import { DesktopOnlyGate } from '../../components/desktop-only-gate/desktop-only-gate';

interface ReasonChipOption {
  value: RejectionReasonFilter;
  label: string;
  count: number | null;
}

@Component({
  selector: 'app-rejected-rows-page',
  imports: [
    CommonModule,
    DesktopOnlyGate,
    LucideSearch,
    LucideX,
    LucideRotateCw,
    LucideCheckCircle2,
    LucideInbox,
    LucideChevronLeft,
    LucideChevronRight,
    LucideChevronsLeft,
    LucideChevronsRight,
  ],
  templateUrl: './rejected-rows-page.html',
  host: {
    class: 'flex-1 flex flex-col min-h-0 overflow-hidden bg-white',
  },
})
export class RejectedRowsPage {
  private readonly api = inject(RejectedRowsApiService);
  private readonly assetImportService = inject(AssetImportService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly pageSizes = [10, 25, 50, 100];

  readonly items = signal<RejectedRowDto[]>([]);
  readonly totalCount = signal(0);
  readonly totalRejectedCount = signal<number | null>(null);
  readonly totalReasonCounts = signal<Record<string, number>>({});
  readonly page = signal(1);
  readonly pageSize = signal(25);
  readonly search = signal('');
  readonly searchInput = signal('');
  readonly reason = signal<RejectionReasonFilter>('all');
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  private readonly searchInput$ = new Subject<string | null>();
  private loadSub: Subscription | null = null;
  private initialized = false;

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalCount() / this.pageSize())));
  readonly rangeStart = computed(() =>
    this.items().length === 0 ? 0 : (this.page() - 1) * this.pageSize() + 1,
  );
  readonly rangeEnd = computed(() =>
    this.items().length === 0
      ? 0
      : Math.min((this.page() - 1) * this.pageSize() + this.items().length, this.totalCount()),
  );

  readonly hasActiveFilters = computed(
    () => this.reason() !== 'all' || this.search().trim().length > 0,
  );

  readonly reasonChips = computed<readonly ReasonChipOption[]>(() => {
    const counts = this.totalReasonCounts();
    return [
      {
        value: 'all',
        label: 'Усі',
        count: this.totalRejectedCount(),
      },
      ...REJECTION_REASON_ORDER.map((r) => ({
        value: r as RejectionReasonFilter,
        label: REJECTION_REASON_LABELS[r],
        count: counts[r] ?? 0,
      })),
    ];
  });

  constructor() {
    this.searchInput$
      .pipe(
        switchMap((term) => (term === null ? EMPTY : timer(300).pipe(map(() => term)))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((term) => {
        const trimmed = term.trim();
        if (this.search() !== trimmed) {
          this.updateUrl({ search: trimmed, page: 1 });
        }
      });

    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.syncQueryParams(params);
    });

    this.assetImportService.imported$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.hasActiveFilters() || this.page() !== 1) {
          this.resetFilters();
        } else {
          this.loadRows();
        }
      });
  }

  onSearchInput(value: string): void {
    this.searchInput.set(value);
    this.searchInput$.next(value);
  }

  clearSearch(): void {
    this.searchInput.set('');
    this.searchInput$.next(null);
    if (this.search() !== '') {
      this.updateUrl({ search: '', page: 1 });
    }
  }

  setReason(nextReason: RejectionReasonFilter): void {
    if (this.reason() !== nextReason) {
      this.updateUrl({ reason: nextReason, page: 1 });
    }
  }

  searchRowNumber(rowNumber: number): void {
    const term = `#${rowNumber}`;
    this.searchInput.set(term);
    this.searchInput$.next(null);
    this.updateUrl({ search: term, reason: 'all', page: 1 });
  }

  searchCode(code: string): void {
    const term = code.trim();
    if (!term) {
      return;
    }
    this.searchInput.set(term);
    this.searchInput$.next(null);
    this.updateUrl({ search: term, reason: 'all', page: 1 });
  }

  resetFilters(): void {
    this.searchInput.set('');
    this.searchInput$.next(null);
    this.updateUrl({ search: '', reason: 'all', page: 1 });
  }

  goToPage(nextPage: number): void {
    const validPage = Math.max(1, Math.min(nextPage, this.totalPages()));
    if (this.page() !== validPage) {
      this.updateUrl({ page: validPage });
    }
  }

  onPageSizeChange(event: Event): void {
    const size = parseInt((event.target as HTMLSelectElement).value, 10);
    if (this.pageSizes.includes(size) && this.pageSize() !== size) {
      this.updateUrl({ pageSize: size, page: 1 });
    }
  }

  loadRows(): void {
    this.loadSub?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);

    const currentReason = this.reason();
    const currentSearch = this.search();

    this.loadSub = this.api
      .getRejectedRows({
        page: this.page(),
        pageSize: this.pageSize(),
        search: currentSearch,
        reason: currentReason,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.items.set(response.items);
          this.totalCount.set(response.totalCount);
          this.totalRejectedCount.set(response.totalRejectedCount);
          this.totalReasonCounts.set(response.totalReasonCounts);
          this.page.set(response.page);
          this.pageSize.set(response.pageSize);
          this.loading.set(false);
        },
        error: (err: unknown) => {
          this.loading.set(false);
          this.error.set(
            this.extractErrorMessage(err, 'Не вдалося завантажити відхилені рядки імпорту.'),
          );
        },
      });
  }

  getReasonLabel(reason: RejectionReason): string {
    return REJECTION_REASON_LABELS[reason] ?? reason;
  }

  getReasonBadgeClasses(reason: RejectionReason): string {
    switch (reason) {
      case 'ConflictingNamesForCode':
      case 'RepeatedCodeWithinRow':
        return 'bg-rose-50 text-rose-800 border-rose-200';
      case 'InvalidQuantity':
      case 'CodeQuantityMismatch':
        return 'bg-amber-50 text-amber-900 border-amber-200';
      case 'MissingContext':
        return 'bg-orange-50 text-orange-800 border-orange-200';
      case 'NoValidCodes':
      default:
        return 'bg-[#F2F4F7] text-[#344054] border-[#D7DCE2]';
    }
  }

  otherRelatedRows(relatedRowNumbers: readonly number[], currentRowNumber: number): number[] {
    return relatedRowNumbers.filter((n) => n !== currentRowNumber);
  }

  private syncQueryParams(params: Params): void {
    const rawSearch = (typeof params['search'] === 'string' ? params['search'] : '').trim();

    const rawReason = params['reason'] as RejectionReasonFilter;
    const validReasons: readonly RejectionReasonFilter[] = ['all', ...REJECTION_REASON_ORDER];
    const nextReason: RejectionReasonFilter = validReasons.includes(rawReason) ? rawReason : 'all';

    const rawPage = parseInt(String(params['page'] ?? '1'), 10);
    const nextPage = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

    const rawPageSize = parseInt(String(params['pageSize'] ?? '25'), 10);
    const nextPageSize = this.pageSizes.includes(rawPageSize) ? rawPageSize : 25;

    const changed =
      !this.initialized ||
      this.search() !== rawSearch ||
      this.reason() !== nextReason ||
      this.page() !== nextPage ||
      this.pageSize() !== nextPageSize;

    if (!changed) {
      return;
    }

    this.initialized = true;
    this.searchInput$.next(null);
    this.search.set(rawSearch);
    this.searchInput.set(rawSearch);
    this.reason.set(nextReason);
    this.page.set(nextPage);
    this.pageSize.set(nextPageSize);

    const hasRedundantDefaults =
      (params['search'] !== undefined && !rawSearch) ||
      params['reason'] === 'all' ||
      params['page'] === '1' ||
      params['pageSize'] === '25';

    if (hasRedundantDefaults) {
      void this.router.navigate(['/rejected'], {
        queryParams: {
          search: rawSearch || null,
          reason: nextReason !== 'all' ? nextReason : null,
          page: nextPage > 1 ? nextPage : null,
          pageSize: nextPageSize !== 25 ? nextPageSize : null,
        },
        replaceUrl: true,
      });
    }

    this.loadRows();
  }

  private updateUrl(changes: {
    search?: string;
    reason?: RejectionReasonFilter;
    page?: number;
    pageSize?: number;
  }): void {
    const targetSearch = changes.search !== undefined ? changes.search : this.search();
    const targetReason = changes.reason !== undefined ? changes.reason : this.reason();
    const targetPage = changes.page !== undefined ? changes.page : this.page();
    const targetPageSize = changes.pageSize !== undefined ? changes.pageSize : this.pageSize();

    void this.router.navigate(['/rejected'], {
      queryParams: {
        search: targetSearch.trim() || null,
        reason: targetReason !== 'all' ? targetReason : null,
        page: targetPage > 1 ? targetPage : null,
        pageSize: targetPageSize !== 25 ? targetPageSize : null,
      },
    });
  }

  private extractErrorMessage(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      const apiError = err.error as { error?: unknown; detail?: unknown; message?: unknown } | null;
      if (typeof apiError?.error === 'string' && apiError.error.trim()) {
        return apiError.error;
      }
      if (typeof apiError?.detail === 'string' && apiError.detail.trim()) {
        return apiError.detail;
      }
      if (typeof apiError?.message === 'string' && apiError.message.trim()) {
        return apiError.message;
      }
    }
    return fallback;
  }
}
