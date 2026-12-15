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
import { AuthUserDto } from './models/auth.model';

describe('App Routes', () => {
  let harness: RouterTestingHarness;
  let getEntriesSpy: ReturnType<typeof vi.fn>;
  let authUserSignal: ReturnType<typeof signal<AuthUserDto | null>>;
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

  beforeEach(async () => {
    authUserSignal = signal<AuthUserDto | null>(adminUser);
    logoutSpy = vi.fn();

    getEntriesSpy = vi.fn().mockImplementation((params: { page?: number; pageSize?: number }) =>
      of({
        items: [],
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 25,
        totalCount: 0,
        hasRejectedRows: false,
      }),
    );

    const authServiceMock = {
      currentUser: authUserSignal.asReadonly(),
      loaded: signal(true).asReadonly(),
      loggingOut: signal(false).asReadonly(),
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
              }),
            ),
          },
        },
      ],
    });

    harness = await RouterTestingHarness.create();
  });

  it('redirects root path to /catalog and loads CatalogPage for authenticated user', async () => {
    const component = await harness.navigateByUrl('/', CatalogPage);
    const router = TestBed.inject(Router);

    expect(component).toBeInstanceOf(CatalogPage);
    expect(router.url).toBe('/catalog');
    expect(getEntriesSpy).toHaveBeenCalledTimes(1);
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
      mvo: '',
    });

    ledgerService.setMvo('Іванчук М.І.');
    await harness.fixture.whenStable();

    expect(ledgerService.mvo()).toBe('Іванчук М.І.');
    expect(ledgerService.page()).toBe(1);
    expect(router.url).toContain('mvo=');

    ledgerService.setMvo('');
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

  it('redirects unknown paths to /catalog', async () => {
    const component = await harness.navigateByUrl('/unknown/path', CatalogPage);
    const router = TestBed.inject(Router);

    expect(component).toBeInstanceOf(CatalogPage);
    expect(router.url).toBe('/catalog');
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

    const userMenuButton = header.querySelector('[data-user-menu] button') as HTMLButtonElement;
    userMenuButton.click();
    appFixture.detectChanges();
    expect(header.textContent).toContain('Адміністратор');
    expect(header.textContent).toContain('Вийти');

    authUserSignal.set(operatorUser);
    appFixture.detectChanges();
    expect(header.textContent).not.toContain('Завантажити Excel');
    expect(header.textContent).toContain('Оператор Тест');
    expect(header.textContent).toContain('Оператор');

    authUserSignal.set(null);
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('header')).toBeNull();
  });
});
