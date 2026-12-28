import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { LoginPage } from './login-page';
import { AuthService } from '../../services/auth.service';

describe('LoginPage mobile Google Sign-In button', () => {
  const originalGoogle = window.google;
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.google = originalGoogle;
    globalThis.ResizeObserver = originalResizeObserver;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(options?: { hostWidth?: number; clientId?: string }) {
    const initialize = vi.fn();
    const renderButton = vi.fn((parent: HTMLElement, _options: { width?: number }) => {
      const marker = document.createElement('div');
      marker.className = 'gsi-mock-btn';
      parent.appendChild(marker);
    });
    const disableAutoSelect = vi.fn();

    window.google = {
      accounts: {
        id: {
          initialize,
          renderButton,
          disableAutoSelect,
        },
      },
    };

    let resizeCallback: ResizeObserverCallback | null = null;
    const disconnect = vi.fn();
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect = disconnect;
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const getConfig = vi.fn().mockReturnValue(
      of({
        googleClientId: options?.clientId ?? 'test-client-id.apps.googleusercontent.com',
        devBypassActive: false,
      }),
    );
    const ensureLoaded = vi.fn().mockResolvedValue(null);

    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            getConfig,
            ensureLoaded,
            loadSession: vi.fn().mockResolvedValue(null),
            loginWithGoogle: vi.fn(),
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(LoginPage);

    let currentWidth = options?.hostWidth ?? 277;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          width: currentWidth,
          height: 44,
          top: 0,
          left: 0,
          right: currentWidth,
          bottom: 44,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      spies: { initialize, renderButton, disconnect },
      setHostWidth(width: number) {
        currentWidth = width;
      },
      triggerResize() {
        resizeCallback?.([], {} as ResizeObserver);
      },
    };
  }

  it('clamps button width to fit narrow mobile containers including GSI negative margins', () => {
    const { component } = setup({ hostWidth: 277 });

    const makeEl = (width: number) =>
      ({
        getBoundingClientRect: () => ({ width }) as DOMRect,
        clientWidth: width,
      }) as unknown as HTMLElement;

    // 375px phone container (~277px) -> reserves 20px for GSI -10px margins -> 257px
    expect(component.computeButtonWidth(makeEl(277))).toBe(257);
    // Very narrow 210px container -> clamps at Google's 200px minimum
    expect(component.computeButtonWidth(makeEl(210))).toBe(200);
    // Desktop container (334px) -> caps at 300px
    expect(component.computeButtonWidth(makeEl(334))).toBe(300);
    // Unmeasured container (0px) -> safe fallback 260px
    expect(component.computeButtonWidth(makeEl(0))).toBe(260);
  });

  it('renders Google button with container-fitted width and re-renders on resize without re-initializing', async () => {
    vi.useFakeTimers();
    const { fixture, spies, setHostWidth, triggerResize } = setup({ hostWidth: 334 });

    await Promise.resolve();
    expect(spies.initialize).toHaveBeenCalledTimes(1);
    expect(spies.renderButton).toHaveBeenCalledTimes(1);
    expect(spies.renderButton.mock.calls[0]?.[1]?.width).toBe(300);

    // Switch to 375px mobile viewport (container = 290px -> button = 270px)
    setHostWidth(290);
    triggerResize();
    vi.advanceTimersByTime(160);
    await Promise.resolve();

    expect(spies.initialize).toHaveBeenCalledTimes(1);
    expect(spies.renderButton).toHaveBeenCalledTimes(2);
    expect(spies.renderButton.mock.calls[1]?.[1]?.width).toBe(270);

    fixture.destroy();
    expect(spies.disconnect).toHaveBeenCalled();
  });

  it('redirects after login without returnUrl to /inventory on mobile and /catalog on desktop', async () => {
    const { component } = setup();
    const authService = TestBed.inject(AuthService);
    const router = TestBed.inject(Router);
    vi.spyOn(authService, 'loadSession').mockResolvedValue({
      id: 'user-1',
      email: 'dev@kpnu.edu.ua',
      displayName: 'Dev',
      role: 'Admin',
    });
    const navSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });
    await component.continueWithDevBypass();
    expect(navSpy).toHaveBeenLastCalledWith('/inventory', { replaceUrl: true });

    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });
    await component.continueWithDevBypass();
    expect(navSpy).toHaveBeenLastCalledWith('/catalog', { replaceUrl: true });
  });

  it('shows offline error and retry button without GOOGLE_CLIENT_ID warning when getConfig fails with status 0', async () => {
    const initialize = vi.fn();
    const renderButton = vi.fn((parent: HTMLElement) => {
      const marker = document.createElement('div');
      marker.className = 'gsi-mock-btn';
      parent.appendChild(marker);
    });
    window.google = {
      accounts: {
        id: {
          initialize,
          renderButton,
          disableAutoSelect: vi.fn(),
        },
      },
    };

    const getConfig = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })))
      .mockReturnValueOnce(
        of({
          googleClientId: 'recovered-client-id.apps.googleusercontent.com',
          devBypassActive: false,
        }),
      );

    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            getConfig,
            ensureLoaded: vi.fn().mockResolvedValue(null),
            loadSession: vi.fn().mockResolvedValue(null),
            loginWithGoogle: vi.fn(),
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain(
      'Немає з’єднання із сервером. Перевірте підключення до інтернету та спробуйте ще раз.',
    );
    expect(el.textContent).not.toContain('GOOGLE_CLIENT_ID не задано');

    const retryBtn = el.querySelector<HTMLButtonElement>('[data-retry-config]');
    expect(retryBtn).not.toBeNull();
    retryBtn!.click();
    fixture.detectChanges();
    await Promise.resolve();

    expect(getConfig).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.configLoadError()).toBe(false);
    expect(fixture.componentInstance.googleClientId()).toBe(
      'recovered-client-id.apps.googleusercontent.com',
    );
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(renderButton).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[data-retry-config]')).toBeNull();
  });

  it('shows server config error without GOOGLE_CLIENT_ID warning on HTTP 500, and shows warning only when googleClientId is empty on success', () => {
    const getConfig = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })))
      .mockReturnValueOnce(
        of({
          googleClientId: null,
          devBypassActive: false,
        }),
      );

    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            getConfig,
            ensureLoaded: vi.fn().mockResolvedValue(null),
            loadSession: vi.fn().mockResolvedValue(null),
            loginWithGoogle: vi.fn(),
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Не вдалося отримати конфігурацію входу із сервера.');
    expect(el.textContent).not.toContain('GOOGLE_CLIENT_ID не задано');

    el.querySelector<HTMLButtonElement>('[data-retry-config]')!.click();
    fixture.detectChanges();

    expect(getConfig).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.configLoadError()).toBe(false);
    expect(el.textContent).toContain('GOOGLE_CLIENT_ID');
    expect(el.textContent).toContain('не задано');
    expect(el.querySelector('[data-retry-config]')).toBeNull();
  });
});
