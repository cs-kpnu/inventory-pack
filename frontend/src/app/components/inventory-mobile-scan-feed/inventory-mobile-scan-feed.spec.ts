import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryMobileScanFeed } from './inventory-mobile-scan-feed';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import {
  makeScanFeedItem,
  makeScanFeedResponse,
} from '../../testing/inventory-workspace.fixtures';
import { InventoryScanFeedResponse } from '../../models/inventory.model';

describe('InventoryMobileScanFeed', () => {
  const matchedScan = makeScanFeedItem({
    scanId: 'scan-1',
    code: '1113001',
    name: 'Стілець офісний',
    payload: 'UA1:00000000000000000000000000000001',
    outcome: 'Matched',
    actualMvo: 'Іванчук М.І.',
    subaccount: '1113',
    scannedByName: 'Оператор',
    scannedAt: '2026-12-13T10:05:12Z',
  });

  const outOfScopeMvoScan = makeScanFeedItem({
    scanId: 'scan-2',
    code: '1014999',
    name: 'Проєктор Epson',
    payload: 'UA1:ABCDEF0123456789ABCDEF0123456789',
    outcome: 'OutOfScopeMvo',
    actualMvo: 'Свідрук О.О.',
    subaccount: '1014',
    scannedByName: 'Адміністратор',
    scannedAt: '2026-12-13T10:07:00Z',
  });

  const outOfScopeSubaccountScan = makeScanFeedItem({
    scanId: 'scan-3',
    code: '1016007',
    name: 'Комутатор Cisco',
    payload: 'UA1:99999999888877776666555544443333',
    outcome: 'OutOfScopeSubaccount',
    actualMvo: null,
    subaccount: '1016',
    scannedByName: 'Оператор',
    scannedAt: '2026-12-13T10:08:00Z',
  });

  const defaultScans = [matchedScan, outOfScopeMvoScan, outOfScopeSubaccountScan];

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(options?: {
    sessionId?: string;
    response?: InventoryScanFeedResponse;
    getSessionScansImpl?: ReturnType<typeof vi.fn>;
  }) {
    const response =
      options?.response ??
      makeScanFeedResponse({
        items: defaultScans,
        totalCount: 3,
        outcomeCounts: { all: 3, matched: 1, outOfScope: 2 },
        facets: {
          scanners: [
            { value: 'Адміністратор', count: 1 },
            { value: 'Оператор', count: 2 },
          ],
          mvos: [
            { value: 'Іванчук М.І.', count: 1 },
            { value: 'Свідрук О.О.', count: 1 },
          ],
          subaccounts: [
            { value: '1014', count: 1 },
            { value: '1016', count: 1 },
            { value: '1113', count: 1 },
          ],
        },
      });

    const getSessionScans = options?.getSessionScansImpl ?? vi.fn().mockReturnValue(of(response));

    TestBed.configureTestingModule({
      imports: [InventoryMobileScanFeed],
      providers: [
        {
          provide: InventoryApiService,
          useValue: { getSessionScans },
        },
      ],
    });

    const fixture = TestBed.createComponent(InventoryMobileScanFeed);
    fixture.componentRef.setInput('sessionId', options?.sessionId ?? 'session-1');
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      el: fixture.nativeElement as HTMLElement,
      spies: { getSessionScans },
    };
  }

  it('fetches scans from PC getSessionScans API and renders flat plain-text D3 cards with break-all payloads', () => {
    const { el, spies } = setup();

    expect(spies.getSessionScans).toHaveBeenCalledTimes(1);
    expect(spies.getSessionScans).toHaveBeenCalledWith('session-1', {
      page: 1,
      pageSize: 50,
      sortBy: 'scannedAt',
      sortDir: 'desc',
    });

    // Compact h-8 search (16px on mobile to avoid iOS zoom) + icon-only filter trigger
    const searchInput = el.querySelector<HTMLInputElement>('[data-mobile-scan-search]')!;
    expect(searchInput.placeholder).toBe('Пошук…');
    expect(searchInput.className).toContain('h-8');
    expect(searchInput.className).toContain('text-base');
    expect(searchInput.className).toContain('md:text-sm');
    expect(searchInput.className).toContain('placeholder:text-sm');
    const filterBtn = el.querySelector<HTMLButtonElement>('[data-mobile-scan-filters-btn]')!;
    expect(filterBtn.className).toContain('w-8');
    expect(filterBtn.textContent?.trim()).toBe('');

    const cards = Array.from(el.querySelectorAll<HTMLElement>('[data-mobile-scan-item]'));
    expect(cards.length).toBe(3);

    // Plain-text outcomes (no colored pill background, no left border stripe)
    const outcomes = cards.map((c) => c.querySelector<HTMLElement>('[data-mobile-scan-outcome]')!);
    expect(outcomes[0].textContent?.trim()).toBe('Збіг');
    expect(outcomes[0].className).toContain('text-[#15803D]');
    expect(outcomes[0].className).not.toContain('bg-');
    expect(outcomes[1].textContent?.trim()).toBe('Поза межами МВО');
    expect(outcomes[1].className).toContain('text-[#B45309]');
    expect(outcomes[2].textContent?.trim()).toBe('Поза межами рахунку');
    expect(outcomes[2].className).toContain('text-[#B45309]');

    // OutOfScopeMvo shows actualMvo subtly alongside code and scanner
    expect(cards[0].querySelector('[data-mobile-scan-actual-mvo]')).toBeNull();
    expect(cards[1].querySelector('[data-mobile-scan-actual-mvo]')?.textContent?.trim()).toBe('Свідрук О.О.');
    expect(cards[2].querySelector('[data-mobile-scan-actual-mvo]')).toBeNull();

    // Borderless mono code chip + full break-all payload
    expect(cards[0].querySelector('[data-mobile-scan-code-chip]')?.className).toContain('bg-[#F5F5F5]');
    const payload = cards[0].querySelector<HTMLElement>('[data-mobile-scan-payload]')!;
    expect(payload.textContent?.trim()).toBe('UA1:00000000000000000000000000000001');
    expect(payload.className).toContain('break-all');
  });

  it('supports outcome, scanner, MVO, and subaccount filters in the in-panel drawer with Escape precedence and session reset', async () => {
    const { fixture, component, el, spies } = setup();
    document.body.appendChild(el);

    try {
      const filtersBtn = el.querySelector<HTMLButtonElement>('[data-mobile-scan-filters-btn]')!;
      filtersBtn.focus();
      filtersBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();

      const panel = el.querySelector<HTMLElement>('[data-mobile-scan-filters-panel]')!;
      expect(panel).not.toBeNull();
      expect(document.activeElement).toBe(panel);
      expect(panel.querySelector('[data-mobile-scan-outcome-filter="all"]')?.textContent).toContain('Усі події');
      expect(panel.querySelector('[data-mobile-scan-outcome-filter="all"]')?.textContent).toContain('3');
      expect(panel.querySelector('[data-mobile-scan-outcome-filter="matched"]')?.textContent).toContain('Збіг');
      expect(panel.querySelector('[data-mobile-scan-outcome-filter="outofscope"]')?.textContent).toContain('Поза межами');
      expect(panel.querySelector('[data-mobile-scan-filters-apply]')?.textContent?.trim()).toBe('Показати (3)');

      spies.getSessionScans.mockClear();
      panel.querySelector<HTMLButtonElement>('[data-mobile-scan-outcome-filter="outofscope"]')!.click();
      fixture.detectChanges();
      expect(spies.getSessionScans).toHaveBeenCalledWith('session-1', {
        outcome: 'outofscope',
        page: 1,
        pageSize: 50,
        sortBy: 'scannedAt',
        sortDir: 'desc',
      });
      expect(filtersBtn.textContent?.trim()).toBe('1');
      expect(filtersBtn.className).toContain('bg-[#171717]');

      spies.getSessionScans.mockClear();
      component.setScannerFilter(['Оператор']);
      component.setMvoFilter(['Свідрук О.О.']);
      component.setSubaccountFilter(['1014']);
      fixture.detectChanges();
      expect(spies.getSessionScans).toHaveBeenLastCalledWith('session-1', {
        outcome: 'outofscope',
        scanner: ['Оператор'],
        mvo: ['Свідрук О.О.'],
        subaccount: ['1014'],
        page: 1,
        pageSize: 50,
        sortBy: 'scannedAt',
        sortDir: 'desc',
      });
      expect(filtersBtn.textContent?.trim()).toBe('4');

      // Escape inside open MultiSelect closes only dropdown; second Escape closes panel and restores focus
      const scannerInput = panel.querySelector<HTMLInputElement>(
        '[data-mobile-scan-filter-scanner] input[type="text"]',
      )!;
      scannerInput.focus();
      fixture.detectChanges();
      expect(panel.querySelector('[data-mobile-scan-filter-scanner] [data-ms-panel]')).not.toBeNull();
      scannerInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(panel.querySelector('[data-mobile-scan-filter-scanner] [data-ms-panel]')).toBeNull();
      expect(component.filtersOpen()).toBe(true);

      const docSpy = vi.fn();
      document.addEventListener('keydown', docSpy);
      try {
        scannerInput.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
        fixture.detectChanges();
        expect(docSpy).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', docSpy);
      }
      expect(component.filtersOpen()).toBe(false);
      expect(document.activeElement).toBe(filtersBtn);

      // Silent refreshVersion preserves active filters (uses pageSize: 100)
      spies.getSessionScans.mockClear();
      fixture.componentRef.setInput('refreshVersion', 1);
      fixture.detectChanges();
      expect(spies.getSessionScans).toHaveBeenCalledWith('session-1', {
        outcome: 'outofscope',
        scanner: ['Оператор'],
        mvo: ['Свідрук О.О.'],
        subaccount: ['1014'],
        page: 1,
        pageSize: 100,
        sortBy: 'scannedAt',
        sortDir: 'desc',
      });

      // Reset clears all filters
      component.openFilters();
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('[data-mobile-scan-filters-reset]')!.click();
      fixture.detectChanges();
      expect(component.activeFilterCount()).toBe(0);
      expect(component.outcomeFilter()).toBe('all');

      // Changing sessionId resets filters and closes panel
      component.setOutcomeFilter('matched');
      fixture.componentRef.setInput('sessionId', 'session-2');
      fixture.detectChanges();
      expect(component.filtersOpen()).toBe(false);
      expect(component.outcomeFilter()).toBe('all');
      expect(component.selectedScanners()).toEqual([]);
      expect(component.selectedMvos()).toEqual([]);
      expect(component.selectedSubaccounts()).toEqual([]);
    } finally {
      el.remove();
    }
  });

  it('appends page 2 with Завантажити ще, queues silent refresh during append, clamps currentPage on shrink, and refreshes multi-page sequentially with pageSize 100', () => {
    const appendPage2$ = new Subject<InventoryScanFeedResponse>();
    const silentPage1$ = new Subject<InventoryScanFeedResponse>();
    const seqPage1$ = new Subject<InventoryScanFeedResponse>();
    const seqPage2$ = new Subject<InventoryScanFeedResponse>();

    const makeScans = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) =>
        makeScanFeedItem({
          scanId: `${prefix}-${i + 1}`,
          name: `${prefix} ${i + 1}`,
        }),
      );

    const getSessionScans = vi.fn().mockReturnValue(
      of(
        makeScanFeedResponse({
          items: makeScans('p1', 50),
          page: 1,
          pageSize: 50,
          totalCount: 120,
          outcomeCounts: { all: 120, matched: 120, outOfScope: 0 },
        }),
      ),
    );

    const { fixture, component, el } = setup({ getSessionScansImpl: getSessionScans });
    expect(component.currentPage()).toBe(1);

    // 1. Trigger silent refresh while append is in flight -> append is NOT cancelled
    getSessionScans.mockReset();
    getSessionScans.mockReturnValueOnce(appendPage2$).mockReturnValueOnce(silentPage1$);

    el.querySelector<HTMLButtonElement>('[data-mobile-scan-load-more]')!.click();
    fixture.detectChanges();
    expect(getSessionScans).toHaveBeenCalledTimes(1);

    fixture.componentRef.setInput('refreshVersion', 1);
    fixture.detectChanges();
    expect(appendPage2$.observed).toBe(true);
    expect(getSessionScans).toHaveBeenCalledTimes(1);

    appendPage2$.next(
      makeScanFeedResponse({
        items: makeScans('p2', 50),
        page: 2,
        pageSize: 50,
        totalCount: 120,
      }),
    );
    appendPage2$.complete();
    fixture.detectChanges();

    expect(getSessionScans).toHaveBeenCalledTimes(2);
    expect(getSessionScans).toHaveBeenLastCalledWith('session-1', {
      page: 1,
      pageSize: 100,
      sortBy: 'scannedAt',
      sortDir: 'desc',
    });

    silentPage1$.next(
      makeScanFeedResponse({
        items: makeScans('s1', 100),
        page: 1,
        pageSize: 100,
        totalCount: 120,
      }),
    );
    silentPage1$.complete();
    fixture.detectChanges();
    expect(component.currentPage()).toBe(2);

    // 2. Append page 3 -> multi-page silent refresh runs sequentially at pageSize: 100 and clamps currentPage when totalCount shrinks
    getSessionScans.mockReset();
    getSessionScans.mockReturnValueOnce(
      of(
        makeScanFeedResponse({
          items: makeScans('p3', 20),
          page: 3,
          pageSize: 50,
          totalCount: 120,
        }),
      ),
    );
    el.querySelector<HTMLButtonElement>('[data-mobile-scan-load-more]')!.click();
    fixture.detectChanges();
    expect(component.currentPage()).toBe(3);

    getSessionScans.mockReset();
    getSessionScans.mockReturnValueOnce(seqPage1$).mockReturnValueOnce(seqPage2$);
    fixture.componentRef.setInput('refreshVersion', 2);
    fixture.detectChanges();
    expect(getSessionScans).toHaveBeenCalledTimes(1);

    seqPage1$.next(
      makeScanFeedResponse({
        items: makeScans('shrunk', 40),
        page: 1,
        pageSize: 100,
        totalCount: 40,
      }),
    );
    seqPage1$.complete();
    fixture.detectChanges();
    expect(getSessionScans).toHaveBeenCalledTimes(2);
    expect(getSessionScans).toHaveBeenLastCalledWith('session-1', {
      page: 2,
      pageSize: 100,
      sortBy: 'scannedAt',
      sortDir: 'desc',
    });

    seqPage2$.next(
      makeScanFeedResponse({
        items: [],
        page: 2,
        pageSize: 100,
        totalCount: 40,
      }),
    );
    seqPage2$.complete();
    fixture.detectChanges();
    expect(component.currentPage()).toBe(1);
    expect(component.items().length).toBe(40);
  });

  it('debounces search, handles empty states, shows error toast on failed search, and suppresses silent/401 toasts', () => {
    vi.useFakeTimers();
    const { fixture, el, spies } = setup();

    const searchInput = el.querySelector<HTMLInputElement>('[data-mobile-scan-search]')!;
    searchInput.value = '  epson  ';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(spies.getSessionScans).toHaveBeenCalledTimes(1);

    spies.getSessionScans.mockReturnValue(
      of(
        makeScanFeedResponse({
          items: [],
          totalCount: 0,
          outcomeCounts: { all: 0, matched: 0, outOfScope: 0 },
        }),
      ),
    );
    vi.advanceTimersByTime(250);
    fixture.detectChanges();
    expect(spies.getSessionScans).toHaveBeenCalledWith('session-1', {
      search: 'epson',
      page: 1,
      pageSize: 50,
      sortBy: 'scannedAt',
      sortDir: 'desc',
    });
    expect(el.querySelector('[data-mobile-scan-empty-search]')).not.toBeNull();

    spies.getSessionScans.mockClear();
    el.querySelector<HTMLButtonElement>('[data-mobile-scan-reset-search]')!.click();
    fixture.detectChanges();
    expect(spies.getSessionScans).toHaveBeenCalledWith('session-1', {
      page: 1,
      pageSize: 50,
      sortBy: 'scannedAt',
      sortDir: 'desc',
    });

    spies.getSessionScans.mockReturnValue(
      of(makeScanFeedResponse({ items: [matchedScan], totalCount: 1 })),
    );
    searchInput.value = 'chair';
    searchInput.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    const toast = TestBed.inject(ToastService);
    toast.clearAll();
    spies.getSessionScans.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    searchInput.value = 'fail';
    searchInput.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(250);
    fixture.detectChanges();
    expect(toast.toasts()[0]).toMatchObject({
      kind: 'error',
      title: 'Не вдалося оновити стрічку',
      actionLabel: 'Повторити',
    });

    toast.clearAll();
    fixture.componentRef.setInput('refreshVersion', 1);
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);

    spies.getSessionScans.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 })));
    fixture.componentInstance.retryLoad();
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);
  });

  it('shows empty state and error card with retry on initial failure', () => {
    const empty = setup({
      response: makeScanFeedResponse({
        items: [],
        totalCount: 0,
        outcomeCounts: { all: 0, matched: 0, outOfScope: 0 },
      }),
    });
    expect(empty.el.querySelector('[data-mobile-scan-empty-all]')?.textContent).toContain(
      'Сканів ще немає',
    );

    TestBed.resetTestingModule();
    const getSessionScans = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })))
      .mockReturnValueOnce(of(makeScanFeedResponse({ items: [matchedScan], totalCount: 1 })));
    const failed = setup({ getSessionScansImpl: getSessionScans });
    expect(failed.el.querySelector('[data-mobile-scan-error]')).not.toBeNull();
    failed.el.querySelector<HTMLButtonElement>('[data-mobile-scan-retry]')!.click();
    failed.fixture.detectChanges();
    expect(failed.el.querySelector('[data-mobile-scan-error]')).toBeNull();
    expect(failed.el.querySelectorAll('[data-mobile-scan-item]').length).toBe(1);
  });
});
