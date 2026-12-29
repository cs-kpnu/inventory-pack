import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Params, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryDesktopWorkspace } from './inventory-desktop-workspace';
import { AuthService } from '../../services/auth.service';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ReportsApiService } from '../../services/reports-api.service';
import { ScanAudioFeedbackService } from '../../services/scan-audio-feedback.service';
import { ToastInput, ToastService } from '../../services/toast.service';
import {
  makeItemTagsResponse,
  makeReconciliationItem,
  makeReconciliationResponse,
  makeScanFeedResponse,
  makeSessionProgress,
} from '../../testing/inventory-workspace.fixtures';
import {
  InventoryReconciliationListResponse,
  InventoryScanFeedResponse,
  InventorySessionSummaryDto,
  RecordInventoryScanResponse,
} from '../../models/inventory.model';

describe('InventoryDesktopWorkspace', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(initialQuery: Params = {}, overrides?: {
    recResp?: ReturnType<typeof makeReconciliationResponse>;
    feedResp?: ReturnType<typeof makeScanFeedResponse>;
    isAdmin?: boolean;
    currentUserId?: string | null;
    reopenSessionImpl?: ReturnType<typeof vi.fn>;
    deleteScanImpl?: ReturnType<typeof vi.fn>;
  }) {
    const isAdmin = signal(overrides?.isAdmin ?? false);
    const currentUser = signal(
      overrides?.currentUserId === null
        ? null
        : {
            id: overrides?.currentUserId ?? 'user-1',
            email: 'u@kpnu.edu.ua',
            displayName: 'Користувач',
            role: (overrides?.isAdmin ? 'Admin' : 'Operator') as 'Admin' | 'Operator',
          },
    );
    const queryMap$ = new BehaviorSubject(convertToParamMap(initialQuery));
    const getSessionItems = vi.fn().mockReturnValue(of(overrides?.recResp ?? makeReconciliationResponse()));
    const getSessionScans = vi.fn().mockReturnValue(of(overrides?.feedResp ?? makeScanFeedResponse()));
    const getItemTags = vi.fn().mockReturnValue(of(makeItemTagsResponse()));
    const recordScan = vi.fn().mockReturnValue(
      of<RecordInventoryScanResponse>({
        outcome: 'Matched',
        scan: {
          scanId: 'scan-new', assetId: 'asset-2', payload: 'UA1:AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD',
          code: '10140001', name: 'Ноутбук Lenovo ThinkPad', registeredForMvo: 'Іванчук М.І.',
          outcome: 'Matched', scannedByName: 'Коваль І.В.', scannedAt: '2026-12-26T10:20:00Z',
        },
      }),
    );
    const completeSession = vi.fn().mockReturnValue(
      of<InventorySessionSummaryDto>({
        id: 'session-1', title: 'Інвентаризація — Іванчук М.І.', scopeMvo: 'Іванчук М.І.',
        scopeSubaccount: '1014', status: 'Completed', createdByName: 'Адміністратор',
        startedAt: '2026-12-26T10:00:00Z', completedAt: '2026-12-26T12:00:00Z',
        totalScans: 3, matchedScans: 2, outOfScopeScans: 1, registeredInScopeAssets: 4,
      }),
    );
    const reopenSession =
      overrides?.reopenSessionImpl ??
      vi.fn().mockReturnValue(
        of<InventorySessionSummaryDto>({
          id: 'session-1', title: 'Інвентаризація — Іванчук М.І.', scopeMvo: 'Іванчук М.І.',
          scopeSubaccount: '1014', status: 'Open', createdByName: 'Адміністратор',
          startedAt: '2026-12-26T10:00:00Z', completedAt: null,
          totalScans: 3, matchedScans: 2, outOfScopeScans: 1, registeredInScopeAssets: 4,
          expectedLedgerRows: 12,
        }),
      );
    const deleteScan =
      overrides?.deleteScanImpl ??
      vi.fn().mockReturnValue(
        of<InventorySessionSummaryDto>({
          id: 'session-1', title: 'Інвентаризація — Іванчук М.І.', scopeMvo: 'Іванчук М.І.',
          scopeSubaccount: '1014', status: 'Open', createdByName: 'Адміністратор',
          startedAt: '2026-12-26T10:00:00Z', completedAt: null,
          totalScans: 2, matchedScans: 1, outOfScopeScans: 1, registeredInScopeAssets: 4,
          expectedLedgerRows: 12,
        }),
      );
    let nextToastId = 10;
    const showSuccess = vi.fn((_input: ToastInput) => ++nextToastId);
    const showInfo = vi.fn((_input: ToastInput) => ++nextToastId);
    const showWarning = vi.fn((_input: ToastInput) => ++nextToastId);
    const showError = vi.fn((_input: Omit<ToastInput, 'durationMs'>) => ++nextToastId);
    const dismiss = vi.fn();

    TestBed.configureTestingModule({
      imports: [InventoryDesktopWorkspace],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { isAdmin, currentUser } },
        { provide: ActivatedRoute, useValue: { queryParamMap: queryMap$.asObservable() } },
        {
          provide: InventoryApiService,
          useValue: {
            getSessionItems,
            getSessionScans,
            getItemTags,
            recordScan,
            deleteScan,
            completeSession,
            reopenSession,
          },
        },
        { provide: ReportsApiService, useValue: { downloadSessionReport: vi.fn().mockReturnValue(of('r.xlsx')) } },
        { provide: ToastService, useValue: { showSuccess, showInfo, showWarning, showError, dismiss } },
      ],
    });

    const router = TestBed.inject(Router);
    const navigateSpy = vi.spyOn(router, 'navigate').mockImplementation((_cmd, extras) => {
      queryMap$.next(convertToParamMap(extras?.queryParams ?? {}));
      return Promise.resolve(true);
    });

    const fixture = TestBed.createComponent(InventoryDesktopWorkspace);
    fixture.componentRef.setInput('sessionId', 'session-1');
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      queryMap$,
      spies: {
        getSessionItems,
        getSessionScans,
        getItemTags,
        recordScan,
        deleteScan,
        completeSession,
        reopenSession,
        navigateSpy,
        showSuccess,
        showInfo,
        showWarning,
        showError,
        dismiss,
        isAdmin,
        currentUser,
      },
    };
  }

  it('loads reconciliation tab by default, renders pagination, and syncs tab switch to feed', () => {
    const { fixture, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    expect(spies.getSessionItems).toHaveBeenCalledTimes(1);
    expect(el.querySelector('app-inventory-reconciliation-table')).not.toBeNull();
    expect(el.querySelector('app-table-pagination')).not.toBeNull();

    el.querySelector<HTMLButtonElement>('[data-tab="feed"]')!.click();
    fixture.detectChanges();

    expect(spies.getSessionScans).toHaveBeenCalledTimes(1);
    expect(el.querySelector('app-inventory-scan-feed-table')).not.toBeNull();
    expect(el.querySelector('app-table-pagination')).not.toBeNull();
    expect(spies.navigateSpy).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ queryParams: { tab: 'feed' } }),
    );
  });

  it('debounces search input (200ms) and updates filters/chips cleanly', () => {
    vi.useFakeTimers();
    const { fixture, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    const input = el.querySelector<HTMLInputElement>('[data-workspace-search]')!;
    input.value = 'ThinkPad';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(200);
    fixture.detectChanges();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
    expect(spies.getSessionItems).toHaveBeenLastCalledWith(
      'session-1',
      expect.objectContaining({ search: 'ThinkPad', page: 1 }),
    );

    // Filter by status updates active filter count (without a separate active-chips block) and resets via Скинути все
    el.querySelector<HTMLButtonElement>('[data-radio-option="missing"]')!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.activeFilterCount()).toBe(1);
    expect(el.querySelector('[data-active-filter-chips]')).toBeNull();

    const resetBtn = Array.from(el.querySelectorAll<HTMLButtonElement>('app-filter-sidebar button'))
      .find((btn) => btn.textContent?.trim() === 'Скинути все');
    expect(resetBtn).toBeDefined();
    resetBtn!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.activeFilterCount()).toBe(0);
  });

  it('lazily caches tags per row and clears cache on manual refresh or session switch', () => {
    const { fixture, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    el.querySelector<HTMLTableRowElement>('[data-reconciliation-row]')!.click();
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(1);

    // Collapse & re-expand uses cache
    el.querySelector<HTMLTableRowElement>('[data-reconciliation-row]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLTableRowElement>('[data-reconciliation-row]')!.click();
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(1);

    // Manual refresh clears cache and re-fetches tags for expanded row
    el.querySelector<HTMLButtonElement>('[data-refresh-btn]')!.click();
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(2);

    // Session switch clears expansion & cache
    fixture.componentRef.setInput('sessionId', 'session-2');
    fixture.detectChanges();
    expect(fixture.componentInstance.expandedIds().size).toBe(0);
    expect(fixture.componentInstance.tagsByEntryId().size).toBe(0);
  });

  it('reacts to browser back/forward queryParamMap emissions cleanly', () => {
    const { fixture, queryMap$, spies } = setup();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(1);

    queryMap$.next(convertToParamMap({ tab: 'feed', outcome: 'outofscope', page: '2' }));
    fixture.detectChanges();

    expect(fixture.componentInstance.tab()).toBe('feed');
    expect(spies.getSessionScans).toHaveBeenCalledWith(
      'session-1',
      expect.objectContaining({ outcome: 'outofscope', page: 2 }),
    );
  });

  it('shows Open [⋯] menu (scan + export + complete) and reloads active tab on complete, vs Completed direct Export button', () => {
    const { fixture, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    el.querySelector<HTMLButtonElement>('[data-session-actions-btn]')!.click();
    fixture.detectChanges();
    const menu = el.querySelector('[data-session-actions-menu]')!;
    const menuItems = Array.from(menu.querySelectorAll('[role="menuitem"]')).map((i) =>
      i.textContent?.trim(),
    );
    expect(menuItems).toEqual([
      'Сканувати QR / USB…',
      'Експорт звіту…',
      'Завершити інвентаризацію',
    ]);

    // Open Complete dialog and confirm
    menu.querySelector<HTMLButtonElement>('[data-action-complete]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('app-inventory-complete-dialog')).not.toBeNull();

    spies.getSessionItems.mockReturnValue(
      of(makeReconciliationResponse({ session: makeSessionProgress({ status: 'Completed', completedAt: '2026-12-26T12:00:00Z' }) })),
    );
    el.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!.click();
    fixture.detectChanges();

    expect(spies.completeSession).toHaveBeenCalledWith('session-1');
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[data-session-actions-btn]')).toBeNull();
    expect(el.querySelector('[data-direct-export-btn]')).not.toBeNull();

    // Completed direct export opens export dialog
    el.querySelector<HTMLButtonElement>('[data-direct-export-btn]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('app-inventory-export-dialog')).not.toBeNull();
  });

  it('renders 404 not-found state cleanly', () => {
    const { fixture, spies } = setup();
    spies.getSessionItems.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 404, error: { error: 'Не знайдено' } })),
    );
    fixture.componentInstance.refresh();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('[data-session-not-found]')).not.toBeNull();
  });

  it('refetches stale cached tags when /items returns updated counts and avoids refetch loops on error', () => {
    const { fixture, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    // Expand entry-1 (1/2 Partial)
    el.querySelector<HTMLTableRowElement>('[data-reconciliation-row]')!.click();
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(1);

    // Switch Звірка -> Стрічка -> Звірка with updated counts (2/2 Found)
    el.querySelector<HTMLButtonElement>('[data-tab="feed"]')!.click();
    fixture.detectChanges();

    const updatedItem = makeReconciliationItem({
      status: 'Found',
      scannedTagCount: 2,
      codes: [
        {
          codeGroupId: 'cg-1',
          code: '10140001',
          registeredTagCount: 2,
          scannedTagCount: 2,
          sourceRowCount: 1,
        },
      ],
    });
    const updatedTags = makeItemTagsResponse({
      codes: [
        {
          ...makeItemTagsResponse().codes[0],
          scannedTagCount: 2,
        },
      ],
    });
    spies.getSessionItems.mockReturnValue(of(makeReconciliationResponse({ items: [updatedItem] })));
    spies.getItemTags.mockReturnValueOnce(of(updatedTags));

    el.querySelector<HTMLButtonElement>('[data-tab="reconciliation"]')!.click();
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(2);

    // Another /items response with identical 2/2 counts reuses cache without refetch
    el.querySelector<HTMLButtonElement>('[data-tab="feed"]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-tab="reconciliation"]')!.click();
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(2);

    // If a tag retry fails, a subsequent /items fetch with unchanged counts does not infinite-loop
    spies.getItemTags.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    fixture.componentInstance.retryItemTags('entry-1');
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(3);

    el.querySelector<HTMLButtonElement>('[data-tab="feed"]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-tab="reconciliation"]')!.click();
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(3);
  });

  it('hides stale pagination while first tab switch shows skeleton', () => {
    const { fixture, spies } = setup(
      {},
      { recResp: makeReconciliationResponse({ totalCount: 100 }) },
    );
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-table-pagination')).not.toBeNull();

    const pendingFeed$ = new Subject<InventoryScanFeedResponse>();
    spies.getSessionScans.mockReturnValueOnce(pendingFeed$);

    el.querySelector<HTMLButtonElement>('[data-tab="feed"]')!.click();
    fixture.detectChanges();

    expect(el.querySelector('app-table-skeleton')).not.toBeNull();
    expect(el.querySelector('app-table-pagination')).toBeNull();

    pendingFeed$.next(makeScanFeedResponse());
    pendingFeed$.complete();
    fixture.detectChanges();

    expect(el.querySelector('app-table-skeleton')).toBeNull();
    expect(el.querySelector('app-table-pagination')).not.toBeNull();
  });

  it('preserves trailing spaces mid-typing and flushes pending search debounce on filter click', () => {
    vi.useFakeTimers();
    const { fixture, component, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    const input = el.querySelector<HTMLInputElement>('[data-workspace-search]')!;
    input.value = 'Ноутбук ';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    vi.advanceTimersByTime(200);
    fixture.detectChanges();

    expect(spies.getSessionItems).toHaveBeenLastCalledWith(
      'session-1',
      expect.objectContaining({ search: 'Ноутбук', page: 1 }),
    );
    expect(component.searchDraft()).toBe('Ноутбук ');

    // Typing and clicking a filter within 200ms flushes search once without stale timer double-fetch
    const callsBefore = spies.getSessionItems.mock.calls.length;
    input.value = 'Dell';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(50);

    el.querySelector<HTMLButtonElement>('[data-radio-option="missing"]')!.click();
    fixture.detectChanges();

    expect(spies.getSessionItems).toHaveBeenCalledTimes(callsBefore + 1);
    expect(spies.getSessionItems).toHaveBeenLastCalledWith(
      'session-1',
      expect.objectContaining({ search: 'Dell', status: 'missing', page: 1 }),
    );

    vi.advanceTimersByTime(300);
    fixture.detectChanges();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(callsBefore + 1);
  });

  it('renders non-404 error state with retry and handles empty-state variants and toggleExpandAll', () => {
    const items = [
      makeReconciliationItem({ ledgerEntryId: 'entry-1' }),
      makeReconciliationItem({ ledgerEntryId: 'entry-2', name: 'Монітор Dell' }),
    ];
    const { fixture, component, spies } = setup(
      {},
      { recResp: makeReconciliationResponse({ items }) },
    );
    const el = fixture.nativeElement as HTMLElement;

    // toggleExpandAll expands all rows and loads tags for each, then collapses all
    el.querySelector<HTMLButtonElement>('[data-toggle-expand-all]')!.click();
    fixture.detectChanges();
    expect(component.expandedIds().size).toBe(2);
    expect(spies.getItemTags).toHaveBeenCalledTimes(2);

    el.querySelector<HTMLButtonElement>('[data-toggle-expand-all]')!.click();
    fixture.detectChanges();
    expect(component.expandedIds().size).toBe(0);

    // Non-404 error shows TableErrorState and Retry refetches
    spies.getSessionItems.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    component.refresh();
    fixture.detectChanges();
    expect(el.querySelector('app-table-error-state')).not.toBeNull();

    spies.getSessionItems.mockReturnValueOnce(
      of(makeReconciliationResponse({ items: [], totalCount: 10 })),
    );
    el.querySelector<HTMLButtonElement>('app-table-error-state button')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-go-first-page]')).not.toBeNull();

    // Filtered empty state shows reset button
    spies.getSessionItems.mockReturnValue(
      of(makeReconciliationResponse({ items: [], totalCount: 0 })),
    );
    el.querySelector<HTMLButtonElement>('[data-radio-option="missing"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-reset-filters-empty]')).not.toBeNull();

    // Truly empty state after reset hides reset button
    el.querySelector<HTMLButtonElement>('[data-reset-filters-empty]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-workspace-empty]')?.textContent).toContain(
      'У межах сесії позицій обліку немає',
    );
    expect(el.querySelector('[data-reset-filters-empty]')).toBeNull();
  });

  it('supports keyboard navigation on [⋯] menu, tablist arrows, popover Escape precedence, and focus after completion', async () => {
    const { fixture, component, spies } = setup();
    document.body.appendChild(fixture.nativeElement);
    try {
      const el = fixture.nativeElement as HTMLElement;
      const actionsBtn = el.querySelector<HTMLButtonElement>('[data-session-actions-btn]')!;
      actionsBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();

      const menu = el.querySelector<HTMLElement>('[data-session-actions-menu]')!;
      expect(menu.querySelector('[role="separator"]')).not.toBeNull();
      const scanItem = menu.querySelector<HTMLButtonElement>('[data-action-scan]')!;
      const exportItem = menu.querySelector<HTMLButtonElement>('[data-action-export]')!;
      const completeItem = menu.querySelector<HTMLButtonElement>('[data-action-complete]')!;
      expect(document.activeElement).toBe(scanItem);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(exportItem);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(completeItem);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(scanItem);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(completeItem);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      fixture.detectChanges();
      expect(el.querySelector('[data-session-actions-menu]')).toBeNull();

      // Tablist ArrowRight switches from reconciliation to feed and moves focus
      const recTab = el.querySelector<HTMLButtonElement>('[data-tab="reconciliation"]')!;
      const feedTab = el.querySelector<HTMLButtonElement>('[data-tab="feed"]')!;
      expect(recTab.tabIndex).toBe(0);
      expect(feedTab.tabIndex).toBe(-1);

      recTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      fixture.detectChanges();
      expect(component.tab()).toBe('feed');
      expect(document.activeElement).toBe(feedTab);

      // Escape with open Session Info Popover at <1024px closes popover without closing sidebar
      const originalInnerWidth = window.innerWidth;
      Object.defineProperty(window, 'innerWidth', { value: 900, configurable: true });
      try {
        component.sidebarOpen.set(true);
        fixture.detectChanges();
        el.querySelector<HTMLButtonElement>('[data-session-info-trigger]')!.click();
        fixture.detectChanges();
        expect(el.querySelector('[data-session-info-popover]')).not.toBeNull();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(el.querySelector('[data-session-info-popover]')).toBeNull();
        expect(component.sidebarOpen()).toBe(true);
      } finally {
        Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true });
      }

      // Completing session focuses the newly mounted direct Export button
      spies.getSessionScans.mockReturnValue(
        of(
          makeScanFeedResponse({
            session: makeSessionProgress({
              status: 'Completed',
              completedAt: '2026-12-26T12:00:00Z',
            }),
          }),
        ),
      );
      component.openCompleteDialog();
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!.click();
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!.click();
      fixture.detectChanges();
      await fixture.whenStable();

      const directExportBtn = el.querySelector<HTMLButtonElement>('[data-direct-export-btn]')!;
      expect(document.activeElement).toBe(directExportBtn);
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('handles viewUnscanned from reconciliation, feed, filtered state, and router history state with one-shot partial fallback', () => {
    const { fixture, component, spies } = setup({
      recResp: makeReconciliationResponse({
        session: makeSessionProgress({ matchedScans: 2, registeredInScopeAssets: 4 }),
        statusCounts: { all: 4, missing: 0, partial: 2, found: 2, unlabeled: 0 },
      }),
    });
    const el = fixture.nativeElement as HTMLElement;

    // 1. Unfiltered reconciliation view with missing=0, partial=2 selects partial directly
    component.openCompleteDialog();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-complete-view-unscanned-btn]')!.click();
    fixture.detectChanges();

    expect(component.completeDialogOpen()).toBe(false);
    expect(component.queryState()).toMatchObject({
      tab: 'reconciliation',
      status: 'partial',
      search: '',
    });

    // 2. Coming from feed tab triggers unfiltered missing fetch, then one-shot falls back to partial
    el.querySelector<HTMLButtonElement>('[data-tab="feed"]')!.click();
    fixture.detectChanges();
    expect(component.tab()).toBe('feed');

    const feedToRec$ = new Subject<InventoryReconciliationListResponse>();
    spies.getSessionItems.mockReturnValueOnce(feedToRec$);
    spies.navigateSpy.mockClear();

    component.openCompleteDialog();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-complete-view-unscanned-btn]')!.click();
    fixture.detectChanges();

    expect(component.queryState()).toMatchObject({
      tab: 'reconciliation',
      status: 'missing',
      search: '',
    });

    feedToRec$.next(
      makeReconciliationResponse({
        session: makeSessionProgress({ matchedScans: 2, registeredInScopeAssets: 4 }),
        statusCounts: { all: 4, missing: 0, partial: 2, found: 2, unlabeled: 0 },
      }),
    );
    feedToRec$.complete();
    fixture.detectChanges();

    expect(component.queryState()).toMatchObject({
      tab: 'reconciliation',
      status: 'partial',
      search: '',
    });
    expect(spies.navigateSpy).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({
        queryParams: expect.objectContaining({ status: 'partial' }),
        replaceUrl: true,
      }),
    );

    // One-shot fallback must NOT trigger again on subsequent manual click to missing
    spies.getSessionItems.mockReturnValue(
      of(
        makeReconciliationResponse({
          session: makeSessionProgress({ matchedScans: 2, registeredInScopeAssets: 4 }),
          statusCounts: { all: 4, missing: 0, partial: 2, found: 2, unlabeled: 0 },
        }),
      ),
    );
    el.querySelector<HTMLButtonElement>('[data-radio-option="missing"]')!.click();
    fixture.detectChanges();
    expect(component.queryState().status).toBe('missing');

    // 3. Active search/MVO filter does NOT trust stale filtered counts; loads fresh unfiltered counts
    component.setMvos(['Іванчук М.І.']);
    fixture.detectChanges();

    spies.getSessionItems.mockReturnValue(
      of(
        makeReconciliationResponse({
          session: makeSessionProgress({ matchedScans: 1, registeredInScopeAssets: 4 }),
          statusCounts: { all: 4, missing: 2, partial: 1, found: 1, unlabeled: 0 },
        }),
      ),
    );
    component.openCompleteDialog();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-complete-view-unscanned-btn]')!.click();
    fixture.detectChanges();

    expect(component.queryState()).toMatchObject({
      tab: 'reconciliation',
      status: 'missing',
      search: '',
      mvo: [],
    });
  });

  it('applies one-shot partial fallback when navigated with history.state.viewUnscanned and clears state flag', () => {
    const originalState = history.state;
    history.replaceState({ viewUnscanned: true }, '');
    try {
      const { fixture, component } = setup(
        { tab: 'reconciliation', status: 'missing' },
        {
          recResp: makeReconciliationResponse({
            session: makeSessionProgress({ matchedScans: 2, registeredInScopeAssets: 4 }),
            statusCounts: { all: 4, missing: 0, partial: 2, found: 2, unlabeled: 0 },
          }),
        },
      );
      fixture.detectChanges();

      expect(history.state?.viewUnscanned).toBeUndefined();
      expect(component.queryState()).toMatchObject({
        tab: 'reconciliation',
        status: 'partial',
      });
    } finally {
      history.replaceState(originalState, '');
    }
  });

  it('opens scan modal from [⋯] menu and triggers immediate silent refresh on recorded scan', () => {
    const { fixture, component, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    el.querySelector<HTMLButtonElement>('[data-session-actions-btn]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-action-scan]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('app-inventory-scan-modal')).not.toBeNull();

    const pendingSilent$ = new Subject<InventoryReconciliationListResponse>();
    spies.getSessionItems.mockReturnValueOnce(pendingSilent$);

    const input = el.querySelector<HTMLInputElement>('[data-scan-payload-input]')!;
    input.value = 'UA1:AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD';
    input.dispatchEvent(new Event('input'));
    el.querySelector('app-inventory-scan-modal form')!.dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    fixture.detectChanges();

    expect(spies.recordScan).toHaveBeenCalledTimes(1);
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
    // Silent refresh NEVER sets loading=true or spins [↻]
    expect(component.store.loading()).toBe(false);
    expect(el.querySelector('[data-refresh-btn] svg')?.classList.contains('animate-spin')).toBe(false);

    pendingSilent$.next(
      makeReconciliationResponse({
        items: [makeReconciliationItem({ status: 'Found', scannedTagCount: 2 })],
      }),
    );
    pendingSilent$.complete();
    fixture.detectChanges();
    expect(component.flashedIds().has('entry-1')).toBe(true);
  });

  it('supports right-click context menus with clipboard copy, "Показати у «Звірці»" auto-expand, and scroll close', async () => {
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { fixture, component, spies } = setup({
      tab: 'feed',
      outcome: 'matched',
      mvo: ['Іванчук М.І.'],
      subaccount: ['1014'],
    });
    document.body.appendChild(fixture.nativeElement);

    try {
      const el = fixture.nativeElement as HTMLElement;

      // Right-click scan feed row -> copy code
      const feedRow = el.querySelector<HTMLElement>('[data-scan-feed-row]')!;
      feedRow.dispatchEvent(
        new MouseEvent('contextmenu', { clientX: 120, clientY: 140, bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(el.querySelector('[data-detail-context-menu]')).not.toBeNull();

      el.querySelector<HTMLButtonElement>('[data-ctx-copy-code]')!.click();
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(writeText).toHaveBeenCalledWith('10140001');
      expect(spies.showSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Код скопійовано', detail: '10140001' }),
      );
      expect(el.querySelector('[data-detail-context-menu]')).toBeNull();

      // Right-click again -> Показати у «Звірці» resets conflicting filters, sets search, and auto-expands entry-1
      feedRow.dispatchEvent(
        new MouseEvent('contextmenu', { clientX: 120, clientY: 140, bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('[data-ctx-show-in-reconciliation]')!.click();
      fixture.detectChanges();

      expect(component.tab()).toBe('reconciliation');
      expect(component.queryState()).toMatchObject({
        tab: 'reconciliation',
        status: 'all',
        mvo: [],
        subaccount: [],
        search: '10140001',
      });
      expect(component.expandedIds().has('entry-1')).toBe(true);
      expect(spies.getItemTags).toHaveBeenCalledWith('session-1', 'entry-1');

      // Context menu closes on table scroll via capture-phase listener
      const recRow = el.querySelector<HTMLElement>('[data-reconciliation-row]')!;
      recRow.dispatchEvent(
        new MouseEvent('contextmenu', { clientX: 90, clientY: 110, bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(el.querySelector('[data-detail-context-menu]')).not.toBeNull();
      el.querySelector<HTMLElement>('[data-reconciliation-table-area]')!.dispatchEvent(new Event('scroll'));
      fixture.detectChanges();
      expect(el.querySelector('[data-detail-context-menu]')).toBeNull();
    } finally {
      fixture.nativeElement.remove();
      if (originalClipboard) {
        Object.defineProperty(navigator, 'clipboard', originalClipboard);
      } else {
        delete (navigator as unknown as { clipboard?: unknown }).clipboard;
      }
    }
  });

  it('establishes outOfScopeScans baseline, replaces stacking warning toasts, opens filtered feed, and dismisses on destroy', () => {
    vi.useFakeTimers();
    const { fixture, component, spies } = setup();

    // Initial load has outOfScopeScans=1 -> NEVER fires warning toast
    expect(spies.showWarning).not.toHaveBeenCalled();

    // First silent increase fires warning toast
    spies.getSessionItems.mockReturnValueOnce(
      of(makeReconciliationResponse({ session: makeSessionProgress({ outOfScopeScans: 2 }) })),
    );
    vi.advanceTimersByTime(3000);
    fixture.detectChanges();
    expect(spies.showWarning).toHaveBeenCalledTimes(1);
    const firstToastId = spies.showWarning.mock.results[0].value as number;

    // Second consecutive silent increase dismisses previous warning toast before pushing updated one
    spies.getSessionItems.mockReturnValueOnce(
      of(makeReconciliationResponse({ session: makeSessionProgress({ outOfScopeScans: 3 }) })),
    );
    vi.advanceTimersByTime(3000);
    fixture.detectChanges();
    expect(spies.dismiss).toHaveBeenCalledWith(firstToastId);
    expect(spies.showWarning).toHaveBeenCalledTimes(2);
    const secondToastId = spies.showWarning.mock.results[1].value as number;

    // Clicking action switches to Стрічка with outcome=outofscope and clears filters
    spies.showWarning.mock.calls[1][0].onAction?.();
    fixture.detectChanges();
    expect(component.queryState()).toMatchObject({
      tab: 'feed',
      outcome: 'outofscope',
      search: '',
      mvo: [],
      subaccount: [],
    });

    // Another warning toast is dismissed on component destroy and stale closure becomes no-op
    spies.getSessionScans.mockReturnValueOnce(
      of(makeScanFeedResponse({ session: makeSessionProgress({ outOfScopeScans: 4 }) })),
    );
    vi.advanceTimersByTime(3000);
    fixture.detectChanges();
    const thirdToastId = spies.showWarning.mock.results[2].value as number;
    expect(thirdToastId).toBeGreaterThan(secondToastId);

    const thirdAction = spies.showWarning.mock.calls[2][0].onAction;
    fixture.destroy();
    expect(spies.dismiss).toHaveBeenCalledWith(thirdToastId);
    const navCallsBefore = spies.navigateSpy.mock.calls.length;
    thirdAction?.();
    expect(spies.navigateSpy).toHaveBeenCalledTimes(navCallsBefore);
  });

  it('runs non-overlapping 3s silent polling, replays repeat row flashes, and dedupes mismatched /tags fetches', () => {
    vi.useFakeTimers();
    const { fixture, component, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    expect(component.flashedIds().size).toBe(0);
    el.querySelector<HTMLElement>('[data-reconciliation-row]')!.click();
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(1);

    // Slow silent poll does NOT overlap even after 6s
    const slowPoll$ = new Subject<InventoryReconciliationListResponse>();
    spies.getSessionItems.mockReturnValueOnce(slowPoll$);
    vi.advanceTimersByTime(3000);
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
    expect(component.store.loading()).toBe(false);
    vi.advanceTimersByTime(6000);
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);

    // Resolving with increased scannedTagCount flashes row and fetches /tags once
    const updatedResp = makeReconciliationResponse({
      items: [
        makeReconciliationItem({
          status: 'Partial',
          registeredTagCount: 3,
          scannedTagCount: 2,
          codes: [
            {
              codeGroupId: 'cg-1',
              code: '10140001',
              registeredTagCount: 3,
              scannedTagCount: 2,
              sourceRowCount: 1,
            },
          ],
        }),
      ],
    });
    // Return stale/mismatched 200 /tags payload to verify signature dedupe prevents 3s refetch loop
    spies.getItemTags.mockReturnValue(of(makeItemTagsResponse()));
    slowPoll$.next(updatedResp);
    slowPoll$.complete();
    fixture.detectChanges();

    expect(component.flashedIds().has('entry-1')).toBe(true);
    expect(spies.getItemTags).toHaveBeenCalledTimes(2);

    // Rapid repeat scan within 1200ms replays flash (removes then re-adds after 1 frame)
    spies.getSessionItems.mockReturnValueOnce(
      of(
        makeReconciliationResponse({
          items: [
            makeReconciliationItem({
              status: 'Found',
              registeredTagCount: 3,
              scannedTagCount: 3,
              codes: [
                {
                  codeGroupId: 'cg-1',
                  code: '10140001',
                  registeredTagCount: 3,
                  scannedTagCount: 3,
                  sourceRowCount: 1,
                },
              ],
            }),
          ],
        }),
      ),
    );
    component.onScanRecorded();
    fixture.detectChanges();
    expect(component.flashedIds().has('entry-1')).toBe(false);
    vi.advanceTimersByTime(20);
    expect(component.flashedIds().has('entry-1')).toBe(true);
    expect(spies.getItemTags).toHaveBeenCalledTimes(3);

    // Subsequent 3s poll with identical signature does NOT re-fetch /tags even though payload is mismatched
    spies.getSessionItems.mockReturnValueOnce(
      of(
        makeReconciliationResponse({
          items: [
            makeReconciliationItem({
              status: 'Found',
              registeredTagCount: 3,
              scannedTagCount: 3,
              codes: [
                {
                  codeGroupId: 'cg-1',
                  code: '10140001',
                  registeredTagCount: 3,
                  scannedTagCount: 3,
                  sourceRowCount: 1,
                },
              ],
            }),
          ],
        }),
      ),
    );
    vi.advanceTimersByTime(3000);
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(3);
    expect(component.flashedIds().size).toBe(0);
  });

  it('pauses silent polling when tab is hidden and triggers immediate silent refresh on visibility resume', () => {
    vi.useFakeTimers();
    const { fixture, spies } = setup();
    const callsBeforeHide = spies.getSessionItems.mock.calls.length;

    try {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(9000);
      expect(spies.getSessionItems).toHaveBeenCalledTimes(callsBeforeHide);

      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      fixture.detectChanges();
      expect(spies.getSessionItems).toHaveBeenCalledTimes(callsBeforeHide + 1);
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    }
  });

  it('handles remote completion (closes modals, focuses Export, 7s warning toast, stops polling) and clears modals on silent 404', async () => {
    vi.useFakeTimers();
    const { fixture, component, spies } = setup();
    document.body.appendChild(fixture.nativeElement);

    try {
      const el = fixture.nativeElement as HTMLElement;
      component.openScanModal();
      component.openCompleteDialog();
      fixture.detectChanges();

      spies.getSessionItems.mockReturnValueOnce(
        of(
          makeReconciliationResponse({
            session: makeSessionProgress({
              status: 'Completed',
              completedAt: '2026-12-26T12:00:00Z',
            }),
          }),
        ),
      );
      vi.advanceTimersByTime(3000);
      fixture.detectChanges();

      expect(component.scanModalOpen()).toBe(false);
      expect(component.completeDialogOpen()).toBe(false);
      expect(spies.showWarning).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Сесію завершено', durationMs: 7000 }),
      );
      const directExportBtn = el.querySelector<HTMLButtonElement>('[data-direct-export-btn]')!;
      expect(document.activeElement).toBe(directExportBtn);

      // No further polling after Completed
      const callsAfterComplete = spies.getSessionItems.mock.calls.length;
      vi.advanceTimersByTime(9000);
      expect(spies.getSessionItems).toHaveBeenCalledTimes(callsAfterComplete);

      // Silent 404 on a fresh Open session also clears modal flags
      fixture.componentRef.setInput('sessionId', 'session-2');
      spies.getSessionItems.mockReturnValueOnce(of(makeReconciliationResponse()));
      fixture.detectChanges();
      component.openScanModal();
      fixture.detectChanges();
      expect(component.scanModalOpen()).toBe(true);

      spies.getSessionItems.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 404 })),
      );
      vi.advanceTimersByTime(3000);
      fixture.detectChanges();
      expect(component.store.notFound()).toBe(true);
      expect(component.scanModalOpen()).toBe(false);
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('cancels in-flight silent poll when a user filter fetch starts so stale poll cannot clobber it', () => {
    vi.useFakeTimers();
    const { fixture, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    const stalePoll$ = new Subject<InventoryReconciliationListResponse>();
    spies.getSessionItems.mockReturnValueOnce(stalePoll$);
    vi.advanceTimersByTime(3000);
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);

    const missingItem = makeReconciliationItem({ ledgerEntryId: 'entry-missing', status: 'Missing', scannedTagCount: 0 });
    spies.getSessionItems.mockReturnValueOnce(
      of(makeReconciliationResponse({ items: [missingItem] })),
    );
    el.querySelector<HTMLButtonElement>('[data-radio-option="missing"]')!.click();
    fixture.detectChanges();

    // Emitting on stale poll after filter fetch cannot overwrite filtered items
    stalePoll$.next(makeReconciliationResponse({ items: [makeReconciliationItem({ ledgerEntryId: 'stale-row' })] }));
    fixture.detectChanges();

    expect(fixture.componentInstance.store.reconciliationItems().map((i) => i.ledgerEntryId)).toEqual([
      'entry-missing',
    ]);
  });

  it('omits the mute button from the desktop toolbar while still unlocking audio when opening scan modal', () => {
    const { fixture, component } = setup();
    const scanAudio = TestBed.inject(ScanAudioFeedbackService);
    const unlockSpy = vi.spyOn(scanAudio, 'unlock').mockImplementation(() => undefined);
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-desktop-audio-mute-btn]')).toBeNull();

    component.openScanModal();
    expect(unlockSpy).toHaveBeenCalledTimes(1);
  });

  it('hides desktop reopen button for Operator on Completed session', () => {
    const { fixture } = setup(
      {},
      {
        isAdmin: false,
        recResp: makeReconciliationResponse({
          session: makeSessionProgress({
            status: 'Completed',
            completedAt: '2026-12-26T12:00:00Z',
          }),
        }),
      },
    );
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-direct-export-btn]')).not.toBeNull();
    expect(el.querySelector('[data-reopen-session-btn]')).toBeNull();
  });

  it('opens reopen confirmation dialog on desktop, cancels without API call, confirms to restore Open menu, reloads active tab, and resumes polling', () => {
    vi.useFakeTimers();
    const { fixture, spies } = setup(
      {},
      {
        isAdmin: true,
        recResp: makeReconciliationResponse({
          session: makeSessionProgress({
            status: 'Completed',
            completedAt: '2026-12-26T12:00:00Z',
          }),
        }),
      },
    );
    const el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    try {
      expect(spies.getSessionItems).toHaveBeenCalledTimes(1);
      // No polling while Completed
      vi.advanceTimersByTime(6000);
      expect(spies.getSessionItems).toHaveBeenCalledTimes(1);

      expect(el.querySelector('[data-direct-export-btn]')).not.toBeNull();
      const reopenBtn = el.querySelector<HTMLButtonElement>('[data-reopen-session-btn]')!;
      expect(reopenBtn).not.toBeNull();

      // Clicking button opens confirmation dialog without calling API
      reopenBtn.click();
      fixture.detectChanges();
      expect(spies.reopenSession).not.toHaveBeenCalled();
      expect(el.querySelector('[data-reopen-dialog]')).not.toBeNull();

      // Cancel closes dialog without calling API and restores focus to reopen button
      el.querySelector<HTMLButtonElement>('[data-reopen-cancel-btn]')!.click();
      fixture.detectChanges();
      expect(spies.reopenSession).not.toHaveBeenCalled();
      expect(el.querySelector('[data-reopen-dialog]')).toBeNull();
      expect(document.activeElement).toBe(reopenBtn);

      // Reopen dialog again and confirm
      reopenBtn.click();
      fixture.detectChanges();
      spies.getSessionItems.mockReturnValue(
        of(
          makeReconciliationResponse({
            session: makeSessionProgress({ status: 'Open', completedAt: null }),
          }),
        ),
      );
      el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
      fixture.detectChanges();

      expect(spies.reopenSession).toHaveBeenCalledTimes(1);
      expect(spies.reopenSession).toHaveBeenCalledWith('session-1');
      expect(spies.showSuccess).toHaveBeenCalledWith({ title: 'Сесію відкрито знову' });
      expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
      expect(el.querySelector('[data-reopen-dialog]')).toBeNull();
      const actionsBtn = el.querySelector<HTMLButtonElement>('[data-session-actions-btn]')!;
      expect(actionsBtn).not.toBeNull();
      expect(el.querySelector('[data-reopen-session-btn]')).toBeNull();
      expect(document.activeElement).toBe(actionsBtn);

      // Live 3s polling resumes automatically
      vi.advanceTimersByTime(3000);
      expect(spies.getSessionItems).toHaveBeenCalledTimes(3);
    } finally {
      el.remove();
    }
  });

  it('shows error toast and keeps confirm button enabled inside desktop reopen dialog on failure, suppressing 401', () => {
    const reopenSession = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 403 })))
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })));
    const { fixture, spies } = setup(
      {},
      {
        isAdmin: true,
        reopenSessionImpl: reopenSession,
        recResp: makeReconciliationResponse({
          session: makeSessionProgress({
            status: 'Completed',
            completedAt: '2026-12-26T12:00:00Z',
          }),
        }),
      },
    );
    const el = fixture.nativeElement as HTMLElement;

    const reopenBtn = el.querySelector<HTMLButtonElement>('[data-reopen-session-btn]')!;
    reopenBtn.click();
    fixture.detectChanges();
    expect(spies.reopenSession).not.toHaveBeenCalled();

    const confirmBtn = el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!;
    confirmBtn.click();
    fixture.detectChanges();

    expect(spies.reopenSession).toHaveBeenCalledWith('session-1');
    expect(spies.showError).toHaveBeenCalledWith({
      title: 'Не вдалося відкрити сесію знову',
      detail: 'У вас немає прав для виконання цієї дії.',
    });
    expect(confirmBtn.disabled).toBe(false);
    expect(el.querySelector('[data-reopen-dialog]')).not.toBeNull();

    // 401 suppresses error toast
    spies.showError.mockClear();
    confirmBtn.click();
    fixture.detectChanges();
    expect(spies.showError).not.toHaveBeenCalled();
    expect(confirmBtn.disabled).toBe(false);
  });

  it('closes desktop reopen dialog and cancels in-flight reopenSession on A -> B -> A session switch', () => {
    const reopenA$ = new Subject<InventorySessionSummaryDto>();
    const reopenSession = vi.fn().mockReturnValueOnce(reopenA$);
    const completedResp = (id: string) =>
      makeReconciliationResponse({
        session: makeSessionProgress({
          id,
          status: 'Completed',
          completedAt: '2026-12-26T12:00:00Z',
        }),
      });
    const { fixture, spies } = setup(
      {},
      {
        isAdmin: true,
        reopenSessionImpl: reopenSession,
        recResp: completedResp('session-a'),
      },
    );
    const el = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('sessionId', 'session-a');
    spies.getSessionItems.mockReturnValue(of(completedResp('session-a')));
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('[data-reopen-session-btn]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.reopenDialogOpen()).toBe(true);
    expect(reopenA$.observed).toBe(true);

    // Switch A -> B -> A while reopenA$ is in flight
    spies.getSessionItems.mockReturnValue(of(completedResp('session-b')));
    fixture.componentRef.setInput('sessionId', 'session-b');
    fixture.detectChanges();
    expect(fixture.componentInstance.reopenDialogOpen()).toBe(false);
    expect(el.querySelector('[data-reopen-dialog]')).toBeNull();

    spies.getSessionItems.mockReturnValue(of(completedResp('session-a')));
    fixture.componentRef.setInput('sessionId', 'session-a');
    fixture.detectChanges();

    expect(reopenA$.observed).toBe(false);
    reopenA$.next({
      id: 'session-a',
      title: 'Інвентаризація — Іванчук М.І.',
      scopeMvo: 'Іванчук М.І.',
      scopeSubaccount: '1014',
      status: 'Open',
      createdByName: 'Адміністратор',
      startedAt: '2026-12-26T10:00:00Z',
      completedAt: null,
      totalScans: 3,
      matchedScans: 2,
      outOfScopeScans: 1,
      registeredInScopeAssets: 4,
      expectedLedgerRows: 12,
    });
    fixture.detectChanges();

    expect(spies.showSuccess).not.toHaveBeenCalled();
    expect(fixture.componentInstance.store.session()?.status).toBe('Completed');
  });

  it('cancels scan via context menu, refreshes summary/tags cache, handles 404/403/401, and guards A -> B -> A', () => {
    const { fixture, component, spies } = setup({}, { isAdmin: true });
    const el = fixture.nativeElement as HTMLElement;

    // Expand row so tags are cached and verify clear+refetch after cancel
    el.querySelector<HTMLTableRowElement>('[data-reconciliation-row]')!.click();
    fixture.detectChanges();
    expect(spies.getItemTags).toHaveBeenCalledTimes(1);

    component.openRowContextMenu({
      x: 120,
      y: 140,
      target: {
        kind: 'scanFeed',
        ledgerEntryId: 'entry-1',
        outcome: 'Matched',
        code: '10140001',
        payload: 'UA1:11111111222233334444555566667777',
        scanId: 'scan-1',
        canCancelScan: true,
      },
    });
    fixture.detectChanges();

    // Mock refreshed /items response matching the post-cancel summary
    spies.getSessionItems.mockReturnValueOnce(
      of(makeReconciliationResponse({ session: makeSessionProgress({ totalScans: 2, matchedScans: 1, outOfScopeScans: 1 }) })),
    );

    el.querySelector<HTMLButtonElement>('[data-ctx-cancel-scan]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-ctx-cancel-scan-confirm]')!.click();
    fixture.detectChanges();

    expect(spies.deleteScan).toHaveBeenCalledWith('session-1', 'scan-1');
    expect(spies.showSuccess).toHaveBeenCalledWith({ title: 'Скан скасовано' });
    expect(component.store.session()?.totalScans).toBe(2);
    expect(spies.getItemTags).toHaveBeenCalledTimes(2);

    // 404 shows info toast and refreshes
    spies.deleteScan.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })));
    component.cancelScan('scan-missing');
    expect(spies.showInfo).toHaveBeenCalledWith({ title: 'Скан уже скасовано' });

    // 403 shows error toast and refreshes
    spies.deleteScan.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 403, error: { error: 'Заборонено' } })),
    );
    component.cancelScan('scan-forbidden');
    expect(spies.showError).toHaveBeenCalledWith({
      title: 'У вас немає прав для виконання цієї дії.',
    });

    // 409 shows server conflict error toast and refreshes
    spies.deleteScan.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 409, error: { error: 'Інвентаризацію вже завершено.' } })),
    );
    component.cancelScan('scan-conflict');
    expect(spies.showError).toHaveBeenCalledWith({
      title: 'Інвентаризацію вже завершено.',
    });

    // 401 suppresses error toast
    spies.showError.mockClear();
    spies.deleteScan.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })));
    component.cancelScan('scan-unauth');
    expect(spies.showError).not.toHaveBeenCalled();

    // A -> B -> A ignores stale delete response from first visit to A
    const staleDelete$ = new Subject<InventorySessionSummaryDto>();
    spies.deleteScan.mockReturnValueOnce(staleDelete$);
    spies.showSuccess.mockClear();
    component.cancelScan('scan-stale', 'session-1');

    spies.getSessionItems.mockReturnValue(of(makeReconciliationResponse({ session: makeSessionProgress({ id: 'session-2' }) })));
    fixture.componentRef.setInput('sessionId', 'session-2');
    fixture.detectChanges();
    spies.getSessionItems.mockReturnValue(of(makeReconciliationResponse({ session: makeSessionProgress({ id: 'session-1' }) })));
    fixture.componentRef.setInput('sessionId', 'session-1');
    fixture.detectChanges();

    staleDelete$.next({
      id: 'session-1', title: 'S', scopeMvo: null, scopeSubaccount: null, status: 'Open',
      createdByName: 'A', startedAt: '2026-12-26T10:00:00Z', completedAt: null,
      totalScans: 0, matchedScans: 0, outOfScopeScans: 0, registeredInScopeAssets: 4,
    });
    expect(spies.showSuccess).not.toHaveBeenCalled();
  });

  it('triggers scan undo from desktop scan modal toast even after the modal is closed', () => {
    const { fixture, component, spies } = setup({}, { isAdmin: true });
    component.openScanModal();
    fixture.detectChanges();

    const modal = fixture.nativeElement.querySelector('app-inventory-scan-modal') as HTMLElement;
    expect(modal).not.toBeNull();

    // Invoke the exact callback wired to InventoryScanModal.onUndoScan after closing the modal
    component.closeScanModal();
    fixture.detectChanges();
    component.handleUndoFromToast('scan-new', 'session-1');

    expect(spies.deleteScan).toHaveBeenCalledWith('session-1', 'scan-new');
    expect(spies.showSuccess).toHaveBeenCalledWith({ title: 'Скан скасовано' });
  });
});
