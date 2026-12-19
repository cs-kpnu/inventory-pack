import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryListPage } from './inventory-list-page';
import { InventoryApiService } from '../../services/inventory-api.service';
import { LedgerApiService } from '../../services/ledger-api.service';
import { ReportsApiService } from '../../services/reports-api.service';
import { ToastService } from '../../services/toast.service';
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

  function setup(options?: {
    sessions?: InventorySessionSummaryDto[];
    sessions$?: Observable<InventorySessionSummaryDto[]>;
    mvos?: MvoSummaryDto[];
    subaccountsByKey?: Record<string, SubaccountSummaryDto[]>;
  }) {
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

    const downloadSessionReport = vi.fn().mockReturnValue(of('inventory-report-session1.xlsx'));
    const showSuccess = vi.fn();

    TestBed.configureTestingModule({
      imports: [InventoryListPage],
      providers: [
        provideRouter([]),
        {
          provide: InventoryApiService,
          useValue: {
            getSessions,
            createSession,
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
      spies: {
        getSessions,
        getMvos,
        getSubaccounts,
        createSession,
        downloadSessionReport,
        showSuccess,
      },
    };
  }

  it('loads and displays D3 desktop table with multi-scope pills, IP1 progress, and IS2 status', () => {
    const { fixture, spies } = setup({
      sessions: [sampleSession, multiScopeSession, completedSession],
    });
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(spies.getSessions).toHaveBeenCalledTimes(1);
    expect(text).toContain('Інвентаризація — Іванчук М.І.');
    expect(text).toContain('Іванчук М.І.');
    expect(text).toContain('1113');
    expect(text).toContain('75%');
    expect(text).toContain('Косінов С.В.');
    expect(text).toContain('+1');
    expect(text).toContain('1014');
    expect(text).toContain('50%');
    expect(text).toContain('Загальна перевірка');
    expect(text).toContain('Усі МВО');
    expect(text).toContain('Завершено');
    expect(text).toContain('100%');
  });

  it('renders S1 skeleton while loading and S1 error state with retry on failure', () => {
    const pending$ = new Subject<InventorySessionSummaryDto[]>();
    const { fixture, spies } = setup({ sessions$: pending$.asObservable() });
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('app-d3-table-skeleton')).not.toBeNull();

    spies.getSessions.mockReturnValueOnce(throwError(() => new Error('Network down')));
    pending$.error(new Error('Network down'));
    fixture.detectChanges();

    expect(el.querySelector('app-d3-error-state')).not.toBeNull();
    expect(el.textContent).toContain('Не вдалося завантажити список сесій інвентаризації.');
  });

  it('filters sessions by status, search query, multi-MVO, and multi-subaccount in IF1 sidebar', () => {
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

  it('supports TB1 column sorting across title, matched progress, and startedAt', () => {
    const { component } = setup({
      sessions: [sampleSession, multiScopeSession, completedSession],
    });

    // Default: startedAt desc (newest first)
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-3',
      'session-1',
      'session-2',
    ]);
    expect(component.ariaSortFor('startedAt')).toBe('descending');

    component.toggleSort('startedAt');
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-2',
      'session-1',
      'session-3',
    ]);
    expect(component.ariaSortFor('startedAt')).toBe('ascending');

    // Sort by progress ratio: 50% (session-3), 75% (session-1), 100% (session-2)
    component.toggleSort('matched');
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-3',
      'session-1',
      'session-2',
    ]);
    expect(component.ariaSortFor('matched')).toBe('ascending');

    component.toggleSort('matched');
    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'session-2',
      'session-1',
      'session-3',
    ]);
    expect(component.ariaSortFor('matched')).toBe('descending');

    // Third click resets back to default startedAt desc
    component.toggleSort('matched');
    expect(component.sortBy()).toBe('startedAt');
    expect(component.sortDir()).toBe('desc');
  });

  it('renders MS2 multi-select pickers in create modal, auto-suggests title with +N, and cascades subaccounts', () => {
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

  it('opens and dismisses export dialog (#40) from table row without navigating', () => {
    const { fixture, component, router } = setup();
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const el = fixture.nativeElement as HTMLElement;

    const openRowExportBtn = el.querySelector<HTMLButtonElement>(
      'table button[aria-label="Експорт звіту: Інвентаризація — Іванчук М.І."]',
    );
    expect(openRowExportBtn).not.toBeNull();

    openRowExportBtn!.click();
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

    const completedRowExportBtn = el.querySelector<HTMLButtonElement>(
      'table button[aria-label="Експорт звіту: Загальна перевірка"]',
    );
    expect(completedRowExportBtn).not.toBeNull();

    completedRowExportBtn!.click();
    fixture.detectChanges();

    expect(navSpy).not.toHaveBeenCalled();
    expect(component.exportSession()).toEqual({
      id: 'session-2',
      title: 'Загальна перевірка',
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
    expect(el.textContent).toContain('Усі (3)');
    expect(el.textContent).toContain('Тривають (2)');
    expect(el.textContent).toContain('Завершені (1)');
  });
});
