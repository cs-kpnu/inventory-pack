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

describe('App Routes', () => {
  let harness: RouterTestingHarness;
  let getEntriesSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    getEntriesSpy = vi.fn().mockImplementation((params: { page?: number; pageSize?: number }) =>
      of({
        items: [],
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 25,
        totalCount: 0,
        hasRejectedRows: false,
      }),
    );

    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(),
        {
          provide: LedgerApiService,
          useValue: {
            getEntries: getEntriesSpy,
            getEntryDetail: vi.fn(),
          },
        },
      ],
    });

    harness = await RouterTestingHarness.create();
  });

  it('redirects root path to /catalog and loads CatalogPage', async () => {
    const component = await harness.navigateByUrl('/', CatalogPage);
    const router = TestBed.inject(Router);

    expect(component).toBeInstanceOf(CatalogPage);
    expect(router.url).toBe('/catalog');
    expect(getEntriesSpy).toHaveBeenCalledTimes(1);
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
    });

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

  it('hides the global top header on /login and shows it on /catalog', async () => {
    const appFixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/login');
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('header')).toBeNull();

    await router.navigateByUrl('/catalog');
    appFixture.detectChanges();
    expect(appFixture.nativeElement.querySelector('header')).not.toBeNull();
  });
});
