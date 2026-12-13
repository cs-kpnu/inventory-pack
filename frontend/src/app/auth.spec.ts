import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';
import { AuthService } from './services/auth.service';
import { authErrorInterceptor } from './interceptors/auth-error.interceptor';
import { AuthUserDto } from './models/auth.model';

describe('AuthService & authErrorInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let authService: AuthService;
  let router: Router;

  const sampleAdmin: AuthUserDto = {
    id: '11111111-1111-1111-1111-111111111111',
    email: 'admin@kpnu.edu.ua',
    displayName: 'Олександр Придка',
    role: 'Admin',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authErrorInterceptor])),
        provideHttpClientTesting(),
      ],
    });

    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
    authService = TestBed.inject(AuthService);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('loads authenticated user via GET /api/auth/me and caches subsequent ensureLoaded calls', async () => {
    const loadPromise = authService.ensureLoaded();

    const req = httpMock.expectOne('/api/auth/me');
    expect(req.request.method).toBe('GET');
    req.flush({ authenticated: true, user: sampleAdmin });

    const user = await loadPromise;
    expect(user).toEqual(sampleAdmin);
    expect(authService.isAuthenticated()).toBe(true);
    expect(authService.isAdmin()).toBe(true);
    expect(authService.displayName()).toBe('Олександр Придка');

    const cached = await authService.ensureLoaded();
    expect(cached).toEqual(sampleAdmin);
    httpMock.expectNone('/api/auth/me');
  });

  it('updates currentUser on loginWithGoogle and clears state + redirects on logout', () => {
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    let loggedInUser: AuthUserDto | undefined;
    authService.loginWithGoogle('fake-google-jwt').subscribe((u) => {
      loggedInUser = u;
    });

    const loginReq = httpMock.expectOne('/api/auth/google');
    expect(loginReq.request.method).toBe('POST');
    expect(loginReq.request.body).toEqual({ credential: 'fake-google-jwt' });
    loginReq.flush({ ...sampleAdmin, role: 'Operator' });

    expect(loggedInUser?.role).toBe('Operator');
    expect(authService.isAuthenticated()).toBe(true);
    expect(authService.isAdmin()).toBe(false);

    authService.logout();
    const logoutReq = httpMock.expectOne('/api/auth/logout');
    expect(logoutReq.request.method).toBe('POST');
    logoutReq.flush(null, { status: 204, statusText: 'No Content' });

    expect(authService.currentUser()).toBeNull();
    expect(navSpy).toHaveBeenCalledWith(['/login']);
  });

  it('clears session and redirects to /login on 401 from non-auth API endpoints', async () => {
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const loadPromise = authService.loadSession();
    httpMock.expectOne('/api/auth/me').flush({ authenticated: true, user: sampleAdmin });
    await loadPromise;
    expect(authService.isAuthenticated()).toBe(true);

    let receivedStatus = 0;
    http.get('/api/ledger-entries').subscribe({
      error: (err) => {
        receivedStatus = err.status;
      },
    });

    httpMock
      .expectOne('/api/ledger-entries')
      .flush({ error: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });

    expect(receivedStatus).toBe(401);
    expect(authService.currentUser()).toBeNull();
    expect(navSpy).toHaveBeenCalledWith(['/login'], undefined);
  });

  it('does not redirect on 401 from /api/auth/google or on 403 Forbidden from business endpoints', async () => {
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const loadPromise = authService.loadSession();
    httpMock.expectOne('/api/auth/me').flush({ authenticated: true, user: { ...sampleAdmin, role: 'Operator' } });
    await loadPromise;

    http.post('/api/assets/import', new FormData()).subscribe({ error: () => {} });
    httpMock
      .expectOne('/api/assets/import')
      .flush({ error: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });

    expect(authService.isAuthenticated()).toBe(true);
    expect(navSpy).not.toHaveBeenCalled();

    authService.loginWithGoogle('bad-jwt').subscribe({ error: () => {} });
    httpMock
      .expectOne('/api/auth/google')
      .flush({ error: 'Invalid token' }, { status: 401, statusText: 'Unauthorized' });

    expect(navSpy).not.toHaveBeenCalled();
  });
});
