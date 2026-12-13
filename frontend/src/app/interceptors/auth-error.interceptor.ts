import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

export const authErrorInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  return next(req).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        !req.url.startsWith('/api/auth/')
      ) {
        authService.clearSession();

        const currentUrl = router.url;
        const currentPath = currentUrl.split('?')[0].split('#')[0];
        if (currentPath !== '/login') {
          const returnUrl = currentUrl && currentUrl !== '/' ? currentUrl : undefined;
          void router.navigate(
            ['/login'],
            returnUrl ? { queryParams: { returnUrl } } : undefined,
          );
        }
      }

      return throwError(() => error);
    }),
  );
};
