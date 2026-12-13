import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, finalize, firstValueFrom, Observable, of, tap } from 'rxjs';
import { AuthConfigResponse, AuthMeResponse, AuthUserDto } from '../models/auth.model';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (options: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              type?: 'standard' | 'icon';
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              logo_alignment?: 'left' | 'center';
              width?: number;
              locale?: string;
            },
          ) => void;
          disableAutoSelect: () => void;
        };
      };
    };
  }
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly _currentUser = signal<AuthUserDto | null>(null);
  private readonly _loaded = signal(false);
  private readonly _loggingOut = signal(false);
  private inFlightSessionLoad: Promise<AuthUserDto | null> | null = null;

  readonly currentUser = this._currentUser.asReadonly();
  readonly loaded = this._loaded.asReadonly();
  readonly loggingOut = this._loggingOut.asReadonly();
  readonly isAuthenticated = computed(() => this._currentUser() !== null);
  readonly isAdmin = computed(() => this._currentUser()?.role === 'Admin');
  readonly displayName = computed(() => {
    const user = this._currentUser();
    if (!user) {
      return '';
    }
    const name = user.displayName?.trim();
    return name && name.length > 0 ? name : user.email;
  });
  readonly roleLabel = computed(() => {
    const role = this._currentUser()?.role;
    if (role === 'Admin') {
      return 'Адміністратор';
    }
    if (role === 'Operator') {
      return 'Оператор';
    }
    return '';
  });

  ensureLoaded(): Promise<AuthUserDto | null> {
    if (this._loaded()) {
      return Promise.resolve(this._currentUser());
    }
    return this.loadSession();
  }

  loadSession(): Promise<AuthUserDto | null> {
    if (this.inFlightSessionLoad) {
      return this.inFlightSessionLoad;
    }

    const request = firstValueFrom(this.http.get<AuthMeResponse>('/api/auth/me'))
      .then((response) => {
        const user = response.authenticated ? response.user : null;
        this._currentUser.set(user);
        this._loaded.set(true);
        return user;
      })
      .catch(() => {
        this._currentUser.set(null);
        this._loaded.set(true);
        return null;
      })
      .finally(() => {
        this.inFlightSessionLoad = null;
      });

    this.inFlightSessionLoad = request;
    return request;
  }

  getConfig(): Observable<AuthConfigResponse> {
    return this.http.get<AuthConfigResponse>('/api/auth/config');
  }

  loginWithGoogle(credential: string): Observable<AuthUserDto> {
    return this.http.post<AuthUserDto>('/api/auth/google', { credential }).pipe(
      tap((user) => {
        this._currentUser.set(user);
        this._loaded.set(true);
      }),
    );
  }

  logout(): void {
    if (this._loggingOut()) {
      return;
    }

    this._loggingOut.set(true);
    this.http
      .post<void>('/api/auth/logout', {})
      .pipe(
        catchError(() => of(undefined)),
        finalize(() => {
          this._loggingOut.set(false);
          this._currentUser.set(null);
          this._loaded.set(true);
          window.google?.accounts?.id?.disableAutoSelect();
          void this.router.navigate(['/login']);
        }),
      )
      .subscribe();
  }

  clearSession(): void {
    this._currentUser.set(null);
    this._loaded.set(true);
  }
}
