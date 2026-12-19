import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthUserDto } from '../../models/auth.model';
import { LedgerEntryListResponse, LedgerEntrySummaryDto } from '../../models/ledger-entry.model';
import { AssetImportService, ExcelImportProgress } from '../../services/asset-import.service';
import { AssetPrintService } from '../../services/asset-print.service';
import { AuthService } from '../../services/auth.service';
import { LedgerApiService } from '../../services/ledger-api.service';
import { LedgerSelectionService } from '../../services/ledger-selection.service';
import { ToastService } from '../../services/toast.service';
import { CatalogPage } from './catalog-page';

function makeEntry(overrides: Partial<LedgerEntrySummaryDto> = {}): LedgerEntrySummaryDto {
  return {
    id: overrides.id ?? 'entry-1',
    sourceRowNumber: overrides.sourceRowNumber ?? 12,
    name: overrides.name ?? 'Ноутбук Lenovo',
    quantity: overrides.quantity ?? 2,
    unit: overrides.unit ?? 'шт',
    mvo: overrides.mvo !== undefined ? overrides.mvo : 'Косінов С.В.',
    subaccount: overrides.subaccount ?? '1014',
    codes: overrides.codes ?? [
      {
        id: 'code-1',
        code: '10140028',
        groupRegisteredAssetCount: 1,
        mvoRegisteredAssetCount: 1,
        unassignedAssetCount: 0,
        sourceRowCount: 1,
      },
    ],
  };
}

function makeResponse(
  items: LedgerEntrySummaryDto[] = [],
  overrides: Partial<LedgerEntryListResponse> = {},
): LedgerEntryListResponse {
  return {
    items,
    page: overrides.page ?? 1,
    pageSize: overrides.pageSize ?? 25,
    totalCount: overrides.totalCount ?? items.length,
    hasRejectedRows: overrides.hasRejectedRows ?? false,
    statusCounts: overrides.statusCounts ?? {
      all: items.length,
      unregistered: items.length,
      partial: 0,
      registered: 0,
    },
  };
}

