import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Params, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryDesktopWorkspace } from './inventory-desktop-workspace';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ReportsApiService } from '../../services/reports-api.service';
import { ToastService } from '../../services/toast.service';
import {
  makeItemTagsResponse,
  makeReconciliationItem,
  makeReconciliationResponse,
  makeScanFeedResponse,
  makeSessionProgress,
} from '../../testing/inventory-workspace.fixtures';
import {
  InventoryScanFeedResponse,
  InventorySessionSummaryDto,
} from '../../models/inventory.model';

describe('InventoryDesktopWorkspace', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(initialQuery: Params = {}, overrides?: {
    recResp?: ReturnType<typeof makeReconciliationResponse>;
    feedResp?: ReturnType<typeof makeScanFeedResponse>;
  }) {
    const queryMap$ = new BehaviorSubject(convertToParamMap(initialQuery));
    const getSessionItems = vi.fn().mockReturnValue(of(overrides?.recResp ?? makeReconciliationResponse()));
    const getSessionScans = vi.fn().mockReturnValue(of(overrides?.feedResp ?? makeScanFeedResponse()));
    const getItemTags = vi.fn().mockReturnValue(of(makeItemTagsResponse()));
    const completeSession = vi.fn().mockReturnValue(
      of<InventorySessionSummaryDto>({
        id: 'session-1', title: 'Інвентаризація — Іванчук М.І.', scopeMvo: 'Іванчук М.І.',
        scopeSubaccount: '1014', status: 'Completed', createdByName: 'Адміністратор',
        startedAt: '2026-12-26T10:00:00Z', completedAt: '2026-12-26T12:00:00Z',
        totalScans: 3, matchedScans: 2, outOfScopeScans: 1, registeredInScopeAssets: 4,
      }),
    );

    TestBed.configureTestingModule({
      imports: [InventoryDesktopWorkspace],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: queryMap$.asObservable() } },
        {
          provide: InventoryApiService,
          useValue: { getSessionItems, getSessionScans, getItemTags, completeSession },
        },
        { provide: ReportsApiService, useValue: { downloadSessionReport: vi.fn().mockReturnValue(of('r.xlsx')) } },
        { provide: ToastService, useValue: { showSuccess: vi.fn(), showError: vi.fn() } },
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
      spies: { getSessionItems, getSessionScans, getItemTags, completeSession, navigateSpy },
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

    // Filter by status shows active chip and resets via Скинути
    el.querySelector<HTMLButtonElement>('[data-radio-option="missing"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-active-filter-chips]')?.textContent).toContain('Не знайдено');

    el.querySelector<HTMLButtonElement>('[data-clear-chips-btn]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-active-filter-chips]')).toBeNull();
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

  it('shows Open [⋯] menu (export + complete, no scan item) and reloads active tab on complete, vs Completed direct Export button', () => {
    const { fixture, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    el.querySelector<HTMLButtonElement>('[data-session-actions-btn]')!.click();
    fixture.detectChanges();
    const menu = el.querySelector('[data-session-actions-menu]')!;
    expect(menu.textContent).toContain('Експорт звіту…');
    expect(menu.textContent).toContain('Завершити інвентаризацію');
    expect(menu.textContent).not.toContain('Сканувати');

    // Open Complete dialog and confirm
    menu.querySelector<HTMLButtonElement>('[data-action-complete]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('app-inventory-complete-dialog')).not.toBeNull();

    spies.getSessionItems.mockReturnValue(
      of(makeReconciliationResponse({ session: makeSessionProgress({ status: 'Completed', completedAt: '2026-12-26T12:00:00Z' }) })),
    );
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
      const exportItem = menu.querySelector<HTMLButtonElement>('[data-action-export]')!;
      const completeItem = menu.querySelector<HTMLButtonElement>('[data-action-complete]')!;
      expect(document.activeElement).toBe(exportItem);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(completeItem);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(exportItem);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(completeItem);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(exportItem);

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
      el.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!.click();
      fixture.detectChanges();
      await fixture.whenStable();

      const directExportBtn = el.querySelector<HTMLButtonElement>('[data-direct-export-btn]')!;
      expect(document.activeElement).toBe(directExportBtn);
    } finally {
      fixture.nativeElement.remove();
    }
  });
});
