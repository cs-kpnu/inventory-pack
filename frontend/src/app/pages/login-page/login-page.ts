import {
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  NgZone,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LucideAlertCircle } from '@lucide/angular';
import { AuthService } from '../../services/auth.service';
import { BrandLogo } from '../../components/brand-logo/brand-logo';
import { resolveRootRedirect } from '../../app.routes';

@Component({
  selector: 'app-login-page',
  imports: [LucideAlertCircle, BrandLogo],
  templateUrl: './login-page.html',
  host: {
    class: 'flex-1 flex flex-col items-center justify-center bg-[#F8F9FB] p-4 sm:p-6 overflow-y-auto',
  },
})
export class LoginPage implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly ngZone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);

  private readonly googleButtonHost = viewChild<ElementRef<HTMLDivElement>>('googleButtonHost');

  readonly loadingConfig = signal(true);
  readonly configLoadError = signal(false);
  readonly signingIn = signal(false);
  readonly googleClientId = signal<string | null>(null);
  readonly devBypassActive = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly scriptLoadError = signal(false);

  private static readonly MIN_BUTTON_WIDTH_PX = 200;
  private static readonly MAX_BUTTON_WIDTH_PX = 300;
  private static readonly DEFAULT_BUTTON_WIDTH_PX = 260;
  private static readonly GSI_IFRAME_HORIZONTAL_MARGIN_PX = 20;
  private static readonly RESIZE_DEBOUNCE_MS = 150;

  private initializedClientId: string | null = null;
  private renderedClientId: string | null = null;
  private renderedWidth: number | null = null;
  private renderGeneration = 0;
  private destroyed = false;
  private resizeObserver: ResizeObserver | null = null;
  private observedHost: HTMLDivElement | null = null;
  private resizeTimerId: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.renderGeneration++;
      this.teardownResizeObserver();
    });

    effect(() => {
      const clientId = this.googleClientId();
      const host = this.googleButtonHost()?.nativeElement;
      const signingIn = this.signingIn();

      if (!clientId || !host || signingIn) {
        this.teardownResizeObserver();
        return;
      }

      this.observeButtonHost(host);

      const targetWidth = this.computeButtonWidth(host);
      if (
        this.renderedClientId === clientId &&
        host.childElementCount > 0 &&
        this.renderedWidth !== null &&
        Math.abs(targetWidth - this.renderedWidth) < 4
      ) {
        return;
      }

      void this.initializeGoogleButton(clientId, host, targetWidth);
    });
  }

  ngOnInit(): void {
    this.loadConfig();
  }

  retryLoadConfig(): void {
    if (this.loadingConfig()) {
      return;
    }
    this.loadConfig();
  }

  private loadConfig(): void {
    this.loadingConfig.set(true);
    this.configLoadError.set(false);
    this.errorMessage.set(null);

    this.authService
      .getConfig()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (config) => {
          this.googleClientId.set(config.googleClientId);
          this.devBypassActive.set(config.devBypassActive);
          this.configLoadError.set(false);
          this.loadingConfig.set(false);

          if (!config.devBypassActive) {
            void this.redirectIfAlreadyAuthenticated();
          }
        },
        error: (error: unknown) => {
          const isNetworkError =
            (error as { status?: unknown } | null)?.status === 0 ||
            (typeof navigator !== 'undefined' && navigator.onLine === false);

          this.configLoadError.set(true);
          this.loadingConfig.set(false);
          this.errorMessage.set(
            isNetworkError
              ? 'Немає з’єднання із сервером. Перевірте підключення до інтернету та спробуйте ще раз.'
              : 'Не вдалося отримати конфігурацію входу із сервера.',
          );
        },
      });
  }

  async continueWithDevBypass(): Promise<void> {
    this.signingIn.set(true);
    this.errorMessage.set(null);
    const user = await this.authService.loadSession();
    this.signingIn.set(false);

    if (user) {
      await this.navigateAfterLogin();
    } else {
      this.errorMessage.set('Локальна сесія розробника недоступна.');
    }
  }

  private async redirectIfAlreadyAuthenticated(): Promise<void> {
    const user = await this.authService.ensureLoaded();
    if (user && !this.destroyed) {
      await this.navigateAfterLogin();
    }
  }

  computeButtonWidth(host: HTMLElement): number {
    const measured = Math.floor(host.getBoundingClientRect().width || host.clientWidth);
    if (measured <= 0) {
      return LoginPage.DEFAULT_BUTTON_WIDTH_PX;
    }

    const available = measured - LoginPage.GSI_IFRAME_HORIZONTAL_MARGIN_PX;
    return Math.max(
      LoginPage.MIN_BUTTON_WIDTH_PX,
      Math.min(LoginPage.MAX_BUTTON_WIDTH_PX, available),
    );
  }

  private observeButtonHost(host: HTMLDivElement): void {
    if (this.observedHost === host || typeof ResizeObserver === 'undefined') {
      return;
    }

    this.teardownResizeObserver();
    this.observedHost = host;
    this.resizeObserver = new ResizeObserver(() => {
      if (this.destroyed || this.signingIn()) {
        return;
      }

      if (this.resizeTimerId !== null) {
        clearTimeout(this.resizeTimerId);
      }

      this.resizeTimerId = setTimeout(() => {
        this.resizeTimerId = null;
        const clientId = this.googleClientId();
        const activeHost = this.googleButtonHost()?.nativeElement;
        if (this.destroyed || !clientId || !activeHost || this.signingIn()) {
          return;
        }

        const nextWidth = this.computeButtonWidth(activeHost);
        if (
          this.renderedClientId === clientId &&
          activeHost.childElementCount > 0 &&
          this.renderedWidth !== null &&
          Math.abs(nextWidth - this.renderedWidth) < 4
        ) {
          return;
        }

        void this.initializeGoogleButton(clientId, activeHost, nextWidth);
      }, LoginPage.RESIZE_DEBOUNCE_MS);
    });

    this.resizeObserver.observe(host);
  }

  private teardownResizeObserver(): void {
    if (this.resizeTimerId !== null) {
      clearTimeout(this.resizeTimerId);
      this.resizeTimerId = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.observedHost = null;
  }

  private async initializeGoogleButton(
    clientId: string,
    host: HTMLDivElement,
    buttonWidth: number,
  ): Promise<void> {
    const generation = ++this.renderGeneration;
    this.scriptLoadError.set(false);
    const ready = await this.waitForGoogleIdentityScript();

    if (this.destroyed || generation !== this.renderGeneration) {
      return;
    }

    const googleId = window.google?.accounts?.id;
    if (!ready || !googleId) {
      this.scriptLoadError.set(true);
      return;
    }

    const activeHost = this.googleButtonHost()?.nativeElement;
    if (!activeHost || activeHost !== host || this.signingIn()) {
      return;
    }

    const finalWidth = this.computeButtonWidth(activeHost) || buttonWidth;

    if (this.initializedClientId !== clientId) {
      googleId.initialize({
        client_id: clientId,
        callback: (response) => {
          this.ngZone.run(() => {
            this.handleGoogleCredential(response.credential);
          });
        },
      });
      this.initializedClientId = clientId;
    }

    activeHost.innerHTML = '';
    googleId.renderButton(activeHost, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: 'signin_with',
      shape: 'rectangular',
      logo_alignment: 'left',
      width: finalWidth,
      locale: 'uk',
    });

    this.renderedClientId = clientId;
    this.renderedWidth = finalWidth;
  }

  private handleGoogleCredential(credential: string | undefined): void {
    if (!credential) {
      this.errorMessage.set('Google не повернув токен автентифікації. Спробуйте ще раз.');
      return;
    }

    this.signingIn.set(true);
    this.errorMessage.set(null);
    this.renderedClientId = null;
    this.renderedWidth = null;

    this.authService
      .loginWithGoogle(credential)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.signingIn.set(false);
          void this.navigateAfterLogin();
        },
        error: (error: unknown) => {
          this.signingIn.set(false);
          this.errorMessage.set(this.extractLoginError(error));
        },
      });
  }

  private async navigateAfterLogin(): Promise<void> {
    const rawReturnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
    const safeReturnUrl =
      rawReturnUrl &&
      rawReturnUrl.startsWith('/') &&
      !rawReturnUrl.startsWith('//') &&
      rawReturnUrl.split('?')[0] !== '/login'
        ? rawReturnUrl
        : `/${resolveRootRedirect()}`;

    await this.router.navigateByUrl(safeReturnUrl, { replaceUrl: true });
  }

  private waitForGoogleIdentityScript(): Promise<boolean> {
    if (window.google?.accounts?.id) {
      return Promise.resolve(true);
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    return new Promise<boolean>((resolve) => {
      const startedAt = Date.now();
      const timeoutMs = 8000;

      const check = () => {
        if (this.destroyed) {
          resolve(false);
          return;
        }
        if (window.google?.accounts?.id) {
          resolve(true);
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          resolve(false);
          return;
        }
        window.setTimeout(check, 100);
      };

      check();
    });
  }

  private extractLoginError(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const payload = error.error as { error?: unknown } | null;
      if (typeof payload?.error === 'string' && payload.error.trim().length > 0) {
        return payload.error;
      }
      if (error.status === 403) {
        return 'Доступ заборонено. Ваш email не внесено до списку дозволених користувачів.';
      }
      if (error.status === 401) {
        return 'Недійсний або прострочений токен Google. Спробуйте увійти ще раз.';
      }
      if (error.status === 0) {
        return 'Не вдалося зв’язатися із сервером. Перевірте підключення до інтернету.';
      }
    }

    return 'Не вдалося виконати вхід. Спробуйте ще раз.';
  }
}
