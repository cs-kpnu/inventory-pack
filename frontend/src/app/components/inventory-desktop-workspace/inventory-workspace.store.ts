import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { Subject, Subscription } from 'rxjs';
import {
  InventoryItemTagsResponse,
  InventoryItemTagsState,
  InventoryReconciliationFacetsDto,
  InventoryReconciliationItemDto,
  InventoryReconciliationListResponse,
  InventoryReconciliationStatusCountsDto,
  InventoryScanFeedFacetsDto,
  InventoryScanFeedItemDto,
  InventoryScanFeedResponse,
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

export type WorkspaceLiveEvent =
  | {
      readonly kind: 'outOfScopeIncrease';
      readonly delta: number;
      readonly total: number;
    }
  | {
      readonly kind: 'remoteCompleted';
      readonly session: InventorySessionProgressSummaryDto;
    };

const LIVE_POLL_INTERVAL_MS = 3000;
const ROW_FLASH_DURATION_MS = 1200;
const ROW_FLASH_REPLAY_DELAY_MS = 16;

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

function buildItemTagSignature(item: InventoryReconciliationItemDto): string {
  const codesSig = item.codes
    .map((c) => `${c.codeGroupId}:${c.registeredTagCount}:${c.scannedTagCount}:${c.sourceRowCount}`)
    .join('|');
  return `${item.registeredTagCount}:${item.scannedTagCount}:${codesSig}`;
}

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
  readonly flashedIds = signal<ReadonlySet<string>>(new Set());

  private readonly _liveEvents = new Subject<WorkspaceLiveEvent>();
  readonly liveEvents$ = this._liveEvents.asObservable();

  private activeSessionId: string | null = null;
  private activeState: InventoryWorkspaceUrlState | null = null;
  private activeFetchSub: Subscription | null = null;
  private silentPollSub: Subscription | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly tagSubs = new Map<string, Subscription>();
  private readonly tagRequestSignatures = new Map<string, string>();
  private readonly flashTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly flashReplayTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private baselineOutOfScope: number | null = null;
  private pendingAutoExpandId: string | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.stopPolling();
      this.cancelActiveFetch();
      this.clearTagsCache(true);
      this.clearFlashes();
      this._liveEvents.complete();
    });
  }

  requestAutoExpand(ledgerEntryId: string): void {
    this.pendingAutoExpandId = ledgerEntryId;
  }

  loadTab(sessionId: string | null, state: InventoryWorkspaceUrlState): void {
    this.cancelActiveFetch();
    this.stopPolling();
    this.clearFlashes();

    if (sessionId !== this.activeSessionId) {
      this.activeSessionId = sessionId;
      this.resetSessionState();
    }
    this.activeState = state;

    if (state.tab !== 'reconciliation') {
      this.pendingAutoExpandId = null;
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

    const sub = this.executeTabRequest(sessionId, state, false);
    this.activeFetchSub = sub.closed ? null : sub;
  }

  silentRefresh(): void {
    const sessionId = this.activeSessionId;
    const state = this.activeState;
    if (
      !sessionId ||
      !state ||
      this.notFound() ||
      this.activeFetchSub !== null ||
      this.session()?.status !== 'Open'
    ) {
      return;
    }

    this.clearPollTimer();
    this.cancelSilentPoll();

    const sub = this.executeTabRequest(sessionId, state, true);
    this.silentPollSub = sub.closed ? null : sub;
  }

  onVisibilityChange(): void {
    if (!this.isDocumentVisible()) {
      this.clearPollTimer();
      return;
    }
    if (
      this.session()?.status === 'Open' &&
      !this.notFound() &&
      this.activeFetchSub === null &&
      this.silentPollSub === null
    ) {
      this.silentRefresh();
    }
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
    if (wasOpen) {
      this.tagRequestSignatures.delete(entryId);
    } else {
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

    if (allOpen) {
      for (const item of items) {
        this.tagRequestSignatures.delete(item.ledgerEntryId);
      }
    } else {
      for (const item of items) {
        this.loadItemTags(item.ledgerEntryId, false);
      }
    }
  }

  retryItemTags(entryId: string): void {
    this.tagRequestSignatures.delete(entryId);
    this.loadItemTags(entryId, true);
  }

  clearTagsCache(clearExpanded: boolean): void {
    for (const sub of this.tagSubs.values()) {
      sub.unsubscribe();
    }
    this.tagSubs.clear();
    this.tagRequestSignatures.clear();
    this.tagsByEntryId.set(new Map());
    if (clearExpanded) {
      this.expandedIds.set(new Set());
    }
  }

  markCompleted(updated: InventorySessionSummaryDto): void {
    this.stopPolling();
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

  markReopened(updated: InventorySessionSummaryDto): void {
    this.applySummary(updated);
  }

  applySummary(updated: InventorySessionSummaryDto): void {
    this.session.update((current) =>
      current
        ? {
            ...current,
            status: updated.status,
            completedAt: updated.completedAt,
            totalScans: updated.totalScans,
            matchedScans: updated.matchedScans,
            outOfScopeScans: updated.outOfScopeScans,
            registeredInScopeAssets: updated.registeredInScopeAssets,
            expectedLedgerRows: updated.expectedLedgerRows ?? current.expectedLedgerRows,
          }
        : current,
    );
    this.clearTagsCache(false);
  }

  private executeTabRequest(
    sessionId: string,
    state: InventoryWorkspaceUrlState,
    silent: boolean,
  ): Subscription {
    const onDone = () => {
      if (silent) {
        this.silentPollSub = null;
      } else {
        this.activeFetchSub = null;
      }
    };

    const isStale = () =>
      this.activeSessionId !== sessionId || (silent && this.activeState !== state);

    const onError = (err: unknown) => {
      onDone();
      if (isStale()) return;
      if (!silent) {
        this.handleLoadError(err);
        return;
      }
      if (err instanceof HttpErrorResponse && err.status === 401) {
        this.stopPolling();
        return;
      }
      if (err instanceof HttpErrorResponse && err.status === 404) {
        this.stopPolling();
        this.handleLoadError(err);
        return;
      }
      this.scheduleNextPoll();
    };

    if (state.tab === 'reconciliation') {
      return this.api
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
            onDone();
            if (isStale()) return;
            this.applyReconciliationResponse(resp, silent);
          },
          error: onError,
        });
    }

    return this.api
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
          onDone();
          if (isStale()) return;
          this.applyScanFeedResponse(resp, silent);
        },
        error: onError,
      });
  }

  private applyReconciliationResponse(
    resp: InventoryReconciliationListResponse,
    silent: boolean,
  ): void {
    const prevStatus = this.session()?.status ?? null;
    const flashed: string[] = [];

    if (silent) {
      const prevCounts = new Map(
        this.reconciliationItems().map((it) => [it.ledgerEntryId, it.scannedTagCount]),
      );
      for (const item of resp.items) {
        const prev = prevCounts.get(item.ledgerEntryId);
        if (prev !== undefined && item.scannedTagCount > prev) {
          flashed.push(item.ledgerEntryId);
        }
      }
    }

    this.session.set(resp.session);
    this.reconciliationItems.set(resp.items);
    this.totalCount.set(resp.totalCount);
    this.statusCounts.set(resp.statusCounts);
    this.recFacets.set(resp.facets);
    this.loadedTab.set('reconciliation');
    if (!silent) {
      this.loading.set(false);
    }

    if (flashed.length > 0) {
      this.flashRows(flashed);
    }

    if (!silent && this.pendingAutoExpandId) {
      const autoExpandId = this.pendingAutoExpandId;
      this.pendingAutoExpandId = null;
      if (resp.items.some((item) => item.ledgerEntryId === autoExpandId)) {
        this.expandedIds.update((prev) => {
          if (prev.has(autoExpandId)) return prev;
          const next = new Set(prev);
          next.add(autoExpandId);
          return next;
        });
      }
    }

    this.syncExpandedTags(resp.items);
    this.reconcileSessionSideEffects(resp.session, prevStatus, silent);
  }

  private applyScanFeedResponse(resp: InventoryScanFeedResponse, silent: boolean): void {
    const prevStatus = this.session()?.status ?? null;

    this.session.set(resp.session);
    this.scanFeedItems.set(resp.items);
    this.totalCount.set(resp.totalCount);
    this.outcomeCounts.set(resp.outcomeCounts);
    this.feedFacets.set(resp.facets);
    this.loadedTab.set('feed');
    if (!silent) {
      this.loading.set(false);
    }

    this.reconcileSessionSideEffects(resp.session, prevStatus, silent);
  }

  private reconcileSessionSideEffects(
    nextSession: InventorySessionProgressSummaryDto,
    prevStatus: InventorySessionProgressSummaryDto['status'] | null,
    silent: boolean,
  ): void {
    if (
      silent &&
      this.baselineOutOfScope !== null &&
      nextSession.outOfScopeScans > this.baselineOutOfScope
    ) {
      const delta = nextSession.outOfScopeScans - this.baselineOutOfScope;
      this.baselineOutOfScope = nextSession.outOfScopeScans;
      this._liveEvents.next({
        kind: 'outOfScopeIncrease',
        delta,
        total: nextSession.outOfScopeScans,
      });
    } else {
      this.baselineOutOfScope = nextSession.outOfScopeScans;
    }

    if (silent && prevStatus === 'Open' && nextSession.status === 'Completed') {
      this.stopPolling();
      this._liveEvents.next({ kind: 'remoteCompleted', session: nextSession });
    } else {
      this.scheduleNextPoll();
    }
  }

  private flashRows(ids: readonly string[]): void {
    const current = this.flashedIds();
    const fresh: string[] = [];
    const replay: string[] = [];

    for (const id of ids) {
      const existing = this.flashTimers.get(id);
      if (existing !== undefined) {
        clearTimeout(existing);
        this.flashTimers.delete(id);
      }
      const existingReplay = this.flashReplayTimers.get(id);
      if (existingReplay !== undefined) {
        clearTimeout(existingReplay);
        this.flashReplayTimers.delete(id);
      }
      if (current.has(id)) {
        replay.push(id);
      } else {
        fresh.push(id);
      }
    }

    if (fresh.length > 0 || replay.length > 0) {
      this.flashedIds.update((prev) => {
        const next = new Set(prev);
        for (const id of replay) next.delete(id);
        for (const id of fresh) next.add(id);
        return next;
      });
    }

    for (const id of fresh) {
      this.scheduleFlashClear(id);
    }

    for (const id of replay) {
      const replayHandle = setTimeout(() => {
        this.flashReplayTimers.delete(id);
        this.flashedIds.update((prev) => {
          const next = new Set(prev);
          next.add(id);
          return next;
        });
        this.scheduleFlashClear(id);
      }, ROW_FLASH_REPLAY_DELAY_MS);
      this.flashReplayTimers.set(id, replayHandle);
    }
  }

  private scheduleFlashClear(id: string): void {
    const handle = setTimeout(() => {
      this.flashTimers.delete(id);
      this.flashedIds.update((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, ROW_FLASH_DURATION_MS);
    this.flashTimers.set(id, handle);
  }

  private clearFlashes(): void {
    for (const timer of this.flashTimers.values()) {
      clearTimeout(timer);
    }
    this.flashTimers.clear();
    for (const timer of this.flashReplayTimers.values()) {
      clearTimeout(timer);
    }
    this.flashReplayTimers.clear();
    if (this.flashedIds().size > 0) {
      this.flashedIds.set(new Set());
    }
  }

  private scheduleNextPoll(): void {
    this.clearPollTimer();
    if (
      !this.activeSessionId ||
      !this.activeState ||
      this.notFound() ||
      this.session()?.status !== 'Open' ||
      !this.isDocumentVisible() ||
      this.activeFetchSub !== null ||
      this.silentPollSub !== null
    ) {
      return;
    }
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.silentRefresh();
    }, LIVE_POLL_INTERVAL_MS);
  }

  private stopPolling(): void {
    this.clearPollTimer();
    this.cancelSilentPoll();
  }

  private clearPollTimer(): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private cancelSilentPoll(): void {
    if (this.silentPollSub) {
      this.silentPollSub.unsubscribe();
      this.silentPollSub = null;
    }
  }

  private isDocumentVisible(): boolean {
    return typeof document === 'undefined' || document.visibilityState === 'visible';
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

      const sig = buildItemTagSignature(item);
      const existing = this.tagsByEntryId().get(item.ledgerEntryId);
      const lastSig = this.tagRequestSignatures.get(item.ledgerEntryId);

      if (!existing) {
        this.loadItemTags(item.ledgerEntryId, false, sig);
      } else if (existing.loading) {
        if (lastSig !== undefined && lastSig !== sig) {
          this.loadItemTags(item.ledgerEntryId, true, sig);
        }
      } else if (existing.data && isCachedTagsStale(item, existing.data) && lastSig !== sig) {
        this.loadItemTags(item.ledgerEntryId, true, sig);
      }
    }
  }

  private loadItemTags(entryId: string, force: boolean, signature?: string): void {
    const sessionId = this.activeSessionId;
    if (!sessionId) {
      return;
    }

    const existing = this.tagsByEntryId().get(entryId);
    if (!force && existing && (existing.loading || existing.data)) {
      return;
    }

    const resolvedSig =
      signature ??
      (() => {
        const item = this.reconciliationItems().find((i) => i.ledgerEntryId === entryId);
        return item ? buildItemTagSignature(item) : undefined;
      })();
    if (resolvedSig !== undefined) {
      this.tagRequestSignatures.set(entryId, resolvedSig);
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
        this.tagRequestSignatures.delete(entryId);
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
    this.clearFlashes();
    this.baselineOutOfScope = null;
    this.pendingAutoExpandId = null;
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
