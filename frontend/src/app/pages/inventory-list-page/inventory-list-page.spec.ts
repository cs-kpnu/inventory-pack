import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, ParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryListPage } from './inventory-list-page';
import { InventoryApiService } from '../../services/inventory-api.service';
import { LedgerApiService } from '../../services/ledger-api.service';
import { ReportsApiService } from '../../services/reports-api.service';
import { ToastService } from '../../services/toast.service';
import { AuthService } from '../../services/auth.service';
import { AssetImportResponse, AssetImportService } from '../../services/asset-import.service';
import { InventorySessionSummaryDto } from '../../models/inventory.model';
import { MvoSummaryDto, SubaccountSummaryDto } from '../../models/ledger-entry.model';

describe('InventoryListPage', () => {
  const sampleSession: InventorySessionSummaryDto = {
    id: 'session-1',
    title: 'Інвентаризація — Іванчук М.І.',
    scopeMvo: 'Іванчук М.І.',
    scopeSubaccount: '1113',
    scopeMvos: ['Іванчук М.І.'],
    scopeSubaccounts: ['1113'],
    status: 'Open',
    createdByName: 'Адміністратор',
    startedAt: '2026-12-13T10:00:00Z',
    completedAt: null,
    totalScans: 4,
    matchedScans: 3,
    outOfScopeScans: 1,
    registeredInScopeAssets: 4,
  };

  const multiScopeSession: InventorySessionSummaryDto = {
    id: 'session-3',
    title: 'Комплексна перевірка',
    scopeMvo: null,
    scopeSubaccount: null,
    scopeMvos: ['Косінов С.В.', 'Шафранський А.М.'],
    scopeSubaccounts: ['1014', '1016'],
    status: 'Open',
    createdByName: 'Аудитор',
    startedAt: '2026-12-14T11:30:00Z',
    completedAt: null,
    totalScans: 5,
    matchedScans: 5,
    outOfScopeScans: 0,
    registeredInScopeAssets: 10,
  };

  const completedSession: InventorySessionSummaryDto = {
    id: 'session-2',
    title: 'Загальна перевірка',
    scopeMvo: null,
    scopeSubaccount: null,
    scopeMvos: [],
    scopeSubaccounts: [],
    status: 'Completed',
    createdByName: 'Оператор',
    startedAt: '2026-12-12T09:00:00Z',
    completedAt: '2026-12-12T12:00:00Z',
    totalScans: 10,
    matchedScans: 10,
    outOfScopeScans: 0,
    registeredInScopeAssets: 10,
  };

  const originalInnerWidth = window.innerWidth;

  function setWindowWidth(width: number): void {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: width,
    });
  }

  afterEach(() => {
    setWindowWidth(originalInnerWidth);
    vi.restoreAllMocks();
  });

  function setup(options?: {
    sessions?: InventorySessionSummaryDto[];
    sessions$?: Observable<InventorySessionSummaryDto[]>;
    mvos?: MvoSummaryDto[];
    subaccountsByKey?: Record<string, SubaccountSummaryDto[]>;
    initialQueryParams?: Record<string, string | string[]>;
    imported$?: Subject<AssetImportResponse>;
    windowWidth?: number;
    isAdmin?: boolean;
  }) {
    if (options?.windowWidth !== undefined) {
      setWindowWidth(options.windowWidth);
    }

    const queryParamMap$ = new BehaviorSubject<ParamMap>(
      convertToParamMap(options?.initialQueryParams ?? {}),
    );
    const imported$ = options?.imported$ ?? new Subject<AssetImportResponse>();
    const getSessions = vi
      .fn()
      .mockReturnValue(options?.sessions$ ?? of(options?.sessions ?? [sampleSession, completedSession]));
    const getMvos = vi.fn().mockReturnValue(of(options?.mvos ?? []));
    const getSubaccounts = vi.fn().mockImplementation((mvo?: string | readonly string[]) => {
      const map = options?.subaccountsByKey ?? {};
      const key = typeof mvo === 'string' ? mvo : mvo ? mvo.join('|') : '';
      return of(map[key] ?? []);
    });
    const createSession = vi.fn().mockReturnValue(
      of({
        ...sampleSession,
        id: 'new-session-42',
        title: 'Нова перевірка',
      }),
    );
    const completeSession = vi.fn().mockImplementation((id: string) =>
      of({
        ...(options?.sessions?.find((s) => s.id === id) ?? sampleSession),
        id,
        status: 'Completed' as const,
        completedAt: '2026-12-26T15:00:00Z',
      }),
    );
    const reopenSession = vi.fn().mockImplementation((id: string) =>
      of({
        ...(options?.sessions?.find((s) => s.id === id) ?? completedSession),
        id,
        status: 'Open' as const,
        completedAt: null,
      }),
    );
    const isAdmin = vi.fn().mockReturnValue(options?.isAdmin ?? true);

    const downloadSessionReport = vi.fn().mockReturnValue(of('inventory-report-session1.xlsx'));
    const showSuccess = vi.fn();
    const showError = vi.fn();

    TestBed.configureTestingModule({
      imports: [InventoryListPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: queryParamMap$.asObservable(),
          },
        },
        {
          provide: InventoryApiService,
          useValue: {
            getSessions,
            createSession,
            completeSession,
            reopenSession,
          },
        },
        {
          provide: AuthService,
          useValue: {
            isAdmin,
          },
        },
        {
          provide: LedgerApiService,
          useValue: {
            getMvos,
            getSubaccounts,
          },
        },
        {
          provide: ReportsApiService,
          useValue: {
            downloadSessionReport,
          },
        },
        {
          provide: ToastService,
          useValue: {
            showSuccess,
            showError,
          },
        },
        {
          provide: AssetImportService,
          useValue: {
            imported$: imported$.asObservable(),
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(InventoryListPage);
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      router: TestBed.inject(Router),
      queryParamMap$,
      imported$,
      spies: {
        getSessions,
        getMvos,
        getSubaccounts,
        createSession,
        completeSession,
        reopenSession,
        downloadSessionReport,
        showSuccess,
        showError,
        isAdmin,
      },
    };
  }

  it('loads and displays redesigned 8-column desktop table with plain-text progress, full author name, and zero italic or percent', () => {
    const unlabeledWithExpected: InventorySessionSummaryDto = {
      ...sampleSession,
      id: 'session-4',
      title: 'Склад госп. інвентарю',
      scopeMvo: null,
      scopeSubaccount: null,
      scopeMvos: [],
      scopeSubaccounts: [],
      status: 'Completed',
      createdByName: 'Пусьок О.М.',
      startedAt: '2026-12-11T08:00:00Z',
      completedAt: '2026-12-11T10:00:00Z',
      totalScans: 0,
      matchedScans: 0,
      outOfScopeScans: 0,
      registeredInScopeAssets: 0,
      expectedLedgerRows: 6,
    };

    const unlabeledEmpty: InventorySessionSummaryDto = {
      ...unlabeledWithExpected,
      id: 'session-5',
      title: 'Порожній обсяг',
      startedAt: '2026-12-10T08:00:00Z',
      expectedLedgerRows: 0,
    };

    const { fixture, spies } = setup({
      sessions: [
        sampleSession,
        multiScopeSession,
        completedSession,
        unlabeledWithExpected,
        unlabeledEmpty,
      ],
    });
    const host = fixture.nativeElement as HTMLElement;
    const desktopWorkspace = host.querySelector<HTMLElement>('.hidden.md\\:flex')!;
    const table = desktopWorkspace.querySelector<HTMLTableElement>('table')!;
    const tableText = table.textContent ?? '';

    expect(spies.getSessions).toHaveBeenCalledTimes(1);

    // Exact 8-column header order (no # column and no Звіт column)
    const headers = Array.from(table.querySelectorAll('thead th')).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual([
      'Статус',
      'Прогрес',
      'Назва сесії',
      'Рахунок',
      'МВО',
      'Почато',
      'Автор',
      'Дії',
    ]);

    // No inline desktop Export button
    expect(table.querySelector('[data-export-report-btn]')).toBeNull();

    // Strict desktop invariants: zero italic, zero %, zero progress bars
    expect(desktopWorkspace.querySelector('.italic')).toBeNull();
    expect(tableText).not.toContain('%');
    expect(table.querySelector('[style*="width"]')).toBeNull();
    expect(table.querySelector('.h-1\\.5')).toBeNull();

    // Plain-text progress states (default sort startedAt desc: session-3, session-1, session-2, session-4, session-5)
    const progressCells = Array.from(table.querySelectorAll<HTMLElement>('[data-progress-cell]'));
    expect(progressCells.length).toBe(5);
    expect(progressCells[0].textContent?.replace(/\s+/g, ' ').trim()).toBe('5/10');
    expect(progressCells[0].querySelector('.text-\\[\\#059669\\]')).toBeNull();

    expect(progressCells[1].textContent?.replace(/\s+/g, ' ').trim()).toBe('3/4');
    expect(progressCells[2].textContent?.replace(/\s+/g, ' ').trim()).toBe('10/10');
    // Completed rows are muted/grayed out (even at 10/10)
    expect(progressCells[2].querySelector('.text-\\[\\#737373\\]')).not.toBeNull();
    expect(progressCells[2].querySelector('.text-\\[\\#059669\\]')).toBeNull();

    expect(progressCells[3].textContent?.replace(/\s+/g, ' ').trim()).toBe('Без міток (6)');
    expect(progressCells[4].textContent?.replace(/\s+/g, ' ').trim()).toBe('Без міток');

    // Multi-scope + full author name (not split to surname only) + non-italic global scope
    expect(tableText).toContain('Інвентаризація — Іванчук М.І.');
    expect(tableText).toContain('Іванчук М.І.');
    expect(tableText).toContain('1113');
    expect(tableText).toContain('Косінов С.В.');
    expect(tableText).toContain('+1');
    expect(tableText).toContain('1014');
    expect(tableText).toContain('Загальна перевірка');
    expect(tableText).toContain('Усі МВО');
    expect(tableText).toContain('Усі');
    expect(tableText).toContain('Завершено');
    expect(tableText).toContain('Пусьок О.М.');
  });

  it('renders table skeleton while loading and error state with working retry on failure', () => {
    const pending$ = new Subject<InventorySessionSummaryDto[]>();
    const { fixture, spies } = setup({ sessions$: pending$.asObservable() });
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('app-table-skeleton')).not.toBeNull();

    pending$.error(new Error('Network down'));
    fixture.detectChanges();

    expect(el.querySelector('app-table-error-state')).not.toBeNull();
    expect(el.textContent).toContain('Не вдалося завантажити список сесій інвентаризації.');

    spies.getSessions.mockReturnValueOnce(of([sampleSession]));
    const retryBtn = el.querySelector<HTMLButtonElement>('app-table-error-state button');
    expect(retryBtn).not.toBeNull();
    retryBtn!.click();
    fixture.detectChanges();

    expect(spies.getSessions).toHaveBeenCalledTimes(2);
    expect(el.querySelector('app-table-error-state')).toBeNull();
    expect(el.textContent).toContain('Інвентаризація — Іванчук М.І.');
  });

  it('filters sessions by status, search query, multi-MVO, and multi-subaccount in filter sidebar', () => {
    const { component } = setup({
      sessions: [sampleSession, multiScopeSession, completedSession],
    });

    expect(component.filteredSessions().length).toBe(3);

    component.setStatusFilter('Completed');
    expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-2']);

    component.setStatusFilter('all');
    component.setMvoFilter(['Шафранський А.М.']);
    expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-3']);
    expect(component.activeFilterCount()).toBe(1);

    component.setMvoFilter(['Іванчук М.І.', 'Косінов С.В.']);
    expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-3', 'session-1']);

    component.setSubaccountFilter(['1016']);
    expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-3']);
    expect(component.activeFilterCount()).toBe(3);

    component.resetFilters();
    expect(component.filteredSessions().length).toBe(3);
    expect(component.activeFilterCount()).toBe(0);

    component.setSearchQuery('1016');
    expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-3']);
  });

  it('supports column sorting across title, matched progress, and startedAt', () => {
    const { component } = setup({
      sessions: [sampleSession, multiScopeSession, completedSession],
    });

    // Default: Open first, then Completed; startedAt desc within each group
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-3',
      'session-1',
      'session-2',
    ]);
    expect(component.ariaSortFor('startedAt')).toBe('descending');

    component.toggleSort('startedAt');
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-1',
      'session-3',
      'session-2',
    ]);
    expect(component.ariaSortFor('startedAt')).toBe('ascending');

    // Sort by progress ratio within status groups: Open (50%, 75%) before Completed (100%)
    component.toggleSort('matched');
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-3',
      'session-1',
      'session-2',
    ]);
    expect(component.ariaSortFor('matched')).toBe('ascending');

    component.toggleSort('matched');
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-1',
      'session-3',
      'session-2',
    ]);
    expect(component.ariaSortFor('matched')).toBe('descending');

    // Third click resets back to default startedAt desc
    component.toggleSort('matched');
    expect(component.sortBy()).toBe('startedAt');
    expect(component.sortDir()).toBe('desc');

    // Sort by title asc -> desc -> default (Open always stays above Completed)
    component.toggleSort('title');
    expect(component.ariaSortFor('title')).toBe('ascending');
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-1', // Інвентаризація — Іванчук М.І. (Open)
      'session-3', // Комплексна перевірка (Open)
      'session-2', // Загальна перевірка (Completed)
    ]);

    component.toggleSort('title');
    expect(component.ariaSortFor('title')).toBe('descending');
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-3',
      'session-1',
      'session-2',
    ]);
  });

  it('hydrates filters and sort from URL query params and syncs changes without eating trailing spaces', () => {
    vi.useFakeTimers();
    try {
      const { component, router, queryParamMap$ } = setup({
        sessions: [sampleSession, multiScopeSession, completedSession],
        initialQueryParams: {
          search: 'Комплексна',
          status: 'open',
          mvo: ['Косінов С.В.', 'Шафранський А.М.'],
          subaccount: ['1014'],
          sortBy: 'title',
          sortDir: 'asc',
        },
      });

      expect(component.searchQuery()).toBe('Комплексна');
      expect(component.statusFilter()).toBe('Open');
      expect(component.selectedMvos()).toEqual(['Косінов С.В.', 'Шафранський А.М.']);
      expect(component.selectedSubaccounts()).toEqual(['1014']);
      expect(component.sortBy()).toBe('title');
      expect(component.sortDir()).toBe('asc');
      expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-3']);

      const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

      // Typing with trailing space preserves raw input after debounce & URL echo
      component.resetFilters();
      component.toggleSort('startedAt'); // back to default startedAt desc
      navSpy.mockClear();

      component.setSearchQuery('Іванчук ');
      expect(navSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(200);
      expect(navSpy).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { search: 'Іванчук' },
          replaceUrl: true,
        }),
      );

      // Simulate router echoing trimmed URL back via queryParamMap
      queryParamMap$.next(convertToParamMap({ search: 'Іванчук' }));
      expect(component.searchQuery()).toBe('Іванчук ');

      // Changing filter cancels pending search debounce and omits default sort params
      navSpy.mockClear();
      component.setSearchQuery('Комплексна');
      component.setStatusFilter('Completed');
      expect(navSpy).toHaveBeenCalledTimes(1);
      expect(navSpy).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { search: 'Комплексна', status: 'Completed' },
          replaceUrl: true,
        }),
      );
      vi.advanceTimersByTime(250);
      expect(navSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders multi-select pickers in create modal, auto-suggests title with +N, and cascades subaccounts', () => {
    const { fixture, component, spies } = setup({
      mvos: [
        { mvo: 'Іванчук М.І.', ledgerEntryCount: 18 },
        { mvo: 'Косінов С.В.', ledgerEntryCount: 12 },
      ],
      subaccountsByKey: {
        '': [
          { subaccount: '1014', ledgerEntryCount: 120 },
          { subaccount: '1113', ledgerEntryCount: 45 },
        ],
        'Іванчук М.І.': [{ subaccount: '1113', ledgerEntryCount: 18 }],
        'Іванчук М.І.|Косінов С.В.': [
          { subaccount: '1014', ledgerEntryCount: 12 },
          { subaccount: '1113', ledgerEntryCount: 18 },
        ],
      },
    });
    component.openCreateModal();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-modal-mvo-select]')).not.toBeNull();
    expect(el.querySelector('[data-modal-subaccount-select]')).not.toBeNull();
    expect(spies.getMvos).toHaveBeenCalledTimes(1);
    expect(spies.getSubaccounts).toHaveBeenCalledWith(undefined);

    component.onModalSubaccountsChange(['1014', '1113']);
    expect(component.modalSelectedSubaccounts()).toEqual(['1014', '1113']);

    component.onModalMvosChange(['Іванчук М.І.']);
    expect(spies.getSubaccounts).toHaveBeenCalledWith(['Іванчук М.І.']);
    expect(component.titleInput()).toContain('Інвентаризація — Іванчук М.І.');
    // Subaccount 1014 is not owned by Іванчук М.І., so only 1113 remains
    expect(component.modalSelectedSubaccounts()).toEqual(['1113']);

    component.onModalMvosChange(['Іванчук М.І.', 'Косінов С.В.']);
    expect(spies.getSubaccounts).toHaveBeenCalledWith(['Іванчук М.І.', 'Косінов С.В.']);
    expect(component.titleInput()).toContain('Інвентаризація — Іванчук М.І. (+1)');
  });

  it('creates a multi-scope session, shows toast, and navigates to /inventory/:id', () => {
    const { component, router, spies } = setup({
      subaccountsByKey: {
        'Іванчук М.І.|Косінов С.В.': [
          { subaccount: '1014', ledgerEntryCount: 5 },
          { subaccount: '1016', ledgerEntryCount: 3 },
        ],
      },
    });
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    component.openCreateModal();
    component.onTitleChange('Нова перевірка');
    component.onModalMvosChange(['Іванчук М.І.', 'Косінов С.В.']);
    component.onModalSubaccountsChange(['1014', '1016']);

    component.submitCreateSession(new Event('submit'));

    expect(spies.createSession).toHaveBeenCalledWith({
      title: 'Нова перевірка',
      scopeMvo: null,
      scopeSubaccount: null,
      scopeMvos: ['Іванчук М.І.', 'Косінов С.В.'],
      scopeSubaccounts: ['1014', '1016'],
    });
    expect(spies.showSuccess).toHaveBeenCalledWith({
      title: 'Сесію створено',
      detail: 'Нова перевірка',
    });
    expect(navSpy).toHaveBeenCalledWith(['/inventory', 'new-session-42']);
  });

  it('blocks session submission while cascading subaccounts are still loading', () => {
    const pendingSubaccounts$ = new Subject<SubaccountSummaryDto[]>();
    const { component, spies } = setup({
      subaccountsByKey: {
        '': [{ subaccount: '1014', ledgerEntryCount: 5 }],
      },
    });

    component.openCreateModal();
    component.onTitleChange('Нова перевірка');
    component.onModalSubaccountsChange(['1014']);

    spies.getSubaccounts.mockReturnValueOnce(pendingSubaccounts$.asObservable());
    component.onModalMvosChange(['Свідрук О.О.']);

    expect(component.subaccountsLoading()).toBe(true);
    expect(component.canSubmit()).toBe(false);

    component.submitCreateSession(new Event('submit'));
    expect(spies.createSession).not.toHaveBeenCalled();

    pendingSubaccounts$.next([{ subaccount: '1113', ledgerEntryCount: 2 }]);
    pendingSubaccounts$.complete();

    expect(component.subaccountsLoading()).toBe(false);
    expect(component.modalSelectedSubaccounts()).toEqual([]);
    expect(component.canSubmit()).toBe(true);
  });

  it('prevents Enter inside modal multi-selects from submitting, clears stale subaccounts on cascade error, and aborts modal loads on close', () => {
    const pendingMvos$ = new Subject<MvoSummaryDto[]>();
    const pendingSubs$ = new Subject<SubaccountSummaryDto[]>();
    const pendingSubmit$ = new Subject<InventorySessionSummaryDto>();
    const { fixture, component, spies } = setup({
      subaccountsByKey: {
        '': [{ subaccount: '1014', ledgerEntryCount: 5 }],
      },
    });

    component.openCreateModal();
    fixture.detectChanges();
    component.onTitleChange('Нова перевірка');
    component.onModalSubaccountsChange(['1014']);

    // Pressing Enter inside modal multi-select search input must not submit the form
    const modalMvoInput = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '[data-modal-mvo-select] input[type="text"]',
    );
    expect(modalMvoInput).not.toBeNull();
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    modalMvoInput!.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(true);
    expect(spies.createSession).not.toHaveBeenCalled();

    // Cascade failure clears previously selected subaccounts so stale scope cannot be submitted
    spies.getSubaccounts.mockReturnValueOnce(throwError(() => new Error('Failed')));
    component.onModalMvosChange(['Іванчук М.І.']);
    expect(component.modalSelectedSubaccounts()).toEqual([]);

    // Closing modal cancels in-flight MVO and subaccount requests
    spies.getMvos.mockReturnValueOnce(pendingMvos$.asObservable());
    spies.getSubaccounts.mockReturnValueOnce(pendingSubs$.asObservable());
    component.openCreateModal();
    expect(component.mvosLoading()).toBe(true);
    expect(component.subaccountsLoading()).toBe(true);
    component.closeCreateModal();
    expect(component.mvosLoading()).toBe(false);
    expect(component.subaccountsLoading()).toBe(false);
    expect(pendingMvos$.observed).toBe(false);
    expect(pendingSubs$.observed).toBe(false);

    // Guards ignore modal scope edits while submitting
    component.openCreateModal();
    component.onTitleChange('Сесія в роботі');
    spies.createSession.mockReturnValueOnce(pendingSubmit$.asObservable());
    component.submitCreateSession(new Event('submit'));
    expect(component.submitting()).toBe(true);
    component.onModalMvosChange(['Косінов С.В.']);
    component.onModalSubaccountsChange(['1014']);
    expect(component.modalSelectedMvos()).toEqual([]);
    expect(component.modalSelectedSubaccounts()).toEqual([]);
  });

  it('opens and dismisses export dialog (#40) from row actions menu without navigating', () => {
    const { fixture, component, router } = setup();
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const el = fixture.nativeElement as HTMLElement;

    const openRowMenuBtn = el.querySelector<HTMLButtonElement>(
      'table button[aria-label="Дії з сесією: Інвентаризація — Іванчук М.І."]',
    );
    expect(openRowMenuBtn).not.toBeNull();

    openRowMenuBtn!.click();
    fixture.detectChanges();

    expect(navSpy).not.toHaveBeenCalled();
    const exportMenuItem = el.querySelector<HTMLButtonElement>('[data-menu-export]');
    expect(exportMenuItem).not.toBeNull();
    exportMenuItem!.click();
    fixture.detectChanges();

    expect(navSpy).not.toHaveBeenCalled();
    expect(component.exportSession()).toEqual({
      id: 'session-1',
      title: 'Інвентаризація — Іванчук М.І.',
    });
    expect(el.querySelector('app-inventory-export-dialog')).not.toBeNull();

    const closeBtn = el.querySelector<HTMLButtonElement>(
      'app-inventory-export-dialog button[aria-label="Закрити"]',
    );
    closeBtn!.click();
    fixture.detectChanges();

    expect(component.exportSession()).toBeNull();
    expect(el.querySelector('app-inventory-export-dialog')).toBeNull();

    const completedRowMenuBtn = el.querySelector<HTMLButtonElement>(
      'table button[aria-label="Дії з сесією: Загальна перевірка"]',
    );
    expect(completedRowMenuBtn).not.toBeNull();

    completedRowMenuBtn!.click();
    fixture.detectChanges();

    const completedExportItem = el.querySelector<HTMLButtonElement>('[data-menu-export]');
    expect(completedExportItem).not.toBeNull();
    completedExportItem!.click();
    fixture.detectChanges();

    expect(navSpy).not.toHaveBeenCalled();
    expect(component.exportSession()).toEqual({
      id: 'session-2',
      title: 'Загальна перевірка',
    });

    // Also verify mobile card export button (#40) opens dialog without navigating
    component.closeExportDialog();
    fixture.detectChanges();
    const mobileExportBtn = el.querySelector<HTMLButtonElement>(
      '[data-mobile-session-list] button[aria-label="Експорт звіту: Інвентаризація — Іванчук М.І."]',
    );
    expect(mobileExportBtn).not.toBeNull();
    mobileExportBtn!.click();
    fixture.detectChanges();

    expect(navSpy).not.toHaveBeenCalled();
    expect(component.exportSession()).toEqual({
      id: 'session-1',
      title: 'Інвентаризація — Іванчук М.І.',
    });
  });

  it('preserves mobile session cards, counts, and out-of-scope badge', () => {
    const zeroRegisteredSession: InventorySessionSummaryDto = {
      ...sampleSession,
      id: 'open-empty',
      title: 'Активна без міток',
      registeredInScopeAssets: 0,
      matchedScans: 0,
      outOfScopeScans: 0,
    };

    const { fixture } = setup({
      sessions: [sampleSession, zeroRegisteredSession, completedSession],
    });

    const el = fixture.nativeElement as HTMLElement;
    const mobileList = el.querySelector('[data-mobile-session-list]') as HTMLElement;
    expect(mobileList).not.toBeNull();
    expect(mobileList.textContent).toContain('1 поза межами');
    expect(mobileList.textContent).toContain('Немає зареєстрованих QR-міток у межах');
    expect(mobileList.textContent).not.toContain('Сканувати');
    expect(mobileList.textContent).not.toContain('Огляд');

    // Old clunky inline gray pill bar is replaced by D3 single-row toolbar + filters button
    const mobileToolbar = el.querySelector<HTMLElement>('[data-mobile-inventory-toolbar]');
    expect(mobileToolbar).not.toBeNull();
    expect(mobileToolbar!.querySelector('[data-mobile-inventory-search]')).not.toBeNull();
    expect(mobileToolbar!.querySelector('[data-mobile-inventory-refresh-btn]')).not.toBeNull();
    expect(mobileToolbar!.querySelector('[data-mobile-inventory-filters-btn]')?.textContent?.trim()).toBe('Фільтри');
    expect(mobileToolbar!.textContent).not.toContain('Усі (3)');

    const mobileCards = Array.from(mobileList.querySelectorAll<HTMLElement>('article'));
    expect(mobileCards.length).toBe(3);
    expect(mobileCards[0].getAttribute('data-mobile-session-status')).toBe('Open');
    expect(mobileCards[0].className).toContain('bg-white');
    expect(mobileCards[0].querySelector('.session-live-dot')).not.toBeNull();

    expect(mobileCards[2].getAttribute('data-mobile-session-status')).toBe('Completed');
    expect(mobileCards[2].className).toContain('bg-[#FAFAFA]/85');
    expect(mobileCards[2].querySelector('.session-live-dot')).toBeNull();
    expect(mobileCards[2].textContent).toContain('Завершено');
    expect(mobileCards[2].textContent).toContain('Загальна перевірка');
    // Completed readable metadata uses text-[#737373] (not low-contrast #A3A3A3)
    const completedChips = Array.from(mobileCards[2].querySelectorAll('span')).filter((s) =>
      s.className.includes('bg-[#F0F0F0]'),
    );
    expect(completedChips.length).toBeGreaterThan(0);
    for (const chip of completedChips) {
      expect(chip.className).toContain('text-[#737373]');
    }
  });

  it('orders create modal fields as Title -> MVO -> Subaccount, omits redundant hints, keeps single-line CTA, and preserves auto-title', () => {
    const { fixture, component } = setup({
      mvos: [{ mvo: 'Іванчук М.І.', ledgerEntryCount: 10 }],
    });
    component.openCreateModal();
    fixture.detectChanges();

    const dialog = (fixture.nativeElement as HTMLElement).querySelector('section[role="dialog"]')!;
    const body = dialog.querySelector('[data-create-session-body]')!;
    const titleInput = body.querySelector<HTMLInputElement>('#session-title')!;
    const mvoSelect = body.querySelector<HTMLElement>('[data-modal-mvo-select]')!;
    const subSelect = body.querySelector<HTMLElement>('[data-modal-subaccount-select]')!;

    expect(
      titleInput.compareDocumentPosition(mvoSelect) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      mvoSelect.compareDocumentPosition(subSelect) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(dialog.textContent).not.toContain('Оберіть межі перевірки або залиште порожніми');
    expect(dialog.textContent).not.toContain('(необов’язково)');
    expect(titleInput.placeholder).toBe('Інвентаризація — ауд. 304');
    expect(mvoSelect.querySelector<HTMLInputElement>('input')?.placeholder).toBe('Усі МВО');
    expect(subSelect.querySelector<HTMLInputElement>('input')?.placeholder).toBe('Усі рахунки');

    const submitBtn = dialog.querySelector<HTMLButtonElement>('[data-submit-session-btn]')!;
    expect(submitBtn.textContent?.trim()).toBe('Почати сесію');
    expect(submitBtn.className).toContain('whitespace-nowrap');

    // Auto-title generates on MVO selection, stops overwriting once user types manually
    component.onModalMvosChange(['Іванчук М.І.']);
    expect(component.titleInput()).toContain('Інвентаризація — Іванчук М.І.');
    component.onTitleChange('Власна назва');
    component.onModalMvosChange(['Іванчук М.І.', 'Косінов С.В.']);
    expect(component.titleInput()).toBe('Власна назва');

    // Mobile focus scrolls focused input into view inside scrollable modal body
    setWindowWidth(390);
    const scrollIntoView = vi.fn();
    Object.defineProperty(titleInput, 'scrollIntoView', { value: scrollIntoView, configurable: true });
    titleInput.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('manages Create Session modal initial focus, Tab/Shift+Tab trap, non-Escape keydown isolation, and focus restoration (plus Export dialog)', async () => {
    const { fixture, component } = setup();
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);

    try {
      const createBtn = host.querySelector<HTMLButtonElement>('[data-create-session-btn]')!;
      expect(createBtn).not.toBeNull();
      createBtn.focus();
      expect(document.activeElement).toBe(createBtn);

      createBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();

      const dialog = host.querySelector<HTMLElement>('section[role="dialog"]')!;
      expect(dialog).not.toBeNull();
      expect(dialog.getAttribute('tabindex')).toBe('-1');
      expect(document.activeElement).toBe(dialog);
      // Opening modal must not auto-open MultiSelect dropdowns
      expect(dialog.querySelector('[data-ms-panel]')).toBeNull();

      // Non-Escape keydown inside modal stops propagation before reaching document
      const documentKeydownSpy = vi.fn();
      document.addEventListener('keydown', documentKeydownSpy);
      try {
        dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        expect(documentKeydownSpy).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', documentKeydownSpy);
      }

      // Focusable order: closeBtn is first, submitBtn is disabled until title is set so cancelBtn is last
      const closeBtn = dialog.querySelector<HTMLButtonElement>('header button[aria-label="Закрити"]')!;
      const cancelBtn = dialog.querySelector<HTMLButtonElement>('footer button[type="button"]')!;
      const submitBtn = dialog.querySelector<HTMLButtonElement>('[data-submit-session-btn]')!;
      expect(submitBtn.disabled).toBe(true);

      // Shift+Tab from dialog itself wraps to last enabled focusable control (cancelBtn)
      dialog.focus();
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(cancelBtn);

      // Tab from last enabled control wraps to first (closeBtn)
      cancelBtn.focus();
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(closeBtn);

      // Shift+Tab from first wraps to last (now submitBtn after entering a title)
      component.onTitleChange('Тестова назва');
      fixture.detectChanges();
      expect(submitBtn.disabled).toBe(false);

      closeBtn.focus();
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(submitBtn);

      // Tab from submitBtn wraps back to closeBtn
      submitBtn.focus();
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(closeBtn);

      // Closing modal restores focus to the trigger button
      component.closeCreateModal();
      fixture.detectChanges();
      expect(component.createModalOpen()).toBe(false);
      expect(document.activeElement).toBe(createBtn);

      // Export dialog opened via row actions menu also restores focus to the trigger button on close
      const rowMenuBtn = host.querySelector<HTMLButtonElement>(
        'table button[aria-label="Дії з сесією: Інвентаризація — Іванчук М.І."]',
      )!;
      rowMenuBtn.focus();
      rowMenuBtn.click();
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('[data-menu-export]')!.click();
      fixture.detectChanges();
      expect(component.exportSession()).not.toBeNull();

      component.closeExportDialog();
      fixture.detectChanges();
      expect(component.exportSession()).toBeNull();
      expect(document.activeElement).toBe(rowMenuBtn);
    } finally {
      host.remove();
    }
  });

  it('enforces Escape precedence across MultiSelect inside modal, external dialogs, and search input vs < 1024px overlay sidebar', () => {
    const { fixture, component, router } = setup({
      windowWidth: 900,
      mvos: [{ mvo: 'Іванчук М.І.', ledgerEntryCount: 10 }],
    });
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);

    try {
      // 1) Open Create Session modal and open MultiSelect dropdown inside it
      component.openCreateModal();
      fixture.detectChanges();

      const mvoInput = host.querySelector<HTMLInputElement>(
        '[data-modal-mvo-select] input[type="text"]',
      )!;
      mvoInput.focus();
      fixture.detectChanges();
      expect(host.querySelector('[data-modal-mvo-select] [data-ms-panel]')).not.toBeNull();

      // First Escape closes ONLY the MultiSelect dropdown, keeping the modal open
      mvoInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(host.querySelector('[data-modal-mvo-select] [data-ms-panel]')).toBeNull();
      expect(component.createModalOpen()).toBe(true);

      // External [role="dialog"] / [role="alertdialog"] blocks Escape from closing Create Session modal
      const externalDialog = document.createElement('div');
      externalDialog.setAttribute('role', 'alertdialog');
      document.body.appendChild(externalDialog);
      try {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
        fixture.detectChanges();
        expect(component.createModalOpen()).toBe(true);
      } finally {
        externalDialog.remove();
      }

      // Second Escape (now with no dropdown and no external dialog) closes the Create Session modal
      mvoInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.createModalOpen()).toBe(false);

      // 2) Export dialog open blocks Escape from closing < 1024px overlay sidebar behind it
      component.sidebarOpen.set(true);
      fixture.detectChanges();
      component.openExportDialog(sampleSession);
      fixture.detectChanges();
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.sidebarOpen()).toBe(true);
      component.closeExportDialog();
      fixture.detectChanges();

      // 3) Search input Escape coordination with < 1024px overlay sidebar
      const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      const searchInput = host.querySelector<HTMLInputElement>('[data-inventory-search]')!;
      component.setSearchQuery('Іванчук');
      fixture.detectChanges();
      navSpy.mockClear();

      // Non-empty search: Escape clears search, stops propagation, keeps < 1024px sidebar open
      searchInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.searchQuery()).toBe('');
      expect(component.sidebarOpen()).toBe(true);
      expect(navSpy).toHaveBeenCalledTimes(1);

      // Empty search: Escape does NOT navigate and bubbles to dismiss < 1024px overlay sidebar
      navSpy.mockClear();
      searchInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(navSpy).not.toHaveBeenCalled();
      expect(component.sidebarOpen()).toBe(false);
    } finally {
      host.remove();
    }
  });

  it('supports 768..1023px overlay sidebar classes, aria-controls, resize auto-collapse, and Escape viewport bounds', () => {
    const { fixture, component } = setup({ windowWidth: 1280 });
    const host = fixture.nativeElement as HTMLElement;

    expect(component.sidebarOpen()).toBe(true);

    const toggleBtn = host.querySelector<HTMLButtonElement>('[data-toggle-filters]')!;
    expect(toggleBtn.getAttribute('aria-controls')).toBe('inventory-filter-sidebar');

    const aside = host.querySelector<HTMLElement>('[data-filter-sidebar]')!;
    expect(aside).not.toBeNull();
    expect(aside.id).toBe('inventory-filter-sidebar');
    expect(aside.className).toContain('absolute');
    expect(aside.className).toContain('lg:static');

    // Escape does NOT close sidebar at >= 1024px
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(component.sidebarOpen()).toBe(true);

    // Resizing from >= 1024px to < 1024px auto-collapses the sidebar
    setWindowWidth(900);
    window.dispatchEvent(new Event('resize'));
    fixture.detectChanges();
    expect(component.sidebarOpen()).toBe(false);
    expect(toggleBtn.getAttribute('aria-controls')).toBeNull();

    // Re-opening at 900px and resizing within < 1024px keeps it open; Escape dismisses at 900px
    component.toggleSidebar();
    fixture.detectChanges();
    expect(component.sidebarOpen()).toBe(true);

    setWindowWidth(820);
    window.dispatchEvent(new Event('resize'));
    fixture.detectChanges();
    expect(component.sidebarOpen()).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(component.sidebarOpen()).toBe(false);

    // Escape does NOT dismiss sidebarOpen at mobile viewport (< 768px)
    setWindowWidth(390);
    component.sidebarOpen.set(true);
    fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(component.sidebarOpen()).toBe(true);
  });

  it('caps mvo/subaccount filters at 100 values and canonicalizes dirty or default URL query params with replaceUrl', async () => {
    const { component, router, queryParamMap$ } = setup();
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const manyMvos = Array.from({ length: 120 }, (_, i) => `МВО ${i + 1}`);
    const manySubs = Array.from({ length: 115 }, (_, i) => String(1000 + i));

    queryParamMap$.next(
      convertToParamMap({
        search: '  Комплексна  ',
        status: 'all',
        mvo: ['', '  МВО 1  ', ...manyMvos],
        subaccount: ['1000', ...manySubs],
        sortBy: 'startedAt',
        sortDir: 'desc',
      }),
    );

    expect(component.searchQuery()).toBe('Комплексна');
    expect(component.statusFilter()).toBe('all');
    expect(component.selectedMvos().length).toBe(100);
    expect(component.selectedSubaccounts().length).toBe(100);
    expect(component.sortBy()).toBe('startedAt');
    expect(component.sortDir()).toBe('desc');

    expect(navSpy).toHaveBeenCalledTimes(1);
    expect(navSpy).toHaveBeenCalledWith(
      [],
      expect.objectContaining({
        queryParams: {
          search: 'Комплексна',
          mvo: manyMvos.slice(0, 100),
          subaccount: manySubs.slice(0, 100),
        },
        replaceUrl: true,
      }),
    );

    // Flush pendingUrlSyncs microtask and verify lone sortBy canonicalizes with sortDir
    await Promise.resolve();
    navSpy.mockClear();

    queryParamMap$.next(convertToParamMap({ sortBy: 'title' }));
    expect(component.sortBy()).toBe('title');
    expect(component.sortDir()).toBe('asc');
    expect(navSpy).toHaveBeenCalledWith(
      [],
      expect.objectContaining({
        queryParams: { sortBy: 'title', sortDir: 'asc' },
        replaceUrl: true,
      }),
    );

    // Modal scope setters also enforce the 100-item cap
    component.openCreateModal();
    component.onModalMvosChange(manyMvos);
    component.onModalSubaccountsChange(manySubs);
    expect(component.modalSelectedMvos().length).toBe(100);
    expect(component.modalSelectedSubaccounts().length).toBe(100);
  });

  it('suppresses 401 UI errors, guards offline/5xx/HTML error responses, and surfaces modal facet load errors', () => {
    const { fixture, component, spies } = setup();

    // 401 on loadSessions does not populate loadError
    spies.getSessions.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 401, error: { error: 'Unauthorized' } })),
    );
    component.loadSessions();
    expect(component.loading()).toBe(false);
    expect(component.loadError()).toBeNull();

    // Offline (status 0) returns network message
    spies.getSessions.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));
    component.loadSessions();
    expect(component.loadError()).toBe(
      'Сервер не відповідає або зникло підключення до інтернету.',
    );

    // 502 HTML proxy page falls back to safe Ukrainian message
    spies.getSessions.mockReturnValueOnce(
      throwError(
        () => new HttpErrorResponse({ status: 502, error: '<html><body>502 Bad Gateway</body></html>' }),
      ),
    );
    component.loadSessions();
    expect(component.loadError()).toBe('Не вдалося завантажити список сесій інвентаризації.');

    // 500 internal JSON error falls back instead of leaking internal message
    spies.getSessions.mockReturnValueOnce(
      throwError(
        () => new HttpErrorResponse({ status: 500, error: { detail: 'NullReferenceException at line 42' } }),
      ),
    );
    component.loadSessions();
    expect(component.loadError()).toBe('Не вдалося завантажити список сесій інвентаризації.');

    // 400 plain/JSON error message is shown
    spies.getSessions.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 400, error: { detail: 'Некоректний запит.' } })),
    );
    component.loadSessions();
    expect(component.loadError()).toBe('Некоректний запит.');

    // 401 on submitCreateSession does not emit error toast or formError
    spies.showError.mockClear();
    component.openCreateModal();
    component.onTitleChange('Перевірка');
    spies.createSession.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 401, error: { error: 'Expired' } })),
    );
    component.submitCreateSession(new Event('submit'));
    expect(component.submitting()).toBe(false);
    expect(component.formError()).toBeNull();
    expect(spies.showError).not.toHaveBeenCalled();

    // Modal facet load failures emit error toast (unless 401), keeping formError strictly for field validation
    spies.getMvos.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 500, error: { detail: 'DB down' } })),
    );
    spies.getSubaccounts.mockReturnValueOnce(of([]));
    component.openCreateModal();
    expect(component.formError()).toBeNull();
    expect(spies.showError).toHaveBeenLastCalledWith({
      title: 'Не вдалося завантажити список МВО.',
    });

    spies.getSubaccounts.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 503, error: '<html>Service Unavailable</html>' })),
    );
    component.onModalMvosChange(['Іванчук М.І.']);
    expect(component.formError()).toBeNull();
    expect(spies.showError).toHaveBeenLastCalledWith({
      title: 'Не вдалося завантажити список субрахунків.',
    });

    // 401 on modal facet load does NOT emit error toast
    spies.showError.mockClear();
    spies.getSubaccounts.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 401 })),
    );
    component.onModalMvosChange(['Косінов С.В.']);
    expect(spies.showError).not.toHaveBeenCalled();
    expect(component.formError()).toBeNull();

    // Empty title validation stays inline
    component.onTitleChange('   ');
    component.submitCreateSession(new Event('submit'));
    expect(component.formError()).toBe('Вкажіть назву сесії інвентаризації.');
    expect(spies.showError).not.toHaveBeenCalled();

    // BUG-02: duplicate "Всього:" counter is removed from desktop toolbar; footer keeps summary
    const toolbar = fixture.nativeElement
      .querySelector('[data-inventory-search]')
      ?.closest('.border-b') as HTMLElement;
    expect(toolbar.textContent).not.toContain('Всього:');

    // On mobile (< 768px), refresh failure with existing sessions emits retryable error toast
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    try {
      spies.showError.mockClear();
      component.loadError.set(null);
      spies.getSessions.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 503 })),
      );
      component.loadSessions();
      expect(component.loadError()).toBeNull();
      expect(spies.showError).toHaveBeenCalledTimes(1);
      const toastArg = spies.showError.mock.calls[0][0] as {
        title: string;
        actionLabel?: string;
        onAction?: () => void;
      };
      expect(toastArg.title).toBe('Не вдалося оновити список сесій');
      expect(toastArg.actionLabel).toBe('Повторити');

      spies.getSessions.mockReturnValueOnce(of([sampleSession]));
      const beforeRetry = spies.getSessions.mock.calls.length;
      toastArg.onAction?.();
      expect(spies.getSessions.mock.calls.length).toBe(beforeRetry + 1);
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
    }
  });

  it('implements roving tabindex and keyboard cycling on status radiogroup and refreshes on AssetImportService.imported$', () => {
    const { fixture, component, imported$, spies } = setup({
      windowWidth: 1280,
      sessions: [sampleSession, completedSession],
    });
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);

    try {
      const getRadio = (val: string) =>
        host.querySelector<HTMLButtonElement>(`[data-status-filter="${val}"]`)!;

      const allRadio = getRadio('all');
      const openRadio = getRadio('Open');
      const completedRadio = getRadio('Completed');

      expect(allRadio.tabIndex).toBe(0);
      expect(openRadio.tabIndex).toBe(-1);
      expect(completedRadio.tabIndex).toBe(-1);

      // ArrowDown moves from all -> Open and transfers focus
      allRadio.focus();
      allRadio.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.statusFilter()).toBe('Open');
      expect(document.activeElement).toBe(openRadio);
      expect(allRadio.tabIndex).toBe(-1);
      expect(openRadio.tabIndex).toBe(0);

      // End jumps to Completed
      openRadio.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.statusFilter()).toBe('Completed');
      expect(document.activeElement).toBe(completedRadio);
      expect(completedRadio.tabIndex).toBe(0);

      // ArrowUp moves back to Open
      completedRadio.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.statusFilter()).toBe('Open');
      expect(document.activeElement).toBe(openRadio);

      // Home jumps to all
      openRadio.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.statusFilter()).toBe('all');
      expect(document.activeElement).toBe(allRadio);

      // AssetImportService.imported$ refreshes sessions (and open modal facets when modal is open)
      spies.getSessions.mockClear();
      spies.getMvos.mockClear();
      spies.getSubaccounts.mockClear();

      imported$.next({ importedLedgerEntries: 50, rejectedRows: 2 });
      expect(spies.getSessions).toHaveBeenCalledTimes(1);
      expect(spies.getMvos).not.toHaveBeenCalled();
      expect(spies.getSubaccounts).not.toHaveBeenCalled();

      component.openCreateModal();
      component.onModalMvosChange(['Іванчук М.І.']);
      spies.getSessions.mockClear();
      spies.getMvos.mockClear();
      spies.getSubaccounts.mockClear();

      imported$.next({ importedLedgerEntries: 20, rejectedRows: 0 });
      expect(spies.getSessions).toHaveBeenCalledTimes(1);
      expect(spies.getMvos).toHaveBeenCalledTimes(1);
      expect(spies.getSubaccounts).toHaveBeenCalledWith(['Іванчук М.І.']);
    } finally {
      host.remove();
    }
  });

  it('hides desktop footer during initial skeleton and empty refresh, dims footer on non-empty refresh, and renders session-live-dot on Open rows', () => {
    const sessions$ = new Subject<InventorySessionSummaryDto[]>();
    const { fixture, component, spies } = setup({
      windowWidth: 1280,
      sessions$: sessions$.asObservable(),
    });
    const el = fixture.nativeElement as HTMLElement;
    const findFooter = () =>
      Array.from(el.querySelectorAll<HTMLElement>('div')).find(
        (div) =>
          div.className.includes('border-t') &&
          div.className.includes('border-[#E5E5E5]') &&
          div.textContent?.includes('Показано'),
      ) ?? null;

    // 1. Initial skeleton load -> footer hidden
    expect(component.hasLoadedOnce()).toBe(false);
    expect(findFooter()).toBeNull();

    // 2. Empty session list -> footer hidden even while refreshing
    sessions$.next([]);
    fixture.detectChanges();
    expect(component.hasLoadedOnce()).toBe(true);
    expect(findFooter()).toBeNull();

    const emptyRefresh$ = new Subject<InventorySessionSummaryDto[]>();
    spies.getSessions.mockReturnValueOnce(emptyRefresh$.asObservable());
    component.loadSessions();
    fixture.detectChanges();
    expect(component.loading()).toBe(true);
    expect(findFooter()).toBeNull();

    // 3. Non-empty session list -> footer visible (not dimmed) and .session-live-dot rendered only on Open rows
    emptyRefresh$.next([sampleSession, completedSession]);
    fixture.detectChanges();

    let footer = findFooter();
    expect(footer).not.toBeNull();
    expect(footer!.classList.contains('opacity-40')).toBe(false);

    const rows = Array.from(el.querySelectorAll<HTMLTableRowElement>('tr[data-inventory-row]'));
    expect(rows.length).toBe(2);
    // Default sort is startedAt desc: sampleSession (Open) first, completedSession (Completed) second
    expect(rows[0].querySelector('.session-live-dot')).not.toBeNull();
    expect(rows[1].querySelector('.session-live-dot')).toBeNull();

    // 4. Refreshing non-empty session list -> footer stays mounted and dims with opacity-40
    const nonEmptyRefresh$ = new Subject<InventorySessionSummaryDto[]>();
    spies.getSessions.mockReturnValueOnce(nonEmptyRefresh$.asObservable());
    component.loadSessions();
    fixture.detectChanges();

    expect(component.loading()).toBe(true);
    footer = findFooter();
    expect(footer).not.toBeNull();
    expect(footer!.classList.contains('opacity-40')).toBe(true);
  });

  it('toggles MVO and subaccount options when clicking option label text inside create modal dialog', () => {
    const { fixture, component } = setup({
      windowWidth: 1280,
      mvos: [
        { mvo: 'Іванчук М.І.', ledgerEntryCount: 12 },
        { mvo: 'Косінов С.В.', ledgerEntryCount: 8 },
      ],
      subaccountsByKey: {
        '': [
          { subaccount: '1014', ledgerEntryCount: 10 },
          { subaccount: '1113', ledgerEntryCount: 10 },
        ],
        'Іванчук М.І.': [
          { subaccount: '1014', ledgerEntryCount: 7 },
          { subaccount: '1113', ledgerEntryCount: 5 },
        ],
      },
    });
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);

    try {
      component.openCreateModal();
      fixture.detectChanges();

      const dialog = host.querySelector<HTMLElement>('section[role="dialog"]')!;
      expect(dialog.getAttribute('tabindex')).toBe('-1');

      const mvoSelect = host.querySelector<HTMLElement>('[data-modal-mvo-select]')!;
      const mvoInput = mvoSelect.querySelector<HTMLInputElement>('input[type="text"]')!;
      mvoInput.focus();
      mvoInput.dispatchEvent(new FocusEvent('focus'));
      fixture.detectChanges();

      const mvoLabel = mvoSelect.querySelector<HTMLLabelElement>('[data-ms-option]')!;
      const mvoText = mvoLabel.querySelector<HTMLSpanElement>('span')!;
      const mvoMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      mvoText.dispatchEvent(mvoMouseDown);
      expect(mvoMouseDown.defaultPrevented).toBe(true);
      if (!mvoMouseDown.defaultPrevented) {
        mvoInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: dialog }));
        dialog.focus();
        fixture.detectChanges();
      }
      mvoText.click();
      fixture.detectChanges();

      expect(component.modalSelectedMvos()).toEqual(['Іванчук М.І.']);
      expect(mvoSelect.querySelector('[data-ms-panel]')).not.toBeNull();

      // Same check for the subaccount MultiSelect inside the same focusable dialog
      const subSelect = host.querySelector<HTMLElement>('[data-modal-subaccount-select]')!;
      const subInput = subSelect.querySelector<HTMLInputElement>('input[type="text"]')!;
      subInput.focus();
      subInput.dispatchEvent(new FocusEvent('focus'));
      fixture.detectChanges();

      const subLabel = subSelect.querySelector<HTMLLabelElement>('[data-ms-option]')!;
      const subText = subLabel.querySelector<HTMLSpanElement>('span')!;
      const subMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      subText.dispatchEvent(subMouseDown);
      expect(subMouseDown.defaultPrevented).toBe(true);
      subText.click();
      fixture.detectChanges();

      expect(component.modalSelectedSubaccounts()).toEqual(['1014']);
      expect(subSelect.querySelector('[data-ms-panel]')).not.toBeNull();

      // Clicking the dialog outside MultiSelect still dismisses the open dropdown
      subInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: dialog }));
      dialog.focus();
      fixture.detectChanges();
      expect(subSelect.querySelector('[data-ms-panel]')).toBeNull();
    } finally {
      host.remove();
    }
  });

  it('opens InventorySessionMenu from row ellipsis button and right-click contextmenu for Open vs Completed rows', () => {
    const { fixture, component, router } = setup({
      windowWidth: 1280,
      sessions: [sampleSession, completedSession],
    });
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);

    try {
      const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      const rows = Array.from(host.querySelectorAll<HTMLTableRowElement>('tr[data-inventory-row]'));
      expect(rows.length).toBe(2);
      const openRow = rows[0];
      const completedRow = rows[1];

      // 1) Clicking ⋯ on Open row stops row navigation, sets aria-expanded, highlights row, and shows 3 menu items
      const openBtn = openRow.querySelector<HTMLButtonElement>('[data-row-menu-btn]')!;
      expect(openBtn.getAttribute('aria-haspopup')).toBe('menu');
      expect(openBtn.getAttribute('aria-expanded')).toBe('false');

      openBtn.click();
      fixture.detectChanges();

      expect(navSpy).not.toHaveBeenCalled();
      expect(openBtn.getAttribute('aria-expanded')).toBe('true');
      expect(openRow.hasAttribute('data-menu-open')).toBe(true);

      const openMenu = host.querySelector<HTMLElement>('[data-inventory-session-menu]')!;
      expect(openMenu).not.toBeNull();
      expect(openMenu.querySelector('[data-menu-open-session]')).toBeNull();
      expect(openMenu.querySelector('[data-menu-export]')).not.toBeNull();
      expect(openMenu.querySelector('[role="separator"]')).not.toBeNull();
      expect(openMenu.querySelector('[data-menu-complete]')).not.toBeNull();

      // Clicking the same ⋯ button again toggles closed
      openBtn.click();
      fixture.detectChanges();
      expect(host.querySelector('[data-inventory-session-menu]')).toBeNull();
      expect(openBtn.getAttribute('aria-expanded')).toBe('false');
      expect(openRow.hasAttribute('data-menu-open')).toBe(false);

      // 2) Right-clicking thead does NOT open menu or preventDefault
      const theadTh = host.querySelector<HTMLElement>('thead th')!;
      const theadEvent = new MouseEvent('contextmenu', {
        clientX: 40,
        clientY: 20,
        bubbles: true,
        cancelable: true,
      });
      theadTh.dispatchEvent(theadEvent);
      fixture.detectChanges();
      expect(theadEvent.defaultPrevented).toBe(false);
      expect(host.querySelector('[data-inventory-session-menu]')).toBeNull();

      // 3) Right-clicking row while text is selected preserves native menu
      const selectionSpy = vi.spyOn(window, 'getSelection').mockReturnValue({
        toString: () => 'Іванчук',
      } as Selection);
      const selectedEvent = new MouseEvent('contextmenu', {
        clientX: 200,
        clientY: 180,
        bubbles: true,
        cancelable: true,
      });
      openRow.dispatchEvent(selectedEvent);
      fixture.detectChanges();
      expect(selectedEvent.defaultPrevented).toBe(false);
      expect(host.querySelector('[data-inventory-session-menu]')).toBeNull();
      selectionSpy.mockRestore();

      // 4) Right-clicking Open row opens floating menu at pointer coords with all 3 items
      const openCtxEvent = new MouseEvent('contextmenu', {
        clientX: 220,
        clientY: 190,
        bubbles: true,
        cancelable: true,
      });
      openRow.dispatchEvent(openCtxEvent);
      fixture.detectChanges();
      expect(openCtxEvent.defaultPrevented).toBe(true);
      expect(openRow.hasAttribute('data-menu-open')).toBe(true);
      expect(host.querySelector('[data-menu-complete]')).not.toBeNull();

      // 5) Right-clicking Completed row omits divider & Завершити інвентаризацію
      const completedCtxEvent = new MouseEvent('contextmenu', {
        clientX: 240,
        clientY: 250,
        bubbles: true,
        cancelable: true,
      });
      completedRow.dispatchEvent(completedCtxEvent);
      fixture.detectChanges();
      expect(completedCtxEvent.defaultPrevented).toBe(true);
      expect(openRow.hasAttribute('data-menu-open')).toBe(false);
      expect(completedRow.hasAttribute('data-menu-open')).toBe(true);
      expect(host.querySelector('[data-menu-open-session]')).toBeNull();
      expect(host.querySelector('[data-menu-export]')).not.toBeNull();
      expect(host.querySelector('[role="separator"]')).not.toBeNull();
      expect(host.querySelector('[data-menu-reopen]')).not.toBeNull();
      expect(host.querySelector('[data-menu-complete]')).toBeNull();

      // 6) Scrolling table container closes floating menu
      const tableScroll = host.querySelector<HTMLElement>('[data-inventory-table-scroll]')!;
      tableScroll.dispatchEvent(new Event('scroll'));
      fixture.detectChanges();
      expect(component.resolvedRowMenu()).toBeNull();
      expect(host.querySelector('[data-inventory-session-menu]')).toBeNull();

      // 7) Keyboard contextmenu (clientX: 0, clientY: 0) anchors to target rect
      vi.spyOn(openRow, 'getBoundingClientRect').mockReturnValue({
        left: 60,
        top: 120,
        right: 460,
        bottom: 164,
        width: 400,
        height: 44,
        x: 60,
        y: 120,
        toJSON: () => ({}),
      });
      const kbEvent = new MouseEvent('contextmenu', {
        clientX: 0,
        clientY: 0,
        bubbles: true,
        cancelable: true,
      });
      openRow.dispatchEvent(kbEvent);
      fixture.detectChanges();
      expect(kbEvent.defaultPrevented).toBe(true);
      expect(component.resolvedRowMenu()?.position).toEqual({ x: 84, y: 164 });
    } finally {
      host.remove();
    }
  });

  it('completes an Open session via InventoryCompleteDialog, updates row in-place, shows toast, and respects Escape precedence', async () => {
    const sessionWithRows: InventorySessionSummaryDto = {
      ...sampleSession,
      expectedLedgerRows: 12,
    };
    const { fixture, component, spies } = setup({
      windowWidth: 900,
      sessions: [sessionWithRows, completedSession],
    });
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);

    try {
      // Open < 1024px overlay sidebar to verify Escape precedence across menu & dialog
      component.sidebarOpen.set(true);
      fixture.detectChanges();

      const openRow = host.querySelectorAll<HTMLTableRowElement>('tr[data-inventory-row]')[0];
      const menuBtn = openRow.querySelector<HTMLButtonElement>('[data-row-menu-btn]')!;

      // Escape closes open row menu WITHOUT closing overlay sidebar and restores focus to ⋯ button
      menuBtn.focus();
      menuBtn.click();
      fixture.detectChanges();
      expect(host.querySelector('[data-inventory-session-menu]')).not.toBeNull();

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(host.querySelector('[data-inventory-session-menu]')).toBeNull();
      expect(component.sidebarOpen()).toBe(true);
      expect(document.activeElement).toBe(menuBtn);

      // Reopen menu -> click Завершити інвентаризацію -> opens InventoryCompleteDialog
      menuBtn.click();
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('[data-menu-complete]')!.click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(host.querySelector('[data-inventory-session-menu]')).toBeNull();
      expect(host.querySelector('app-inventory-complete-dialog')).not.toBeNull();

      // Escape dismisses InventoryCompleteDialog WITHOUT closing sidebar and restores focus to ⋯ button
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(host.querySelector('app-inventory-complete-dialog')).toBeNull();
      expect(component.sidebarOpen()).toBe(true);
      expect(document.activeElement).toBe(menuBtn);

      // Reopen completion dialog and confirm completion
      menuBtn.click();
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('[data-menu-complete]')!.click();
      fixture.detectChanges();

      spies.completeSession.mockReturnValueOnce(
        of({
          ...sampleSession,
          status: 'Completed',
          completedAt: '2026-12-26T16:30:00Z',
        }),
      );

      host.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!.click();
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!.click();
      fixture.detectChanges();

      expect(spies.completeSession).toHaveBeenCalledWith('session-1');
      expect(host.querySelector('app-inventory-complete-dialog')).toBeNull();
      expect(spies.showSuccess).toHaveBeenCalledWith({
        title: 'Інвентаризацію завершено',
        detail: 'Інвентаризація — Іванчук М.І.',
      });

      // Row updated in-place: status is Completed, live dot removed, expectedLedgerRows preserved, counts updated
      const updated = component.sessions().find((s) => s.id === 'session-1')!;
      expect(updated.status).toBe('Completed');
      expect(updated.completedAt).toBe('2026-12-26T16:30:00Z');
      expect(updated.expectedLedgerRows).toBe(12);
      expect(component.openSessionCount()).toBe(0);
      expect(component.completedSessionCount()).toBe(2);
      expect(openRow.querySelector('.session-live-dot')).toBeNull();
      expect(openRow.getAttribute('data-session-status')).toBe('Completed');
      expect(openRow.textContent).toContain('Завершено');
      expect(openRow.textContent).not.toContain('З розбіжностями');
      expect(document.activeElement).toBe(menuBtn);

      // Re-opening menu on the now-completed row omits Завершити інвентаризацію and shows Відкрити знову (Admin)
      menuBtn.click();
      fixture.detectChanges();
      expect(host.querySelector('[data-menu-complete]')).toBeNull();
      expect(host.querySelector('[data-menu-reopen]')).not.toBeNull();
    } finally {
      host.remove();
    }
  });

  it('closes open row menu on route.queryParamMap change, loadSessions, and actions-cell padding click, and updates returnFocus across rows', () => {
    const { fixture, component, queryParamMap$, router, spies } = setup({
      windowWidth: 1280,
      sessions: [sampleSession, completedSession],
    });
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);

    try {
      const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      const rows = Array.from(host.querySelectorAll<HTMLTableRowElement>('tr[data-inventory-row]'));
      const row1 = rows[0];
      const row2 = rows[1];
      const row1Btn = row1.querySelector<HTMLButtonElement>('[data-row-menu-btn]')!;
      const row2Btn = row2.querySelector<HTMLButtonElement>('[data-row-menu-btn]')!;

      // R6: Автор <td> itself carries [title] attribute
      const authorTd = row1.querySelectorAll('td')[6];
      expect(authorTd.getAttribute('title')).toBe('Адміністратор');

      // R3: Opening Row 1's ⋯ menu, then right-clicking Row 2 updates returnFocus to Row 2's ⋯ button
      row1Btn.focus();
      row1Btn.click();
      fixture.detectChanges();
      expect(component.resolvedRowMenu()?.session.id).toBe('session-1');

      row2.dispatchEvent(
        new MouseEvent('contextmenu', { clientX: 250, clientY: 260, bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.resolvedRowMenu()?.session.id).toBe('session-2');

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.resolvedRowMenu()).toBeNull();
      expect(document.activeElement).toBe(row2Btn);

      // F3: Clicking actions <td> padding closes open menu without navigating
      row1Btn.click();
      fixture.detectChanges();
      expect(component.resolvedRowMenu()).not.toBeNull();
      const actionsTd = row1.querySelectorAll('td')[7];
      actionsTd.click();
      fixture.detectChanges();
      expect(component.resolvedRowMenu()).toBeNull();
      expect(navSpy).not.toHaveBeenCalled();

      // R1: route.queryParamMap change closes open row menu so navigating back does not spontaneously reopen it
      row1Btn.click();
      fixture.detectChanges();
      expect(component.activeRowMenu()).not.toBeNull();

      queryParamMap$.next(convertToParamMap({ status: 'Completed' }));
      fixture.detectChanges();
      expect(component.activeRowMenu()).toBeNull();

      queryParamMap$.next(convertToParamMap({}));
      fixture.detectChanges();
      expect(component.activeRowMenu()).toBeNull();
      expect(host.querySelector('[data-inventory-session-menu]')).toBeNull();

      // loadSessions() also closes an open row menu
      const refreshedRow1Btn = host.querySelector<HTMLButtonElement>('[data-row-menu-btn]')!;
      refreshedRow1Btn.click();
      fixture.detectChanges();
      expect(component.activeRowMenu()).not.toBeNull();

      spies.getSessions.mockReturnValueOnce(of([sampleSession, completedSession]));
      component.loadSessions();
      fixture.detectChanges();
      expect(component.activeRowMenu()).toBeNull();
    } finally {
      host.remove();
    }
  });

  it('moves focus to remaining row or empty-state reset button when completing a session filtered out by statusFilter === Open', async () => {
    const { fixture, component, spies } = setup({
      windowWidth: 1280,
      sessions: [sampleSession, multiScopeSession],
    });
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);

    try {
      component.setStatusFilter('Open');
      fixture.detectChanges();

      // Complete first Open session (multiScopeSession, session-3): focus moves to remaining row's ⋯ button
      const firstRowBtn = host.querySelector<HTMLButtonElement>('tr[data-inventory-row] [data-row-menu-btn]')!;
      firstRowBtn.focus();
      firstRowBtn.click();
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('[data-menu-complete]')!.click();
      fixture.detectChanges();

      spies.completeSession.mockReturnValueOnce(
        of({ ...multiScopeSession, status: 'Completed', completedAt: '2026-12-26T17:00:00Z' }),
      );
      host.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!.click();
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!.click();
      fixture.detectChanges();
      await fixture.whenStable();

      const remainingRowBtn = host.querySelector<HTMLButtonElement>(
        'tr[data-inventory-row] [data-row-menu-btn]',
      )!;
      expect(remainingRowBtn).not.toBeNull();
      expect(document.activeElement).toBe(remainingRowBtn);

      // Complete last remaining Open session (sampleSession, session-1): focus moves to [data-reset-filters-empty]
      remainingRowBtn.click();
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('[data-menu-complete]')!.click();
      fixture.detectChanges();

      spies.completeSession.mockReturnValueOnce(
        of({ ...sampleSession, status: 'Completed', completedAt: '2026-12-26T17:05:00Z' }),
      );
      host.querySelector<HTMLButtonElement>('[data-complete-step1-btn]')!.click();
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('[data-complete-confirm-btn]')!.click();
      fixture.detectChanges();
      await fixture.whenStable();

      const resetBtn = host.querySelector<HTMLButtonElement>('[data-reset-filters-empty]')!;
      expect(resetBtn).not.toBeNull();
      expect(document.activeElement).toBe(resetBtn);

      // viewUnscanned navigates to /inventory/:id?tab=reconciliation&status=missing
      const router = TestBed.inject(Router);
      const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      component.completeSession.set(sampleSession);
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('[data-complete-view-unscanned-btn]')!.click();
      fixture.detectChanges();
      expect(component.completeSession()).toBeNull();
      expect(navSpy).toHaveBeenCalledWith(['/inventory', 'session-1'], {
        queryParams: { tab: 'reconciliation', status: 'missing' },
        state: { viewUnscanned: true },
      });
    } finally {
      host.remove();
    }
  });

  it('handles matchedScans > registeredInScopeAssets, undefined expectedLedgerRows, and matched sorting across unlabeled & >100% rows', () => {
    const overScannedSession: InventorySessionSummaryDto = {
      ...sampleSession,
      id: 'session-over',
      title: 'Надлишкові скани',
      startedAt: '2026-12-15T10:00:00Z',
      matchedScans: 6,
      registeredInScopeAssets: 5,
    };
    const undefinedExpectedSession: InventorySessionSummaryDto = {
      ...completedSession,
      id: 'session-unlabeled',
      title: 'Без expectedLedgerRows',
      startedAt: '2026-12-11T10:00:00Z',
      matchedScans: 0,
      registeredInScopeAssets: 0,
      expectedLedgerRows: undefined,
    };

    const { fixture, component } = setup({
      sessions: [sampleSession, overScannedSession, completedSession, undefinedExpectedSession],
    });
    const host = fixture.nativeElement as HTMLElement;

    // Sort ascending by matched within status groups: Open (3/4, 6/5) before Completed (unlabeled -1, 10/10)
    component.toggleSort('matched');
    fixture.detectChanges();
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-1',
      'session-over',
      'session-unlabeled',
      'session-2',
    ]);

    const progressCells = Array.from(host.querySelectorAll<HTMLElement>('[data-progress-cell]'));
    expect(progressCells[2].textContent?.trim()).toBe('Без міток');
    expect(progressCells[2].getAttribute('title')).toBe('Без зареєстрованих QR-міток');

    expect(progressCells[1].textContent?.replace(/\s+/g, ' ').trim()).toBe('6/5');
    expect(progressCells[1].querySelector('.text-\\[\\#059669\\].font-semibold')).not.toBeNull();
    expect(progressCells[1].getAttribute('title')).toBe(
      'Знайдено 6 із 5 зареєстрованих QR-міток; поза межами: 1',
    );
  });

  it('cross-filters sidebar MVO and subaccount facets disjunctively against all other active filters', () => {
    const openIvanchuk: InventorySessionSummaryDto = {
      ...sampleSession,
      id: 'sess-open-ivanchuk',
      title: 'Аудиторія 301',
      status: 'Open',
      scopeMvo: 'Іванчук М.І.',
      scopeMvos: ['Іванчук М.І.'],
      scopeSubaccount: '1014',
      scopeSubaccounts: ['1014'],
    };
    const openKosinov: InventorySessionSummaryDto = {
      ...sampleSession,
      id: 'sess-open-kosinov',
      title: 'Аудиторія 302',
      status: 'Open',
      scopeMvo: 'Косінов С.В.',
      scopeMvos: ['Косінов С.В.'],
      scopeSubaccount: '1113',
      scopeSubaccounts: ['1113'],
    };
    const completedPetrenko: InventorySessionSummaryDto = {
      ...completedSession,
      id: 'sess-done-petrenko',
      title: 'Архів 101',
      status: 'Completed',
      scopeMvo: 'Петренко О.В.',
      scopeMvos: ['Петренко О.В.'],
      scopeSubaccount: '1016',
      scopeSubaccounts: ['1016'],
    };

    const { fixture, component } = setup({
      sessions: [openIvanchuk, openKosinov, completedPetrenko],
    });

    // Filtering by status=Open hides Петренко О.В. and 1016 (which only belong to Completed)
    component.setStatusFilter('Open');
    fixture.detectChanges();
    expect(component.filterMvoOptions()).toEqual([
      { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 1 },
      { value: 'Косінов С.В.', label: 'Косінов С.В.', count: 1 },
    ]);
    expect(component.filterSubaccountOptions()).toEqual([
      { value: '1014', label: '1014', count: 1 },
      { value: '1113', label: '1113', count: 1 },
    ]);

    // Selecting MVO=Іванчук keeps sibling MVO Косінов visible (disjunctive),
    // while narrowing subaccounts to only 1014
    component.setMvoFilter(['Іванчук М.І.']);
    fixture.detectChanges();
    expect(component.filterMvoOptions()).toEqual([
      { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 1 },
      { value: 'Косінов С.В.', label: 'Косінов С.В.', count: 1 },
    ]);
    expect(component.filterSubaccountOptions()).toEqual([
      { value: '1014', label: '1014', count: 1 },
    ]);

    // Selecting subaccount=1113 while MVO=Іванчук is selected narrows MVOs to Косінов (1)
    // and keeps currently selected Іванчук visible with count 0 so the user can clear it
    component.setSubaccountFilter(['1113']);
    fixture.detectChanges();
    expect(component.filterMvoOptions()).toEqual([
      { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 0 },
      { value: 'Косінов С.В.', label: 'Косінов С.В.', count: 1 },
    ]);
    expect(component.filterSubaccountOptions()).toEqual([
      { value: '1014', label: '1014', count: 1 },
      { value: '1113', label: '1113', count: 0 },
    ]);

    // Search narrows both facets while keeping selected values visible with count 0
    component.setSubaccountFilter([]);
    component.setSearchQuery('302');
    fixture.detectChanges();
    expect(component.filterMvoOptions()).toEqual([
      { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 0 },
      { value: 'Косінов С.В.', label: 'Косінов С.В.', count: 1 },
    ]);
    expect(component.filterSubaccountOptions()).toEqual([]);
  });

  it('cross-filters MVOs when subaccounts change in the create session modal and preserves selected MVOs with count 0', () => {
    const { component, spies } = setup({
      mvos: [
        { mvo: 'Іванчук М.І.', ledgerEntryCount: 5 },
        { mvo: 'Косінов С.В.', ledgerEntryCount: 3 },
      ],
      subaccountsByKey: {
        '': [
          { subaccount: '1014', ledgerEntryCount: 5 },
          { subaccount: '1113', ledgerEntryCount: 3 },
        ],
      },
    });

    component.openCreateModal();
    expect(spies.getMvos).toHaveBeenLastCalledWith(undefined);

    component.onModalMvosChange(['Іванчук М.І.']);
    spies.getMvos.mockReturnValueOnce(of([{ mvo: 'Косінов С.В.', ledgerEntryCount: 3 }]));
    component.onModalSubaccountsChange(['1113']);

    expect(spies.getMvos).toHaveBeenLastCalledWith({ subaccount: ['1113'] });
    expect(component.modalMvoOptions()).toEqual([
      { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 0 },
      { value: 'Косінов С.В.', label: 'Косінов С.В.', count: 3 },
    ]);
  });

  it('orders Open sessions before Completed sessions regardless of date and grays out Completed rows with Завершено (BUG-25)', () => {
    const newerCompleted: InventorySessionSummaryDto = {
      ...completedSession,
      id: 'session-completed-newest',
      title: 'Нещодавно завершена',
      startedAt: '2026-12-28T10:00:00Z',
      matchedScans: 2,
      registeredInScopeAssets: 319,
      outOfScopeScans: 1,
    };
    const olderOpen: InventorySessionSummaryDto = {
      ...sampleSession,
      id: 'session-open-older',
      title: 'Старіша активна',
      startedAt: '2026-12-01T08:00:00Z',
      matchedScans: 1,
      registeredInScopeAssets: 10,
      outOfScopeScans: 0,
    };

    const { fixture, component } = setup({
      sessions: [newerCompleted, olderOpen, completedSession],
    });
    const el = fixture.nativeElement as HTMLElement;

    // Even though newerCompleted is newer (2026-12-28 vs 2026-12-01), Open stays first
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-open-older',
      'session-completed-newest',
      'session-2',
    ]);

    const rows = Array.from(el.querySelectorAll<HTMLTableRowElement>('tr[data-inventory-row]'));
    expect(rows[0].getAttribute('data-session-status')).toBe('Open');
    expect(rows[0].querySelector('[data-status-cell]')?.textContent?.trim()).toBe('Триває');
    expect(rows[0].querySelector('[data-status-cell] span')?.className).toContain('text-[#059669]');
    expect(rows[0].querySelector('.session-live-dot')?.className).toContain('bg-[#059669]');
    expect(rows[0].querySelector('td a')?.className).toContain('text-[#171717]');

    // Both Completed rows show Завершено (no З розбіжностями) and grayed-out text across cells
    for (const completedRow of [rows[1], rows[2]]) {
      expect(completedRow.getAttribute('data-session-status')).toBe('Completed');
      expect(completedRow.querySelector('[data-status-cell]')?.textContent?.trim()).toBe('Завершено');
      expect(completedRow.textContent).not.toContain('З розбіжностями');
      expect(completedRow.querySelector('[data-status-cell] span')?.className).toContain(
        'text-[#737373]',
      );
      expect(completedRow.querySelector('td a')?.className).toContain('text-[#737373]');
      expect(completedRow.querySelectorAll('td')[5].className).toContain('text-[#A3A3A3]');
      expect(completedRow.querySelectorAll('td')[6].className).toContain('text-[#A3A3A3]');
    }
    expect(rows[1].querySelector('[data-progress-cell]')?.getAttribute('title')).toContain(
      'поза межами: 1',
    );
  });

  it('opens reopen confirmation dialog from context menu for Admin, cancels without API call, confirms with optimistic patch, guards duplicates, skips 401 errors, and hides action for non-Admin', () => {
    const reopenPending$ = new Subject<InventorySessionSummaryDto>();
    const refreshPending$ = new Subject<InventorySessionSummaryDto[]>();
    const sessionWithRows: InventorySessionSummaryDto = {
      ...completedSession,
      expectedLedgerRows: 9,
    };
    const { fixture, component, spies } = setup({
      sessions: [sessionWithRows],
      isAdmin: true,
    });
    const el = fixture.nativeElement as HTMLElement;

    // Click ⋯ on completed row -> Відкрити знову is shown, Відкрити is gone
    const menuBtn = el.querySelector<HTMLButtonElement>('[data-row-menu-btn]')!;
    menuBtn.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-menu-open-session]')).toBeNull();
    const reopenBtn = el.querySelector<HTMLButtonElement>('[data-menu-reopen]')!;
    expect(reopenBtn).not.toBeNull();

    // Clicking menu item opens dialog and does NOT call API yet
    spies.reopenSession.mockClear();
    reopenBtn.click();
    fixture.detectChanges();
    expect(spies.reopenSession).not.toHaveBeenCalled();
    expect(el.querySelector('[data-reopen-dialog]')).not.toBeNull();
    expect(el.querySelector('[data-inventory-session-menu]')).toBeNull();

    // Cancel closes dialog without calling API
    el.querySelector<HTMLButtonElement>('[data-reopen-cancel-btn]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-reopen-dialog]')).toBeNull();
    expect(spies.reopenSession).not.toHaveBeenCalled();

    // Reopen dialog again and confirm -> triggers API once, blocks double-click while submitting
    menuBtn.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-menu-reopen]')!.click();
    fixture.detectChanges();
    spies.reopenSession.mockReturnValueOnce(reopenPending$.asObservable());
    spies.getSessions.mockClear();
    spies.getSessions.mockReturnValueOnce(refreshPending$.asObservable());

    const confirmBtn = el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!;
    confirmBtn.click();
    confirmBtn.click();
    fixture.detectChanges();
    expect(spies.reopenSession).toHaveBeenCalledTimes(1);
    expect(spies.reopenSession).toHaveBeenCalledWith('session-2');
    expect(confirmBtn.disabled).toBe(true);

    // Escape is ignored by list page while dialog is open & submitting
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[data-reopen-dialog]')).not.toBeNull();

    // Optimistic patch marks session Open while refresh GET is still in flight, preserving expectedLedgerRows
    reopenPending$.next({ ...completedSession, status: 'Open', completedAt: null });
    reopenPending$.complete();
    fixture.detectChanges();
    expect(el.querySelector('[data-reopen-dialog]')).toBeNull();
    expect(component.sessions().find((s) => s.id === 'session-2')?.status).toBe('Open');
    expect(component.sessions().find((s) => s.id === 'session-2')?.expectedLedgerRows).toBe(9);
    expect(spies.showSuccess).toHaveBeenCalledWith({ title: 'Сесію відкрито знову' });
    expect(spies.showError).not.toHaveBeenCalled();
    expect(spies.getSessions).toHaveBeenCalledTimes(1);
    refreshPending$.next([{ ...sessionWithRows, status: 'Open', completedAt: null }]);
    refreshPending$.complete();

    // Put session back to Completed and verify 401 & 500 error handling inside dialog
    component.sessions.set([sessionWithRows]);
    fixture.detectChanges();
    component.onMenuReopenSession(sessionWithRows);
    fixture.detectChanges();

    spies.reopenSession.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 401, error: 'Unauthorized' })),
    );
    el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
    fixture.detectChanges();
    expect(spies.showError).not.toHaveBeenCalled();
    expect(el.querySelector('[data-reopen-dialog]')).not.toBeNull();

    spies.reopenSession.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 500, error: 'Server error' })),
    );
    el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
    fixture.detectChanges();
    expect(spies.showError).toHaveBeenCalledWith({ title: 'Не вдалося відкрити сесію знову.' });

    component.closeReopenDialog();
    fixture.detectChanges();

    // Non-Admin does not see Відкрити знову and cannot open dialog
    spies.reopenSession.mockClear();
    spies.isAdmin.mockReturnValue(false);
    fixture.detectChanges();
    menuBtn.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-menu-reopen]')).toBeNull();
    component.onMenuReopenSession(completedSession);
    fixture.detectChanges();
    expect(el.querySelector('[data-reopen-dialog]')).toBeNull();
    expect(spies.reopenSession).not.toHaveBeenCalled();
  });

  it('opens mobile filters bottom sheet with status radios, MVO/subaccount multi-selects, sort select, reset, Escape, and focus restoration', async () => {
    const { fixture, component } = setup({
      windowWidth: 390,
      sessions: [sampleSession, multiScopeSession, completedSession],
    });
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);

    try {
      const filtersBtn = host.querySelector<HTMLButtonElement>(
        '[data-mobile-inventory-filters-btn]',
      )!;
      expect(filtersBtn).not.toBeNull();
      expect(filtersBtn.getAttribute('aria-expanded')).toBe('false');
      expect(filtersBtn.className).toContain('bg-white');

      filtersBtn.focus();
      filtersBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(filtersBtn.getAttribute('aria-expanded')).toBe('true');
      expect(filtersBtn.getAttribute('aria-controls')).toBe('mobile-inventory-filters-sheet');
      const sheet = host.querySelector<HTMLElement>('[data-mobile-inventory-filters-sheet]')!;
      expect(sheet).not.toBeNull();
      expect(document.activeElement).toBe(sheet);
      expect(sheet.querySelector('[data-mobile-filters-reset-btn]')).toBeNull();
      expect(sheet.querySelector('[data-mobile-filters-apply-btn]')?.textContent?.trim()).toBe(
        'Показати (3)',
      );

      // Select status = Open -> button shows count, reset appears, CTA updates
      const openRadio = sheet.querySelector<HTMLButtonElement>(
        '[data-mobile-status-filter="Open"]',
      )!;
      openRadio.click();
      fixture.detectChanges();
      expect(component.statusFilter()).toBe('Open');
      expect(component.activeFilterCount()).toBe(1);
      expect(filtersBtn.textContent?.replace(/\s+/g, ' ').trim()).toBe('Фільтри (1)');
      expect(filtersBtn.className).toContain('bg-[#171717]');
      expect(sheet.querySelector('[data-mobile-filters-apply-btn]')?.textContent?.trim()).toBe(
        'Показати (2)',
      );
      expect(sheet.querySelector('[data-mobile-filters-reset-btn]')).not.toBeNull();

      // Custom D3 inline sort picker opens listbox, closes on Escape before sheet, applies order, and closes on selection
      const sortBtn = sheet.querySelector<HTMLButtonElement>('[data-mobile-inventory-sort]')!;
      expect(sortBtn.tagName).toBe('BUTTON');
      expect(sortBtn.getAttribute('aria-haspopup')).toBe('listbox');
      expect(sortBtn.getAttribute('aria-expanded')).toBe('false');
      expect(sortBtn.textContent?.trim()).toBe('Спочатку новіші');

      sortBtn.click();
      fixture.detectChanges();
      expect(sortBtn.getAttribute('aria-expanded')).toBe('true');
      const sortListbox = sheet.querySelector<HTMLElement>('[data-mobile-inventory-sort-listbox]')!;
      expect(sortListbox).not.toBeNull();
      expect(sortListbox.className).not.toContain('border');

      // Escape closes sort listbox first without closing the filters sheet
      sortBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.mobileSortMenuOpen()).toBe(false);
      expect(component.mobileFiltersOpen()).toBe(true);
      expect(document.activeElement).toBe(sortBtn);

      sortBtn.click();
      fixture.detectChanges();
      sheet.querySelector<HTMLButtonElement>('[data-mobile-sort-option="title:asc"]')!.click();
      fixture.detectChanges();
      expect(component.mobileSortMenuOpen()).toBe(false);
      expect(component.sortBy()).toBe('title');
      expect(component.sortDir()).toBe('asc');
      expect(sortBtn.textContent?.trim()).toBe('Назва (А → Я)');
      expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-1', 'session-3']);

      // Search inside toolbar is preserved when clicking Reset inside sheet, and sort listbox closes
      sortBtn.click();
      fixture.detectChanges();
      expect(component.mobileSortMenuOpen()).toBe(true);
      component.setSearchQuery('Іванчук');
      fixture.detectChanges();
      sheet.querySelector<HTMLButtonElement>('[data-mobile-filters-reset-btn]')!.click();
      fixture.detectChanges();
      expect(component.mobileSortMenuOpen()).toBe(false);
      expect(component.statusFilter()).toBe('all');
      expect(component.sortBy()).toBe('startedAt');
      expect(component.sortDir()).toBe('desc');
      expect(component.searchQuery()).toBe('Іванчук');
      expect(sheet.querySelector('[data-mobile-filters-reset-btn]')).toBeNull();

      // Escape closes an open MultiSelect dropdown first without closing the sheet
      const mvoInput = sheet.querySelector<HTMLInputElement>(
        '[data-mobile-filter-mvo] input[type="text"]',
      )!;
      mvoInput.focus();
      fixture.detectChanges();
      expect(sheet.querySelector('[data-mobile-filter-mvo] [data-ms-panel]')).not.toBeNull();
      mvoInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(sheet.querySelector('[data-mobile-filter-mvo] [data-ms-panel]')).toBeNull();
      expect(component.mobileFiltersOpen()).toBe(true);

      // Second Escape closes sheet and restores focus to trigger button
      mvoInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(component.mobileFiltersOpen()).toBe(false);
      expect(host.querySelector('[data-mobile-inventory-filters-sheet]')).toBeNull();
      expect(document.activeElement).toBe(filtersBtn);

      // Reopen and resize to desktop (>= 768px) auto-closes mobile sheet
      filtersBtn.click();
      fixture.detectChanges();
      expect(component.mobileFiltersOpen()).toBe(true);
      setWindowWidth(1024);
      window.dispatchEvent(new Event('resize'));
      fixture.detectChanges();
      expect(component.mobileFiltersOpen()).toBe(false);
    } finally {
      host.remove();
    }
  });
});
