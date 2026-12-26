import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Params, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryDesktopWorkspace } from './inventory-desktop-workspace';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ReportsApiService } from '../../services/reports-api.service';
import { ToastService } from '../../services/toast.service';
import {
  makeItemTagsResponse,
  makeReconciliationResponse,
  makeScanFeedResponse,
  makeSessionProgress,
} from '../../testing/inventory-workspace.fixtures';
import { InventorySessionSummaryDto } from '../../models/inventory.model';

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
});
