import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthUserDto } from '../../models/auth.model';
import {
  LedgerEntryDetailDto,
  LedgerEntryListResponse,
  LedgerEntrySummaryDto,
} from '../../models/ledger-entry.model';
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
    printStatusCounts: overrides.printStatusCounts ?? {
      all: items.length,
      unprinted: 0,
      partial: 0,
      printed: 0,
    },
  };
}

describe('CatalogPage', () => {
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
      closeUploadModal: vi.fn(),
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

  it('renders table skeleton, error state with retry, and preserves DesktopOnlyGate heading', () => {
    const { fixture, apiMock } = setupPage();
    const gate = fixture.nativeElement.querySelector('app-desktop-only-gate') as HTMLElement;
    expect(gate).not.toBeNull();
    expect(gate.textContent).toContain('Каталог краще відкрити на комп’ютері');
    expect(fixture.nativeElement.querySelector('app-table-skeleton')).not.toBeNull();

    apiMock.getEntries.mockReturnValueOnce(throwError(() => new Error('Network down')));
    fixture.componentInstance.ledgerService.loadEntries();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-table-error-state')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Network down');

    const retryBtn = fixture.nativeElement.querySelector(
      'app-table-error-state button',
    ) as HTMLButtonElement;
    retryBtn.click();
    expect(apiMock.getEntries).toHaveBeenCalledTimes(3);
  });

  it('renders inline dropzone for admin and plain empty message for operator', () => {
    const { fixture, entries$, userSignal } = setupPage(adminUser);
    entries$.next(makeResponse([], { statusCounts: { all: 0, unregistered: 0, partial: 0, registered: 0 } }));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-inline-dropzone]')).not.toBeNull();

    userSignal.set(operatorUser);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-inline-dropzone]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Каталог ще порожній');
  });

  it('validates file extension and runs inline .xlsx upload with progress and toast', () => {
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
    expect(importMock.closeUploadModal).toHaveBeenCalledTimes(1);
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(showSuccessSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Імпорт Excel завершено',
        actionRoute: '/rejected',
        durationMs: 12000,
      }),
    );
  });

  it('rejects empty .xlsx files, suppresses duplicate toast on 401, and suppresses finalization when logged out during doneTimer', () => {
    vi.useFakeTimers();
    const { fixture, entries$, importMock, toast, userSignal } = setupPage(adminUser);
    entries$.next(
      makeResponse([], { statusCounts: { all: 0, unregistered: 0, partial: 0, registered: 0 } }),
    );
    fixture.detectChanges();

    const showErrorSpy = vi.spyOn(toast, 'showError');
    const showSuccessSpy = vi.spyOn(toast, 'showSuccess');
    const resetSpy = vi
      .spyOn(fixture.componentInstance.ledgerService, 'resetAfterImport')
      .mockImplementation(() => {});

    // Empty file rejected before calling API
    fixture.componentInstance.handleInlineFile(new File([], 'empty.xlsx'));
    expect(showErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Файл порожній' }),
    );
    expect(importMock.importExcelWithProgress).not.toHaveBeenCalled();

    // 401 suppresses duplicate error toast while resetting busy/progress
    showErrorSpy.mockClear();
    importMock.importExcelWithProgress.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' })),
    );
    fixture.componentInstance.handleInlineFile(new File(['xlsx'], '  padded.xlsx  '));
    expect(fixture.componentInstance.inlineUploadBusy()).toBe(false);
    expect(fixture.componentInstance.inlineUploadProgress()).toBeNull();
    expect(showErrorSpy).not.toHaveBeenCalled();

    // Logging out during 350ms doneTimer suppresses resetAfterImport and success toast on destroy
    const progress$ = new Subject<ExcelImportProgress>();
    importMock.importExcelWithProgress.mockReturnValueOnce(progress$.asObservable());
    fixture.componentInstance.handleInlineFile(new File(['xlsx'], 'inventory.xlsx'));
    progress$.next({
      stage: 'done',
      percent: 100,
      loadedKb: 8,
      totalKb: 8,
      fileName: 'inventory.xlsx',
      response: { importedLedgerEntries: 4, rejectedRows: 0 },
    });

    userSignal.set(null);
    fixture.destroy();
    expect(resetSpy).not.toHaveBeenCalled();
    expect(showSuccessSpy).not.toHaveBeenCalled();
  });

  it('renders table, sidebar border & statusCounts, sorting headers, and opens/closes context menus via toolbar, right-click, and Escape', () => {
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

    // Select a row -> toolbar actions button appears and opens context menu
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

    // Right-click tbody row opens floating context menu; z-index stays below z-50 modals
    const rowEl = fixture.nativeElement.querySelector('tbody tr') as HTMLElement;
    rowEl.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 120, clientY: 160, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    const floatingMenu = fixture.nativeElement.querySelector(
      '[data-floating-context-menu]',
    ) as HTMLElement;
    expect(floatingMenu).not.toBeNull();
    expect(floatingMenu.className).toContain('z-40');

    // Escape closes floating context menu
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

  it('handles out-of-range page WITH active filter via "На першу сторінку" while preserving filter params', () => {
    const { fixture, entries$, queryParams$, navSpy } = setupPage(adminUser);
    queryParams$.next({ page: '99', status: 'registered' });
    entries$.next(
      makeResponse([], {
        page: 99,
        totalCount: 8,
        statusCounts: { all: 20, unregistered: 10, partial: 2, registered: 8 },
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
      queryParams: expect.objectContaining({ page: null, status: 'registered' }),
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

    // BUG-02: duplicate "Всього:" counter is removed from toolbar; pagination stays in footer
    const toolbar = fixture.nativeElement.querySelector('[data-catalog-search]')?.closest('.border-b') as HTMLElement;
    expect(toolbar.textContent).not.toContain('Всього:');
    expect(fixture.nativeElement.querySelector('app-table-pagination')?.textContent).toContain('2');

    // aria-sort reflects active sort column
    const rowNumTh = fixture.nativeElement.querySelector('th[aria-sort]') as HTMLElement;
    expect(rowNumTh.getAttribute('aria-sort')).toBe('ascending');

    // ArrowDown moves selection from e-1 to e-2
    expect(fixture.componentInstance.ledgerService.selectedId()).toBe('e-1');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(fixture.componentInstance.ledgerService.selectedId()).toBe('e-2');

    // Dialog or alertdialog open blocks ArrowUp/ArrowDown from moving table selection behind the modal
    const fakeDialog = document.createElement('div');
    fakeDialog.setAttribute('role', 'dialog');
    document.body.appendChild(fakeDialog);
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      expect(fixture.componentInstance.ledgerService.selectedId()).toBe('e-2');
    } finally {
      fakeDialog.remove();
    }

    const fakeAlertDialog = document.createElement('div');
    fakeAlertDialog.setAttribute('role', 'alertdialog');
    document.body.appendChild(fakeAlertDialog);
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      expect(fixture.componentInstance.ledgerService.selectedId()).toBe('e-2');
    } finally {
      fakeAlertDialog.remove();
    }

    // Modified arrow keys (Ctrl/Shift/Alt/Meta) do not move table selection
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', ctrlKey: true, bubbles: true }),
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, bubbles: true }),
    );
    expect(fixture.componentInstance.ledgerService.selectedId()).toBe('e-2');

    // updatePrintMarks -> success toast, catalog refresh, and error toast
    const printService = TestBed.inject(AssetPrintService);
    const showSuccessSpy = vi.spyOn(toast, 'showSuccess');
    const showErrorSpy = vi.spyOn(toast, 'showError');
    const confirmSpy = vi.spyOn(printService, 'setPrintConfirmation');
    const loadEntriesSpy = vi.spyOn(fixture.componentInstance.ledgerService, 'loadEntries');

    confirmSpy.mockImplementationOnce(async () => {
      printService.message.set('Оновлено 2 об’єкти');
      return true;
    });
    await fixture.componentInstance.updatePrintMarks(true);
    expect(loadEntriesSpy).toHaveBeenCalledWith(true);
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

  it('guards Escape behind open dialogs, uses stopImmediatePropagation, restores focus, and dismisses menus on scroll/resize/focusout', () => {
    const { fixture, entries$ } = setupPage(adminUser);
    const entry = makeEntry();
    entries$.next(makeResponse([entry], { totalCount: 1 }));
    fixture.detectChanges();

    const searchInput = fixture.nativeElement.querySelector(
      '[data-catalog-search]',
    ) as HTMLInputElement;
    searchInput.focus();

    // Opening context menu captures trigger focus; Escape restores it and calls stopImmediatePropagation
    fixture.componentInstance.openContextMenu({ x: 100, y: 120 });
    fixture.detectChanges();

    // Open alertdialog prevents Escape from closing catalog menu
    const alertDialog = document.createElement('div');
    alertDialog.setAttribute('role', 'alertdialog');
    document.body.appendChild(alertDialog);
    try {
      const blockedEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
      const stopSpy = vi.spyOn(blockedEsc, 'stopImmediatePropagation');
      document.dispatchEvent(blockedEsc);
      expect(fixture.componentInstance.contextMenuPos()).not.toBeNull();
      expect(stopSpy).not.toHaveBeenCalled();
    } finally {
      alertDialog.remove();
    }

    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    const stopImmediateSpy = vi.spyOn(escEvent, 'stopImmediatePropagation');
    document.dispatchEvent(escEvent);
    fixture.detectChanges();
    expect(stopImmediateSpy).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.contextMenuPos()).toBeNull();
    expect(document.activeElement).toBe(searchInput);

    // Table scroll closes floating context menu
    fixture.componentInstance.openContextMenu({ x: 80, y: 90 });
    fixture.detectChanges();
    const tableArea = fixture.nativeElement.querySelector(
      '[data-catalog-table-area]',
    ) as HTMLElement;
    tableArea.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(fixture.componentInstance.contextMenuPos()).toBeNull();

    // Window resize closes floating context menu
    fixture.componentInstance.openContextMenu({ x: 80, y: 90 });
    fixture.detectChanges();
    window.dispatchEvent(new Event('resize'));
    fixture.detectChanges();
    expect(fixture.componentInstance.contextMenuPos()).toBeNull();

    // Focusout leaving floating context menu closes it
    fixture.componentInstance.openContextMenu({ x: 80, y: 90 });
    fixture.detectChanges();
    const floatingEl = fixture.nativeElement.querySelector(
      '[data-floating-context-menu]',
    ) as HTMLElement;
    floatingEl.dispatchEvent(new FocusEvent('focusout', { relatedTarget: searchInput, bubbles: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.contextMenuPos()).toBeNull();

    // Clicking toolbar menu lets click bubble to document while keeping toolbar menu open, and closes on focusout
    const selection = TestBed.inject(LedgerSelectionService);
    selection.setRowChecked(entry, true);
    fixture.detectChanges();
    let docClicked = false;
    const docClickListener = () => {
      docClicked = true;
    };
    document.addEventListener('click', docClickListener);
    try {
      const toolbarBtn = fixture.nativeElement.querySelector(
        '[data-toolbar-actions]',
      ) as HTMLButtonElement;
      toolbarBtn.click();
      fixture.detectChanges();
      expect(docClicked).toBe(true);
      expect(fixture.componentInstance.toolbarMenuOpen()).toBe(true);

      const toolbarRoot = fixture.nativeElement.querySelector(
        '[data-toolbar-menu-root]',
      ) as HTMLElement;
      toolbarRoot.dispatchEvent(
        new FocusEvent('focusout', { relatedTarget: searchInput, bubbles: true }),
      );
      fixture.detectChanges();
      expect(fixture.componentInstance.toolbarMenuOpen()).toBe(false);
    } finally {
      document.removeEventListener('click', docClickListener);
    }
  });

  it('scopes right-click context menu to tbody without text selection and anchors keyboard contextmenu to target rect', () => {
    const { fixture, entries$ } = setupPage(adminUser);
    entries$.next(makeResponse([makeEntry()], { totalCount: 1 }));
    fixture.detectChanges();

    // Right-clicking thead does NOT open custom menu or preventDefault
    const theadEl = fixture.nativeElement.querySelector('thead th') as HTMLElement;
    const theadEvent = new MouseEvent('contextmenu', {
      clientX: 40,
      clientY: 20,
      bubbles: true,
      cancelable: true,
    });
    theadEl.dispatchEvent(theadEvent);
    fixture.detectChanges();
    expect(theadEvent.defaultPrevented).toBe(false);
    expect(fixture.componentInstance.contextMenuPos()).toBeNull();

    // Right-clicking tbody while text is selected preserves native menu
    const rowEl = fixture.nativeElement.querySelector('tbody tr') as HTMLElement;
    const getSelectionSpy = vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => 'Ноутбук',
    } as Selection);
    const selectedEvent = new MouseEvent('contextmenu', {
      clientX: 100,
      clientY: 140,
      bubbles: true,
      cancelable: true,
    });
    rowEl.dispatchEvent(selectedEvent);
    fixture.detectChanges();
    expect(selectedEvent.defaultPrevented).toBe(false);
    expect(fixture.componentInstance.contextMenuPos()).toBeNull();
    getSelectionSpy.mockRestore();

    // Keyboard contextmenu (clientX: 0, clientY: 0) anchors to target getBoundingClientRect
    vi.spyOn(rowEl, 'getBoundingClientRect').mockReturnValue({
      left: 50,
      top: 100,
      right: 350,
      bottom: 140,
      width: 300,
      height: 40,
      x: 50,
      y: 100,
      toJSON: () => ({}),
    });
    const kbEvent = new MouseEvent('contextmenu', {
      clientX: 0,
      clientY: 0,
      bubbles: true,
      cancelable: true,
    });
    rowEl.dispatchEvent(kbEvent);
    fixture.detectChanges();
    expect(kbEvent.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.contextMenuPos()).toEqual({ x: 74, y: 140 });
  });

  it('implements roving tabindex and keyboard cycling on status radiogroup and accessible ARIA attributes', () => {
    const { fixture, entries$, queryParams$, navSpy } = setupPage(adminUser);
    entries$.next(makeResponse([makeEntry()], { totalCount: 1 }));
    fixture.componentInstance.sidebarOpen.set(true);
    fixture.detectChanges();

    // aria-controls on sidebar toggle button and aria-label on rowNumber sort button
    const toggleBtn = fixture.nativeElement.querySelector(
      '[data-toggle-filters]',
    ) as HTMLButtonElement;
    expect(toggleBtn.getAttribute('aria-controls')).toBe('catalog-filter-sidebar');
    expect(fixture.nativeElement.querySelector('#catalog-filter-sidebar')).not.toBeNull();

    const rowSortBtn = fixture.nativeElement.querySelector(
      'button[data-sort="rowNumber"]',
    ) as HTMLButtonElement;
    expect(rowSortBtn.getAttribute('aria-label')).toBe('Сортувати за номером рядка');

    // Roving tabindex: active radio = 0, others = -1
    const allRadio = fixture.nativeElement.querySelector(
      '[data-status-option="all"]',
    ) as HTMLButtonElement;
    const unregRadio = fixture.nativeElement.querySelector(
      '[data-status-option="unregistered"]',
    ) as HTMLButtonElement;
    const regRadio = fixture.nativeElement.querySelector(
      '[data-status-option="registered"]',
    ) as HTMLButtonElement;
    expect(allRadio.tabIndex).toBe(0);
    expect(unregRadio.tabIndex).toBe(-1);
    expect(regRadio.tabIndex).toBe(-1);

    // ArrowDown cycles from all -> unregistered and moves focus
    navSpy.mockClear();
    allRadio.focus();
    allRadio.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ status: 'unregistered' }),
    });
    expect(document.activeElement).toBe(unregRadio);

    // ArrowUp from all wraps to registered
    navSpy.mockClear();
    allRadio.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ status: 'registered' }),
    });
    expect(document.activeElement).toBe(regRadio);

    // Syncing status to registered updates roving tabindex
    queryParams$.next({ status: 'registered' });
    fixture.detectChanges();
    expect(allRadio.tabIndex).toBe(-1);
    expect(regRadio.tabIndex).toBe(0);

    // Closing sidebar clears aria-controls
    fixture.componentInstance.sidebarOpen.set(false);
    fixture.detectChanges();
    expect(toggleBtn.getAttribute('aria-controls')).toBeNull();
  });

  it('renders print status radiogroup with counts, roving tabindex, keyboard cycling, and refreshes facets on print confirmation', () => {
    const { fixture, entries$, queryParams$, apiMock, navSpy } = setupPage(adminUser);
    entries$.next(
      makeResponse([makeEntry()], {
        totalCount: 1,
        printStatusCounts: { all: 9, unprinted: 4, partial: 2, printed: 3 },
      }),
    );
    fixture.componentInstance.sidebarOpen.set(true);
    fixture.detectChanges();

    const printCounts = Array.from(
      fixture.nativeElement.querySelectorAll('[data-print-status-count]') as NodeListOf<HTMLElement>,
    ).map((el) => el.textContent?.trim());
    expect(printCounts).toEqual(['9', '4', '2', '3']);

    const allRadio = fixture.nativeElement.querySelector(
      '[data-print-status-option="all"]',
    ) as HTMLButtonElement;
    const unprintedRadio = fixture.nativeElement.querySelector(
      '[data-print-status-option="unprinted"]',
    ) as HTMLButtonElement;
    const printedRadio = fixture.nativeElement.querySelector(
      '[data-print-status-option="printed"]',
    ) as HTMLButtonElement;
    expect(allRadio.tabIndex).toBe(0);
    expect(unprintedRadio.tabIndex).toBe(-1);

    navSpy.mockClear();
    allRadio.focus();
    allRadio.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ printStatus: 'unprinted' }),
    });
    expect(document.activeElement).toBe(unprintedRadio);

    navSpy.mockClear();
    allRadio.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(navSpy).toHaveBeenCalledWith(['/catalog'], {
      queryParams: expect.objectContaining({ printStatus: 'printed' }),
    });
    expect(document.activeElement).toBe(printedRadio);

    queryParams$.next({ printStatus: 'printed' });
    fixture.detectChanges();
    expect(allRadio.tabIndex).toBe(-1);
    expect(printedRadio.tabIndex).toBe(0);
    expect(fixture.componentInstance.ledgerService.activeFilterCount()).toBe(1);

    // Confirming print while printStatus !== 'all' refreshes entries and both facets
    apiMock.getEntries.mockClear();
    apiMock.getMvos.mockClear();
    apiMock.getSubaccounts.mockClear();
    fixture.componentInstance.handlePrintConfirmed();
    expect(apiMock.getEntries).toHaveBeenCalledTimes(1);
    expect(apiMock.getMvos).toHaveBeenCalledWith({
      search: '',
      status: 'all',
      printStatus: 'printed',
      subaccount: [],
    });
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: [],
      search: '',
      status: 'all',
      printStatus: 'printed',
    });
  });

  it('auto-collapses filter sidebar when resizing below 1024px and dismisses mobile overlay sidebar on Escape', () => {
    const originalWidth = window.innerWidth;
    const setViewportWidth = (width: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: width,
      });
    };

    try {
      setViewportWidth(1280);
      const { fixture, entries$ } = setupPage(adminUser);
      entries$.next(makeResponse([makeEntry()], { totalCount: 1 }));
      fixture.detectChanges();

      expect(fixture.componentInstance.sidebarOpen()).toBe(true);

      // Resizing from >= 1024px down to 390px auto-collapses the sidebar
      setViewportWidth(390);
      window.dispatchEvent(new Event('resize'));
      fixture.detectChanges();
      expect(fixture.componentInstance.sidebarOpen()).toBe(false);

      // Opening sidebar at < 1024px renders overlay classes and Escape dismisses it + restores focus
      const toggleBtn = fixture.nativeElement.querySelector(
        '[data-toggle-filters]',
      ) as HTMLButtonElement;
      toggleBtn.click();
      fixture.detectChanges();
      expect(fixture.componentInstance.sidebarOpen()).toBe(true);

      const sidebarAside = fixture.nativeElement.querySelector(
        '#catalog-filter-sidebar',
      ) as HTMLElement;
      expect(sidebarAside.className).toContain('absolute');
      expect(sidebarAside.className).toContain('lg:static');

      const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
      const stopSpy = vi.spyOn(escEvent, 'stopImmediatePropagation');
      document.dispatchEvent(escEvent);
      fixture.detectChanges();

      expect(stopSpy).toHaveBeenCalledTimes(1);
      expect(fixture.componentInstance.sidebarOpen()).toBe(false);
      expect(document.activeElement).toBe(toggleBtn);
    } finally {
      setViewportWidth(originalWidth);
    }
  });

  it('shows registration completion toast only when closing authenticated after full completion', () => {
    const { fixture, apiMock, entries$, userSignal, toast } = setupPage(adminUser);
    entries$.next(makeResponse([makeEntry()]));
    fixture.detectChanges();

    const showSuccessSpy = vi.spyOn(toast, 'showSuccess');

    // 1. Opening and closing without registering -> no toast
    fixture.componentInstance.openRegistrationDialog();
    fixture.componentInstance.closeRegistrationDialog();
    expect(showSuccessSpy).not.toHaveBeenCalled();

    // 2. Partial batch failure (completed: false) -> updates selection/entries but does NOT show toast
    apiMock.getEntries.mockClear();
    fixture.componentInstance.openRegistrationDialog();
    fixture.componentInstance.handleRegistrationSuccess({
      requests: [
        {
          ledgerEntryId: 'entry-1',
          codeGroupId: 'code-1',
          requestId: 'req-partial',
          count: 1,
        },
      ],
      results: [
        [
          {
            id: 'asset-partial-1',
            payload: 'UA1:partial1',
            allocatedAt: '2026-12-19T12:00:00Z',
            registeredForMvo: 'Косінов С.В.',
            printConfirmedAt: null,
          },
        ],
      ],
      completed: false,
    });
    expect(fixture.componentInstance.selectionService.selectedAssetIds().has('asset-partial-1')).toBe(
      true,
    );
    expect(apiMock.getEntries).toHaveBeenCalledTimes(1);
    fixture.componentInstance.closeRegistrationDialog();
    expect(showSuccessSpy).not.toHaveBeenCalled();

    // 3. Completed registration (completed: true) -> shows toast once; re-opening + closing does NOT replay
    fixture.componentInstance.openRegistrationDialog();
    fixture.componentInstance.handleRegistrationSuccess({
      requests: [],
      results: [],
      completed: true,
    });
    fixture.componentInstance.closeRegistrationDialog();
    expect(showSuccessSpy).toHaveBeenCalledTimes(1);
    expect(showSuccessSpy).toHaveBeenCalledWith({ title: 'Реєстрацію завершено' });

    fixture.componentInstance.openRegistrationDialog();
    fixture.componentInstance.closeRegistrationDialog();
    expect(showSuccessSpy).toHaveBeenCalledTimes(1);

    // 4. Completed registration followed by session loss before closing -> no toast
    showSuccessSpy.mockClear();
    fixture.componentInstance.openRegistrationDialog();
    fixture.componentInstance.handleRegistrationSuccess({
      requests: [],
      results: [],
      completed: true,
    });
    userSignal.set(null);
    fixture.componentInstance.closeRegistrationDialog();
    expect(showSuccessSpy).not.toHaveBeenCalled();
  });

  it('hides pagination during initial skeleton and empty refresh, and dims it while refreshing non-empty or out-of-range states', () => {
    const { fixture, entries$ } = setupPage(adminUser);

    // Initial skeleton load (hasLoadedOnce() === false) -> pagination absent
    expect(fixture.componentInstance.ledgerService.hasLoadedOnce()).toBe(false);
    expect(fixture.nativeElement.querySelector('app-table-pagination')).toBeNull();

    // Completely empty catalog -> pagination absent even during refresh
    entries$.next(
      makeResponse([], { statusCounts: { all: 0, unregistered: 0, partial: 0, registered: 0 } }),
    );
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-table-pagination')).toBeNull();

    fixture.componentInstance.refreshCatalog();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-table-pagination')).toBeNull();

    // Non-empty catalog -> pagination stays mounted and dims while refreshing
    entries$.next(makeResponse([makeEntry()], { totalCount: 1 }));
    fixture.detectChanges();
    let paginationNav = fixture.nativeElement.querySelector(
      'app-table-pagination nav',
    ) as HTMLElement | null;
    expect(paginationNav).not.toBeNull();
    expect(paginationNav!.classList.contains('opacity-40')).toBe(false);

    fixture.componentInstance.refreshCatalog();
    fixture.detectChanges();
    paginationNav = fixture.nativeElement.querySelector(
      'app-table-pagination nav',
    ) as HTMLElement | null;
    expect(paginationNav).not.toBeNull();
    expect(paginationNav!.classList.contains('opacity-40')).toBe(true);

    // Out-of-range page (items: [], totalCount > 0) -> pagination stays mounted and dims while refreshing
    entries$.next(
      makeResponse([], {
        page: 5,
        totalCount: 10,
        statusCounts: { all: 10, unregistered: 10, partial: 0, registered: 0 },
      }),
    );
    fixture.detectChanges();
    paginationNav = fixture.nativeElement.querySelector(
      'app-table-pagination nav',
    ) as HTMLElement | null;
    expect(paginationNav).not.toBeNull();
    expect(paginationNav!.classList.contains('opacity-40')).toBe(false);

    fixture.componentInstance.refreshCatalog();
    fixture.detectChanges();
    paginationNav = fixture.nativeElement.querySelector(
      'app-table-pagination nav',
    ) as HTMLElement | null;
    expect(paginationNav).not.toBeNull();
    expect(paginationNav!.classList.contains('opacity-40')).toBe(true);
  });

  it('retains zero-count selected MVO and subaccount options and refreshes status-filtered facets after registration', () => {
    const { fixture, queryParams$, apiMock } = setupPage();

    queryParams$.next({ status: 'registered', mvo: ['Іванчук М.І.'], subaccount: ['1113'] });
    fixture.detectChanges();

    expect(apiMock.getMvos).toHaveBeenCalledWith({
      search: '',
      status: 'registered',
      printStatus: 'all',
      subaccount: ['1113'],
    });
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: ['Іванчук М.І.'],
      search: '',
      status: 'registered',
      printStatus: 'all',
    });

    // API returns only Косінов (3) and 1014 (2), so selected Іванчук and 1113 stay visible with count 0
    expect(fixture.componentInstance.mvoOptions()).toEqual([
      { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 0 },
      { value: 'Косінов С.В.', label: 'Косінов С.В.', count: 3 },
    ]);
    expect(fixture.componentInstance.subaccountOptions()).toEqual([
      { value: '1014', label: '1014', count: 2 },
      { value: '1113', label: '1113', count: 0 },
    ]);

    apiMock.getMvos.mockClear();
    apiMock.getSubaccounts.mockClear();
    fixture.componentInstance.handleRegistrationSuccess({
      requests: [{ requestId: 'req-1', ledgerEntryId: 'entry-1', codeGroupId: 'code-1', count: 1 }],
      results: [[]],
    });
    expect(apiMock.getMvos).toHaveBeenCalledWith({
      search: '',
      status: 'registered',
      printStatus: 'all',
      subaccount: ['1113'],
    });
    expect(apiMock.getSubaccounts).toHaveBeenCalledWith({
      mvo: ['Іванчук М.І.'],
      search: '',
      status: 'registered',
      printStatus: 'all',
    });
  });

  it('auto-selects clicked row only when nothing is selected, preserves any existing selection, and respects text selection', () => {
    const { fixture, entries$ } = setupPage(adminUser);
    const first = makeEntry({
      id: 'entry-1',
      sourceRowNumber: 1,
      name: 'Принтер HP',
      codes: [
        {
          id: 'code-1',
          code: '10140001',
          groupRegisteredAssetCount: 0,
          mvoRegisteredAssetCount: 0,
          unassignedAssetCount: 0,
          sourceRowCount: 1,
        },
      ],
    });
    const second = makeEntry({
      id: 'entry-2',
      sourceRowNumber: 2,
      name: 'Монітор Dell',
      codes: [
        {
          id: 'code-2',
          code: '10140002',
          groupRegisteredAssetCount: 0,
          mvoRegisteredAssetCount: 0,
          unassignedAssetCount: 0,
          sourceRowCount: 1,
        },
      ],
    });
    entries$.next(makeResponse([first, second], { totalCount: 2 }));
    fixture.detectChanges();

    const selection = TestBed.inject(LedgerSelectionService);
    const row1 = fixture.nativeElement.querySelector('[data-ledger-row="entry-1"]') as HTMLElement;
    const row2 = fixture.nativeElement.querySelector('[data-ledger-row="entry-2"]') as HTMLElement;

    // 1. Right-click unselected row1 while text is selected -> does NOT select or open menu
    const selSpy = vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => 'Принтер',
    } as Selection);
    row1.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 80, clientY: 100, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(selection.hasSelection()).toBe(false);
    expect(fixture.componentInstance.contextMenuPos()).toBeNull();
    selSpy.mockRestore();

    // 2. Right-click row1 when nothing is selected -> auto-selects row1 and shows actions
    row1.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 80, clientY: 100, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(selection.isRowChecked(first)).toBe(true);
    expect(selection.isRowChecked(second)).toBe(false);
    expect(selection.selectedCodeCount()).toBe(1);
    const menuText1 = fixture.nativeElement.querySelector(
      '[data-floating-context-menu]',
    )?.textContent;
    expect(menuText1).toContain('Коди (1)');
    expect(menuText1).toContain('Зареєструвати активи');

    // 3. Right-click unselected row2 while row1 is already selected -> preserves row1 without selecting row2
    row2.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 90, clientY: 160, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(selection.isRowChecked(first)).toBe(true);
    expect(selection.isRowChecked(second)).toBe(false);
    expect(selection.selectedCodeCount()).toBe(1);
    expect(fixture.componentInstance.contextMenuPos()).toEqual({ x: 90, y: 160 });

    // 4. Multi-select both rows, then right-click row1 -> preserves both
    selection.setRowChecked(second, true);
    fixture.detectChanges();
    expect(selection.selectedCodeCount()).toBe(2);

    row1.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 80, clientY: 100, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(selection.isRowChecked(first)).toBe(true);
    expect(selection.isRowChecked(second)).toBe(true);
    expect(selection.selectedCodeCount()).toBe(2);
    expect(
      fixture.nativeElement.querySelector('[data-floating-context-menu]')?.textContent,
    ).toContain('Коди (2)');
  });

  it('auto-selects individual code or QR asset on right-click only when nothing is selected', () => {
    const { fixture, entries$, apiMock } = setupPage(adminUser);
    const entry = makeEntry({
      id: 'entry-1',
      sourceRowNumber: 5,
      codes: [
        {
          id: 'code-1',
          code: '10140010',
          groupRegisteredAssetCount: 2,
          mvoRegisteredAssetCount: 2,
          unassignedAssetCount: 0,
          sourceRowCount: 1,
        },
        {
          id: 'code-2',
          code: '10140011',
          groupRegisteredAssetCount: 0,
          mvoRegisteredAssetCount: 0,
          unassignedAssetCount: 0,
          sourceRowCount: 1,
        },
      ],
    });
    apiMock.getEntryDetail.mockReturnValue(
      of({
        ...entry,
        sourceTitle: entry.name,
        codes: [
          {
            ...entry.codes[0],
            assets: [
              {
                id: 'asset-1',
                payload: 'UA1:AAA',
                allocatedAt: '2026-12-28T10:00:00Z',
                registeredForMvo: 'Косінов С.В.',
                printConfirmedAt: null,
              },
              {
                id: 'asset-2',
                payload: 'UA1:BBB',
                allocatedAt: '2026-12-28T10:01:00Z',
                registeredForMvo: 'Косінов С.В.',
                printConfirmedAt: null,
              },
            ],
          },
          { ...entry.codes[1], assets: [] },
        ],
      }),
    );

    entries$.next(makeResponse([entry], { totalCount: 1 }));
    fixture.detectChanges();

    // Expand row (auto-expands code-1 and loads its 2 assets)
    fixture.componentInstance.expansionService.toggleRow(entry);
    fixture.detectChanges();

    const selection = TestBed.inject(LedgerSelectionService);
    const code2El = fixture.nativeElement.querySelector('[data-code-row="code-2"]') as HTMLElement;
    const asset1El = fixture.nativeElement.querySelector('[data-asset-row="asset-1"]') as HTMLElement;
    const asset2El = fixture.nativeElement.querySelector('[data-asset-row="asset-2"]') as HTMLElement;

    // Right-click code-2 when nothing is selected -> selects code-2
    code2El.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 110, clientY: 200, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(selection.isCodeIdChecked('entry-1', 'code-2')).toBe(true);
    expect(selection.isCodeIdChecked('entry-1', 'code-1')).toBe(false);
    expect(selection.selectedAssetCount()).toBe(0);

    // Right-click asset-2 while code-2 is already selected -> keeps code-2, does NOT select asset-2
    asset2El.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 130, clientY: 240, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(selection.isCodeIdChecked('entry-1', 'code-2')).toBe(true);
    expect(selection.isAssetChecked('asset-2')).toBe(false);
    expect(selection.selectedAssetCount()).toBe(0);

    // Clear selection, then right-click asset-2 -> auto-selects asset-2 only
    selection.clearSelection();
    asset2El.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 130, clientY: 240, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(selection.isCodeIdChecked('entry-1', 'code-2')).toBe(false);
    expect(selection.isAssetChecked('asset-2')).toBe(true);
    expect(selection.isAssetChecked('asset-1')).toBe(false);
    expect(selection.selectedAssetCount()).toBe(1);
    const menuText = fixture.nativeElement.querySelector(
      '[data-floating-context-menu]',
    )?.textContent;
    expect(menuText).toContain('QR-об’єкти (1)');
    expect(menuText).toContain('Друк етикеток');

    // Right-click asset-1 while asset-2 is selected -> keeps asset-2 untouched
    asset1El.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 130, clientY: 220, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(selection.isAssetChecked('asset-2')).toBe(true);
    expect(selection.isAssetChecked('asset-1')).toBe(false);
    expect(selection.selectedAssetCount()).toBe(1);
  });

  it('shows QR asset loading indicator in context menu for unexpanded registered rows and ignores stale detail responses after clearing selection', () => {
    const { fixture, entries$, apiMock } = setupPage(adminUser);
    const rowA = makeEntry({
      id: 'entry-a',
      sourceRowNumber: 1,
      codes: [
        {
          id: 'code-a',
          code: '10140091',
          groupRegisteredAssetCount: 1,
          mvoRegisteredAssetCount: 1,
          unassignedAssetCount: 0,
          sourceRowCount: 1,
        },
      ],
    });
    const rowB = makeEntry({
      id: 'entry-b',
      sourceRowNumber: 2,
      codes: [
        {
          id: 'code-b',
          code: '10140092',
          groupRegisteredAssetCount: 0,
          mvoRegisteredAssetCount: 0,
          unassignedAssetCount: 0,
          sourceRowCount: 1,
        },
      ],
    });

    const detailA$ = new Subject<LedgerEntryDetailDto>();
    apiMock.getEntryDetail.mockReturnValue(detailA$.asObservable());

    entries$.next(makeResponse([rowA, rowB], { totalCount: 2 }));
    fixture.detectChanges();

    const selection = TestBed.inject(LedgerSelectionService);
    const rowAEl = fixture.nativeElement.querySelector('[data-ledger-row="entry-a"]') as HTMLElement;
    const rowBEl = fixture.nativeElement.querySelector('[data-ledger-row="entry-b"]') as HTMLElement;

    // Right-click unexpanded registered rowA -> shows loading indicator while detailA$ is pending
    rowAEl.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 100, clientY: 120, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-context-menu-loading-assets]'),
    ).not.toBeNull();

    // Clear selection and right-click rowB BEFORE detailA$ resolves -> selects rowB
    selection.clearSelection();
    rowBEl.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 100, clientY: 160, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-context-menu-loading-assets]')).toBeNull();
    expect(selection.isRowChecked(rowB)).toBe(true);
    expect(selection.isRowChecked(rowA)).toBe(false);

    // Late detailA$ resolution must NOT leak asset-a1 into current selection
    detailA$.next({
      ...rowA,
      sourceTitle: rowA.name,
      codes: [
        {
          ...rowA.codes[0],
          assets: [
            {
              id: 'asset-a1',
              payload: 'UA1:STALE',
              allocatedAt: '2026-12-28T10:00:00Z',
              registeredForMvo: 'Косінов С.В.',
              printConfirmedAt: null,
            },
          ],
        },
      ],
    });
    detailA$.complete();
    fixture.detectChanges();

    expect(selection.selectedAssetIds().has('asset-a1')).toBe(false);
    expect(selection.selectedAssetCount()).toBe(0);
    expect(selection.isRowChecked(rowB)).toBe(true);
  });

  it('auto-closes floating context menu when the last selected row checkbox is unchecked', () => {
    const { fixture, entries$ } = setupPage(adminUser);
    const first = makeEntry({ id: 'entry-1', sourceRowNumber: 1 });
    const second = makeEntry({ id: 'entry-2', sourceRowNumber: 2 });
    entries$.next(makeResponse([first, second], { totalCount: 2 }));
    fixture.detectChanges();

    const selection = TestBed.inject(LedgerSelectionService);
    selection.setRowChecked(first, true);
    selection.setRowChecked(second, true);
    fixture.detectChanges();

    const row1 = fixture.nativeElement.querySelector('[data-ledger-row="entry-1"]') as HTMLElement;
    row1.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 120, clientY: 160, bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(fixture.componentInstance.contextMenuPos()).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-floating-context-menu]')).not.toBeNull();

    // Unchecking one of two rows keeps menu open
    selection.setRowChecked(first, false);
    fixture.detectChanges();
    expect(fixture.componentInstance.contextMenuPos()).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-floating-context-menu]')).not.toBeNull();

    // Unchecking the last selected row closes floating context menu immediately
    selection.setRowChecked(second, false);
    fixture.detectChanges();
    expect(fixture.componentInstance.contextMenuPos()).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-floating-context-menu]')).toBeNull();
  });
});
