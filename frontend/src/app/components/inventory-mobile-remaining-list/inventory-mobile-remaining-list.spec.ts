import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryMobileRemainingList } from './inventory-mobile-remaining-list';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import {
  makeItemTagsResponse,
  makeReconciliationItem,
  makeReconciliationResponse,
} from '../../testing/inventory-workspace.fixtures';
import {
  InventoryItemTagsResponse,
  InventoryReconciliationListResponse,
} from '../../models/inventory.model';

describe('InventoryMobileRemainingList', () => {
  const partialItem = makeReconciliationItem({
    ledgerEntryId: 'entry-partial',
    name: 'Ноутбук Lenovo ThinkPad',
    status: 'Partial',
    registeredTagCount: 2,
    scannedTagCount: 1,
    mvo: 'Іванчук М.І.',
    subaccount: '1014',
    codes: [
      {
        codeGroupId: 'cg-1',
        code: '10140001',
        registeredTagCount: 2,
        scannedTagCount: 1,
        sourceRowCount: 1,
      },
    ],
  });

  const missingItem = makeReconciliationItem({
    ledgerEntryId: 'entry-missing',
    name: 'Монітор Dell 27"',
    status: 'Missing',
    registeredTagCount: 2,
    scannedTagCount: 0,
    mvo: 'Петренко О.О.',
    subaccount: '1113',
    codes: [
      {
        codeGroupId: 'cg-2',
        code: '11130009',
        registeredTagCount: 2,
        scannedTagCount: 0,
        sourceRowCount: 1,
      },
    ],
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(options?: {
    isOpen?: boolean;
    sessionId?: string;
    partialResponse?: InventoryReconciliationListResponse;
    missingResponse?: InventoryReconciliationListResponse;
    getSessionItemsImpl?: ReturnType<typeof vi.fn>;
    getItemTagsImpl?: ReturnType<typeof vi.fn>;
  }) {
    const partialResponse =
      options?.partialResponse ??
      makeReconciliationResponse({
        items: [partialItem],
        totalCount: 1,
        statusCounts: { all: 5, missing: 1, partial: 1, found: 1, unlabeled: 2 },
      });
    const missingResponse =
      options?.missingResponse ??
      makeReconciliationResponse({
        items: [missingItem],
        totalCount: 1,
        statusCounts: { all: 5, missing: 1, partial: 1, found: 1, unlabeled: 2 },
      });

    const getSessionItems =
      options?.getSessionItemsImpl ??
      vi.fn().mockImplementation((_sessionId: string, query: { status?: string }) => {
        if (query.status === 'partial') {
          return of(partialResponse);
        }
        return of(missingResponse);
      });

    const getItemTags =
      options?.getItemTagsImpl ??
      vi.fn().mockReturnValue(
        of(
          makeItemTagsResponse({
            ledgerEntryId: 'entry-partial',
          }),
        ),
      );

    TestBed.configureTestingModule({
      imports: [InventoryMobileRemainingList],
      providers: [
        {
          provide: InventoryApiService,
          useValue: {
            getSessionItems,
            getItemTags,
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(InventoryMobileRemainingList);
    fixture.componentRef.setInput('sessionId', options?.sessionId ?? 'session-1');
    if (options?.isOpen !== undefined) {
      fixture.componentRef.setInput('isOpen', options.isOpen);
    }
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      el: fixture.nativeElement as HTMLElement,
      spies: { getSessionItems, getItemTags },
    };
  }

  it('loads partial and missing items, renders badges, remaining counts, codes, MVO, and status hints', () => {
    const { el, spies } = setup({
      partialResponse: makeReconciliationResponse({
        items: [partialItem],
        totalCount: 3,
        statusCounts: { all: 10, missing: 2, partial: 3, found: 2, unlabeled: 3 },
      }),
      missingResponse: makeReconciliationResponse({
        items: [missingItem],
        totalCount: 2,
        statusCounts: { all: 10, missing: 2, partial: 3, found: 2, unlabeled: 3 },
      }),
    });

    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      status: 'partial',
      page: 1,
      pageSize: 100,
      sortBy: 'name',
      sortDir: 'asc',
    });
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      status: 'missing',
      page: 1,
      pageSize: 100,
      sortBy: 'name',
      sortDir: 'asc',
    });

    const rows = el.querySelectorAll('[data-mobile-remaining-item]');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Частково');
    expect(rows[0].textContent).toContain('1/2');
    expect(rows[0].textContent).toContain('залишилось 1');
    expect(rows[0].textContent).toContain('Ноутбук Lenovo ThinkPad');
    expect(rows[0].textContent).toContain('10140001');
    expect(rows[0].textContent).toContain('Іванчук М.І.');
    expect(rows[0].textContent).toContain('1014');

    expect(rows[1].textContent).toContain('Не знайдено');
    expect(rows[1].textContent).toContain('0/2');
    expect(rows[1].textContent).toContain('залишилось 2');
    expect(rows[1].textContent).toContain('Монітор Dell 27"');
    expect(rows[1].textContent).toContain('11130009');
    expect(rows[1].textContent).toContain('Петренко О.О.');

    const statusStrip = el.querySelector('[data-mobile-remaining-status-strip]')?.textContent ?? '';
    expect(statusStrip).toContain('Показано 2 із 5 — уточніть пошуком');
    expect(statusStrip).toContain('Ще 3 позицій без QR-міток');
  });

  it('shows all-found empty state when there are no remaining items and no search query', () => {
    const emptyRes = makeReconciliationResponse({
      items: [],
      totalCount: 0,
      statusCounts: { all: 4, missing: 0, partial: 0, found: 4, unlabeled: 0 },
    });
    const { el } = setup({
      partialResponse: emptyRes,
      missingResponse: emptyRes,
    });

    const emptyAll = el.querySelector('[data-mobile-remaining-empty-all]');
    expect(emptyAll).not.toBeNull();
    expect(emptyAll?.textContent).toContain('Усі мітки знайдено!');
    expect(el.querySelector('[data-mobile-remaining-empty-search]')).toBeNull();
  });

  it('debounces typed search and reloads immediately when cleared via X or reset button', () => {
    vi.useFakeTimers();
    const { fixture, el, spies } = setup();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);

    const searchInput = el.querySelector('[data-mobile-remaining-search]') as HTMLInputElement;
    searchInput.value = '  dell  ';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Still debouncing
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);

    // Return empty results for search
    const emptyRes = makeReconciliationResponse({
      items: [],
      totalCount: 0,
      statusCounts: { all: 0, missing: 0, partial: 0, found: 0, unlabeled: 0 },
    });
    spies.getSessionItems.mockReturnValue(of(emptyRes));

    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    expect(spies.getSessionItems).toHaveBeenCalledTimes(4);
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      status: 'partial',
      search: 'dell',
      page: 1,
      pageSize: 100,
      sortBy: 'name',
      sortDir: 'asc',
    });
    expect(el.querySelector('[data-mobile-remaining-empty-search]')?.textContent).toContain(
      'За запитом нічого не знайдено',
    );

    // Clicking Очистити пошук triggers immediate reload without search parameter
    spies.getSessionItems.mockClear();
    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-reset-search]')!.click();
    fixture.detectChanges();

    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      status: 'partial',
      page: 1,
      pageSize: 100,
      sortBy: 'name',
      sortDir: 'asc',
    });

    // Clear X button also reloads immediately
    searchInput.value = 'thinkpad';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    spies.getSessionItems.mockClear();
    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-search-clear]')!.click();
    fixture.detectChanges();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
  });

  it('shows error card and retries on button click', () => {
    const getSessionItems = vi
      .fn()
      .mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));

    const { fixture, el } = setup({ getSessionItemsImpl: getSessionItems });
    expect(el.querySelector('[data-mobile-remaining-error]')).not.toBeNull();

    getSessionItems.mockImplementation((_sessionId: string, query: { status?: string }) =>
      of(
        makeReconciliationResponse({
          items: query.status === 'partial' ? [partialItem] : [],
          totalCount: query.status === 'partial' ? 1 : 0,
          statusCounts: { all: 1, missing: 0, partial: 1, found: 0, unlabeled: 0 },
        }),
      ),
    );

    el.querySelector<HTMLButtonElement>('[data-mobile-remaining-retry]')!.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-mobile-remaining-error]')).toBeNull();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(1);
  });

  it('emits prefillManualPayload directly when item has a single unscanned tag', () => {
    const { fixture, component, el, spies } = setup();
    const emitted: string[] = [];
    component.prefillManualPayload.subscribe((payload) => emitted.push(payload));

    const firstRow = el.querySelectorAll('[data-mobile-remaining-item]')[0];
    firstRow.querySelector<HTMLButtonElement>('[data-mobile-remaining-manual-btn]')!.click();
    fixture.detectChanges();

    expect(spies.getItemTags).toHaveBeenCalledWith('session-1', 'entry-partial');
    expect(emitted).toEqual(['UA1:AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD']);
    expect(firstRow.querySelector('[data-mobile-remaining-tags]')).toBeNull();
  });

  it('expands tags panel when item has multiple unscanned tags and emits selected tag payload', () => {
    const multiTagResponse: InventoryItemTagsResponse = {
      ledgerEntryId: 'entry-missing',
      codes: [
        {
          codeGroupId: 'cg-2',
          code: '11130009',
          sourceRowCount: 1,
          registeredTagCount: 2,
          scannedTagCount: 0,
          assets: [
            {
              assetId: 'asset-m1',
              payload: 'UA1:10000000000000000000000000000001',
              isScanned: false,
              scannedByName: null,
              scannedAt: null,
            },
            {
              assetId: 'asset-m2',
              payload: 'UA1:20000000000000000000000000000002',
              isScanned: false,
              scannedByName: null,
              scannedAt: null,
            },
          ],
        },
      ],
    };

    const { fixture, component, el, spies } = setup({
      getItemTagsImpl: vi.fn().mockReturnValue(of(multiTagResponse)),
    });

    const emitted: string[] = [];
    component.prefillManualPayload.subscribe((payload) => emitted.push(payload));

    const secondRow = el.querySelectorAll('[data-mobile-remaining-item]')[1];
    secondRow.querySelector<HTMLButtonElement>('[data-mobile-remaining-manual-btn]')!.click();
    fixture.detectChanges();

    expect(spies.getItemTags).toHaveBeenCalledWith('session-1', 'entry-missing');
    expect(emitted).toEqual([]);

    const tagsPanel = secondRow.querySelector('[data-mobile-remaining-tags]') as HTMLElement;
    expect(tagsPanel).not.toBeNull();
    const tagButtons = tagsPanel.querySelectorAll<HTMLButtonElement>(
      '[data-mobile-remaining-tag-manual-btn]',
    );
    expect(tagButtons.length).toBe(2);

    tagButtons[1].click();
    fixture.detectChanges();
    expect(emitted).toEqual(['UA1:20000000000000000000000000000002']);
  });

  it('hides Вручну buttons in read-only mode (isOpen=false) while allowing tag inspection', () => {
    const { fixture, el, spies } = setup({ isOpen: false });

    expect(el.querySelectorAll('[data-mobile-remaining-manual-btn]').length).toBe(0);

    const firstRow = el.querySelectorAll('[data-mobile-remaining-item]')[0];
    firstRow.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    fixture.detectChanges();

    expect(spies.getItemTags).toHaveBeenCalledWith('session-1', 'entry-partial');
    const tagsPanel = firstRow.querySelector('[data-mobile-remaining-tags]') as HTMLElement;
    expect(tagsPanel.textContent).toContain('UA1:AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD');
    expect(tagsPanel.querySelectorAll('[data-mobile-remaining-tag-manual-btn]').length).toBe(0);
  });

  it('silently refreshes on refreshVersion increment without loading flicker and re-fetches stale expanded item tags', () => {
    const refreshPartial$ = new Subject<InventoryReconciliationListResponse>();
    const refreshMissing$ = new Subject<InventoryReconciliationListResponse>();

    const getSessionItems = vi
      .fn()
      .mockImplementation((_sessionId: string, query: { status?: string }) =>
        of(
          makeReconciliationResponse({
            items: query.status === 'partial' ? [partialItem] : [missingItem],
            totalCount: 1,
            statusCounts: { all: 2, missing: 1, partial: 1, found: 0, unlabeled: 0 },
          }),
        ),
      );

    const getItemTags = vi.fn().mockReturnValue(
      of<InventoryItemTagsResponse>({
        ledgerEntryId: 'entry-missing',
        codes: [
          {
            codeGroupId: 'cg-2',
            code: '11130009',
            sourceRowCount: 1,
            registeredTagCount: 2,
            scannedTagCount: 0,
            assets: [
              {
                assetId: 'asset-m1',
                payload: 'UA1:10000000000000000000000000000001',
                isScanned: false,
                scannedByName: null,
                scannedAt: null,
              },
              {
                assetId: 'asset-m2',
                payload: 'UA1:20000000000000000000000000000002',
                isScanned: false,
                scannedByName: null,
                scannedAt: null,
              },
            ],
          },
        ],
      }),
    );

    const { fixture, component, el } = setup({
      getSessionItemsImpl: getSessionItems,
      getItemTagsImpl: getItemTags,
    });

    // Expand missing item so its tags are cached
    const secondRow = el.querySelectorAll('[data-mobile-remaining-item]')[1];
    secondRow.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    fixture.detectChanges();
    expect(getItemTags).toHaveBeenCalledTimes(1);

    // Prepare in-flight silent refresh
    getSessionItems.mockImplementation((_sessionId: string, query: { status?: string }) =>
      query.status === 'partial' ? refreshPartial$ : refreshMissing$,
    );

    fixture.componentRef.setInput('refreshVersion', 1);
    fixture.detectChanges();

    // Must not flicker loading state while refreshing silently
    expect(component.loading()).toBe(false);
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);

    // Complete silent refresh with updated scannedTagCount for entry-missing
    const updatedMissingItem = {
      ...missingItem,
      status: 'Partial' as const,
      scannedTagCount: 1,
    };
    getItemTags.mockReturnValueOnce(
      of({
        ledgerEntryId: 'entry-missing',
        codes: [
          {
            codeGroupId: 'cg-2',
            code: '11130009',
            sourceRowCount: 1,
            registeredTagCount: 2,
            scannedTagCount: 1,
            assets: [
              {
                assetId: 'asset-m1',
                payload: 'UA1:10000000000000000000000000000001',
                isScanned: true,
                scannedByName: 'Оператор',
                scannedAt: '2026-12-26T10:20:00Z',
              },
              {
                assetId: 'asset-m2',
                payload: 'UA1:20000000000000000000000000000002',
                isScanned: false,
                scannedByName: null,
                scannedAt: null,
              },
            ],
          },
        ],
      }),
    );

    refreshPartial$.next(
      makeReconciliationResponse({
        items: [partialItem, updatedMissingItem],
        totalCount: 2,
        statusCounts: { all: 2, missing: 0, partial: 2, found: 0, unlabeled: 0 },
      }),
    );
    refreshPartial$.complete();
    refreshMissing$.next(
      makeReconciliationResponse({
        items: [],
        totalCount: 0,
        statusCounts: { all: 2, missing: 0, partial: 2, found: 0, unlabeled: 0 },
      }),
    );
    refreshMissing$.complete();
    fixture.detectChanges();

    expect(getItemTags).toHaveBeenCalledTimes(2);
    expect(getItemTags).toHaveBeenLastCalledWith('session-1', 'entry-missing');
    expect(el.textContent).toContain('UA1:20000000000000000000000000000002');
    expect(el.textContent).not.toContain('UA1:10000000000000000000000000000001');
  });

  it('cancelling an in-flight prefill resets prefillingEntryId and re-enables the button', () => {
    const tagsA$ = new Subject<InventoryItemTagsResponse>();
    const getItemTags = vi.fn().mockReturnValueOnce(tagsA$).mockReturnValueOnce(
      of(makeItemTagsResponse({ ledgerEntryId: 'entry-partial' })),
    );

    const { fixture, component, el } = setup({ getItemTagsImpl: getItemTags });
    const emitted: string[] = [];
    component.prefillManualPayload.subscribe((payload) => emitted.push(payload));

    const firstRow = el.querySelectorAll('[data-mobile-remaining-item]')[0];
    const manualBtn = firstRow.querySelector<HTMLButtonElement>('[data-mobile-remaining-manual-btn]')!;

    manualBtn.click();
    fixture.detectChanges();
    expect(component.prefillingEntryId()).toBe('entry-partial');
    expect(manualBtn.disabled).toBe(true);

    // Expanding the item cancels the in-flight prefill subscription and starts a fresh tag load
    firstRow.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    fixture.detectChanges();

    expect(component.prefillingEntryId()).toBeNull();
    expect(manualBtn.disabled).toBe(false);

    // Late emission from cancelled prefill must not emit payload
    tagsA$.next(makeItemTagsResponse({ ledgerEntryId: 'entry-partial' }));
    tagsA$.complete();
    expect(emitted).toEqual([]);
  });

  it('tapping Вручну on item B while item A is in-flight cancels A and only emits item B payload', () => {
    const tagsA$ = new Subject<InventoryItemTagsResponse>();
    const tagsB$ = new Subject<InventoryItemTagsResponse>();

    const getItemTags = vi
      .fn()
      .mockImplementation((_sessionId: string, entryId: string) =>
        entryId === 'entry-partial' ? tagsA$ : tagsB$,
      );

    const { fixture, component, el } = setup({ getItemTagsImpl: getItemTags });
    const emitted: string[] = [];
    component.prefillManualPayload.subscribe((payload) => emitted.push(payload));

    const rows = el.querySelectorAll('[data-mobile-remaining-item]');
    const btnA = rows[0].querySelector<HTMLButtonElement>('[data-mobile-remaining-manual-btn]')!;
    const btnB = rows[1].querySelector<HTMLButtonElement>('[data-mobile-remaining-manual-btn]')!;

    btnA.click();
    fixture.detectChanges();
    expect(component.prefillingEntryId()).toBe('entry-partial');
    expect(btnA.disabled).toBe(true);

    btnB.click();
    fixture.detectChanges();
    expect(component.prefillingEntryId()).toBe('entry-missing');
    expect(btnA.disabled).toBe(false);
    expect(btnB.disabled).toBe(true);

    // Item A resolves late — must be ignored
    tagsA$.next(
      makeItemTagsResponse({
        ledgerEntryId: 'entry-partial',
      }),
    );
    tagsA$.complete();
    expect(emitted).toEqual([]);

    // Item B resolves with single unscanned tag — must emit only B's payload
    tagsB$.next({
      ledgerEntryId: 'entry-missing',
      codes: [
        {
          codeGroupId: 'cg-2',
          code: '11130009',
          sourceRowCount: 1,
          registeredTagCount: 1,
          scannedTagCount: 0,
          assets: [
            {
              assetId: 'asset-b1',
              payload: 'UA1:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
              isScanned: false,
              scannedByName: null,
              scannedAt: null,
            },
          ],
        },
      ],
    });
    tagsB$.complete();
    fixture.detectChanges();

    expect(component.prefillingEntryId()).toBeNull();
    expect(emitted).toEqual(['UA1:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB']);
  });

  it('shows error toast on failed search with existing items and allows retrying or re-typing the same query', () => {
    vi.useFakeTimers();
    const { fixture, el, spies } = setup();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);

    // Next search fails
    spies.getSessionItems.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );

    const searchInput = el.querySelector('[data-mobile-remaining-search]') as HTMLInputElement;
    searchInput.value = 'dell';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    const toast = TestBed.inject(ToastService);

    // Existing items remain visible and error toast appears with retry action (no inline banner)
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);
    expect(el.querySelector('[data-mobile-remaining-error]')).toBeNull();
    expect(el.querySelector('[data-mobile-remaining-inline-error]')).toBeNull();
    expect(toast.toasts()[0]).toMatchObject({
      kind: 'error',
      title: 'Не вдалося оновити залишок',
      actionLabel: 'Повторити',
    });

    // Re-typing the exact same query is NOT suppressed after failure
    spies.getSessionItems.mockClear();
    spies.getSessionItems.mockImplementation((_sessionId: string, query: { status?: string }) =>
      of(
        makeReconciliationResponse({
          items: query.status === 'missing' ? [missingItem] : [],
          totalCount: query.status === 'missing' ? 1 : 0,
          statusCounts: { all: 1, missing: 1, partial: 0, found: 0, unlabeled: 0 },
        }),
      ),
    );
    searchInput.value = 'dell ';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    vi.advanceTimersByTime(250);
    fixture.detectChanges();

    expect(spies.getSessionItems).toHaveBeenCalledTimes(2);
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(1);

    // Trigger another failure and invoke toast retry action directly
    toast.clearAll();
    spies.getSessionItems.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );
    searchInput.value = 'lenovo';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    vi.advanceTimersByTime(250);
    fixture.detectChanges();
    expect(toast.toasts()[0].actionLabel).toBe('Повторити');

    spies.getSessionItems.mockImplementation((_sessionId: string, query: { status?: string }) =>
      of(
        makeReconciliationResponse({
          items: query.status === 'partial' ? [partialItem] : [],
          totalCount: query.status === 'partial' ? 1 : 0,
          statusCounts: { all: 1, missing: 0, partial: 1, found: 0, unlabeled: 0 },
        }),
      ),
    );
    toast.toasts()[0].onAction?.();
    fixture.detectChanges();

    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(1);
    expect(el.textContent).toContain('Ноутбук Lenovo ThinkPad');
  });

  it('suppresses error toast on failing silent refreshVersion update and 401 when items are loaded', () => {
    const { fixture, el, spies } = setup();
    const toast = TestBed.inject(ToastService);
    toast.clearAll();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);

    // Silent refresh failure must NOT emit a toast or overwrite existing items
    spies.getSessionItems.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );
    fixture.componentRef.setInput('refreshVersion', 1);
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);
    expect(el.querySelector('[data-mobile-remaining-error]')).toBeNull();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);

    // Non-silent 401 must NOT emit a toast or set inline error
    spies.getSessionItems.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 401 })),
    );
    fixture.componentInstance.retryLoad();
    fixture.detectChanges();
    expect(toast.toasts().length).toBe(0);
    expect(el.querySelector('[data-mobile-remaining-error]')).toBeNull();
    expect(el.querySelectorAll('[data-mobile-remaining-item]').length).toBe(2);
  });

  it('deduplicates items appearing in both partial and missing responses, preferring partial', () => {
    const overlappingAsMissing = {
      ...partialItem,
      status: 'Missing' as const,
      scannedTagCount: 0,
    };

    const { component, el } = setup({
      partialResponse: makeReconciliationResponse({
        items: [partialItem],
        totalCount: 1,
        statusCounts: { all: 2, missing: 1, partial: 1, found: 0, unlabeled: 0 },
      }),
      missingResponse: makeReconciliationResponse({
        items: [overlappingAsMissing, missingItem],
        totalCount: 2,
        statusCounts: { all: 2, missing: 2, partial: 1, found: 0, unlabeled: 0 },
      }),
    });

    const rows = el.querySelectorAll('[data-mobile-remaining-item]');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Частково');
    expect(rows[0].textContent).toContain('1/2');
    expect(rows[1].textContent).toContain('Монітор Dell 27"');
    expect(component.totalRemainingItems()).toBe(2);
    expect(component.hasTruncatedItems()).toBe(false);
  });
});
