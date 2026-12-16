import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { InventoryListPage } from './inventory-list-page';
import { InventoryApiService } from '../../services/inventory-api.service';
import { LedgerApiService } from '../../services/ledger-api.service';
import { ReportsApiService } from '../../services/reports-api.service';
import { InventorySessionSummaryDto } from '../../models/inventory.model';
import { MvoSummaryDto, SubaccountSummaryDto } from '../../models/ledger-entry.model';

describe('InventoryListPage', () => {
  const sampleSession: InventorySessionSummaryDto = {
    id: 'session-1',
    title: 'Інвентаризація — Іванчук М.І.',
    scopeMvo: 'Іванчук М.І.',
    scopeSubaccount: '1113',
    status: 'Open',
    createdByName: 'Адміністратор',
    startedAt: '2026-12-13T10:00:00Z',
    completedAt: null,
    totalScans: 4,
    matchedScans: 3,
    outOfScopeScans: 1,
    registeredInScopeAssets: 4,
  };

  const completedSession: InventorySessionSummaryDto = {
    id: 'session-2',
    title: 'Загальна перевірка',
    scopeMvo: null,
    scopeSubaccount: null,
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
    mvos?: MvoSummaryDto[];
    subaccountsByMvo?: Record<string, SubaccountSummaryDto[]>;
  }) {
    const getSessions = vi
      .fn()
      .mockReturnValue(of(options?.sessions ?? [sampleSession, completedSession]));
    const getMvos = vi.fn().mockReturnValue(of(options?.mvos ?? []));
    const getSubaccounts = vi.fn().mockImplementation((mvo?: string) => {
      const map = options?.subaccountsByMvo ?? {};
      const key = mvo ?? '';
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
      ],
    });

    const fixture = TestBed.createComponent(InventoryListPage);
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      router: TestBed.inject(Router),
      spies: { getSessions, getMvos, getSubaccounts, createSession, downloadSessionReport },
    };
  }

  it('loads and displays inventory sessions in spreadsheet table', () => {
    const { fixture, spies } = setup();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(spies.getSessions).toHaveBeenCalledTimes(1);
    expect(text).toContain('Інвентаризація — Іванчук М.І.');
    expect(text).toContain('Іванчук М.І.');
    expect(text).toContain('1113');
    expect(text).toContain('Триває');
    expect(text).toContain('3');
    expect(text).toContain('/ 4');
    expect(text).toContain('Загальна перевірка');
    expect(text).toContain('Усі МВО');
    expect(text).toContain('Завершено');
    expect(text).toContain('/ 10');
  });

  it('filters sessions by status and search query', () => {
    const { component } = setup();

    expect(component.filteredSessions().length).toBe(2);

    component.setStatusFilter('Completed');
    expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-2']);

    component.setStatusFilter('all');
    component.setSearchQuery('1113');
    expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-1']);

    component.resetFilters();
    expect(component.filteredSessions().length).toBe(2);
  });

  it('renders searchable MVO and subaccount comboboxes, auto-suggests title, and cascades subaccounts', () => {
    const { fixture, component, spies } = setup({
      mvos: [{ mvo: 'Іванчук М.І.', ledgerEntryCount: 18 }],
      subaccountsByMvo: {
        '': [
          { subaccount: '1014', ledgerEntryCount: 120 },
          { subaccount: '1113', ledgerEntryCount: 45 },
        ],
        'Іванчук М.І.': [{ subaccount: '1113', ledgerEntryCount: 18 }],
      },
    });
    component.openCreateModal();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('input#session-scope-mvo[role="combobox"]')).not.toBeNull();
    expect(el.querySelector('input#session-scope-subaccount[role="combobox"]')).not.toBeNull();
    expect(spies.getMvos).toHaveBeenCalledTimes(1);
    expect(spies.getSubaccounts).toHaveBeenCalledWith(undefined);

    component.onSubaccountChange('1014');
    expect(component.scopeSubaccountInput()).toBe('1014');

    component.onMvoChange('Іванчук М.І.');
    expect(spies.getSubaccounts).toHaveBeenCalledWith('Іванчук М.І.');
    expect(component.titleInput()).toContain('Інвентаризація — Іванчук М.І.');
    // Subaccount 1014 is not owned by Іванчук М.І., so it resets automatically
    expect(component.scopeSubaccountInput()).toBe('');
  });

  it('creates a session and navigates to /inventory/:id', () => {
    const { component, router, spies } = setup({
      subaccountsByMvo: {
        'Іванчук М.І.': [{ subaccount: '1014', ledgerEntryCount: 5 }],
      },
    });
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    component.openCreateModal();
    component.onTitleChange('Нова перевірка');
    component.onMvoChange('Іванчук М.І.');
    component.onSubaccountChange('1014');

    component.submitCreateSession(new Event('submit'));

    expect(spies.createSession).toHaveBeenCalledWith({
      title: 'Нова перевірка',
      scopeMvo: 'Іванчук М.І.',
      scopeSubaccount: '1014',
    });
    expect(navSpy).toHaveBeenCalledWith(['/inventory', 'new-session-42']);
  });

  it('blocks session submission while cascading subaccounts are still loading', () => {
    const pendingSubaccounts$ = new Subject<SubaccountSummaryDto[]>();
    const { component, spies } = setup({
      subaccountsByMvo: {
        '': [{ subaccount: '1014', ledgerEntryCount: 5 }],
      },
    });

    component.openCreateModal();
    component.onTitleChange('Нова перевірка');
    component.onSubaccountChange('1014');

    spies.getSubaccounts.mockReturnValueOnce(pendingSubaccounts$.asObservable());
    component.onMvoChange('Свідрук О.О.');

    expect(component.subaccountsLoading()).toBe(true);
    expect(component.canSubmit()).toBe(false);

    component.submitCreateSession(new Event('submit'));
    expect(spies.createSession).not.toHaveBeenCalled();

    pendingSubaccounts$.next([{ subaccount: '1113', ledgerEntryCount: 2 }]);
    pendingSubaccounts$.complete();

    expect(component.subaccountsLoading()).toBe(false);
    expect(component.scopeSubaccountInput()).toBe('');
    expect(component.canSubmit()).toBe(true);
  });

  it('opens and dismisses export dialog from table row without navigating for both Open and Completed sessions', () => {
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
    expect(el.querySelector('app-inventory-export-dialog')?.textContent).toContain(
      'Інвентаризація — Іванчук М.І.',
    );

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
    expect(el.querySelector('app-inventory-export-dialog')?.textContent).toContain(
      'Загальна перевірка',
    );
  });

  it('sorts Open sessions before Completed sessions while preserving relative order within each status group', () => {
    const completedFirst: InventorySessionSummaryDto = {
      ...completedSession,
      id: 'completed-1',
      title: 'Завершена 1',
    };
    const openFirst: InventorySessionSummaryDto = {
      ...sampleSession,
      id: 'open-1',
      title: 'Активна 1',
    };
    const completedSecond: InventorySessionSummaryDto = {
      ...completedSession,
      id: 'completed-2',
      title: 'Завершена 2',
    };
    const openSecond: InventorySessionSummaryDto = {
      ...sampleSession,
      id: 'open-2',
      title: 'Активна 2',
      registeredInScopeAssets: 0,
      matchedScans: 0,
      outOfScopeScans: 0,
    };

    const { fixture, component } = setup({
      sessions: [completedFirst, openFirst, completedSecond, openSecond],
    });

    expect(component.filteredSessions().map((s) => s.id)).toEqual([
      'open-1',
      'open-2',
      'completed-1',
      'completed-2',
    ]);

    const el = fixture.nativeElement as HTMLElement;
    const mobileList = el.querySelector('[data-mobile-session-list]') as HTMLElement;
    expect(mobileList).not.toBeNull();
    expect(mobileList.textContent).toContain('1 поза межами');
    expect(mobileList.textContent).toContain('Немає зареєстрованих QR-міток у межах');
    expect(el.textContent).toContain('Усі (4)');
    expect(el.textContent).toContain('Тривають (2)');
    expect(el.textContent).toContain('Завершені (2)');
  });
});
