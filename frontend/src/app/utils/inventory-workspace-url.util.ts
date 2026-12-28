import { ParamMap, Params } from '@angular/router';
import {
  InventoryReconciliationSortBy,
  InventoryReconciliationStatusFilter,
  InventoryScanFeedOutcomeFilter,
  InventoryScanFeedSortBy,
  InventorySortDirection,
  InventoryWorkspaceTab,
} from '../models/inventory.model';

export const WORKSPACE_PAGE_SIZES: readonly number[] = [25, 50, 100];
export const DEFAULT_WORKSPACE_PAGE_SIZE = 25;
export const DEFAULT_REC_SORT_BY: InventoryReconciliationSortBy = 'status';
export const DEFAULT_REC_SORT_DIR: InventorySortDirection = 'desc';
export const DEFAULT_FEED_SORT_BY: InventoryScanFeedSortBy = 'scannedAt';
export const DEFAULT_FEED_SORT_DIR: InventorySortDirection = 'desc';

const MAX_FILTER_VALUES = 100;
const REC_STATUS = new Set<string>(['all', 'missing', 'partial', 'found', 'unlabeled']);
const REC_SORT = new Set<string>(['status', 'code', 'progress', 'name', 'mvo', 'subaccount', 'quantity']);
const FEED_OUTCOME = new Set<string>(['all', 'matched', 'outofscope']);

export interface InventoryWorkspaceUrlState {
  readonly tab: InventoryWorkspaceTab;
  readonly search: string;
  readonly status: InventoryReconciliationStatusFilter;
  readonly outcome: InventoryScanFeedOutcomeFilter;
  readonly mvo: readonly string[];
  readonly subaccount: readonly string[];
  readonly scanner: readonly string[];
  readonly sortBy: InventoryReconciliationSortBy | InventoryScanFeedSortBy;
  readonly sortDir: InventorySortDirection;
  readonly page: number;
  readonly pageSize: number;
}

export function createDefaultWorkspaceState(
  tab: InventoryWorkspaceTab = 'reconciliation',
): InventoryWorkspaceUrlState {
  return {
    tab, search: '', status: 'all', outcome: 'all', mvo: [], subaccount: [], scanner: [],
    sortBy: tab === 'feed' ? DEFAULT_FEED_SORT_BY : DEFAULT_REC_SORT_BY,
    sortDir: tab === 'feed' ? DEFAULT_FEED_SORT_DIR : DEFAULT_REC_SORT_DIR,
    page: 1, pageSize: DEFAULT_WORKSPACE_PAGE_SIZE,
  };
}

export function normalizeFilterList(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
      if (out.length >= MAX_FILTER_VALUES) break;
    }
  }
  return out;
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return fallback;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(n) && n >= 1 ? n : fallback;
}

export function serializeWorkspaceQueryParams(state: InventoryWorkspaceUrlState): Params {
  const params: Params = {};
  if (state.tab !== 'reconciliation') params['tab'] = state.tab;
  const search = state.search.trim();
  if (search) params['search'] = search;
  if (state.tab === 'reconciliation' && state.status !== 'all') params['status'] = state.status;
  if (state.tab === 'feed' && state.outcome !== 'all') params['outcome'] = state.outcome;
  if (state.mvo.length > 0) params['mvo'] = [...state.mvo];
  if (state.subaccount.length > 0) params['subaccount'] = [...state.subaccount];
  if (state.tab === 'feed' && state.scanner.length > 0) params['scanner'] = [...state.scanner];
  const defBy = state.tab === 'feed' ? DEFAULT_FEED_SORT_BY : DEFAULT_REC_SORT_BY;
  const defDir = state.tab === 'feed' ? DEFAULT_FEED_SORT_DIR : DEFAULT_REC_SORT_DIR;
  if (state.sortBy !== defBy) params['sortBy'] = state.sortBy;
  if (state.sortDir !== defDir) params['sortDir'] = state.sortDir;
  if (state.page > 1) params['page'] = String(state.page);
  if (state.pageSize !== DEFAULT_WORKSPACE_PAGE_SIZE) params['pageSize'] = String(state.pageSize);
  return params;
}

export function parseWorkspaceQueryParams(paramMap: ParamMap): {
  state: InventoryWorkspaceUrlState;
  dirty: boolean;
} {
  const tab: InventoryWorkspaceTab = (paramMap.get('tab') ?? '').trim().toLowerCase() === 'feed' ? 'feed' : 'reconciliation';
  const search = (paramMap.get('search') ?? '').trim();
  const rawStatus = (paramMap.get('status') ?? 'all').trim().toLowerCase();
  const status: InventoryReconciliationStatusFilter =
    tab === 'reconciliation' && REC_STATUS.has(rawStatus) ? (rawStatus as InventoryReconciliationStatusFilter) : 'all';
  const rawOutcome = (paramMap.get('outcome') ?? 'all').trim().toLowerCase();
  const outcome: InventoryScanFeedOutcomeFilter =
    tab === 'feed' && FEED_OUTCOME.has(rawOutcome) ? (rawOutcome as InventoryScanFeedOutcomeFilter) : 'all';
  const mvo = normalizeFilterList(paramMap.getAll('mvo'));
  const subaccount = normalizeFilterList(paramMap.getAll('subaccount'));
  const scanner = tab === 'feed' ? normalizeFilterList(paramMap.getAll('scanner')) : [];

  const rawSort = (paramMap.get('sortBy') ?? '').trim().toLowerCase();
  const sortBy = tab === 'feed'
    ? DEFAULT_FEED_SORT_BY
    : (REC_SORT.has(rawSort) ? (rawSort as InventoryReconciliationSortBy) : DEFAULT_REC_SORT_BY);
  const rawDir = (paramMap.get('sortDir') ?? '').trim().toLowerCase();
  const sortDir: InventorySortDirection =
    rawDir === 'asc' || rawDir === 'desc' ? rawDir : tab === 'feed' ? DEFAULT_FEED_SORT_DIR : DEFAULT_REC_SORT_DIR;

  const page = parsePositiveInt(paramMap.get('page'), 1);
  const rawSize = parsePositiveInt(paramMap.get('pageSize'), DEFAULT_WORKSPACE_PAGE_SIZE);
  const pageSize = WORKSPACE_PAGE_SIZES.includes(rawSize) ? rawSize : DEFAULT_WORKSPACE_PAGE_SIZE;

  const state: InventoryWorkspaceUrlState = { tab, search, status, outcome, mvo, subaccount, scanner, sortBy, sortDir, page, pageSize };
  const canonical = serializeWorkspaceQueryParams(state);
  const keys = Object.keys(canonical);
  const dirty =
    paramMap.keys.length !== keys.length ||
    keys.some((k) => {
      const exp = canonical[k];
      const act = paramMap.getAll(k);
      return Array.isArray(exp) ? !sameList(act, exp) : act.length !== 1 || act[0] !== exp;
    });
  return { state, dirty };
}

export const areWorkspaceStatesEqual = (a: InventoryWorkspaceUrlState, b: InventoryWorkspaceUrlState): boolean =>
  a.tab === b.tab && a.search === b.search && a.status === b.status && a.outcome === b.outcome &&
  a.sortBy === b.sortBy && a.sortDir === b.sortDir && a.page === b.page && a.pageSize === b.pageSize &&
  sameList(a.mvo, b.mvo) && sameList(a.subaccount, b.subaccount) && sameList(a.scanner, b.scanner);
