import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import {
  InventoryItemTagsResponse,
  InventoryItemTagsState,
  InventoryReconciliationFacetsDto,
  InventoryReconciliationItemDto,
  InventoryReconciliationStatusCountsDto,
  InventoryScanFeedFacetsDto,
  InventoryScanFeedItemDto,
  InventoryScanOutcomeCountsDto,
  InventorySessionProgressSummaryDto,
  InventorySessionSummaryDto,
  InventoryWorkspaceTab,
} from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { extractApiErrorMessage } from '../../utils/api-error.util';
import {
  DEFAULT_FEED_SORT_BY,
  DEFAULT_REC_SORT_BY,
  InventoryWorkspaceUrlState,
} from '../../utils/inventory-workspace-url.util';

const EMPTY_REC_COUNTS: InventoryReconciliationStatusCountsDto = {
  all: 0,
  missing: 0,
  partial: 0,
  found: 0,
  unlabeled: 0,
};

const EMPTY_FEED_COUNTS: InventoryScanOutcomeCountsDto = {
  all: 0,
  matched: 0,
  outOfScope: 0,
};

function isCachedTagsStale(
  item: InventoryReconciliationItemDto,
  cached: InventoryItemTagsResponse,
): boolean {
  const cachedTotalRegistered = cached.codes.reduce((sum, c) => sum + c.registeredTagCount, 0);
  const cachedTotalScanned = cached.codes.reduce((sum, c) => sum + c.scannedTagCount, 0);

  if (
    cachedTotalRegistered !== item.registeredTagCount ||
    cachedTotalScanned !== item.scannedTagCount ||
    cached.codes.length !== item.codes.length
  ) {
    return true;
  }

  const cachedById = new Map(cached.codes.map((c) => [c.codeGroupId, c]));
  for (const code of item.codes) {
    const cachedCode = cachedById.get(code.codeGroupId);
    if (
      !cachedCode ||
      cachedCode.registeredTagCount !== code.registeredTagCount ||
      cachedCode.scannedTagCount !== code.scannedTagCount ||
      cachedCode.sourceRowCount !== code.sourceRowCount
    ) {
      return true;
    }
  }

  return false;
}

@Injectable()
export class InventoryWorkspaceStore {
  private readonly api = inject(InventoryApiService);
  private readonly destroyRef = inject(DestroyRef);

  readonly session = signal<InventorySessionProgressSummaryDto | null>(null);
  readonly loading = signal(false);
  readonly loadedTab = signal<InventoryWorkspaceTab | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly notFound = signal(false);
  readonly totalCount = signal(0);

  readonly reconciliationItems = signal<readonly InventoryReconciliationItemDto[]>([]);
  readonly statusCounts = signal<InventoryReconciliationStatusCountsDto>(EMPTY_REC_COUNTS);
  readonly recFacets = signal<InventoryReconciliationFacetsDto>({ mvos: [], subaccounts: [] });

  readonly scanFeedItems = signal<readonly InventoryScanFeedItemDto[]>([]);
  readonly outcomeCounts = signal<InventoryScanOutcomeCountsDto>(EMPTY_FEED_COUNTS);
  readonly feedFacets = signal<InventoryScanFeedFacetsDto>({
    scanners: [],
    mvos: [],
    subaccounts: [],
  });

  readonly expandedIds = signal<ReadonlySet<string>>(new Set());
  readonly tagsByEntryId = signal<ReadonlyMap<string, InventoryItemTagsState>>(new Map());

