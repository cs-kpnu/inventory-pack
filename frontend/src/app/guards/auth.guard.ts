import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

export const authGuard: CanActivateFn = async (_route, state) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  const user = await authService.ensureLoaded();
  if (user) {
    return true;
  }

  const returnUrl = state.url && state.url !== '/login' ? state.url : undefined;
  return router.createUrlTree(
    ['/login'],
    returnUrl ? { queryParams: { returnUrl } } : undefined,
  );
};
