import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { InventoryScanPage } from './inventory-scan-page';
import { AuthService } from '../../services/auth.service';
import { InventoryApiService } from '../../services/inventory-api.service';
import { MobileChromeService } from '../../services/mobile-chrome.service';
import { ReportsApiService } from '../../services/reports-api.service';
import { ScanAudioFeedbackService } from '../../services/scan-audio-feedback.service';
import { ToastService } from '../../services/toast.service';
import {
  makeItemTagsResponse,
  makeReconciliationResponse,
  makeScanFeedResponse,
} from '../../testing/inventory-workspace.fixtures';
import {
  InventoryScanItemDto,
  InventorySessionDetailDto,
  InventorySessionSummaryDto,
  RecordInventoryScanResponse,
} from '../../models/inventory.model';

describe('InventoryScanPage', () => {
  const validPayload = 'UA1:11111111222233334444555555555555';
  const foreignPayload = 'UA1:ABCDEF0123456789ABCDEF0123456789';

  const existingScan: InventoryScanItemDto = {
    scanId: 'scan-1',
    assetId: 'asset-1',
    payload: 'UA1:00000000000000000000000000000002',
    code: '1113001',
    name: 'Стілець офісний',
    registeredForMvo: 'Іванчук М.І.',
    outcome: 'Matched',
    scannedByName: 'Оператор',
    scannedAt: '2026-12-13T10:05:12Z',
  };

  const baseSession: InventorySessionDetailDto = {
    id: 'session-1',
    title: 'Інвентаризація — Іванчук М.І.',
    scopeMvo: 'Іванчук М.І.',
    scopeSubaccount: '1113',
    status: 'Open',
    createdByName: 'Адміністратор',
    startedAt: '2026-12-13T10:00:00Z',
    completedAt: null,
    expectedLedgerRows: 12,
    registeredInScopeAssets: 4,
    matchedScans: 1,
    outOfScopeScans: 0,
    scans: [existingScan],
  };

  const originalMatchMedia = window.matchMedia;
  const originalMediaDevices = navigator.mediaDevices;
  const originalSecureContextDescriptor = Object.getOwnPropertyDescriptor(
    window,
    'isSecureContext',
  );

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    });
    if (originalSecureContextDescriptor) {
      Object.defineProperty(window, 'isSecureContext', originalSecureContextDescriptor);
    }
    try {
      window.localStorage?.removeItem('inventorypack.mobile.autoScan');
    } catch {
      // Ignore storage errors in test teardown
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function mockActiveCamera(): void {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
      getVideoTracks: () => [{ stop: stopTrack, getSettings: () => ({ deviceId: 'cam-1' }) }],
    } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { deviceId: 'cam-1', kind: 'videoinput', label: 'Back Main' },
        ]),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  }

  function mockMobileViewport(isMobile: boolean): void {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: isMobile && query.includes('max-width: 767px'),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }

  function setup(options?: {
    session?: InventorySessionDetailDto;
    recordScanImpl?: ReturnType<typeof vi.fn>;
    completeSessionImpl?: ReturnType<typeof vi.fn>;
    reopenSessionImpl?: ReturnType<typeof vi.fn>;
    isAdmin?: boolean;
    desktop?: boolean;
  }) {
    if (!options?.desktop) {
      mockMobileViewport(true);
    } else {
      mockMobileViewport(false);
    }
    const isAdmin = signal(options?.isAdmin ?? false);
    const currentUser = signal({
      id: 'user-1',
      email: 'u@kpnu.edu.ua',
      displayName: 'Оператор',
      role: (options?.isAdmin ? 'Admin' : 'Operator') as 'Admin' | 'Operator',
    });
    const paramMap$ = new BehaviorSubject(convertToParamMap({ id: options?.session?.id ?? 'session-1' }));
    const queryParamMap$ = new BehaviorSubject(convertToParamMap({}));
    const getSession = vi.fn().mockReturnValue(of(options?.session ?? baseSession));
    const getSessionItems = vi.fn().mockReturnValue(of(makeReconciliationResponse()));
    const getSessionScans = vi.fn().mockReturnValue(of(makeScanFeedResponse()));
    const getItemTags = vi.fn().mockReturnValue(of(makeItemTagsResponse()));
    const recordScan =
      options?.recordScanImpl ??
      vi.fn().mockReturnValue(
        of<RecordInventoryScanResponse>({
          outcome: 'Matched',
          scan: {
            scanId: 'scan-2',
            assetId: 'asset-2',
            payload: validPayload,
            code: '1014002',
            name: 'Ноутбук Lenovo',
            registeredForMvo: 'Іванчук М.І.',
            outcome: 'Matched',
            scannedByName: 'Оператор',
            scannedAt: '2026-12-13T10:06:00Z',
          },
        }),
      );
    const completeSession =
      options?.completeSessionImpl ??
      vi.fn().mockReturnValue(
        of<InventorySessionSummaryDto>({
          id: 'session-1',
          title: baseSession.title,
          scopeMvo: baseSession.scopeMvo,
          scopeSubaccount: baseSession.scopeSubaccount,
          status: 'Completed',
          createdByName: baseSession.createdByName,
          startedAt: baseSession.startedAt,
          completedAt: '2026-12-13T11:00:00Z',
          totalScans: 1,
          matchedScans: 1,
          outOfScopeScans: 0,
          registeredInScopeAssets: 4,
        }),
      );
    const reopenSession =
      options?.reopenSessionImpl ??
      vi.fn().mockReturnValue(
        of<InventorySessionSummaryDto>({
          id: 'session-1',
          title: baseSession.title,
          scopeMvo: baseSession.scopeMvo,
          scopeSubaccount: baseSession.scopeSubaccount,
          status: 'Open',
          createdByName: baseSession.createdByName,
          startedAt: baseSession.startedAt,
          completedAt: null,
          totalScans: 1,
          matchedScans: 1,
          outOfScopeScans: 0,
          registeredInScopeAssets: 4,
          expectedLedgerRows: 12,
        }),
      );
    const deleteScan = vi.fn().mockReturnValue(
      of<InventorySessionSummaryDto>({
        id: 'session-1',
        title: baseSession.title,
        scopeMvo: baseSession.scopeMvo,
        scopeSubaccount: baseSession.scopeSubaccount,
        status: 'Open',
        createdByName: baseSession.createdByName,
        startedAt: baseSession.startedAt,
        completedAt: null,
        totalScans: 0,
        matchedScans: 0,
        outOfScopeScans: 0,
        registeredInScopeAssets: 4,
        expectedLedgerRows: 12,
      }),
    );
    const showSuccess = vi.fn().mockReturnValue(1);
    const showInfo = vi.fn().mockReturnValue(4);
    const showWarning = vi.fn().mockReturnValue(2);
    const showError = vi.fn().mockReturnValue(3);
    const dismiss = vi.fn();

    const downloadSessionReport = vi.fn().mockReturnValue(of('inventory-report-session1.xlsx'));

    TestBed.configureTestingModule({
      imports: [InventoryScanPage],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            isAdmin,
            currentUser,
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: paramMap$.asObservable(),
            queryParamMap: queryParamMap$.asObservable(),
          },
        },
        {
          provide: InventoryApiService,
          useValue: {
            getSession,
            getSessionItems,
            getSessionScans,
            getItemTags,
            recordScan,
            deleteScan,
            completeSession,
            reopenSession,
          },
        },
        {
          provide: ReportsApiService,
          useValue: {
            downloadSessionReport,
          },
        },
        {
          provide: ToastService,
          useValue: {
            showSuccess,
            showInfo,
            showWarning,
            showError,
            dismiss,
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(InventoryScanPage);
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      paramMap$,
      spies: {
        getSession,
        getSessionItems,
        getSessionScans,
        getItemTags,
        recordScan,
        deleteScan,
        completeSession,
        reopenSession,
        downloadSessionReport,
        showSuccess,
        showInfo,
        showWarning,
        showError,
        dismiss,
        isAdmin,
        currentUser,
      },
    };
  }

  it('delegates desktop viewport to InventoryDesktopWorkspace without mobile getSession or 3s polling', () => {
    vi.useFakeTimers();
    const { fixture, component, spies } = setup({ desktop: true });
    const el = fixture.nativeElement as HTMLElement;

    expect(component.isMobileViewport()).toBe(false);
    expect(el.querySelector('app-inventory-desktop-workspace')).not.toBeNull();
    expect(spies.getSession).not.toHaveBeenCalled();
    expect(spies.getSessionItems).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(6000);
    expect(spies.getSession).not.toHaveBeenCalled();
  });

  it('loads mobile session details, progress pill, and scan feed', () => {
    const { fixture, spies } = setup();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(spies.getSession).toHaveBeenCalledWith('session-1');
    expect(text).toContain('Інвентаризація — Іванчук М.І.');
    expect(text).toContain('1113');
    expect(text).toContain('25%');
  });

  it('polls every 3 seconds when Open and visible, skips when hidden, and stops when Completed', () => {
    vi.useFakeTimers();
    const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

    const { component, spies } = setup();
    expect(spies.getSession).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3000);
    expect(spies.getSession).toHaveBeenCalledTimes(2);

    // Hidden tab skips polling tick
    hiddenSpy.mockReturnValue(true);
    vi.advanceTimersByTime(3000);
    expect(spies.getSession).toHaveBeenCalledTimes(2);

    // Completed session stops polling even when tab is visible
    hiddenSpy.mockReturnValue(false);
    component.session.update((s) => (s ? { ...s, status: 'Completed' } : s));
    vi.advanceTimersByTime(6000);
    expect(spies.getSession).toHaveBeenCalledTimes(2);
  });

  it('validates UA1 format client-side without calling the API', () => {
    const { fixture, component, spies } = setup();

    component.onManualPayloadInput('INVALID-CODE');
    component.submitManualScan(new Event('submit'));
    fixture.detectChanges();

    expect(spies.recordScan).not.toHaveBeenCalled();
    expect(component.lastFeedback()?.kind).toBe('Error');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Невірний формат QR-коду',
    );
  });

  it('records Matched scan, clears input, shows emerald banner, and merges locally', () => {
    const { fixture, component, spies } = setup();

    // Prevent follow-up background poll from overwriting local merge check before assertion
    spies.getSession.mockReturnValue(
      of({
        ...baseSession,
        matchedScans: 2,
        scans: [
          {
            scanId: 'scan-2',
            assetId: 'asset-2',
            payload: validPayload,
            code: '1014002',
            name: 'Ноутбук Lenovo',
            registeredForMvo: 'Іванчук М.І.',
            outcome: 'Matched',
            scannedByName: 'Оператор',
            scannedAt: '2026-12-13T10:06:00Z',
          },
          existingScan,
        ],
      }),
    );

    component.onManualPayloadInput(`  ${validPayload.toLowerCase()}  `);
    component.submitManualScan(new Event('submit'));
    fixture.detectChanges();

    expect(spies.recordScan).toHaveBeenCalledWith('session-1', { payload: validPayload });
    expect(component.manualPayloadInput()).toBe('');
    expect(component.lastFeedback()?.kind).toBe('Matched');
    expect(component.session()?.matchedScans).toBe(2);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Знайдено');
    expect(text).toContain('Ноутбук Lenovo');
  });

  it('shows Duplicate banner without incrementing matchedScans', () => {
    const recordScan = vi.fn().mockReturnValue(
      of<RecordInventoryScanResponse>({
        outcome: 'Duplicate',
        scan: existingScan,
      }),
    );
    const { fixture, component } = setup({ recordScanImpl: recordScan });

    component.submitScanPayload(existingScan.payload, 'manual');
    fixture.detectChanges();

    expect(component.lastFeedback()?.kind).toBe('Duplicate');
    expect(component.session()?.matchedScans).toBe(1);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Вже відскановано');
  });

  it('shows amber OutOfScopeMvo banner and increments outOfScopeScans', () => {
    const foreignScan: InventoryScanItemDto = {
      scanId: 'scan-foreign',
      assetId: 'asset-foreign',
      payload: foreignPayload,
      code: '1014999',
      name: 'Проєктор Epson',
      registeredForMvo: 'Свідрук О.О.',
      outcome: 'OutOfScopeMvo',
      scannedByName: 'Оператор',
      scannedAt: '2026-12-13T10:07:00Z',
    };

    const recordScan = vi.fn().mockReturnValue(
      of<RecordInventoryScanResponse>({
        outcome: 'OutOfScopeMvo',
        scan: foreignScan,
      }),
    );

    const { fixture, component, spies } = setup({ recordScanImpl: recordScan });
    spies.getSession.mockReturnValue(
      of({
        ...baseSession,
        outOfScopeScans: 1,
        scans: [foreignScan, existingScan],
      }),
    );

    component.submitScanPayload(foreignPayload, 'camera');
    fixture.detectChanges();

    expect(component.lastFeedback()?.kind).toBe('OutOfScopeMvo');
    expect(component.session()?.outOfScopeScans).toBe(1);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Чужа МВО');
    expect(text).toContain('Свідрук О.О.');
  });

  it('displays server 404 error message in red feedback banner', () => {
    const recordScan = vi.fn().mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 404,
            error: { error: "Об'єкт з таким QR-кодом не зареєстровано в базі даних." },
          }),
      ),
    );
    const { fixture, component } = setup({ recordScanImpl: recordScan });

    component.submitScanPayload(validPayload, 'manual');
    fixture.detectChanges();

    expect(component.lastFeedback()?.kind).toBe('Error');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      "Об'єкт з таким QR-кодом не зареєстровано в базі даних.",
    );
  });

  it('completes session via inline confirmation and closes camera', () => {
    const { fixture, component, spies } = setup();

    component.toggleCamera();
    expect(component.cameraOpen()).toBe(true);

    component.requestCompleteConfirmation();
    fixture.detectChanges();
    expect(component.confirmCompleteOpen()).toBe(true);

    component.confirmCompleteSession();
    fixture.detectChanges();

    expect(spies.completeSession).toHaveBeenCalledWith('session-1');
    expect(component.session()?.status).toBe('Completed');
    expect(component.confirmCompleteOpen()).toBe(false);
    expect(component.cameraOpen()).toBe(false);
  });

  it('cancels an in-flight background poll when submitting a scan so stale data cannot overwrite the new scan', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

    const stalePoll$ = new Subject<InventorySessionDetailDto>();
    const postScanPoll$ = new Subject<InventorySessionDetailDto>();
    const { component, spies } = setup();

    // Next poll (at 3s) stays in flight while a scan is submitted
    spies.getSession.mockReturnValueOnce(stalePoll$).mockReturnValueOnce(postScanPoll$);

    vi.advanceTimersByTime(3000);
    expect(spies.getSession).toHaveBeenCalledTimes(2);

    component.submitScanPayload(validPayload, 'manual');

    // Late response from the cancelled pre-scan poll must NOT revert matchedScans back to 1
    stalePoll$.next(baseSession);
    expect(component.session()?.matchedScans).toBe(2);
    expect(component.session()?.scans.length).toBe(2);
  });

  it('opens and dismisses export dialog on mobile Completed session via actions sheet', () => {
    const { fixture, component } = setup({
      session: {
        ...baseSession,
        status: 'Completed',
        completedAt: '2026-12-13T11:00:00Z',
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    // Flattened header subtitle replaces the separate summary strip; duplicate KPIs and export button are removed
    expect(el.querySelector('[data-mobile-completed-summary]')).toBeNull();
    expect(el.querySelector('[data-mobile-completed-subtitle]')?.textContent?.trim()).toBe(
      'Завершено · 1/4 (25%)',
    );
    expect(el.querySelector('[data-mobile-completed-session]')?.textContent).not.toContain('Експорт звіту');
    expect(el.querySelector('[data-mobile-completed-session]')?.textContent).not.toContain('За обліком');

    el.querySelector<HTMLButtonElement>('[data-mobile-actions-btn]')!.click();
    fixture.detectChanges();

    const exportBtn = el.querySelector<HTMLButtonElement>('[data-mobile-actions-export-btn]')!;
    expect(exportBtn).not.toBeNull();

    exportBtn.click();
    fixture.detectChanges();

    expect(component.exportSession()).toEqual({
      id: 'session-1',
      title: 'Інвентаризація — Іванчук М.І.',
    });
    expect(el.querySelector('app-inventory-export-dialog')).not.toBeNull();

    const closeBtn = el.querySelector<HTMLButtonElement>(
      'app-inventory-export-dialog button[aria-label="Закрити"]',
    );
    closeBtn!.click();
    fixture.detectChanges();

    expect(component.exportSession()).toBeNull();
    expect(el.querySelector('app-inventory-export-dialog')).toBeNull();
  });

  it('auto-opens fullscreen camera on mobile Open sessions, enables dark bottom nav, and pauses camera while sheets are open', async () => {
    mockMobileViewport(true);
    mockActiveCamera();
    const { fixture, component } = setup();
    await new Promise((resolve) => setTimeout(resolve, 25));
    fixture.detectChanges();
    const mobileChrome = TestBed.inject(MobileChromeService);
    const el = fixture.nativeElement as HTMLElement;

    expect(component.isMobileViewport()).toBe(true);
    expect(mobileChrome.darkBottomNav()).toBe(true);
    expect(el.querySelector('[data-mobile-open-session]')).not.toBeNull();
    expect(el.querySelector('[data-fullscreen-camera]')).not.toBeNull();
    expect(component.mobileScanner()?.errorMessage()).toBeNull();
    expect(el.querySelector('[data-mobile-progress-pill]')?.textContent).toContain('1/4');
    expect(el.querySelector('[data-mobile-remaining-btn]')).toBeNull();
    const fullscreenCamera = el.querySelector('[data-fullscreen-camera]') as HTMLElement;
    const manualBtn = fullscreenCamera.querySelector<HTMLButtonElement>('[data-mobile-manual-btn]');
    expect(manualBtn).not.toBeNull();
    expect(manualBtn?.getAttribute('aria-label')).toBe('Ввести UA1 вручну');
    expect(manualBtn?.getAttribute('title')).toBe('Ввести код вручну');
    expect(manualBtn?.querySelector('svg[lucideKeyboard]')).not.toBeNull();
    const autoScanBtn = fullscreenCamera.querySelector<HTMLButtonElement>(
      '[data-mobile-autoscan-toggle]',
    );
    expect(autoScanBtn).not.toBeNull();
    expect(autoScanBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('[data-mobile-manual-shutter]')).toBeNull();

    // Right-rail Auto toggle closes lens menu, disables autoScan, and reveals manual shutter
    component.mobileScanner()!.lensMenuOpen.set(true);
    autoScanBtn!.click();
    fixture.detectChanges();
    expect(component.mobileScanner()!.lensMenuOpen()).toBe(false);
    expect(autoScanBtn?.getAttribute('aria-pressed')).toBe('false');
    expect(el.querySelector('[data-mobile-manual-shutter]')).not.toBeNull();

    autoScanBtn!.click();
    fixture.detectChanges();
    expect(autoScanBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('[data-mobile-manual-shutter]')).toBeNull();
    expect(component.anyMobileSheetOpen()).toBe(false);

    // Opening sheet via top progress pill defaults to Звірка and pauses scanner
    el.querySelector<HTMLButtonElement>('[data-mobile-progress-pill]')!.click();
    fixture.detectChanges();
    expect(component.activeMobileSheet()).toBe('scans');
    expect(component.mobileScansSheetTab()).toBe('remaining');
    expect(component.anyMobileSheetOpen()).toBe(true);
    expect(
      el.querySelector('[data-mobile-scans-sheet] app-inventory-mobile-remaining-list'),
    ).not.toBeNull();

    // Switching to Стрічка tab loads PC scan feed API
    el.querySelector<HTMLButtonElement>('[data-mobile-sheet-tab="scans"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-mobile-scans-sheet] app-inventory-mobile-scan-feed')).not.toBeNull();
    expect(el.querySelector('[data-mobile-scans-sheet]')?.textContent).toContain(
      'UA1:11111111222233334444555566667777',
    );

    component.closeMobileSheet();
    fixture.detectChanges();
    expect(component.anyMobileSheetOpen()).toBe(false);

    // Opening Actions (⋯) sheet shows desktop-style metadata (no gray wrapper card or KPI mini-cards) + pauses scanner
    el.querySelector<HTMLButtonElement>('[data-mobile-actions-btn]')!.click();
    fixture.detectChanges();
    const actionsSheet = el.querySelector('[data-mobile-actions-sheet]') as HTMLElement;
    expect(actionsSheet).not.toBeNull();
    expect(actionsSheet.querySelector('.bg-\\[\\#F2F4F7\\]')).toBeNull();
    expect(actionsSheet.querySelector('.grid-cols-3')).toBeNull();
    expect(actionsSheet.querySelector('[data-mobile-actions-status]')?.textContent?.trim()).toBe('Триває');
    expect(actionsSheet.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('25');
    expect(actionsSheet.textContent).toContain('Позицій в обліку');
    expect(actionsSheet.textContent).toContain('12');
    expect(actionsSheet.textContent).toContain('Адміністратор');
    expect(actionsSheet.textContent).toContain('1113');
    expect(actionsSheet.querySelector('[data-mobile-actions-out-of-scope]')).toBeNull();
    expect(component.anyMobileSheetOpen()).toBe(true);

    // Poll warning pill displays on mobile when pollError is set
    component.closeMobileSheet();
    component.pollError.set('Немає зв’язку із сервером — повторна спроба через 3 с.');
    fixture.detectChanges();
    expect(el.querySelector('[data-mobile-poll-error-pill]')?.textContent).toContain('Повторити');

    fixture.destroy();
    expect(mobileChrome.darkBottomNav()).toBe(false);
  });

  it('submits manual UA1 from mobile bottom sheet, shows floating toast, and switches to Completed view cleanly', () => {
    vi.useFakeTimers();
    mockMobileViewport(true);
    mockActiveCamera();
    const { fixture, component, spies } = setup();
    const mobileChrome = TestBed.inject(MobileChromeService);
    const el = fixture.nativeElement as HTMLElement;

    // Right-rail manual button closes lens menu and opens Manual UA1 sheet
    component.mobileScanner()!.lensMenuOpen.set(true);
    el.querySelector<HTMLButtonElement>('[data-mobile-manual-btn]')!.click();
    fixture.detectChanges();
    expect(component.mobileScanner()!.lensMenuOpen()).toBe(false);
    expect(el.querySelector('[data-mobile-manual-sheet]')).not.toBeNull();
    expect(component.anyMobileSheetOpen()).toBe(true);

    component.onManualPayloadInput(validPayload);
    component.submitMobileManualScan(new Event('submit'));
    fixture.detectChanges();

    expect(spies.recordScan).toHaveBeenCalledWith('session-1', { payload: validPayload });
    expect(component.activeMobileSheet()).toBeNull();
    expect(el.querySelector('[data-mobile-scan-toast]')?.textContent).toContain('Ноутбук Lenovo');

    // Floating toast auto-dismisses after 5s
    vi.advanceTimersByTime(5100);
    fixture.detectChanges();
    expect(el.querySelector('[data-mobile-scan-toast]')).toBeNull();

    // Complete session via mobile confirmation sheet
    component.requestCompleteConfirmation();
    fixture.detectChanges();
    expect(el.querySelector('[data-mobile-complete-sheet]')).not.toBeNull();
    expect(component.anyMobileSheetOpen()).toBe(true);

    component.confirmCompleteSession();
    fixture.detectChanges();

    expect(component.session()?.status).toBe('Completed');
    expect(mobileChrome.darkBottomNav()).toBe(false);
    expect(el.querySelector('[data-mobile-open-session]')).toBeNull();
    expect(el.querySelector('[data-fullscreen-camera]')).toBeNull();
    const completedView = el.querySelector('[data-mobile-completed-session]') as HTMLElement;
    expect(completedView).not.toBeNull();
    expect(completedView.querySelector('[data-mobile-completed-summary]')).toBeNull();
    expect(completedView.querySelector('[data-mobile-completed-subtitle]')?.textContent).toContain(
      'Завершено',
    );
    expect(completedView.textContent).not.toContain('Експорт звіту');
    expect(completedView.textContent).toContain('Звірка');
    expect(completedView.textContent).toContain('Стрічка');
    // Defaults to Звірка tab matching desktop workspace
    expect(component.mobileCompletedTab()).toBe('remaining');
    expect(completedView.querySelector('app-inventory-mobile-remaining-list')).not.toBeNull();
  });

  it('closes stale manual and complete-confirmation mobile sheets when a remote poll marks session Completed', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    mockMobileViewport(true);
    const { fixture, component, spies } = setup();

    component.openMobileSheet('manual');
    component.confirmCompleteOpen.set(true);
    fixture.detectChanges();

    spies.getSession.mockReturnValueOnce(
      of({
        ...baseSession,
        status: 'Completed',
        completedAt: '2026-12-13T11:15:00Z',
      }),
    );

    vi.advanceTimersByTime(3000);
    fixture.detectChanges();

    expect(component.session()?.status).toBe('Completed');
    expect(component.activeMobileSheet()).toBeNull();
    expect(component.confirmCompleteOpen()).toBe(false);
  });

  it('computes multi-MVO and multi-subaccount scopes cleanly and preserves legacy fallback', () => {
    const { fixture, component } = setup({
      session: {
        ...baseSession,
        scopeMvo: null,
        scopeSubaccount: null,
        scopeMvos: ['Косінов С.В.', 'Мельник О.П.'],
        scopeSubaccounts: ['1014', '1016'],
      },
    });

    expect(component.scopeMvoList()).toEqual(['Косінов С.В.', 'Мельник О.П.']);
    expect(component.scopeSubaccountList()).toEqual(['1014', '1016']);

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('2 МВО · 2 рах.');
  });

  it('silently refreshes mobile session after mobile -> desktop -> mobile viewport resize', () => {
    let mediaChangeListener: ((event: MediaQueryListEvent) => void) | null = null;
    const originalSetupMatchMedia = window.matchMedia;
    const { fixture, component, spies } = setup();

    // Re-create with a controllable matchMedia listener
    fixture.destroy();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('max-width: 767px'),
        media: query,
        onchange: null,
        addEventListener: vi.fn((_type: string, cb: (e: MediaQueryListEvent) => void) => {
          mediaChangeListener = cb;
        }),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const f2 = TestBed.createComponent(InventoryScanPage);
    f2.detectChanges();
    const initialCalls = spies.getSession.mock.calls.length;
    expect(f2.componentInstance.isMobileViewport()).toBe(true);
    expect(f2.componentInstance.session()?.status).toBe('Open');

    // Resize to desktop (session gets completed on desktop)
    mediaChangeListener!({ matches: false } as MediaQueryListEvent);
    f2.detectChanges();
    expect(f2.componentInstance.isMobileViewport()).toBe(false);
    expect(spies.getSession).toHaveBeenCalledTimes(initialCalls);

    // Resize back to mobile: must silently refetch even though session() is already populated
    spies.getSession.mockReturnValueOnce(
      of({
        ...baseSession,
        status: 'Completed',
        completedAt: '2026-12-13T12:00:00Z',
      }),
    );
    mediaChangeListener!({ matches: true } as MediaQueryListEvent);
    f2.detectChanges();

    expect(spies.getSession).toHaveBeenCalledTimes(initialCalls + 1);
    expect(f2.componentInstance.session()?.status).toBe('Completed');
    expect(component).toBeDefined();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalSetupMatchMedia,
    });
  });

  it('plays audio cues for scan outcomes and errors while skipping 401', () => {
    const { component, spies } = setup();
    const scanAudio = TestBed.inject(ScanAudioFeedbackService);
    const unlockSpy = vi.spyOn(scanAudio, 'unlock').mockImplementation(() => undefined);
    const playOutcomeSpy = vi.spyOn(scanAudio, 'playOutcome').mockImplementation(() => undefined);
    const playErrorSpy = vi.spyOn(scanAudio, 'playError').mockImplementation(() => undefined);

    // Invalid format -> playError
    component.onManualPayloadInput('INVALID');
    component.submitManualScan(new Event('submit'));
    expect(unlockSpy).toHaveBeenCalledTimes(1);
    expect(playErrorSpy).toHaveBeenCalledTimes(1);
    expect(playOutcomeSpy).not.toHaveBeenCalled();

    // submitMobileManualScan unlocks audio
    unlockSpy.mockClear();
    component.openMobileSheet('manual');
    component.onManualPayloadInput(validPayload);
    component.submitMobileManualScan(new Event('submit'));
    expect(unlockSpy).toHaveBeenCalledTimes(1);
    expect(playOutcomeSpy).toHaveBeenLastCalledWith('Matched');

    // Camera / manual Matched, Duplicate, OutOfScopeMvo, OutOfScopeSubaccount -> playOutcome
    component.submitScanPayload(validPayload, 'camera');
    expect(playOutcomeSpy).toHaveBeenLastCalledWith('Matched');

    spies.recordScan.mockReturnValueOnce(
      of<RecordInventoryScanResponse>({ outcome: 'Duplicate', scan: existingScan }),
    );
    component.submitScanPayload(existingScan.payload, 'manual');
    expect(playOutcomeSpy).toHaveBeenLastCalledWith('Duplicate');

    spies.recordScan.mockReturnValueOnce(
      of<RecordInventoryScanResponse>({
        outcome: 'OutOfScopeMvo',
        scan: { ...existingScan, outcome: 'OutOfScopeMvo' },
      }),
    );
    component.submitScanPayload(foreignPayload, 'camera');
    expect(playOutcomeSpy).toHaveBeenLastCalledWith('OutOfScopeMvo');

    spies.recordScan.mockReturnValueOnce(
      of<RecordInventoryScanResponse>({
        outcome: 'OutOfScopeSubaccount',
        scan: { ...existingScan, outcome: 'OutOfScopeSubaccount' },
      }),
    );
    component.submitScanPayload(foreignPayload, 'camera');
    expect(playOutcomeSpy).toHaveBeenLastCalledWith('OutOfScopeSubaccount');

    // 400 / 404 / 409 -> playError
    for (const status of [400, 404, 409]) {
      spies.recordScan.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status })));
      component.submitScanPayload(validPayload, 'manual');
    }
    expect(playErrorSpy).toHaveBeenCalledTimes(4);

    // 401 -> skips playError
    spies.recordScan.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })));
    component.submitScanPayload(validPayload, 'manual');
    expect(playErrorSpy).toHaveBeenCalledTimes(4);
  });

  it('passes showAudioToggle=true and renders the fullscreen camera mute toggle on mobile open sessions', async () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
      getVideoTracks: () => [{ stop: stopTrack, getSettings: () => ({ deviceId: 'cam-1' }) }],
    } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { deviceId: 'cam-1', kind: 'videoinput', label: 'Back Main' },
        ]),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);

    const { fixture, component } = setup();
    await new Promise((resolve) => setTimeout(resolve, 25));
    fixture.detectChanges();

    expect(component.mobileScanner()?.showAudioToggle()).toBe(true);
    const muteBtn = (fixture.nativeElement as HTMLElement).querySelector('[data-audio-mute-btn]');
    expect(muteBtn).not.toBeNull();
    fixture.destroy();
  });

  it('opens PC-backed scan feed filter drawer in both active scans sheet and Completed mobile view', () => {
    const { fixture, component, spies } = setup({
      session: {
        ...baseSession,
        outOfScopeScans: 1,
        scans: [existingScan],
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    // 1. Active mobile scans sheet (opens on Звірка by default; switch to Стрічка)
    el.querySelector<HTMLButtonElement>('[data-mobile-progress-pill]')!.click();
    fixture.detectChanges();

    const scansSheet = el.querySelector('[data-mobile-scans-sheet]') as HTMLElement;
    expect(scansSheet).not.toBeNull();
    scansSheet.querySelector<HTMLButtonElement>('[data-mobile-sheet-tab="scans"]')!.click();
    fixture.detectChanges();
    expect(spies.getSessionScans).toHaveBeenCalledWith('session-1', {
      page: 1,
      pageSize: 50,
      sortBy: 'scannedAt',
      sortDir: 'desc',
    });

    scansSheet.querySelector<HTMLButtonElement>('[data-mobile-scan-filters-btn]')!.click();
    fixture.detectChanges();
    expect(scansSheet.querySelector('[data-mobile-scan-filters-panel]')).not.toBeNull();
    scansSheet
      .querySelector<HTMLButtonElement>('[data-mobile-scan-outcome-filter="matched"]')!
      .click();
    fixture.detectChanges();
    expect(spies.getSessionScans).toHaveBeenLastCalledWith('session-1', {
      outcome: 'matched',
      page: 1,
      pageSize: 50,
      sortBy: 'scannedAt',
      sortDir: 'desc',
    });

    // 2. Mobile Completed session view (switch from default Звірка to Стрічка)
    component.closeMobileSheet();
    component.session.set({
      ...baseSession,
      status: 'Completed',
      completedAt: '2026-12-13T12:00:00Z',
    });
    fixture.detectChanges();

    const completedView = el.querySelector('[data-mobile-completed-session]') as HTMLElement;
    expect(completedView).not.toBeNull();
    completedView.querySelector<HTMLButtonElement>('[data-mobile-completed-tab="scans"]')!.click();
    fixture.detectChanges();
    expect(completedView.querySelector('app-inventory-mobile-scan-feed')).not.toBeNull();

    spies.getSessionScans.mockClear();
    completedView.querySelector<HTMLButtonElement>('[data-mobile-scan-filters-btn]')!.click();
    fixture.detectChanges();
    completedView
      .querySelector<HTMLButtonElement>('[data-mobile-scan-outcome-filter="outofscope"]')!
      .click();
    fixture.detectChanges();
    expect(spies.getSessionScans).toHaveBeenCalledWith('session-1', {
      outcome: 'outofscope',
      page: 1,
      pageSize: 50,
      sortBy: 'scannedAt',
      sortDir: 'desc',
    });
  });

  it('opens remaining items tab from top progress pill, switches sheet tabs, and prefills manual UA1 payload', () => {
    const { fixture, component, spies } = setup();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-mobile-remaining-btn]')).toBeNull();

    const progressPill = el.querySelector<HTMLButtonElement>('[data-mobile-progress-pill]');
    expect(progressPill).not.toBeNull();

    progressPill!.click();
    fixture.detectChanges();

    expect(component.activeMobileSheet()).toBe('scans');
    expect(component.mobileScansSheetTab()).toBe('remaining');
    const sheet = el.querySelector('[data-mobile-scans-sheet]') as HTMLElement;
    expect(sheet).not.toBeNull();
    expect(sheet.querySelector('app-inventory-mobile-remaining-list')).not.toBeNull();
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      page: 1,
      pageSize: 50,
      sortBy: 'status',
      sortDir: 'desc',
    });

    // Switch to Скани tab and back to Залишилось
    sheet.querySelector<HTMLButtonElement>('[data-mobile-sheet-tab="scans"]')!.click();
    fixture.detectChanges();
    expect(component.mobileScansSheetTab()).toBe('scans');
    expect(sheet.querySelector('app-inventory-mobile-scan-feed')).not.toBeNull();

    sheet.querySelector<HTMLButtonElement>('[data-mobile-sheet-tab="remaining"]')!.click();
    fixture.detectChanges();
    expect(component.mobileScansSheetTab()).toBe('remaining');

    // Expanding remaining item and clicking Вручну on its unscanned tag prefills manual sheet
    sheet.querySelector<HTMLButtonElement>('[data-mobile-remaining-item] button[aria-expanded]')!.click();
    fixture.detectChanges();
    sheet.querySelector<HTMLButtonElement>('[data-mobile-remaining-tag-manual-btn]')!.click();
    fixture.detectChanges();

    expect(component.activeMobileSheet()).toBe('manual');
    expect(component.manualPayloadInput()).toBe('UA1:AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD');
    const manualSheet = el.querySelector('[data-mobile-manual-sheet]') as HTMLElement;
    expect(manualSheet).not.toBeNull();
    expect(manualSheet.querySelector('input')?.value).toBe('UA1:AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD');
  });

  it('increments mobileRemainingRefreshVersion and decrements remainingTagsCount on Matched scan', () => {
    const { fixture, component, spies } = setup();

    expect(component.remainingTagsCount()).toBe(3);
    expect(component.mobileRemainingRefreshVersion()).toBe(0);

    // Keep follow-up poll pending so we verify immediate local update before server confirmation
    const followUpPoll$ = new Subject<InventorySessionDetailDto>();
    spies.getSession.mockReturnValueOnce(followUpPoll$);

    component.submitScanPayload(validPayload, 'manual');
    fixture.detectChanges();

    expect(component.remainingTagsCount()).toBe(2);
    expect(component.mobileRemainingRefreshVersion()).toBe(1);

    // When follow-up poll confirms the exact same counts, no duplicate refreshVersion bump happens
    followUpPoll$.next({
      ...baseSession,
      matchedScans: 2,
      scans: [
        {
          scanId: 'scan-2',
          assetId: 'asset-2',
          payload: validPayload,
          code: '1014002',
          name: 'Ноутбук Lenovo',
          registeredForMvo: 'Іванчук М.І.',
          outcome: 'Matched',
          scannedByName: 'Оператор',
          scannedAt: '2026-12-13T10:06:00Z',
        },
        existingScan,
      ],
    });
    followUpPoll$.complete();
    fixture.detectChanges();

    expect(component.remainingTagsCount()).toBe(2);
    expect(component.mobileRemainingRefreshVersion()).toBe(1);
  });

  it('defaults Completed mobile view to Звірка in read-only mode and switches cleanly to Стрічка', () => {
    const { fixture, component, spies } = setup({
      session: {
        ...baseSession,
        status: 'Completed',
        completedAt: '2026-12-13T11:00:00Z',
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    const completedView = el.querySelector('[data-mobile-completed-session]') as HTMLElement;
    expect(completedView).not.toBeNull();
    expect(completedView.querySelector('[data-mobile-completed-tab="scans"]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Стрічка (1)',
    );
    expect(
      completedView.querySelector('[data-mobile-completed-tab="remaining"]')?.textContent?.trim(),
    ).toBe('Звірка');

    expect(component.mobileCompletedTab()).toBe('remaining');
    expect(completedView.querySelector('app-inventory-mobile-remaining-list')).not.toBeNull();
    expect(spies.getSessionItems).toHaveBeenCalledWith('session-1', {
      page: 1,
      pageSize: 50,
      sortBy: 'status',
      sortDir: 'desc',
    });
    expect(completedView.querySelectorAll('[data-mobile-remaining-manual-btn]').length).toBe(0);

    completedView.querySelector<HTMLButtonElement>('[data-mobile-completed-tab="scans"]')!.click();
    fixture.detectChanges();
    expect(component.mobileCompletedTab()).toBe('scans');
    expect(completedView.querySelector('app-inventory-mobile-scan-feed')).not.toBeNull();
  });

  it('shows unscanned warning with remaining count and percentage in mobile completion sheet and navigates to remaining tab', () => {
    const { fixture, component } = setup();
    const el = fixture.nativeElement as HTMLElement;

    component.requestCompleteConfirmation();
    fixture.detectChanges();

    const warning = el.querySelector('[data-mobile-complete-warning]') as HTMLElement;
    expect(warning).not.toBeNull();
    expect(warning.textContent).toContain('Не відскановано 3 із 4 міток (75%)');
    expect(warning.textContent).toContain('Знайдено: 1 (25%)');
    expect(el.querySelector('[data-mobile-complete-all-found]')).toBeNull();

    const viewRemainingBtn = warning.querySelector<HTMLButtonElement>(
      '[data-mobile-complete-view-remaining]',
    )!;
    viewRemainingBtn.click();
    fixture.detectChanges();

    expect(component.confirmCompleteOpen()).toBe(false);
    expect(component.activeMobileSheet()).toBe('scans');
    expect(component.mobileScansSheetTab()).toBe('remaining');
    expect(el.querySelector('[data-mobile-scans-sheet]')).not.toBeNull();
    expect(
      el.querySelector('[data-mobile-sheet-tab="remaining"]')?.getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('clamps non-zero remaining percentage to at least 1% on mobile completion sheet', () => {
    const { fixture, component } = setup({
      session: {
        ...baseSession,
        registeredInScopeAssets: 500,
        matchedScans: 499,
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    component.requestCompleteConfirmation();
    fixture.detectChanges();

    const warning = el.querySelector('[data-mobile-complete-warning]') as HTMLElement;
    expect(warning).not.toBeNull();
    expect(warning.textContent).toContain('Не відскановано 1 із 500 міток (1%)');
    expect(warning.textContent).toContain('Знайдено: 499 (99%)');
  });

  it('shows all-found confirmation strip when remaining tags count is zero', () => {
    const { fixture, component } = setup({
      session: {
        ...baseSession,
        registeredInScopeAssets: 4,
        matchedScans: 4,
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    component.requestCompleteConfirmation();
    fixture.detectChanges();

    expect(el.querySelector('[data-mobile-complete-warning]')).toBeNull();
    const allFound = el.querySelector('[data-mobile-complete-all-found]') as HTMLElement;
    expect(allFound).not.toBeNull();
    expect(allFound.textContent).toContain('Усі 4 міток знайдено (100%)');
  });

  it('shows neutral note when session has no registered QR tags', () => {
    const { fixture, component } = setup({
      session: {
        ...baseSession,
        registeredInScopeAssets: 0,
        matchedScans: 0,
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    component.requestCompleteConfirmation();
    fixture.detectChanges();

    expect(el.querySelector('[data-mobile-complete-warning]')).toBeNull();
    expect(el.querySelector('[data-mobile-complete-all-found]')).toBeNull();
    expect(el.querySelector('[data-mobile-complete-sheet]')?.textContent).toContain(
      'У межах цієї сесії немає зареєстрованих QR-міток',
    );
  });

  it('hides mobile reopen buttons for Operator in both completed view and actions sheet', () => {
    const { fixture, component } = setup({
      isAdmin: false,
      session: {
        ...baseSession,
        status: 'Completed',
        completedAt: '2026-12-13T11:00:00Z',
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-mobile-reopen-btn]')).toBeNull();

    component.openMobileSheet('actions');
    fixture.detectChanges();
    expect(el.querySelector('[data-mobile-actions-reopen-btn]')).toBeNull();
  });

  it('opens root-level reopen confirmation dialog for Admin on mobile, cancels without API call, confirms to transition to Open, and resumes 3s polling', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

    const { fixture, component, spies } = setup({
      isAdmin: true,
      session: {
        ...baseSession,
        status: 'Completed',
        completedAt: '2026-12-13T11:00:00Z',
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    // Polling does not fire while Completed
    expect(spies.getSession).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(spies.getSession).toHaveBeenCalledTimes(1);

    // Body no longer renders duplicate reopen button; open ⋯ actions sheet
    expect(el.querySelector('[data-mobile-reopen-btn]')).toBeNull();
    el.querySelector<HTMLButtonElement>('[data-mobile-actions-btn]')!.click();
    fixture.detectChanges();

    const reopenBtn = el.querySelector<HTMLButtonElement>('[data-mobile-actions-reopen-btn]');
    expect(reopenBtn).not.toBeNull();

    // Clicking actions sheet button closes sheet and opens root-level dialog WITHOUT calling API
    reopenBtn!.click();
    fixture.detectChanges();
    expect(spies.reopenSession).not.toHaveBeenCalled();
    expect(component.activeMobileSheet()).toBeNull();
    const dialog = el.querySelector<HTMLElement>('[data-reopen-dialog]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.closest('app-inventory-mobile-sheets')).toBeNull();

    // Cancel closes dialog without calling API
    el.querySelector<HTMLButtonElement>('[data-reopen-cancel-btn]')!.click();
    fixture.detectChanges();
    expect(spies.reopenSession).not.toHaveBeenCalled();
    expect(el.querySelector('[data-reopen-dialog]')).toBeNull();

    // Reopen dialog again and confirm
    el.querySelector<HTMLButtonElement>('[data-mobile-actions-btn]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-mobile-actions-reopen-btn]')!.click();
    fixture.detectChanges();

    spies.getSession.mockReturnValue(of({ ...baseSession, status: 'Open', completedAt: null }));
    el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
    fixture.detectChanges();

    expect(spies.reopenSession).toHaveBeenCalledTimes(1);
    expect(spies.reopenSession).toHaveBeenCalledWith('session-1');
    expect(el.querySelector('[data-reopen-dialog]')).toBeNull();
    expect(component.session()?.status).toBe('Open');
    expect(component.session()?.completedAt).toBeNull();
    expect(spies.showSuccess).toHaveBeenCalledWith({ title: 'Сесію відкрито знову' });
    expect(el.querySelector('[data-mobile-open-session]')).not.toBeNull();

    // Immediate sync poll after reopen + scheduled 3s poll resume
    expect(spies.getSession).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(3000);
    expect(spies.getSession).toHaveBeenCalledTimes(3);
  });

  it('surfaces reopen error cleanly inside mobile dialog and allows retry', () => {
    const reopenSession = vi
      .fn()
      .mockReturnValueOnce(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 500,
              error: { error: 'Тимчасова помилка' },
            }),
        ),
      )
      .mockReturnValueOnce(
        of<InventorySessionSummaryDto>({
          id: 'session-1',
          title: baseSession.title,
          scopeMvo: baseSession.scopeMvo,
          scopeSubaccount: baseSession.scopeSubaccount,
          status: 'Open',
          createdByName: baseSession.createdByName,
          startedAt: baseSession.startedAt,
          completedAt: null,
          totalScans: 1,
          matchedScans: 1,
          outOfScopeScans: 0,
          registeredInScopeAssets: 4,
          expectedLedgerRows: 12,
        }),
      );

    const { fixture, component, spies } = setup({
      isAdmin: true,
      reopenSessionImpl: reopenSession,
      session: {
        ...baseSession,
        status: 'Completed',
        completedAt: '2026-12-13T11:00:00Z',
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    // First attempt via actions sheet -> dialog fails -> error toast shown (no inline banner, 5xx uses fallback)
    component.openMobileSheet('actions');
    fixture.detectChanges();
    expect(el.querySelector('[data-mobile-actions-status]')?.textContent?.trim()).toBe('Завершено');
    expect(el.querySelector('[data-mobile-actions-status] .session-live-dot')).toBeNull();
    expect(el.querySelector('[data-mobile-actions-completed-at]')).not.toBeNull();

    el.querySelector<HTMLButtonElement>('[data-mobile-actions-reopen-btn]')!.click();
    fixture.detectChanges();
    const confirmBtn = el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!;
    confirmBtn.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-mobile-reopen-error]')).toBeNull();
    expect(spies.showError).toHaveBeenLastCalledWith({
      title: 'Не вдалося відкрити сесію знову.',
    });
    expect(confirmBtn.disabled).toBe(false);
    expect(el.querySelector('[data-mobile-actions-reopen-error]')).toBeNull();

    // Retry from dialog succeeds
    spies.getSession.mockReturnValue(of({ ...baseSession, status: 'Open', completedAt: null }));
    confirmBtn.click();
    fixture.detectChanges();

    expect(spies.reopenSession).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[data-reopen-dialog]')).toBeNull();
    expect(component.session()?.status).toBe('Open');
    expect(component.activeMobileSheet()).toBeNull();
    expect(spies.showSuccess).toHaveBeenLastCalledWith({ title: 'Сесію відкрито знову' });
  });

  it('closes mobile reopen dialog and cancels in-flight reopenSession on A -> B -> A session switch', () => {
    const reopenA$ = new Subject<InventorySessionSummaryDto>();
    const reopenSession = vi.fn().mockReturnValueOnce(reopenA$);
    const { fixture, component, paramMap$, spies } = setup({
      isAdmin: true,
      reopenSessionImpl: reopenSession,
      session: {
        ...baseSession,
        id: 'session-a',
        status: 'Completed',
        completedAt: '2026-12-13T11:00:00Z',
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    el.querySelector<HTMLButtonElement>('[data-mobile-actions-btn]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-mobile-actions-reopen-btn]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
    fixture.detectChanges();
    expect(component.reopenDialogOpen()).toBe(true);
    expect(reopenA$.observed).toBe(true);

    // Switch A -> B -> A while reopenA$ is in flight
    spies.getSession.mockReturnValue(
      of({ ...baseSession, id: 'session-b', status: 'Completed', completedAt: '2026-12-13T11:00:00Z' }),
    );
    paramMap$.next(convertToParamMap({ id: 'session-b' }));
    fixture.detectChanges();
    expect(component.reopenDialogOpen()).toBe(false);
    expect(el.querySelector('[data-reopen-dialog]')).toBeNull();

    spies.getSession.mockReturnValue(
      of({ ...baseSession, id: 'session-a', status: 'Completed', completedAt: '2026-12-13T11:00:00Z' }),
    );
    paramMap$.next(convertToParamMap({ id: 'session-a' }));
    fixture.detectChanges();

    expect(reopenA$.observed).toBe(false);
    reopenA$.next({
      id: 'session-a',
      title: baseSession.title,
      scopeMvo: baseSession.scopeMvo,
      scopeSubaccount: baseSession.scopeSubaccount,
      status: 'Open',
      createdByName: baseSession.createdByName,
      startedAt: baseSession.startedAt,
      completedAt: null,
      totalScans: 1,
      matchedScans: 1,
      outOfScopeScans: 0,
      registeredInScopeAssets: 4,
    });
    fixture.detectChanges();

    expect(spies.showSuccess).not.toHaveBeenCalled();
    expect(component.session()?.status).toBe('Completed');
  });

  it('closes mobile reopen dialog and transitions cleanly when a poll observes status Open', () => {
    const reopenSession = vi.fn().mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    const { fixture, component, spies } = setup({
      isAdmin: true,
      reopenSessionImpl: reopenSession,
      session: {
        ...baseSession,
        status: 'Completed',
        completedAt: '2026-12-13T11:00:00Z',
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    el.querySelector<HTMLButtonElement>('[data-mobile-actions-btn]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-mobile-actions-reopen-btn]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
    fixture.detectChanges();
    expect(spies.showError).toHaveBeenLastCalledWith({
      title: 'Не вдалося відкрити сесію знову.',
    });
    expect(component.reopenDialogOpen()).toBe(true);

    spies.getSession.mockReturnValueOnce(of({ ...baseSession, status: 'Open', completedAt: null }));
    component.refreshNow();
    fixture.detectChanges();

    expect(component.session()?.status).toBe('Open');
    expect(component.reopenDialogOpen()).toBe(false);
    expect(el.querySelector('[data-reopen-dialog]')).toBeNull();
  });

  it('suppresses 401 toasts on reopen dialog and confirmCompleteSession and emits error toast on complete failure', () => {
    const reopenSession = vi.fn().mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 401 })),
    );
    const completeSession = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })))
      .mockReturnValueOnce(
        throwError(
          () => new HttpErrorResponse({ status: 400, error: { error: 'Сесію вже закрито.' } }),
        ),
      );
    const { fixture, component, spies } = setup({
      isAdmin: true,
      reopenSessionImpl: reopenSession,
      completeSessionImpl: completeSession,
      session: {
        ...baseSession,
        status: 'Completed',
        completedAt: '2026-12-13T11:00:00Z',
      },
    });
    const el = fixture.nativeElement as HTMLElement;

    // 401 on reopen emits no error toast
    spies.showError.mockClear();
    component.openReopenDialog();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-reopen-confirm-btn]')!.click();
    fixture.detectChanges();
    expect(spies.showError).not.toHaveBeenCalled();

    // Switch session to Open and test confirmCompleteSession 401 suppression + 400 error toast
    component.closeReopenDialog();
    component.session.set({ ...baseSession, status: 'Open', completedAt: null });
    component.requestCompleteConfirmation();
    fixture.detectChanges();

    component.confirmCompleteSession();
    fixture.detectChanges();
    expect(spies.showError).not.toHaveBeenCalled();

    component.confirmCompleteSession();
    fixture.detectChanges();
    expect(el.querySelector('[data-mobile-complete-sheet] [role="alert"]')).toBeNull();
    expect(spies.showError).toHaveBeenLastCalledWith({
      title: 'Не вдалося завершити сесію інвентаризації',
      detail: 'Сесію вже закрито.',
    });
  });

  it('supports undo from mobile scan toast, 2-tap cancel in mobile feed & remaining list, and 404/401 handling', () => {
    vi.useFakeTimers();
    const nowIso = new Date().toISOString();
    const freshScan: InventoryScanItemDto = {
      ...existingScan,
      scanId: 'scan-fresh',
      scannedByUserId: 'user-1',
      scannedAt: nowIso,
    };
    const { fixture, component, spies } = setup({
      isAdmin: false,
      recordScanImpl: vi.fn().mockReturnValue(
        of<RecordInventoryScanResponse>({ outcome: 'Matched', scan: freshScan }),
      ),
    });
    spies.getSessionScans.mockReturnValue(
      of(
        makeScanFeedResponse({
          items: [
            {
              scanId: 'scan-fresh',
              assetId: 'asset-1',
              ledgerEntryId: 'entry-1',
              payload: freshScan.payload,
              code: '10140001',
              name: 'Ноутбук',
              actualMvo: 'Іванчук М.І.',
              subaccount: '1014',
              outcome: 'Matched',
              scannedByName: 'Оператор',
              scannedAt: nowIso,
              scannedByUserId: 'user-1',
            },
          ],
        }),
      ),
    );
    spies.getItemTags.mockReturnValue(
      of(
        makeItemTagsResponse({
          codes: [
            {
              codeGroupId: 'cg-1',
              code: '10140001',
              sourceRowCount: 1,
              registeredTagCount: 1,
              scannedTagCount: 1,
              assets: [
                {
                  assetId: 'asset-1',
                  payload: freshScan.payload,
                  isScanned: true,
                  scannedByName: 'Оператор',
                  scannedAt: nowIso,
                  scanId: 'scan-fresh',
                  scannedByUserId: 'user-1',
                },
              ],
            },
          ],
        }),
      ),
    );
    const el = fixture.nativeElement as HTMLElement;

    // 1. Mobile toast undo on Matched scan
    component.submitScanPayload(freshScan.payload, 'camera');
    fixture.detectChanges();
    const undoBtn = el.querySelector<HTMLButtonElement>('[data-mobile-scan-toast-undo]')!;
    expect(undoBtn).not.toBeNull();
    undoBtn.click();
    fixture.detectChanges();
    expect(spies.deleteScan).toHaveBeenCalledWith('session-1', 'scan-fresh');
    expect(component.mobileToastVisible()).toBe(false);
    expect(spies.showSuccess).toHaveBeenCalledWith({ title: 'Скан скасовано' });

    // 2. 2-tap cancel in mobile scan feed
    spies.deleteScan.mockClear();
    el.querySelector<HTMLButtonElement>('[data-mobile-progress-pill]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-mobile-sheet-tab="scans"]')!.click();
    fixture.detectChanges();
    const feedCancelBtn = el.querySelector<HTMLButtonElement>('[data-mobile-cancel-scan-btn]')!;
    expect(feedCancelBtn).not.toBeNull();
    feedCancelBtn.click();
    fixture.detectChanges();
    expect(spies.deleteScan).not.toHaveBeenCalled();
    const feedConfirmBtn = el.querySelector<HTMLButtonElement>('[data-mobile-cancel-scan-confirm]')!;
    expect(feedConfirmBtn.textContent).toContain('Точно?');
    feedConfirmBtn.click();
    fixture.detectChanges();
    expect(spies.deleteScan).toHaveBeenCalledWith('session-1', 'scan-fresh');

    // 3. 2-tap cancel in mobile remaining list expanded tag re-fetches tags and restores unscanned UI
    spies.deleteScan.mockClear();
    el.querySelector<HTMLButtonElement>('[data-mobile-sheet-tab="remaining"]')!.click();
    fixture.detectChanges();
    const remItem = el.querySelector<HTMLButtonElement>('[data-mobile-remaining-item] button')!;
    remItem.click();
    fixture.detectChanges();
    const tagCallsBeforeCancel = spies.getItemTags.mock.calls.length;
    expect(el.querySelector('[data-mobile-remaining-tag-row]')?.getAttribute('data-tag-scanned')).toBe('true');

    spies.getItemTags.mockReturnValueOnce(
      of(
        makeItemTagsResponse({
          codes: [
            {
              codeGroupId: 'cg-1',
              code: '10140001',
              sourceRowCount: 1,
              registeredTagCount: 1,
              scannedTagCount: 0,
              assets: [
                {
                  assetId: 'asset-1',
                  payload: freshScan.payload,
                  isScanned: false,
                  scannedByName: null,
                  scannedAt: null,
                  scanId: null,
                  scannedByUserId: null,
                },
              ],
            },
          ],
        }),
      ),
    );
    el.querySelector<HTMLButtonElement>('[data-mobile-cancel-scan-btn]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-mobile-cancel-scan-confirm]')!.click();
    fixture.detectChanges();
    expect(spies.deleteScan).toHaveBeenCalledWith('session-1', 'scan-fresh');
    expect(spies.getItemTags).toHaveBeenCalledTimes(tagCallsBeforeCancel + 1);
    expect(el.querySelector('[data-mobile-remaining-tag-row]')?.getAttribute('data-tag-scanned')).toBe('false');
    expect(el.querySelector('[data-mobile-remaining-tag-manual-btn]')).not.toBeNull();

    // 4. 404 shows info toast, 401 suppresses error toast
    spies.deleteScan.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })));
    component.cancelScan('scan-gone');
    expect(spies.showInfo).toHaveBeenCalledWith({ title: 'Скан уже скасовано' });

    spies.showError.mockClear();
    spies.deleteScan.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })));
    component.cancelScan('scan-unauth');
    expect(spies.showError).not.toHaveBeenCalled();
  });

  it('hides right-rail controls on camera error while keeping error-card and stopped-state manual input actions', async () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    const { fixture, component } = setup();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const fullscreenCamera = el.querySelector('[data-fullscreen-camera]') as HTMLElement;
    expect(fullscreenCamera).not.toBeNull();
    expect(component.mobileScanner()?.errorMessage()).not.toBeNull();

    expect(fullscreenCamera.querySelector('[data-mobile-autoscan-toggle]')).toBeNull();
    expect(fullscreenCamera.querySelector('[data-mobile-manual-btn]')).toBeNull();

    const errorManualBtn = Array.from(fullscreenCamera.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Ввести код UA1 вручну'),
    );
    expect(errorManualBtn).toBeDefined();
    errorManualBtn!.click();
    fixture.detectChanges();
    expect(component.activeMobileSheet()).toBe('manual');
    expect(el.querySelector('[data-mobile-manual-sheet]')).not.toBeNull();
    component.closeMobileSheet();
    fixture.detectChanges();

    // Standby view when camera is manually stopped still offers manual input
    component.stopMobileCamera();
    fixture.detectChanges();
    expect(el.querySelector('[data-mobile-camera-stopped]')).not.toBeNull();
    const stoppedManualBtn = el.querySelector<HTMLButtonElement>(
      '[data-mobile-stopped-manual-btn]',
    );
    expect(stoppedManualBtn).not.toBeNull();
    stoppedManualBtn!.click();
    fixture.detectChanges();
    expect(component.activeMobileSheet()).toBe('manual');
  });
});
