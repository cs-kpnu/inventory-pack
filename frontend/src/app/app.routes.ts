import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', redirectTo: 'catalog', pathMatch: 'full' },
  {
    path: 'login',
    loadComponent: () => import('./pages/login-page/login-page').then((m) => m.LoginPage),
  },
  {
    path: 'catalog',
    loadComponent: () => import('./pages/catalog-page/catalog-page').then((m) => m.CatalogPage),
  },
  {
    path: 'rejected',
    loadComponent: () =>
      import('./pages/rejected-rows-page/rejected-rows-page').then((m) => m.RejectedRowsPage),
  },
  {
    path: 'inventory',
    loadComponent: () =>
      import('./pages/inventory-list-page/inventory-list-page').then((m) => m.InventoryListPage),
  },
  {
    path: 'inventory/:id',
    loadComponent: () =>
      import('./pages/inventory-scan-page/inventory-scan-page').then((m) => m.InventoryScanPage),
  },
  { path: '**', redirectTo: 'catalog' },
];
