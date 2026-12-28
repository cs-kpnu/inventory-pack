import { HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { Params, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import {
  EMPTY_PRINT_STATUS_COUNTS,
  EMPTY_STATUS_COUNTS,
  LedgerEntryPrintStatusCounts,
  LedgerEntryStatusCounts,
  LedgerEntrySummaryDto,
  LedgerPrintStatusFilter,
  LedgerSortBy,
  MvoSummaryDto,
  SortDirection,
  StatusFilter,
  SubaccountSummaryDto,
} from '../models/ledger-entry.model';
import {
  LedgerApiService,
  LedgerMvoFacetQuery,
  LedgerSubaccountFacetQuery,
} from './ledger-api.service';
import { LedgerExpansionService } from './ledger-expansion.service';
import { LedgerSelectionService } from './ledger-selection.service';

const STATUS_BY_LOWER = new Map<string, StatusFilter>([
  ['all', 'all'],
  ['unregistered', 'unregistered'],
  ['partial', 'partial'],
  ['registered', 'registered'],
]);
const PRINT_STATUS_BY_LOWER = new Map<string, LedgerPrintStatusFilter>([
  ['all', 'all'],
  ['unprinted', 'unprinted'],
  ['partial', 'partial'],
  ['printed', 'printed'],
]);
const SORT_BY_LOWER = new Map<string, LedgerSortBy>([
  ['rownumber', 'rowNumber'],
  ['subaccount', 'subaccount'],
  ['name', 'name'],
  ['mvo', 'mvo'],
  ['quantity', 'quantity'],
]);
const SORT_DIR_BY_LOWER = new Map<string, SortDirection>([
  ['asc', 'asc'],
  ['desc', 'desc'],
]);
const VALID_PAGE_SIZES: readonly number[] = [25, 50, 100];
const DEFAULT_SORT_BY: LedgerSortBy = 'rowNumber';
const DEFAULT_SORT_DIR: SortDirection = 'asc';
const DEFAULT_PAGE_SIZE = 25;
const MAX_FILTER_VALUES = 100;
const MAX_INT32 = 2_147_483_647;
const DEFAULT_NETWORK_ERROR = 'Сервер не відповідає або зникло підключення до інтернету.';
const DEFAULT_LOAD_ERROR = 'Не вдалося завантажити каталог. Спробуйте ще раз.';

@Injectable({
  providedIn: 'root',
})
export class LedgerEntryService {
  readonly selection = inject(LedgerSelectionService);
  readonly expansion = inject(LedgerExpansionService);

  // Data state
  readonly entries = signal<LedgerEntrySummaryDto[]>([]);
  readonly totalCount = signal<number>(0);
  readonly statusCounts = signal<LedgerEntryStatusCounts>({ ...EMPTY_STATUS_COUNTS });
  readonly printStatusCounts = signal<LedgerEntryPrintStatusCounts>({
    ...EMPTY_PRINT_STATUS_COUNTS,
  });
  readonly hasRejectedRows = signal<boolean>(false);
  readonly hasLoadedOnce = signal<boolean>(false);
  readonly loading = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly selectedId = signal<string | null>(null);

  // Query state
  readonly page = signal<number>(1);
  readonly pageSize = signal<number>(DEFAULT_PAGE_SIZE);
  readonly search = signal<string>('');
  readonly status = signal<StatusFilter>('all');
  readonly printStatus = signal<LedgerPrintStatusFilter>('all');
  readonly selectedMvos = signal<string[]>([]);
  readonly selectedSubaccounts = signal<string[]>([]);
  readonly sortBy = signal<LedgerSortBy>(DEFAULT_SORT_BY);
  readonly sortDir = signal<SortDirection>(DEFAULT_SORT_DIR);

  // Facet option lists
  readonly mvos = signal<MvoSummaryDto[]>([]);
  readonly mvosLoading = signal<boolean>(false);
  readonly subaccounts = signal<SubaccountSummaryDto[]>([]);
  readonly subaccountsLoading = signal<boolean>(false);

  // Computed state
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalCount() / this.pageSize())));
  readonly rangeStart = computed(() =>
    this.entries().length === 0 ? 0 : (this.page() - 1) * this.pageSize() + 1,
  );
  readonly rangeEnd = computed(() =>
    this.entries().length === 0
      ? 0
      : Math.min((this.page() - 1) * this.pageSize() + this.entries().length, this.totalCount()),
  );
  readonly activeFilterCount = computed(
    () =>
      (this.status() !== 'all' ? 1 : 0) +
      (this.printStatus() !== 'all' ? 1 : 0) +
      this.selectedMvos().length +
      this.selectedSubaccounts().length,
  );
  readonly hasAnyFilterOrSearch = computed(
    () => this.activeFilterCount() > 0 || this.search().trim().length > 0,
  );
  readonly isCatalogEmpty = computed(
    () =>
      this.hasLoadedOnce() &&
      !this.loading() &&
      !this.error() &&
      !this.hasAnyFilterOrSearch() &&
      this.statusCounts().all === 0,
  );
  readonly selectedEntry = computed(() => {
    const id = this.selectedId();
    if (!id) return null;
    return this.entries().find((e) => e.id === id) ?? null;
  });

  private readonly router = inject(Router);
  private readonly api = inject(LedgerApiService);
  private initialized = false;
  private mvosFailed = false;
  private subaccountsFailed = false;
  private entriesSub: Subscription | null = null;
  private mvosSub: Subscription | null = null;
  private subaccountsSub: Subscription | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.entriesSub?.unsubscribe();
      this.mvosSub?.unsubscribe();
      this.subaccountsSub?.unsubscribe();
    });
  }

  // Backward compatibility getters for selection
  get selectedAssetIds() {
    return this.selection.selectedAssetIds;
  }
  get selectedCodesByEntry() {
    return this.selection.selectedCodesByEntry;
  }
  get selectedRowCount() {
    return this.selection.selectedRowCount;
  }
  get selectedCodeCount() {
    return this.selection.selectedCodeCount;
  }
  get selectedAssetCount() {
    return this.selection.selectedAssetCount;
  }
  get hasSelection() {
    return this.selection.hasSelection;
  }
  get selectedEntries() {
    return this.selection.selectedEntries;
  }

  loadEntries(preserveExpansion = false): void {
    this.entriesSub?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);
    if (!preserveExpansion) {
      this.expansion.clearExpansion();
    }

    this.entriesSub = this.api
      .getEntries({
        page: this.page(),
        pageSize: this.pageSize(),
        search: this.search(),
        status: this.status(),
        printStatus: this.printStatus(),
        mvo: this.selectedMvos(),
        subaccount: this.selectedSubaccounts(),
        sortBy: this.sortBy(),
        sortDir: this.sortDir(),
      })
      .subscribe({
        next: (response) => {
          if (!preserveExpansion) {
            this.expansion.clearExpansion();
          }
          this.entries.set(response.items);
          this.selection.syncEntrySnapshots(response.items);
          this.totalCount.set(response.totalCount);
          this.statusCounts.set(response.statusCounts ?? { ...EMPTY_STATUS_COUNTS });
          this.printStatusCounts.set(
            response.printStatusCounts ?? { ...EMPTY_PRINT_STATUS_COUNTS },
          );
          this.page.set(response.page);
          this.pageSize.set(response.pageSize);
          this.hasRejectedRows.set(response.hasRejectedRows);
          this.hasLoadedOnce.set(true);
          this.loading.set(false);

          const currentSelected = this.selectedId();
          const stillPresent = response.items.some((i) => i.id === currentSelected);
          if (!stillPresent && response.items.length > 0) {
            this.selectedId.set(response.items[0].id);
          } else if (response.items.length === 0) {
            this.selectedId.set(null);
          }
        },
        error: (err: unknown) => {
          this.loading.set(false);
          if (err instanceof HttpErrorResponse && err.status === 401) {
            this.initialized = false;
            return;
          }
          this.error.set(extractLoadErrorMessage(err));
        },
      });
  }

  loadMvos(filters?: LedgerMvoFacetQuery): void {
    this.mvosSub?.unsubscribe();
    this.mvosLoading.set(true);
    this.mvosFailed = false;
    const effectiveFilters: LedgerMvoFacetQuery = filters ?? {
      search: this.search(),
      status: this.status(),
      printStatus: this.printStatus(),
      subaccount: this.selectedSubaccounts(),
    };
    this.mvosSub = this.api.getMvos(effectiveFilters).subscribe({
      next: (items) => {
        this.mvos.set(items);
        this.mvosFailed = false;
        this.mvosLoading.set(false);
      },
      error: (err: unknown) => {
        this.mvosLoading.set(false);
        this.mvos.set([]);
        this.mvosFailed = true;
        if (err instanceof HttpErrorResponse && err.status === 401) {
          this.initialized = false;
        }
      },
    });
  }

  loadSubaccounts(mvosOrFilters?: readonly string[] | LedgerSubaccountFacetQuery): void {
    this.subaccountsSub?.unsubscribe();
    this.subaccountsLoading.set(true);
    this.subaccountsFailed = false;
    let effectiveFilters: LedgerSubaccountFacetQuery;
    if (mvosOrFilters === undefined) {
      effectiveFilters = {
        mvo: this.selectedMvos(),
        search: this.search(),
        status: this.status(),
        printStatus: this.printStatus(),
      };
    } else if (Array.isArray(mvosOrFilters)) {
      effectiveFilters = {
        mvo: mvosOrFilters,
        search: this.search(),
        status: this.status(),
        printStatus: this.printStatus(),
      };
    } else {
      effectiveFilters = mvosOrFilters as LedgerSubaccountFacetQuery;
    }
    this.subaccountsSub = this.api.getSubaccounts(effectiveFilters).subscribe({
      next: (items) => {
        this.subaccounts.set(items);
        this.subaccountsFailed = false;
        this.subaccountsLoading.set(false);
      },
      error: (err: unknown) => {
        this.subaccountsLoading.set(false);
        this.subaccounts.set([]);
        this.subaccountsFailed = true;
        if (err instanceof HttpErrorResponse && err.status === 401) {
          this.initialized = false;
        }
      },
    });
  }

  selectEntry(id: string | null): void {
    this.selectedId.set(id);
  }

  selectNext(): void {
    const list = this.entries();
    if (list.length === 0) return;
    const current = this.selectedId();
    if (!current) {
      this.selectedId.set(list[0].id);
      return;
    }
    const idx = list.findIndex((e) => e.id === current);
    if (idx >= 0 && idx < list.length - 1) {
      this.selectedId.set(list[idx + 1].id);
    }
  }

  selectPrevious(): void {
    const list = this.entries();
    if (list.length === 0) return;
    const current = this.selectedId();
    if (!current) {
      this.selectedId.set(list[0].id);
      return;
    }
    const idx = list.findIndex((e) => e.id === current);
    if (idx > 0) {
      this.selectedId.set(list[idx - 1].id);
    }
  }

  setSearch(query: string): void {
    const trimmed = query.trim();
    if (this.search() !== trimmed) {
      this.updateUrl({ search: trimmed, page: 1 });
    }
  }

  setStatus(status: StatusFilter): void {
    if (this.status() !== status) {
      this.updateUrl({ status, page: 1 });
    }
  }

  setPrintStatus(printStatus: LedgerPrintStatusFilter): void {
    if (this.printStatus() !== printStatus) {
      this.updateUrl({ printStatus, page: 1 });
    }
  }

  setMvos(mvos: readonly string[]): void {
    const normalized = normalizeStringList(mvos);
    if (!stringArraysEqual(this.selectedMvos(), normalized)) {
      this.updateUrl({ mvos: normalized, page: 1 });
    }
  }

  setSubaccounts(subaccounts: readonly string[]): void {
    const normalized = normalizeStringList(subaccounts);
    if (!stringArraysEqual(this.selectedSubaccounts(), normalized)) {
      this.updateUrl({ subaccounts: normalized, page: 1 });
    }
  }

  toggleSort(column: LedgerSortBy): void {
    if (this.sortBy() === column) {
      if (this.sortDir() === 'asc') {
        this.updateUrl({ sortBy: column, sortDir: 'desc', page: 1 });
      } else {
        this.updateUrl({ sortBy: DEFAULT_SORT_BY, sortDir: DEFAULT_SORT_DIR, page: 1 });
      }
      return;
    }
    this.updateUrl({ sortBy: column, sortDir: 'asc', page: 1 });
  }

  resetFilters(): void {
    if (!this.hasAnyFilterOrSearch()) {
      return;
    }
    this.updateUrl({
      search: '',
      status: 'all',
      printStatus: 'all',
      mvos: [],
      subaccounts: [],
      page: 1,
    });
  }

  setPage(page: number): void {
    const validPage = Math.max(1, Math.min(page, this.totalPages()));
    if (this.page() !== validPage) {
      this.updateUrl({ page: validPage });
    }
  }

  setPageSize(pageSize: number): void {
    if (VALID_PAGE_SIZES.includes(pageSize) && this.pageSize() !== pageSize) {
      this.updateUrl({ pageSize, page: 1 });
    }
  }

  clearSelection(): void {
    this.selection.clearSelection();
  }

  resetAfterImport(): void {
    this.selection.clearSelection();
    const onCatalogRoute = this.router.url.split('?')[0].split('#')[0] === '/catalog';

    if (!onCatalogRoute) {
      this.entriesSub?.unsubscribe();
      this.mvosSub?.unsubscribe();
      this.subaccountsSub?.unsubscribe();
      this.loading.set(false);
      this.mvosLoading.set(false);
      this.subaccountsLoading.set(false);
      this.mvosFailed = false;
      this.subaccountsFailed = false;
      this.error.set(null);
      this.expansion.clearExpansion();
      this.entries.set([]);
      this.totalCount.set(0);
      this.statusCounts.set({ ...EMPTY_STATUS_COUNTS });
      this.printStatusCounts.set({ ...EMPTY_PRINT_STATUS_COUNTS });
      this.hasRejectedRows.set(false);
      this.mvos.set([]);
      this.subaccounts.set([]);
      this.selectedId.set(null);
      this.initialized = false;
      this.hasLoadedOnce.set(false);
      this.search.set('');
      this.status.set('all');
      this.printStatus.set('all');
      this.selectedMvos.set([]);
      this.selectedSubaccounts.set([]);
      this.sortBy.set(DEFAULT_SORT_BY);
      this.sortDir.set(DEFAULT_SORT_DIR);
      this.page.set(1);
      return;
    }

    const willResetUrl =
      this.search() !== '' ||
      this.status() !== 'all' ||
      this.printStatus() !== 'all' ||
      this.selectedMvos().length > 0 ||
      this.selectedSubaccounts().length > 0 ||
      this.sortBy() !== DEFAULT_SORT_BY ||
      this.sortDir() !== DEFAULT_SORT_DIR ||
      this.page() !== 1;

    const mvosWillRefreshViaUrl =
      this.search() !== '' ||
      this.status() !== 'all' ||
      this.printStatus() !== 'all' ||
      this.selectedSubaccounts().length > 0;
    const subaccountsWillRefreshViaUrl =
      this.search() !== '' ||
      this.status() !== 'all' ||
      this.printStatus() !== 'all' ||
      this.selectedMvos().length > 0;

    if (!willResetUrl || !mvosWillRefreshViaUrl) {
      this.loadMvos({ search: '', status: 'all', printStatus: 'all', subaccount: [] });
    }

    if (!willResetUrl || !subaccountsWillRefreshViaUrl) {
      this.loadSubaccounts({ mvo: [], search: '', status: 'all', printStatus: 'all' });
    }

    if (willResetUrl) {
      this.updateUrl({
        search: '',
        status: 'all',
        printStatus: 'all',
        mvos: [],
        subaccounts: [],
        sortBy: DEFAULT_SORT_BY,
        sortDir: DEFAULT_SORT_DIR,
        page: 1,
      });
      return;
    }

    this.loadEntries();
  }

  getEntryDetail(id: string) {
    return this.api.getEntryDetail(id);
  }

  syncQueryParams(params: Params): void {
    const rawSearch = (typeof params['search'] === 'string' ? params['search'] : '').trim();

    const rawStatus =
      typeof params['status'] === 'string' ? params['status'].trim().toLowerCase() : '';
    const nextStatus: StatusFilter = STATUS_BY_LOWER.get(rawStatus) ?? 'all';

    const rawPrintStatus =
      typeof params['printStatus'] === 'string' ? params['printStatus'].trim().toLowerCase() : '';
    const nextPrintStatus: LedgerPrintStatusFilter =
      PRINT_STATUS_BY_LOWER.get(rawPrintStatus) ?? 'all';

    const nextMvos = parseStringListParam(params['mvo']);
    const nextSubaccounts = parseStringListParam(params['subaccount']);

    const rawSortBy =
      typeof params['sortBy'] === 'string' ? params['sortBy'].trim().toLowerCase() : '';
    const nextSortBy: LedgerSortBy = SORT_BY_LOWER.get(rawSortBy) ?? DEFAULT_SORT_BY;

    const rawSortDir =
      typeof params['sortDir'] === 'string' ? params['sortDir'].trim().toLowerCase() : '';
    const nextSortDir: SortDirection = SORT_DIR_BY_LOWER.get(rawSortDir) ?? DEFAULT_SORT_DIR;

    const nextPage = parsePositiveIntParam(params['page'], 1);

    const parsedPageSize = parsePositiveIntParam(params['pageSize'], DEFAULT_PAGE_SIZE);
    const nextPageSize = VALID_PAGE_SIZES.includes(parsedPageSize)
      ? parsedPageSize
      : DEFAULT_PAGE_SIZE;

    const isDefaultSort = nextSortBy === DEFAULT_SORT_BY && nextSortDir === DEFAULT_SORT_DIR;
    const hasRedundantDefaults =
      (params['search'] !== undefined && (!rawSearch || params['search'] !== rawSearch)) ||
      (params['status'] !== undefined &&
        (nextStatus === 'all' || params['status'] !== nextStatus)) ||
      (params['printStatus'] !== undefined &&
        (nextPrintStatus === 'all' || params['printStatus'] !== nextPrintStatus)) ||
      (params['mvo'] !== undefined && hasRedundantListParam(params['mvo'], nextMvos)) ||
      (params['subaccount'] !== undefined &&
        hasRedundantListParam(params['subaccount'], nextSubaccounts)) ||
      (params['sortBy'] !== undefined && (isDefaultSort || params['sortBy'] !== nextSortBy)) ||
      (params['sortDir'] !== undefined && (isDefaultSort || params['sortDir'] !== nextSortDir)) ||
      (params['page'] !== undefined && (nextPage === 1 || params['page'] !== String(nextPage))) ||
      (params['pageSize'] !== undefined &&
        (nextPageSize === DEFAULT_PAGE_SIZE || params['pageSize'] !== String(nextPageSize)));

    if (hasRedundantDefaults) {
      this.router.navigate(['/catalog'], {
        queryParams: this.buildQueryParams({
          search: rawSearch,
          status: nextStatus,
          printStatus: nextPrintStatus,
          mvos: nextMvos,
          subaccounts: nextSubaccounts,
          sortBy: nextSortBy,
          sortDir: nextSortDir,
          page: nextPage,
          pageSize: nextPageSize,
        }),
        replaceUrl: true,
      });
    }

    const searchChanged = !this.initialized || this.search() !== rawSearch;
    const statusChanged = !this.initialized || this.status() !== nextStatus;
    const printStatusChanged = !this.initialized || this.printStatus() !== nextPrintStatus;
    const mvosChanged = !this.initialized || !stringArraysEqual(this.selectedMvos(), nextMvos);
    const subaccountsChanged =
      !this.initialized || !stringArraysEqual(this.selectedSubaccounts(), nextSubaccounts);

    const changed =
      searchChanged ||
      statusChanged ||
      printStatusChanged ||
      mvosChanged ||
      subaccountsChanged ||
      this.sortBy() !== nextSortBy ||
      this.sortDir() !== nextSortDir ||
      this.page() !== nextPage ||
      this.pageSize() !== nextPageSize;

    if (!changed) {
      if (this.mvosFailed) {
        this.loadMvos();
      }
      if (this.subaccountsFailed) {
        this.loadSubaccounts();
      }
      if (this.error() !== null) {
        this.loadEntries();
      }
      return;
    }

    const mvoFacetChanged =
      searchChanged || statusChanged || printStatusChanged || subaccountsChanged || this.mvosFailed;
    const subaccountFacetChanged =
      searchChanged ||
      statusChanged ||
      printStatusChanged ||
      mvosChanged ||
      this.subaccountsFailed;

    this.initialized = true;
    this.search.set(rawSearch);
    this.status.set(nextStatus);
    this.printStatus.set(nextPrintStatus);
    this.selectedMvos.set(nextMvos);
    this.selectedSubaccounts.set(nextSubaccounts);
    this.sortBy.set(nextSortBy);
    this.sortDir.set(nextSortDir);
    this.page.set(nextPage);
    this.pageSize.set(nextPageSize);

    if (mvoFacetChanged) {
      this.loadMvos({
        search: rawSearch,
        status: nextStatus,
        printStatus: nextPrintStatus,
        subaccount: nextSubaccounts,
      });
    }

    if (subaccountFacetChanged) {
      this.loadSubaccounts({
        mvo: nextMvos,
        search: rawSearch,
        status: nextStatus,
        printStatus: nextPrintStatus,
      });
    }

    this.loadEntries();
  }

  private updateUrl(changes: {
    search?: string;
    status?: StatusFilter;
    printStatus?: LedgerPrintStatusFilter;
    mvos?: string[];
    subaccounts?: string[];
    sortBy?: LedgerSortBy;
    sortDir?: SortDirection;
    page?: number;
    pageSize?: number;
  }): void {
    const queryParams = this.buildQueryParams({
      search: changes.search !== undefined ? changes.search : this.search(),
      status: changes.status !== undefined ? changes.status : this.status(),
      printStatus: changes.printStatus !== undefined ? changes.printStatus : this.printStatus(),
      mvos: changes.mvos !== undefined ? changes.mvos : this.selectedMvos(),
      subaccounts: changes.subaccounts !== undefined ? changes.subaccounts : this.selectedSubaccounts(),
      sortBy: changes.sortBy !== undefined ? changes.sortBy : this.sortBy(),
      sortDir: changes.sortDir !== undefined ? changes.sortDir : this.sortDir(),
      page: changes.page !== undefined ? changes.page : this.page(),
      pageSize: changes.pageSize !== undefined ? changes.pageSize : this.pageSize(),
    });

    this.router.navigate(['/catalog'], { queryParams });
  }

  private buildQueryParams(state: {
    search: string;
    status: StatusFilter;
    printStatus: LedgerPrintStatusFilter;
    mvos: string[];
    subaccounts: string[];
    sortBy: LedgerSortBy;
    sortDir: SortDirection;
    page: number;
    pageSize: number;
  }): Record<string, string | string[] | number | null> {
    const isDefaultSort = state.sortBy === DEFAULT_SORT_BY && state.sortDir === DEFAULT_SORT_DIR;
    return {
      search: state.search.trim() || null,
      status: state.status !== 'all' ? state.status : null,
      printStatus: state.printStatus !== 'all' ? state.printStatus : null,
      mvo: state.mvos.length > 0 ? state.mvos : null,
      subaccount: state.subaccounts.length > 0 ? state.subaccounts : null,
      sortBy: !isDefaultSort ? state.sortBy : null,
      sortDir: !isDefaultSort ? state.sortDir : null,
      page: state.page > 1 ? state.page : null,
      pageSize: state.pageSize !== DEFAULT_PAGE_SIZE ? state.pageSize : null,
    };
  }
}

function extractLoadErrorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) {
      return DEFAULT_NETWORK_ERROR;
    }

    if (error.status >= 400 && error.status < 500 && typeof error.error === 'string') {
      const trimmed = error.error.trim();
      if (trimmed.length > 0 && !/^\s*</.test(trimmed)) {
        return trimmed;
      }
    }

    if (error.error && typeof error.error === 'object') {
      const body = error.error as { detail?: unknown; message?: unknown; title?: unknown };
      for (const candidate of [body.detail, body.message, body.title]) {
        if (typeof candidate === 'string') {
          const trimmed = candidate.trim();
          if (trimmed.length > 0 && !/^\s*</.test(trimmed)) {
            return trimmed;
          }
        }
      }
    }

    return DEFAULT_LOAD_ERROR;
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }

  return DEFAULT_NETWORK_ERROR;
}

function parsePositiveIntParam(raw: unknown, fallback: number): number {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return fallback;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= MAX_INT32 ? parsed : fallback;
}

function parseStringListParam(raw: unknown): string[] {
  if (typeof raw === 'string') {
    return normalizeStringList([raw]);
  }
  if (Array.isArray(raw)) {
    return normalizeStringList(raw.filter((v): v is string => typeof v === 'string'));
  }
  return [];
}

function normalizeStringList(values: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
      if (result.length >= MAX_FILTER_VALUES) {
        break;
      }
    }
  }
  return result;
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i].toLowerCase() !== b[i].toLowerCase()) {
      return false;
    }
  }
  return true;
}

function hasRedundantListParam(raw: unknown, normalized: readonly string[]): boolean {
  if (typeof raw !== 'string' && !Array.isArray(raw)) {
    return true;
  }
  const rawList = typeof raw === 'string' ? [raw] : raw;
  if (rawList.length !== normalized.length) {
    return true;
  }
  return rawList.some((v, i) => v !== normalized[i]);
}
