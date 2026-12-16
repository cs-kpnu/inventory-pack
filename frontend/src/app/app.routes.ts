import { Routes } from '@angular/router';
import { authGuard } from './guards/auth.guard';

export function resolveRootRedirect(): string {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 767px)').matches
  ) {
    return 'inventory';
  }
  return 'catalog';
}

export const routes: Routes = [
  { path: '', redirectTo: resolveRootRedirect, pathMatch: 'full' },
  {
    path: 'login',
    loadComponent: () => import('./pages/login-page/login-page').then((m) => m.LoginPage),
  },
  {
    path: 'catalog',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/catalog-page/catalog-page').then((m) => m.CatalogPage),
  },
  {
    path: 'rejected',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./pages/rejected-rows-page/rejected-rows-page').then((m) => m.RejectedRowsPage),
  },
  {
    path: 'inventory',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./pages/inventory-list-page/inventory-list-page').then((m) => m.InventoryListPage),
  },
  {
    path: 'inventory/:id',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./pages/inventory-scan-page/inventory-scan-page').then((m) => m.InventoryScanPage),
  },
  { path: '**', redirectTo: resolveRootRedirect },
];