  private activeSessionId: string | null = null;
  private activeFetchSub: Subscription | null = null;
  private readonly tagSubs = new Map<string, Subscription>();

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.cancelActiveFetch();
      this.clearTagsCache(true);
    });
  }

  loadTab(sessionId: string | null, state: InventoryWorkspaceUrlState): void {
    this.cancelActiveFetch();

    if (sessionId !== this.activeSessionId) {
      this.activeSessionId = sessionId;
      this.resetSessionState();
    }

    if (!sessionId) {
      this.loading.set(false);
      this.notFound.set(false);
      this.loadError.set('Не вказано ідентифікатор сесії інвентаризації.');
      return;
    }

    this.loading.set(true);
    this.loadError.set(null);
    this.notFound.set(false);

    const sub =
      state.tab === 'reconciliation'
        ? this.api
            .getSessionItems(sessionId, {
              search: state.search,
              status: state.status,
              mvo: state.mvo,
              subaccount: state.subaccount,
              sortBy: state.sortBy === 'scannedAt' ? DEFAULT_REC_SORT_BY : state.sortBy,
              sortDir: state.sortDir,
              page: state.page,
              pageSize: state.pageSize,
            })
            .subscribe({
              next: (resp) => {
                this.activeFetchSub = null;
                if (this.activeSessionId !== sessionId) {
                  return;
                }
                this.session.set(resp.session);
                this.reconciliationItems.set(resp.items);
                this.totalCount.set(resp.totalCount);
                this.statusCounts.set(resp.statusCounts);
                this.recFacets.set(resp.facets);
                this.loadedTab.set('reconciliation');
                this.loading.set(false);
                this.syncExpandedTags(resp.items);
              },
              error: (err) => {
                this.activeFetchSub = null;
                if (this.activeSessionId !== sessionId) {
                  return;
                }
                this.handleLoadError(err);
              },
            })
        : this.api
            .getSessionScans(sessionId, {
              search: state.search,
              outcome: state.outcome,
              scanner: state.scanner,
              mvo: state.mvo,
              subaccount: state.subaccount,
              sortBy: DEFAULT_FEED_SORT_BY,
              sortDir: state.sortDir,
              page: state.page,
              pageSize: state.pageSize,
            })
            .subscribe({
              next: (resp) => {
                this.activeFetchSub = null;
                if (this.activeSessionId !== sessionId) {
                  return;
                }
                this.session.set(resp.session);
                this.scanFeedItems.set(resp.items);
                this.totalCount.set(resp.totalCount);
                this.outcomeCounts.set(resp.outcomeCounts);
                this.feedFacets.set(resp.facets);
                this.loadedTab.set('feed');
                this.loading.set(false);
              },
              error: (err) => {
                this.activeFetchSub = null;
                if (this.activeSessionId !== sessionId) {
                  return;
                }
                this.handleLoadError(err);
              },
            });

    this.activeFetchSub = sub.closed ? null : sub;
  }

  toggleExpand(entryId: string): void {
    const wasOpen = this.expandedIds().has(entryId);
    this.expandedIds.update((prev) => {
      const next = new Set(prev);
      if (wasOpen) {
        next.delete(entryId);
      } else {
        next.add(entryId);
      }
      return next;
    });
    if (!wasOpen) {
      this.loadItemTags(entryId, false);
    }
  }

  toggleExpandAll(): void {
    const items = this.reconciliationItems();
    if (items.length === 0) {
      return;
    }

    const allOpen = items.every((item) => this.expandedIds().has(item.ledgerEntryId));
    this.expandedIds.update((prev) => {
      const next = new Set(prev);
      for (const item of items) {
        if (allOpen) {
          next.delete(item.ledgerEntryId);
        } else {
          next.add(item.ledgerEntryId);
        }
      }
      return next;
    });

    if (!allOpen) {
      for (const item of items) {
        this.loadItemTags(item.ledgerEntryId, false);
      }
    }
  }

  retryItemTags(entryId: string): void {
    this.loadItemTags(entryId, true);
  }

  clearTagsCache(clearExpanded: boolean): void {
    for (const sub of this.tagSubs.values()) {
      sub.unsubscribe();
    }
    this.tagSubs.clear();
    this.tagsByEntryId.set(new Map());
    if (clearExpanded) {
      this.expandedIds.set(new Set());
    }
  }

  markCompleted(updated: InventorySessionSummaryDto): void {
    this.session.update((current) =>
      current
        ? {
            ...current,
            status: updated.status,
            completedAt: updated.completedAt,
          }
        : current,
    );
    this.clearTagsCache(false);
  }

  private syncExpandedTags(items: readonly InventoryReconciliationItemDto[]): void {
    const expanded = this.expandedIds();
    if (expanded.size === 0) {
      return;
    }

    for (const item of items) {
      if (!expanded.has(item.ledgerEntryId)) {
        continue;
      }

      const existing = this.tagsByEntryId().get(item.ledgerEntryId);
      if (!existing) {
        this.loadItemTags(item.ledgerEntryId, false);
      } else if (existing.data && isCachedTagsStale(item, existing.data)) {
        this.loadItemTags(item.ledgerEntryId, true);
      }
    }
  }

  private loadItemTags(entryId: string, force: boolean): void {
    const sessionId = this.activeSessionId;
    if (!sessionId) {
      return;
    }

    const existing = this.tagsByEntryId().get(entryId);
    if (!force && existing && (existing.loading || existing.data)) {
      return;
    }

    this.tagSubs.get(entryId)?.unsubscribe();
    this.setTagState(entryId, {
      loading: true,
      error: null,
      data: existing?.data ?? null,
    });

    const sub = this.api.getItemTags(sessionId, entryId).subscribe({
      next: (data) => {
        this.tagSubs.delete(entryId);
        if (this.activeSessionId === sessionId) {
          this.setTagState(entryId, { loading: false, error: null, data });
        }
      },
      error: (err) => {
        this.tagSubs.delete(entryId);
        if (
          this.activeSessionId !== sessionId ||
          (err instanceof HttpErrorResponse && err.status === 401)
        ) {
          return;
        }
        this.setTagState(entryId, {
          loading: false,
          error: extractApiErrorMessage(err, 'Не вдалося завантажити QR-мітки.'),
          data: null,
        });
      },
    });

    if (!sub.closed) {
      this.tagSubs.set(entryId, sub);
    }
  }

  private setTagState(entryId: string, state: InventoryItemTagsState): void {
    this.tagsByEntryId.update((prev) => {
      const next = new Map(prev);
      next.set(entryId, state);
      return next;
    });
  }

  private handleLoadError(err: unknown): void {
    this.loading.set(false);
    if (err instanceof HttpErrorResponse && err.status === 401) {
      return;
    }
    if (err instanceof HttpErrorResponse && err.status === 404) {
      this.notFound.set(true);
      this.session.set(null);
      this.loadError.set('Сесію інвентаризації не знайдено.');
      return;
    }
    this.loadError.set(
      extractApiErrorMessage(err, 'Не вдалося завантажити дані інвентаризації.'),
    );
  }

  private cancelActiveFetch(): void {
    if (this.activeFetchSub) {
      this.activeFetchSub.unsubscribe();
      this.activeFetchSub = null;
    }
  }

  private resetSessionState(): void {
    this.clearTagsCache(true);
    this.session.set(null);
    this.reconciliationItems.set([]);
    this.scanFeedItems.set([]);
    this.totalCount.set(0);
    this.loadedTab.set(null);
    this.statusCounts.set(EMPTY_REC_COUNTS);
    this.outcomeCounts.set(EMPTY_FEED_COUNTS);
    this.recFacets.set({ mvos: [], subaccounts: [] });
    this.feedFacets.set({ scanners: [], mvos: [], subaccounts: [] });
    this.loadError.set(null);
    this.notFound.set(false);
  }
}