describe('CatalogPage (PR 7C)', () => {
  const adminUser: AuthUserDto = {
    id: '11111111-1111-1111-1111-111111111111',
    email: 'admin@kpnu.edu.ua',
    displayName: 'Адмін',
    role: 'Admin',
  };

  const operatorUser: AuthUserDto = {
    id: '22222222-2222-2222-2222-222222222222',
    email: 'op@kpnu.edu.ua',
    displayName: 'Оператор',
    role: 'Operator',
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setupPage(user: AuthUserDto = adminUser) {
    const userSignal = signal<AuthUserDto | null>(user);
    const queryParams$ = new BehaviorSubject<Record<string, unknown>>({});
    const entries$ = new Subject<LedgerEntryListResponse>();

    const apiMock = {
      getEntries: vi.fn().mockImplementation(() => entries$.asObservable()),
      getMvos: vi.fn().mockReturnValue(of([{ mvo: 'Косінов С.В.', ledgerEntryCount: 3 }])),
      getSubaccounts: vi.fn().mockReturnValue(of([{ subaccount: '1014', ledgerEntryCount: 2 }])),
      getEntryDetail: vi.fn().mockReturnValue(
        of({
          ...makeEntry(),
          sourceTitle: 'Ноутбук Lenovo',
          codes: [{ ...makeEntry().codes[0], assets: [] }],
        }),
      ),
    };

    const authMock = {
      currentUser: userSignal.asReadonly(),
      isAuthenticated: computed(() => userSignal() !== null),
      isAdmin: computed(() => userSignal()?.role === 'Admin'),
      displayName: computed(() => userSignal()?.displayName ?? ''),
      roleLabel: computed(() => (userSignal()?.role === 'Admin' ? 'Адміністратор' : 'Оператор')),
    };

    const importMock = {
      importExcelWithProgress: vi.fn(),
      getImportErrorMessage: vi.fn().mockReturnValue('Помилка імпорту'),
    };

    TestBed.configureTestingModule({
      imports: [CatalogPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        { provide: ActivatedRoute, useValue: { queryParams: queryParams$.asObservable() } },
        { provide: LedgerApiService, useValue: apiMock },
        { provide: AuthService, useValue: authMock },
        { provide: AssetImportService, useValue: importMock },
      ],
    });

    const fixture = TestBed.createComponent(CatalogPage);
    fixture.detectChanges();
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    return {
      fixture,
      apiMock,
      importMock,
      entries$,
      queryParams$,
      userSignal,
      navSpy,
      toast: TestBed.inject(ToastService),
    };
  }

  it('renders S1 skeleton, S1 error with retry, and preserves DesktopOnlyGate', () => {
    const { fixture, apiMock } = setupPage();
    expect(fixture.nativeElement.querySelector('app-desktop-only-gate')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-d3-table-skeleton')).not.toBeNull();

    apiMock.getEntries.mockReturnValueOnce(throwError(() => new Error('Network down')));
    fixture.componentInstance.ledgerService.loadEntries();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-d3-error-state')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Network down');

    const retryBtn = fixture.nativeElement.querySelector(
      'app-d3-error-state button',
    ) as HTMLButtonElement;
    retryBtn.click();
    expect(apiMock.getEntries).toHaveBeenCalledTimes(3);
  });

  it('renders E1 inline dropzone for admin and plain empty message for operator', () => {
    const { fixture, entries$, userSignal } = setupPage(adminUser);
    entries$.next(makeResponse([], { statusCounts: { all: 0, unregistered: 0, partial: 0, registered: 0 } }));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-inline-dropzone]')).not.toBeNull();

    userSignal.set(operatorUser);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-inline-dropzone]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Каталог ще порожній');
  });

  it('validates file extension and runs inline E1 .xlsx upload with progress and toast', () => {
    vi.useFakeTimers();
    const { fixture, entries$, importMock, toast } = setupPage(adminUser);
    entries$.next(makeResponse([], { statusCounts: { all: 0, unregistered: 0, partial: 0, registered: 0 } }));
    fixture.detectChanges();

    const showErrorSpy = vi.spyOn(toast, 'showError');
    const showSuccessSpy = vi.spyOn(toast, 'showSuccess');
    fixture.componentInstance.handleInlineFile(new File(['bad'], 'notes.csv', { type: 'text/csv' }));
    expect(showErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Непідтримуваний формат файлу' }),
    );
    expect(importMock.importExcelWithProgress).not.toHaveBeenCalled();

    const progress$ = new Subject<ExcelImportProgress>();
    importMock.importExcelWithProgress.mockReturnValueOnce(progress$.asObservable());
    const resetSpy = vi
      .spyOn(fixture.componentInstance.ledgerService, 'resetAfterImport')
      .mockImplementation(() => {});

    fixture.componentInstance.handleInlineFile(
      new File(['xlsx'], 'inventory.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    );
    progress$.next({
      stage: 'done',
      percent: 100,
      loadedKb: 12,
      totalKb: 12,
      fileName: 'inventory.xlsx',
      response: { importedLedgerEntries: 10, rejectedRows: 2 },
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-upload-progress-card')).not.toBeNull();

    vi.advanceTimersByTime(350);
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(showSuccessSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Імпорт Excel завершено',
        actionRoute: '/rejected',
      }),
    );
  });

  it('renders table, sidebar border & statusCounts, sorting headers, and opens/closes CM3 menus via toolbar, right-click, and Escape', () => {
    const { fixture, entries$, navSpy } = setupPage(adminUser);
    const entry = makeEntry();
    entries$.next(
      makeResponse([entry], {
        totalCount: 1,
        statusCounts: { all: 8, unregistered: 5, partial: 2, registered: 1 },
      }),
    );
    fixture.detectChanges();

    fixture.componentInstance.sidebarOpen.set(true);
    fixture.detectChanges();

    const sidebarAside = fixture.nativeElement.querySelector(
      '[data-filter-sidebar]',
    ) as HTMLElement;
    expect(sidebarAside.className).toContain('border-l');
    expect(sidebarAside.className).toContain('border-[#E5E5E5]');

    const counts = Array.from(
      fixture.nativeElement.querySelectorAll('[data-status-count]') as NodeListOf<HTMLElement>,
    ).map((el) => el.textContent?.trim());
    expect(counts).toEqual(['8', '5', '2', '1']);

    // Clicking a sortable column header triggers LedgerEntryService.toggleSort -> router.navigate
    navSpy.mockClear();
    const nameSortBtn = fixture.nativeElement.querySelector(
      'button[data-sort="name"]',
    ) as HTMLButtonElement;
    nameSortBtn.click();
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ sortBy: 'name', sortDir: 'asc' }),
    });

    // Select a row -> toolbar actions button appears and opens CM3 menu
    const selection = TestBed.inject(LedgerSelectionService);
    selection.setRowChecked(entry, true);
    fixture.detectChanges();
    const toolbarBtn = fixture.nativeElement.querySelector(
      '[data-toolbar-actions]',
    ) as HTMLButtonElement;
    expect(toolbarBtn).not.toBeNull();
    toolbarBtn.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.toolbarMenuOpen()).toBe(true);

    // Clearing selection auto-closes toolbar menu via linkedSignal
    selection.clearSelection();
    fixture.detectChanges();
    expect(fixture.componentInstance.toolbarMenuOpen()).toBe(false);

    // Right-click table area opens floating CM3 menu
    const tableArea = fixture.nativeElement.querySelector(
      '[data-catalog-table-area]',
    ) as HTMLElement;
    tableArea.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 120, clientY: 160, bubbles: true }),
    );
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-floating-context-menu]')).not.toBeNull();

    // Escape closes floating CM3 menu
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-floating-context-menu]')).toBeNull();
  });

  it('cancels pending debounced search on clearSearch and renders filtered-empty reset state', () => {
    vi.useFakeTimers();
    const { fixture, entries$, queryParams$, navSpy } = setupPage(adminUser);

    queryParams$.next({ status: 'partial' });
    entries$.next(
      makeResponse([], {
        totalCount: 0,
        statusCounts: { all: 5, unregistered: 5, partial: 0, registered: 0 },
      }),
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-filtered-empty]')).not.toBeNull();

    // Type into search input, then click clear before 300ms debounce fires
    const searchInput = fixture.nativeElement.querySelector(
      '[data-catalog-search]',
    ) as HTMLInputElement;
    searchInput.value = 'стіл';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    navSpy.mockClear();
    fixture.componentInstance.clearSearch();
    vi.advanceTimersByTime(400);

    // Pending "стіл" search must NOT fire after clearSearch()
    expect(navSpy).not.toHaveBeenCalledWith(
      ['/catalog'],
      expect.objectContaining({
        queryParams: expect.objectContaining({ search: 'стіл' }),
      }),
    );
  });

  it('finalizes resetAfterImport and success toast if component is destroyed during 350ms doneTimer', () => {
    vi.useFakeTimers();
    const { fixture, entries$, importMock, toast } = setupPage(adminUser);
    entries$.next(
      makeResponse([], { statusCounts: { all: 0, unregistered: 0, partial: 0, registered: 0 } }),
    );
    fixture.detectChanges();

    const progress$ = new Subject<ExcelImportProgress>();
    importMock.importExcelWithProgress.mockReturnValueOnce(progress$.asObservable());
    const resetSpy = vi
      .spyOn(fixture.componentInstance.ledgerService, 'resetAfterImport')
      .mockImplementation(() => {});
    const showSuccessSpy = vi.spyOn(toast, 'showSuccess');

    fixture.componentInstance.handleInlineFile(
      new File(['xlsx'], 'inventory.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    );
    progress$.next({
      stage: 'done',
      percent: 100,
      loadedKb: 8,
      totalKb: 8,
      fileName: 'inventory.xlsx',
      response: { importedLedgerEntries: 5, rejectedRows: 0 },
    });

    // Navigate away before 350ms timer completes
    fixture.destroy();
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(showSuccessSpy).toHaveBeenCalledTimes(1);

    // Timer must not double-fire
    vi.advanceTimersByTime(500);
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(showSuccessSpy).toHaveBeenCalledTimes(1);
  });

  it('handles out-of-range page without filters via "На першу сторінку" button', () => {
    const { fixture, entries$, queryParams$, navSpy } = setupPage(adminUser);
    queryParams$.next({ page: '99' });
    entries$.next(
      makeResponse([], {
        page: 99,
        totalCount: 8,
        statusCounts: { all: 8, unregistered: 8, partial: 0, registered: 0 },
      }),
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('На цій сторінці записів немає');
    const goFirstBtn = fixture.nativeElement.querySelector(
      '[data-go-first-page]',
    ) as HTMLButtonElement;
    expect(goFirstBtn).not.toBeNull();

    navSpy.mockClear();
    goFirstBtn.click();
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ page: null }),
    });
  });

  it('resets searchDraft and closes floating context menu when queryParams change mid-debounce, and clamps menu position', () => {
    vi.useFakeTimers();
    const { fixture, entries$, queryParams$ } = setupPage(adminUser);
    entries$.next(makeResponse([makeEntry()]));
    fixture.detectChanges();

    const searchInput = fixture.nativeElement.querySelector(
      '[data-catalog-search]',
    ) as HTMLInputElement;
    searchInput.value = 'стіл';
    searchInput.dispatchEvent(new Event('input'));
    fixture.componentInstance.openContextMenu({ x: 9999, y: 9999 });
    fixture.detectChanges();

    const clamped = fixture.componentInstance.clampedContextMenu();
    expect(clamped).toEqual({
      left: Math.max(8, window.innerWidth - 275),
      top: Math.max(8, window.innerHeight - 288),
    });

    // Route changes (e.g. clicking a status filter or Back/Forward) before debounce fires
    queryParams$.next({ status: 'registered' });
    fixture.detectChanges();
    expect(fixture.componentInstance.searchDraft()).toBe('');
    expect(fixture.componentInstance.contextMenuPos()).toBeNull();
  });

  it('shows success and error toasts for updatePrintMarks and supports aria-sort + keyboard row navigation with dialog guard', async () => {
    const { fixture, entries$, toast } = setupPage(adminUser);
    const first = makeEntry({ id: 'e-1', sourceRowNumber: 1, name: 'Альфа' });
    const second = makeEntry({ id: 'e-2', sourceRowNumber: 2, name: 'Бета' });
    entries$.next(makeResponse([first, second], { totalCount: 2 }));
    fixture.detectChanges();

    // aria-sort reflects active sort column
    const rowNumTh = fixture.nativeElement.querySelector('th[aria-sort]') as HTMLElement;
    expect(rowNumTh.getAttribute('aria-sort')).toBe('ascending');

    // ArrowDown moves selection from e-1 to e-2
    expect(fixture.componentInstance.ledgerService.selectedId()).toBe('e-1');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(fixture.componentInstance.ledgerService.selectedId()).toBe('e-2');

    // Dialog open blocks ArrowUp/ArrowDown from moving table selection behind the modal
    const fakeDialog = document.createElement('div');
    fakeDialog.setAttribute('role', 'dialog');
    document.body.appendChild(fakeDialog);
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      expect(fixture.componentInstance.ledgerService.selectedId()).toBe('e-2');
    } finally {
      fakeDialog.remove();
    }

    // updatePrintMarks -> success toast and error toast
    const printService = TestBed.inject(AssetPrintService);
    const showSuccessSpy = vi.spyOn(toast, 'showSuccess');
    const showErrorSpy = vi.spyOn(toast, 'showError');
    const confirmSpy = vi.spyOn(printService, 'setPrintConfirmation');

    confirmSpy.mockImplementationOnce(async () => {
      printService.message.set('Оновлено 2 об’єкти');
      return true;
    });
    await fixture.componentInstance.updatePrintMarks(true);
    expect(showSuccessSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Позначено надрукованими',
        detail: 'Оновлено 2 об’єкти',
      }),
    );

    confirmSpy.mockImplementationOnce(async () => {
      printService.error.set('Сервер повернув 500');
      return false;
    });
    await fixture.componentInstance.updatePrintMarks(false);
    expect(showErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Помилка оновлення позначок',
        detail: 'Сервер повернув 500',
      }),
    );
  });

  it('shows registration completion toast only when closing after a successful registration', () => {
    const { fixture, entries$, toast } = setupPage(adminUser);
    entries$.next(makeResponse([makeEntry()]));
    fixture.detectChanges();

    const showSuccessSpy = vi.spyOn(toast, 'showSuccess');

    fixture.componentInstance.openRegistrationDialog();
    fixture.componentInstance.closeRegistrationDialog();
    expect(showSuccessSpy).not.toHaveBeenCalled();

    fixture.componentInstance.openRegistrationDialog();
    fixture.componentInstance.handleRegistrationSuccess({
      requests: [],
      results: [],
    });
    fixture.componentInstance.closeRegistrationDialog();
    expect(showSuccessSpy).toHaveBeenCalledWith({ title: 'Реєстрацію завершено' });
  });

  it('does not flash pagination when refreshing a completely empty catalog', () => {
    const { fixture, entries$ } = setupPage(adminUser);
    entries$.next(makeResponse([], { statusCounts: { all: 0, unregistered: 0, partial: 0, registered: 0 } }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-d3-pagination')).toBeNull();

    fixture.componentInstance.refreshCatalog();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-d3-pagination')).toBeNull();
  });
});
