import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideHttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { routes } from './app.routes';
import { App } from './app';
import { CatalogPage } from './pages/catalog-page/catalog-page';
import { RejectedRowsPage } from './pages/rejected-rows-page/rejected-rows-page';
import { InventoryListPage } from './pages/inventory-list-page/inventory-list-page';
import { InventoryScanPage } from './pages/inventory-scan-page/inventory-scan-page';
import { LoginPage } from './pages/login-page/login-page';
import { LedgerApiService } from './services/ledger-api.service';
import { LedgerEntryService } from './services/ledger-entry.service';
import { RejectedRowsApiService } from './services/rejected-rows-api.service';
import { AuthService } from './services/auth.service';
import { MobileChromeService } from './services/mobile-chrome.service';
import { InventoryApiService } from './services/inventory-api.service';
import { AuthUserDto } from './models/auth.model';
import {
  makeItemTagsResponse,
  makeReconciliationResponse,
  makeScanFeedResponse,
} from './testing/inventory-workspace.fixtures';

describe('App Routes', () => {
  let harness: RouterTestingHarness;
  let getEntriesSpy: ReturnType<typeof vi.fn>;
  let authUserSignal: ReturnType<typeof signal<AuthUserDto | null>>;
  let loggingOutSignal: ReturnType<typeof signal<boolean>>;
  let logoutSpy: ReturnType<typeof vi.fn>;

  const adminUser: AuthUserDto = {
    id: '11111111-1111-1111-1111-111111111111',
    email: 'admin@kpnu.edu.ua',
    displayName: 'Адмін Тест',
    role: 'Admin',
  };

  const operatorUser: AuthUserDto = {
    id: '22222222-2222-2222-2222-222222222222',
    email: 'operator@kpnu.edu.ua',
    displayName: 'Оператор Тест',
    role: 'Operator',
  };

  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    vi.restoreAllMocks();
  });

  function mockMobileMatchMedia(isMobile: boolean): void {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: isMobile && query.includes('max-width: 767px'),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }

  beforeEach(async () => {
    authUserSignal = signal<AuthUserDto | null>(adminUser);
    loggingOutSignal = signal(false);
    logoutSpy = vi.fn();

    getEntriesSpy = vi.fn().mockImplementation((params: { page?: number; pageSize?: number }) =>
      of({
        items: [],
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 25,
        totalCount: 0,
        hasRejectedRows: false,
        statusCounts: { all: 0, unregistered: 0, partial: 0, registered: 0 },
      }),
    );

    const authServiceMock = {
      currentUser: authUserSignal.asReadonly(),
      loaded: signal(true).asReadonly(),
      loggingOut: loggingOutSignal.asReadonly(),
      isAuthenticated: computed(() => authUserSignal() !== null),
      isAdmin: computed(() => authUserSignal()?.role === 'Admin'),
      displayName: computed(() => authUserSignal()?.displayName ?? authUserSignal()?.email ?? ''),
      roleLabel: computed(() =>
        authUserSignal()?.role === 'Admin'
          ? 'Адміністратор'
          : authUserSignal()?.role === 'Operator'
            ? 'Оператор'
            : '',
      ),
      ensureLoaded: vi.fn().mockImplementation(() => Promise.resolve(authUserSignal())),
      loadSession: vi.fn().mockImplementation(() => Promise.resolve(authUserSignal())),
      getConfig: vi.fn().mockReturnValue(of({ googleClientId: null, devBypassActive: true })),
      loginWithGoogle: vi.fn(),
      logout: logoutSpy,
      clearSession: vi.fn().mockImplementation(() => authUserSignal.set(null)),
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(),
        {
          provide: AuthService,
          useValue: authServiceMock,
        },
        {
          provide: LedgerApiService,
          useValue: {
            getEntries: getEntriesSpy,
            getEntryDetail: vi.fn(),
            getMvos: vi.fn().mockReturnValue(of([])),
            getSubaccounts: vi.fn().mockReturnValue(of([])),
          },
        },
        {
          provide: RejectedRowsApiService,
          useValue: {
            getRejectedRows: vi.fn().mockReturnValue(
              of({
                items: [],
                page: 1,
                pageSize: 25,
                totalCount: 0,
                totalRejectedCount: 0,
                totalReasonCounts: {},
                matchingWithoutReasonCount: 0,
                reasonCounts: {},
              }),
            ),
            getMvos: vi.fn().mockReturnValue(of([])),
            getSubaccounts: vi.fn().mockReturnValue(of([])),
          },
        },
        {
          provide: InventoryApiService,
          useValue: {
            getSessions: vi.fn().mockReturnValue(of([])),
            getSessionItems: vi.fn().mockReturnValue(of(makeReconciliationResponse({ items: [] }))),
            getSessionScans: vi.fn().mockReturnValue(of(makeScanFeedResponse({ items: [] }))),
            getItemTags: vi.fn().mockReturnValue(of(makeItemTagsResponse())),
            getSession: vi.fn().mockReturnValue(
              of({
                id: 'session-42',
                title: 'Тестова сесія',
                scopeMvo: null,
                scopeSubaccount: null,
                status: 'Open',
                createdByName: 'Адмін Тест',
                startedAt: '2026-12-16T10:00:00Z',
                completedAt: null,
                expectedLedgerRows: 0,
                registeredInScopeAssets: 0,
                matchedScans: 0,
                outOfScopeScans: 0,
                scans: [],
              }),
            ),
          },
        },
      ],
    });

    harness = await RouterTestingHarness.create();
  });

  it('redirects root path to /catalog on desktop and /inventory on mobile viewports', async () => {
    mockMobileMatchMedia(false);
    const desktopComponent = await harness.navigateByUrl('/', CatalogPage);
    const router = TestBed.inject(Router);

    expect(desktopComponent).toBeInstanceOf(CatalogPage);
    expect(router.url).toBe('/catalog');
    expect(getEntriesSpy).toHaveBeenCalledTimes(1);

    mockMobileMatchMedia(true);
    const mobileComponent = await harness.navigateByUrl('/', InventoryListPage);
    expect(mobileComponent).toBeInstanceOf(InventoryListPage);
    expect(router.url).toBe('/inventory');
  });

  it('redirects unauthenticated users from protected routes to /login with returnUrl', async () => {
    authUserSignal.set(null);

    const component = await harness.navigateByUrl('/inventory/session-42', LoginPage);
    const router = TestBed.inject(Router);

    expect(component).toBeInstanceOf(LoginPage);
    expect(router.url).toBe('/login?returnUrl=%2Finventory%2Fsession-42');
    expect(getEntriesSpy).not.toHaveBeenCalled();
  });

  it('syncs catalog query params and keeps setSearch on /catalog', async () => {
    await harness.navigateByUrl('/catalog?search=%D1%81%D1%82%D1%96%D0%BB&status=registered&page=2', CatalogPage);

    const ledgerService = TestBed.inject(LedgerEntryService);
    const router = TestBed.inject(Router);

    expect(ledgerService.search()).toBe('стіл');
    expect(ledgerService.status()).toBe('registered');
    expect(ledgerService.page()).toBe(2);
    expect(getEntriesSpy).toHaveBeenCalledWith({
      page: 2,
      pageSize: 25,
      search: 'стіл',
      status: 'registered',
      printStatus: 'all',
      mvo: [],
      subaccount: [],
      sortBy: 'rowNumber',
      sortDir: 'asc',
    });

    ledgerService.setPrintStatus('unprinted');
    await harness.fixture.whenStable();
    expect(ledgerService.printStatus()).toBe('unprinted');
    expect(ledgerService.page()).toBe(1);
    expect(router.url).toContain('printStatus=unprinted');

    ledgerService.setPrintStatus('all');
    await harness.fixture.whenStable();

    ledgerService.setMvos(['Іванчук М.І.']);
    await harness.fixture.whenStable();

    expect(ledgerService.selectedMvos()).toEqual(['Іванчук М.І.']);
    expect(ledgerService.page()).toBe(1);
    expect(router.url).toContain('mvo=');

    ledgerService.setMvos([]);
    await harness.fixture.whenStable();

    ledgerService.setSearch('шафа');
    await harness.fixture.whenStable();

    expect(router.url).toBe('/catalog?search=%D1%88%D0%B0%D1%84%D0%B0&status=registered');
    expect(ledgerService.search()).toBe('шафа');
    expect(ledgerService.page()).toBe(1);
  });

  it('loads lazy routes for /rejected, /inventory, /inventory/:id, and /login without leaking catalog queries', async () => {
    const rejected = await harness.navigateByUrl('/rejected?search=test', RejectedRowsPage);
    expect(rejected).toBeInstanceOf(RejectedRowsPage);
    expect(getEntriesSpy).not.toHaveBeenCalled();

    const inventoryList = await harness.navigateByUrl('/inventory', InventoryListPage);
    expect(inventoryList).toBeInstanceOf(InventoryListPage);

    const inventoryScan = await harness.navigateByUrl('/inventory/session-123', InventoryScanPage);
    expect(inventoryScan).toBeInstanceOf(InventoryScanPage);

    const login = await harness.navigateByUrl('/login', LoginPage);
    expect(login).toBeInstanceOf(LoginPage);
  });

  it('redirects unknown paths to /catalog on desktop and /inventory on mobile', async () => {
    mockMobileMatchMedia(false);
    const desktopComponent = await harness.navigateByUrl('/unknown/path', CatalogPage);
    const router = TestBed.inject(Router);

    expect(desktopComponent).toBeInstanceOf(CatalogPage);
    expect(router.url).toBe('/catalog');

    mockMobileMatchMedia(true);
    const mobileComponent = await harness.navigateByUrl('/unknown/mobile-path', InventoryListPage);
    expect(mobileComponent).toBeInstanceOf(InventoryListPage);
    expect(router.url).toBe('/inventory');
  });

  it('hides the global top header on /login, shows Excel upload only for Admin, and hides it for Operator', async () => {
    const appFixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/login');
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('header')).toBeNull();

    await router.navigateByUrl('/catalog');
    appFixture.detectChanges();
    const header = appFixture.nativeElement.querySelector('header') as HTMLElement;
    expect(header).not.toBeNull();
    expect(header.textContent).toContain('Завантажити Excel');
    expect(header.textContent).toContain('Адмін Тест');

    const userMenuButtons = header.querySelectorAll('[data-user-menu] button');
    expect(userMenuButtons.length).toBe(1);
    const userMenuButton = userMenuButtons[0] as HTMLButtonElement;
    expect(userMenuButton.querySelector('svg')?.getAttribute('class')).toContain('md:hidden');
    userMenuButton.click();
    appFixture.detectChanges();
    const dropdown = header.querySelector('[role="menu"]') as HTMLElement;
    expect(dropdown.textContent).not.toContain('Адмін Тест');
    expect(dropdown.textContent).toContain(adminUser.email);
    expect(dropdown.textContent).toContain('Адміністратор');
    expect(dropdown.textContent).toContain('Вийти з акаунта');

    const openLogoutModal = (): void => {
      userMenuButton.click();
      appFixture.detectChanges();
      (header.querySelector('button[role="menuitem"]') as HTMLButtonElement).click();
      appFixture.detectChanges();
    };

    // Clicking "Вийти з акаунта" opens confirmation modal without calling logout immediately
    (header.querySelector('button[role="menuitem"]') as HTMLButtonElement).click();
    appFixture.detectChanges();
    expect(logoutSpy).not.toHaveBeenCalled();
    const dialog = appFixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('Вийти з облікового запису?');

    // Clicking inside dialog does not close it; clicking cancel does
    dialog.click();
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();

    (appFixture.nativeElement.querySelector('[data-logout-cancel]') as HTMLButtonElement).click();
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(logoutSpy).not.toHaveBeenCalled();

    // Pressing Escape, clicking close (×), and clicking backdrop each dismiss the modal
    openLogoutModal();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();

    openLogoutModal();
    (appFixture.nativeElement.querySelector('[data-logout-close]') as HTMLButtonElement).click();
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();

    openLogoutModal();
    (appFixture.nativeElement.querySelector('[data-logout-backdrop]') as HTMLElement).click();
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();

    // Confirming logout keeps modal open while loggingOut() is true and blocks dismissal
    openLogoutModal();
    (appFixture.nativeElement.querySelector('[data-logout-confirm]') as HTMLButtonElement).click();
    loggingOutSignal.set(true);
    appFixture.detectChanges();
    expect(logoutSpy).toHaveBeenCalledTimes(1);
    expect(appFixture.nativeElement.querySelector('[data-logout-confirm]')?.textContent).toContain(
      'Виходимо…',
    );
    (appFixture.nativeElement.querySelector('[data-logout-backdrop]') as HTMLElement).click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();

    // Clearing currentUser auto-closes the modal via linkedSignal
    loggingOutSignal.set(false);
    authUserSignal.set(null);
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(appFixture.nativeElement.querySelector('header')).toBeNull();

    // Operator sees role in menu and does not see Excel upload, and logout modal stays closed
    authUserSignal.set(operatorUser);
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(appFixture.componentInstance.logoutModalOpen()).toBe(false);
    const operatorHeader = appFixture.nativeElement.querySelector('header') as HTMLElement;
    expect(operatorHeader.textContent).not.toContain('Завантажити Excel');
    expect(operatorHeader.textContent).toContain('Оператор Тест');
    (operatorHeader.querySelector('[data-user-menu] button') as HTMLButtonElement).click();
    appFixture.detectChanges();
    expect(operatorHeader.textContent).toContain('Оператор');

    // Active desktop nav tab sets aria-current="page"
    const getActiveTab = () =>
      operatorHeader
        .querySelector('nav[aria-label="Основна навігація"] a[aria-current="page"]')
        ?.textContent?.trim();
    expect(getActiveTab()).toBe('Каталог');

    await router.navigateByUrl('/rejected');
    appFixture.detectChanges();
    expect(getActiveTab()).toBe('Відхилені');

    await router.navigateByUrl('/inventory');
    appFixture.detectChanges();
    expect(getActiveTab()).toBe('Інвентаризація');

    await router.navigateByUrl('/inventory/session-42');
    appFixture.detectChanges();
    expect(getActiveTab()).toBe('Інвентаризація');

    authUserSignal.set(null);
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('header')).toBeNull();
  });

  it('renders mobile bottom navigation on authenticated routes, hides mobile header on /inventory/:id, and adapts bottom nav surface', async () => {
    const appFixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    const mobileChrome = TestBed.inject(MobileChromeService);

    await router.navigateByUrl('/login');
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('nav[aria-label="Мобільна навігація"]')).toBeNull();

    await router.navigateByUrl('/inventory');
    appFixture.detectChanges();
    const el = appFixture.nativeElement as HTMLElement;
    const header = el.querySelector('header') as HTMLElement;
    const bottomNav = el.querySelector('nav[aria-label="Мобільна навігація"]') as HTMLElement;

    expect(header.className).not.toContain('hidden md:block');
    expect(bottomNav).not.toBeNull();
    expect(bottomNav.textContent).toContain('Інвентаризація');
    expect(bottomNav.textContent).toContain('Каталог');
    expect(bottomNav.className).toContain('bg-white');

    const userMenuButtons = header.querySelectorAll<HTMLButtonElement>('[data-user-menu] button');
    expect(userMenuButtons.length).toBe(1);
    userMenuButtons[0].click();
    appFixture.detectChanges();
    const rejectedLink = header.querySelector<HTMLAnchorElement>('a[role="menuitem"]');
    expect(rejectedLink?.textContent).toContain('Відхилені рядки');
    expect(rejectedLink?.className).toContain('md:hidden');
    // Dropdown does NOT duplicate displayName and logout invokes confirmation modal
    expect(header.querySelector('[role="menu"]')?.textContent).not.toContain('Адмін Тест');
    (header.querySelector('button[role="menuitem"]') as HTMLButtonElement).click();
    appFixture.detectChanges();
    expect(logoutSpy).not.toHaveBeenCalled();
    expect(el.querySelector('[role="dialog"]')?.textContent).toContain('Вийти з облікового запису?');
    (el.querySelector('[data-logout-cancel]') as HTMLButtonElement).click();
    appFixture.detectChanges();

    await router.navigateByUrl('/inventory/session-42');
    appFixture.detectChanges();
    expect(header.className).toContain('hidden');
    expect(header.className).toContain('md:block');

    mobileChrome.setDarkBottomNav(true);
    appFixture.detectChanges();
    expect(bottomNav.className).toContain('bg-[#14161A]');
  });

  it('renders Google avatar image with no-referrer, falls back to initials on error, and resets only when user or avatarUrl changes', async () => {
    const appFixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/catalog');

    const firstUrl = 'https://lh3.googleusercontent.com/a/first-avatar';
    const secondUrl = 'https://lh3.googleusercontent.com/a/second-avatar';

    authUserSignal.set({ ...adminUser, avatarUrl: firstUrl });
    appFixture.detectChanges();

    const header = appFixture.nativeElement.querySelector('header') as HTMLElement;
    const img = header.querySelector('[data-user-menu] img') as HTMLImageElement | null;
    expect(img?.getAttribute('src')).toBe(firstUrl);
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(header.querySelector('[data-avatar-initials]')).toBeNull();
    expect(header.querySelectorAll('[data-user-menu] img').length).toBe(1);

    img!.dispatchEvent(new Event('error'));
    appFixture.detectChanges();
    expect(header.querySelector('[data-user-menu] img')).toBeNull();
    expect(header.querySelector('[data-avatar-initials]')?.textContent?.trim()).toBe('АТ');

    // New user object reference with identical id and avatarUrl must keep fallback active
    authUserSignal.set({ ...adminUser, avatarUrl: firstUrl });
    appFixture.detectChanges();
    expect(header.querySelector('[data-user-menu] img')).toBeNull();

    // Changing avatarUrl synchronously resets fallback and renders the new src
    authUserSignal.set({ ...adminUser, avatarUrl: secondUrl });
    appFixture.detectChanges();
    expect(header.querySelector('[data-user-menu] img')?.getAttribute('src')).toBe(secondUrl);

    // Rejects non-https and whitespace URLs, and handles separator-only display names safely
    authUserSignal.set({ ...adminUser, displayName: '---', avatarUrl: 'http://insecure.example/a.png' });
    appFixture.detectChanges();
    expect(header.querySelector('[data-user-menu] img')).toBeNull();
    expect(header.querySelector('[data-avatar-initials]')?.textContent?.trim()).toBe('?');

    authUserSignal.set({ ...adminUser, displayName: 'admin', avatarUrl: '   ' });
    appFixture.detectChanges();
    expect(header.querySelector('[data-avatar-initials]')?.textContent?.trim()).toBe('AD');
  });

  it('wires logout dialog aria-describedby, focus management, Tab trap, and loggingOut guards', async () => {
    const appFixture = TestBed.createComponent(App);
    document.body.appendChild(appFixture.nativeElement);
    try {
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/catalog');
      appFixture.detectChanges();

      const header = appFixture.nativeElement.querySelector('header') as HTMLElement;
      const desktopMenuBtn = header.querySelector('[data-user-menu] button') as HTMLButtonElement;
      expect(desktopMenuBtn.querySelector('svg')?.getAttribute('class')).toContain('md:hidden');

      desktopMenuBtn.click();
      appFixture.detectChanges();
      (header.querySelector('button[role="menuitem"]') as HTMLButtonElement).click();
      appFixture.detectChanges();
      await appFixture.whenStable();

      const dialog = appFixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
      expect(dialog.getAttribute('aria-describedby')).toBe('logout-dialog-description');
      const description = dialog.querySelector('#logout-dialog-description') as HTMLElement;
      expect(description).not.toBeNull();
      expect(description.textContent).toContain(adminUser.email);

      const closeBtn = dialog.querySelector('[data-logout-close]') as HTMLButtonElement;
      const cancelBtn = dialog.querySelector('[data-logout-cancel]') as HTMLButtonElement;
      const confirmBtn = dialog.querySelector('[data-logout-confirm]') as HTMLButtonElement;

      // Initial focus moves to the cancel button inside the modal
      expect(document.activeElement).toBe(cancelBtn);

      // Tab from last button wraps to first; Shift+Tab from first wraps to last
      confirmBtn.focus();
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(closeBtn);

      closeBtn.focus();
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(confirmBtn);

      // Canceling closes the modal and restores focus to the desktop user menu button
      cancelBtn.click();
      appFixture.detectChanges();
      expect(appFixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(desktopMenuBtn);

      // Re-open and verify double-submit and cancel guards while loggingOut() is true
      desktopMenuBtn.click();
      appFixture.detectChanges();
      (header.querySelector('button[role="menuitem"]') as HTMLButtonElement).click();
      appFixture.detectChanges();

      const activeConfirmBtn = appFixture.nativeElement.querySelector(
        '[data-logout-confirm]',
      ) as HTMLButtonElement;
      const activeCancelBtn = appFixture.nativeElement.querySelector(
        '[data-logout-cancel]',
      ) as HTMLButtonElement;
      const activeCloseBtn = appFixture.nativeElement.querySelector(
        '[data-logout-close]',
      ) as HTMLButtonElement;

      activeConfirmBtn.click();
      loggingOutSignal.set(true);
      appFixture.detectChanges();

      expect(logoutSpy).toHaveBeenCalledTimes(1);
      expect(activeConfirmBtn.disabled).toBe(true);
      expect(activeCancelBtn.disabled).toBe(true);
      expect(activeCloseBtn.disabled).toBe(true);

      // Double-submit and cancel attempts are ignored while loggingOut() is true
      activeConfirmBtn.click();
      appFixture.componentInstance.confirmLogout();
      activeCancelBtn.click();
      activeCloseBtn.click();
      appFixture.componentInstance.cancelLogout();
      appFixture.detectChanges();

      expect(logoutSpy).toHaveBeenCalledTimes(1);
      expect(appFixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();
    } finally {
      appFixture.nativeElement.remove();
      appFixture.destroy();
    }
  });
});
