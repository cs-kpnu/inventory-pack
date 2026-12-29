import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import {
  SCAN_AUDIO_MUTE_STORAGE_KEY,
  ScanAudioFeedbackService,
} from '../../services/scan-audio-feedback.service';
import { QrCameraScanner } from './qr-camera-scanner';

describe('QrCameraScanner', () => {
  const validPayload = 'UA1:11111111222233334444555555555555';

  const originalMediaDevices = navigator.mediaDevices;
  const originalSecureContextDescriptor = Object.getOwnPropertyDescriptor(
    window,
    'isSecureContext',
  );
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(
    window,
    'localStorage',
  );

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    });
    if (originalSecureContextDescriptor) {
      Object.defineProperty(window, 'isSecureContext', originalSecureContextDescriptor);
    }
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(window, 'localStorage', originalLocalStorageDescriptor);
    }
    vi.restoreAllMocks();
  });

  function mockMemoryLocalStorage(): Storage {
    const store = new Map<string, string>();
    const storage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => {
        store.delete(key);
      },
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
    };
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: storage,
    });
    return storage;
  }

  async function waitForCameraReady(component: QrCameraScanner): Promise<void> {
    for (let i = 0; i < 30; i++) {
      if (!component.starting()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  function mockSecureContext(isSecure: boolean): void {
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: isSecure,
    });
  }

  function mockCameraEnvironment(options?: {
    devices?: Array<{ deviceId: string; kind: string; label: string }>;
  }) {
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
      getVideoTracks: () => [
        {
          stop: stopTrack,
          getSettings: () => ({ deviceId: 'cam-main' }),
        },
      ],
    } as unknown as MediaStream;

    const getUserMedia = vi.fn().mockResolvedValue(fakeStream);
    const enumerateDevices = vi.fn().mockResolvedValue(
      options?.devices ?? [
        { deviceId: 'cam-main', kind: 'videoinput', label: 'Back Main Camera' },
        { deviceId: 'cam-wide', kind: 'videoinput', label: 'Back Ultra Wide' },
      ],
    );

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia, enumerateDevices },
    });

    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);

    return { stopTrack, getUserMedia, enumerateDevices };
  }

  it('shows Ukrainian HTTPS guidance when not in a secure context', async () => {
    mockSecureContext(false);

    TestBed.configureTestingModule({
      imports: [QrCameraScanner],
    });

    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('HTTPS');
    expect(fixture.componentInstance.cameraActive()).toBe(false);
  });

  it('starts camera, lists multiple lenses with the active lens selected, and stops tracks on destroy', async () => {
    mockSecureContext(true);
    const { stopTrack, getUserMedia, enumerateDevices } = mockCameraEnvironment({
      devices: [
        { deviceId: 'cam-front', kind: 'videoinput', label: 'Front Camera' },
        { deviceId: 'cam-main', kind: 'videoinput', label: 'Back Main Camera' },
        { deviceId: 'cam-wide', kind: 'videoinput', label: 'Back Ultra Wide' },
      ],
    });

    TestBed.configureTestingModule({
      imports: [QrCameraScanner],
    });

    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.detectChanges();
    await waitForCameraReady(fixture.componentInstance);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const selectEl = (fixture.nativeElement as HTMLElement).querySelector(
      'select',
    ) as HTMLSelectElement | null;

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(enumerateDevices).toHaveBeenCalledTimes(1);
    expect(component.cameras().length).toBe(3);
    expect(component.cameraActive()).toBe(true);
    expect(selectEl).not.toBeNull();
    expect(selectEl?.value).toBe('cam-main');

    fixture.destroy();
    expect(stopTrack).toHaveBeenCalled();
  });

  it('requires manual capture tap in default Tap-to-Capture mode and ignores foreign QR codes', async () => {
    mockSecureContext(true);
    mockCameraEnvironment();

    TestBed.configureTestingModule({
      imports: [QrCameraScanner],
    });

    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.detectChanges();
    await waitForCameraReady(fixture.componentInstance);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const emitted: string[] = [];
    component.scanned.subscribe((value) => emitted.push(value));

    // Foreign QR should never emit and should set hint
    component.handleDecodedValue('https://example.com/not-ua1', 1000);
    expect(emitted).toEqual([]);
    expect(component.foreignQrDetected()).toBe(true);
    expect(component.detectedPayload()).toBeNull();

    // Valid UA1 in Tap-to-Capture highlights code without auto-emitting
    component.handleDecodedValue(validPayload.toLowerCase(), 2000);
    expect(component.detectedPayload()).toBe(validPayload);
    expect(component.foreignQrDetected()).toBe(false);
    expect(emitted).toEqual([]);

    // Explicit tap emits payload
    component.captureDetected();
    expect(emitted).toEqual([validPayload]);

    fixture.destroy();
  });

  it('emits automatically in Auto-Scan mode with a 1.5s per-payload cooldown', async () => {
    mockSecureContext(true);
    mockCameraEnvironment();

    TestBed.configureTestingModule({
      imports: [QrCameraScanner],
    });

    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.detectChanges();
    await waitForCameraReady(fixture.componentInstance);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const emitted: string[] = [];
    component.scanned.subscribe((value) => emitted.push(value));

    component.onAutoScanToggle(true);

    // First detection emits immediately
    component.handleDecodedValue(validPayload, 10000);
    expect(emitted).toEqual([validPayload]);

    // Within 1.5s cooldown -> ignored
    component.handleDecodedValue(validPayload, 11000);
    expect(emitted).toEqual([validPayload]);

    // After 1.5s cooldown -> emits again
    component.handleDecodedValue(validPayload, 11600);
    expect(emitted).toEqual([validPayload, validPayload]);

    fixture.destroy();
  });

  it('pauses decoding and emission without stopping the MediaStream when paused=true', async () => {
    mockSecureContext(true);
    const { stopTrack } = mockCameraEnvironment();

    TestBed.configureTestingModule({
      imports: [QrCameraScanner],
    });

    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.componentRef.setInput('mode', 'fullscreen');
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const emitted: string[] = [];
    component.scanned.subscribe((value) => emitted.push(value));

    expect(component.cameraActive()).toBe(true);
    expect(component.autoScan()).toBe(true);

    fixture.componentRef.setInput('paused', true);
    fixture.detectChanges();

    component.handleDecodedValue(validPayload, 1000);
    expect(emitted).toEqual([]);
    expect(component.detectedPayload()).toBeNull();
    expect(component.cameraActive()).toBe(true);
    expect(stopTrack).not.toHaveBeenCalled();

    fixture.componentRef.setInput('paused', false);
    fixture.detectChanges();

    component.handleDecodedValue(validPayload, 2000);
    expect(emitted).toEqual([validPayload]);

    fixture.destroy();
    expect(stopTrack).toHaveBeenCalled();
  });

  it('persists and restores autoScan preference via localStorage when persistAutoScanKey is set', async () => {
    const key = 'test.qr.autoScan';
    const storage = mockMemoryLocalStorage();
    mockSecureContext(true);
    mockCameraEnvironment();

    TestBed.configureTestingModule({
      imports: [QrCameraScanner],
    });

    const fixture1 = TestBed.createComponent(QrCameraScanner);
    fixture1.componentRef.setInput('mode', 'fullscreen');
    fixture1.componentRef.setInput('persistAutoScanKey', key);
    fixture1.detectChanges();
    await waitForCameraReady(fixture1.componentInstance);

    expect(fixture1.componentInstance.autoScan()).toBe(true);
    fixture1.componentInstance.toggleAutoScan();
    expect(fixture1.componentInstance.autoScan()).toBe(false);
    expect(storage.getItem(key)).toBe('false');
    fixture1.destroy();

    const fixture2 = TestBed.createComponent(QrCameraScanner);
    fixture2.componentRef.setInput('mode', 'fullscreen');
    fixture2.componentRef.setInput('persistAutoScanKey', key);
    fixture2.detectChanges();
    await waitForCameraReady(fixture2.componentInstance);

    expect(fixture2.componentInstance.autoScan()).toBe(false);
    fixture2.destroy();
  });

  it('adapts fullscreen lens switcher for 1, 2, and 3+ cameras and emits requestManualInput on camera error', async () => {
    mockSecureContext(true);
    const { getUserMedia } = mockCameraEnvironment({
      devices: [
        { deviceId: 'cam-main', kind: 'videoinput', label: 'Back Main' },
        { deviceId: 'cam-wide', kind: 'videoinput', label: 'Back Wide' },
      ],
    });

    TestBed.configureTestingModule({
      imports: [QrCameraScanner],
    });

    // 2 cameras: clicking switch cycles immediately without opening popover
    const fixture2 = TestBed.createComponent(QrCameraScanner);
    fixture2.componentRef.setInput('mode', 'fullscreen');
    fixture2.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture2.detectChanges();

    const switchBtn2 = (fixture2.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-switch-camera-btn]',
    );
    expect(switchBtn2).not.toBeNull();
    switchBtn2!.click();
    fixture2.detectChanges();

    expect(fixture2.componentInstance.lensMenuOpen()).toBe(false);
    expect(fixture2.componentInstance.selectedDeviceId()).toBe('cam-wide');
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    fixture2.destroy();

    // 3 cameras: clicking switch opens popover with camera labels
    mockCameraEnvironment({
      devices: [
        { deviceId: 'cam-main', kind: 'videoinput', label: 'Back Main (1x)' },
        { deviceId: 'cam-wide', kind: 'videoinput', label: 'Back Wide (0.5x)' },
        { deviceId: 'cam-front', kind: 'videoinput', label: 'Front Camera' },
      ],
    });

    const fixture3 = TestBed.createComponent(QrCameraScanner);
    fixture3.componentRef.setInput('mode', 'fullscreen');
    fixture3.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture3.detectChanges();

    const switchBtn3 = (fixture3.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-switch-camera-btn]',
    );
    switchBtn3!.click();
    fixture3.detectChanges();

    const menu = (fixture3.nativeElement as HTMLElement).querySelector('[data-lens-picker-menu]');
    expect(menu).not.toBeNull();
    expect(menu?.textContent).toContain('Back Main (1x)');
    expect(menu?.textContent).toContain('Back Wide (0.5x)');
    expect(menu?.textContent).toContain('Front Camera');
    fixture3.destroy();

    // Fullscreen error card emits requestManualInput
    mockSecureContext(false);
    const fixtureErr = TestBed.createComponent(QrCameraScanner);
    fixtureErr.componentRef.setInput('mode', 'fullscreen');
    let manualRequested = 0;
    fixtureErr.componentInstance.requestManualInput.subscribe(() => manualRequested++);
    fixtureErr.detectChanges();
    await fixtureErr.whenStable();
    fixtureErr.detectChanges();

    const manualBtn = Array.from(
      (fixtureErr.nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((b) => b.textContent?.includes('Ввести код UA1 вручну'));
    expect(manualBtn).toBeDefined();
    manualBtn!.click();
    expect(manualRequested).toBe(1);
    fixtureErr.destroy();
  });

  it('releases stale MediaStream if an older startCamera call resolves after a newer one', async () => {
    mockSecureContext(true);
    const stopStaleTrack = vi.fn();
    const stopFreshTrack = vi.fn();
    let resolveFirst!: (stream: MediaStream) => void;
    const firstStreamPromise = new Promise<MediaStream>((resolve) => {
      resolveFirst = resolve;
    });
    const staleStream = {
      getTracks: () => [{ stop: stopStaleTrack }],
      getVideoTracks: () => [{ stop: stopStaleTrack, getSettings: () => ({ deviceId: 'cam-1' }) }],
    } as unknown as MediaStream;
    const freshStream = {
      getTracks: () => [{ stop: stopFreshTrack }],
      getVideoTracks: () => [{ stop: stopFreshTrack, getSettings: () => ({ deviceId: 'cam-2' }) }],
    } as unknown as MediaStream;

    const getUserMedia = vi
      .fn()
      .mockReturnValueOnce(firstStreamPromise)
      .mockResolvedValueOnce(freshStream);
    const enumerateDevices = vi.fn().mockResolvedValue([]);

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia, enumerateDevices },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);

    TestBed.configureTestingModule({ imports: [QrCameraScanner] });
    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.detectChanges();

    // Start a second camera request before the first resolves
    const secondStart = fixture.componentInstance.startCamera('cam-2');
    await secondStart;
    expect(fixture.componentInstance.cameraActive()).toBe(true);
    expect(fixture.componentInstance.selectedDeviceId()).toBe('cam-2');

    // Now the stale first request resolves; its tracks must be stopped immediately
    resolveFirst(staleStream);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(stopStaleTrack).toHaveBeenCalledTimes(1);
    expect(stopFreshTrack).not.toHaveBeenCalled();

    fixture.destroy();
    expect(stopFreshTrack).toHaveBeenCalled();
  });

  it('falls back to jsQR permanently when native BarcodeDetector throws at runtime', async () => {
    const originalBarcodeDetector = (window as unknown as { BarcodeDetector?: unknown })
      .BarcodeDetector;
    const detectSpy = vi.fn().mockRejectedValue(new Error('Unsupported GPU frame'));

    class FailingBarcodeDetector {
      static getSupportedFormats = vi.fn().mockResolvedValue(['qr_code']);
      detect = detectSpy;
    }
    (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector = FailingBarcodeDetector;

    try {
      mockSecureContext(true);
      mockCameraEnvironment();

      TestBed.configureTestingModule({ imports: [QrCameraScanner] });
      const fixture = TestBed.createComponent(QrCameraScanner);
      fixture.detectChanges();
      await waitForCameraReady(fixture.componentInstance);

      expect(fixture.componentInstance.detectorEngine()).toBe('native');

      const fakeVideo = { videoWidth: 320, videoHeight: 240 } as HTMLVideoElement;
      await (
        fixture.componentInstance as unknown as {
          decodeFrame: (video: HTMLVideoElement) => Promise<string | null>;
        }
      ).decodeFrame(fakeVideo);

      expect(detectSpy).toHaveBeenCalledTimes(1);
      expect(fixture.componentInstance.detectorEngine()).toBe('jsqr');

      fixture.destroy();
    } finally {
      if (originalBarcodeDetector === undefined) {
        delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
      } else {
        (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector =
          originalBarcodeDetector;
      }
    }
  });

  it('hides torch button when active track lacks torch capability or getCapabilities throws', async () => {
    mockSecureContext(true);
    const stopTrack = vi.fn();
    let capabilitiesBehavior: 'false' | 'throws' = 'false';
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
      getVideoTracks: () => [
        {
          stop: stopTrack,
          getSettings: () => ({ deviceId: 'cam-main' }),
          getCapabilities: () => {
            if (capabilitiesBehavior === 'throws') {
              throw new Error('Track ended');
            }
            return { torch: false };
          },
          applyConstraints: vi.fn().mockResolvedValue(undefined),
        },
      ],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { deviceId: 'cam-main', kind: 'videoinput', label: 'Back Main' },
        ]),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);

    TestBed.configureTestingModule({ imports: [QrCameraScanner] });

    const fullscreenFixture = TestBed.createComponent(QrCameraScanner);
    fullscreenFixture.componentRef.setInput('mode', 'fullscreen');
    fullscreenFixture.detectChanges();
    await waitForCameraReady(fullscreenFixture.componentInstance);
    fullscreenFixture.detectChanges();

    expect(fullscreenFixture.componentInstance.torchSupported()).toBe(false);
    expect(
      (fullscreenFixture.nativeElement as HTMLElement).querySelector('[data-torch-toggle-btn]'),
    ).toBeNull();
    fullscreenFixture.destroy();

    capabilitiesBehavior = 'throws';
    const inlineFixture = TestBed.createComponent(QrCameraScanner);
    inlineFixture.componentRef.setInput('mode', 'inline');
    inlineFixture.detectChanges();
    await waitForCameraReady(inlineFixture.componentInstance);
    inlineFixture.detectChanges();

    expect(inlineFixture.componentInstance.torchSupported()).toBe(false);
    expect(
      (inlineFixture.nativeElement as HTMLElement).querySelector('[data-torch-toggle-btn]'),
    ).toBeNull();
    inlineFixture.destroy();
  });

  it('toggles torch via DOM clicks in fullscreen and inline modes and resets on pause, visibilitychange, lens switch, stop, and destroy', async () => {
    mockSecureContext(true);

    const stopMain = vi.fn();
    const applyMainConstraints = vi.fn().mockResolvedValue(undefined);
    const mainTrack = {
      readyState: 'live',
      stop: stopMain,
      getSettings: () => ({ deviceId: 'cam-main' }),
      getCapabilities: () => ({ torch: true }),
      applyConstraints: applyMainConstraints,
    };
    const mainStream = {
      getTracks: () => [mainTrack],
      getVideoTracks: () => [mainTrack],
    } as unknown as MediaStream;

    const stopWide = vi.fn();
    const applyWideConstraints = vi.fn().mockResolvedValue(undefined);
    const wideTrack = {
      readyState: 'live',
      stop: stopWide,
      getSettings: () => ({ deviceId: 'cam-wide' }),
      getCapabilities: () => ({}),
      applyConstraints: applyWideConstraints,
    };
    const wideStream = {
      getTracks: () => [wideTrack],
      getVideoTracks: () => [wideTrack],
    } as unknown as MediaStream;

    const getUserMedia = vi.fn().mockImplementation((constraints: MediaStreamConstraints) => {
      const video = constraints.video as MediaTrackConstraints;
      const exactId =
        typeof video === 'object' && video?.deviceId && typeof video.deviceId === 'object'
          ? (video.deviceId as ConstrainDOMStringParameters).exact
          : undefined;
      return Promise.resolve(exactId === 'cam-wide' ? wideStream : mainStream);
    });

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([
          { deviceId: 'cam-main', kind: 'videoinput', label: 'Back Main' },
          { deviceId: 'cam-wide', kind: 'videoinput', label: 'Back Ultra Wide' },
          { deviceId: 'cam-front', kind: 'videoinput', label: 'Front Camera' },
        ]),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);

    TestBed.configureTestingModule({ imports: [QrCameraScanner] });

    // 1. Fullscreen mode: DOM click closes lens menu, stops propagation, toggles ON/OFF, resets on pause/visibilitychange/lens switch
    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.componentRef.setInput('mode', 'fullscreen');
    fixture.detectChanges();
    await waitForCameraReady(fixture.componentInstance);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;
    const torchBtn = host.querySelector<HTMLButtonElement>('[data-torch-toggle-btn]');
    expect(component.torchSupported()).toBe(true);
    expect(component.torchEnabled()).toBe(false);
    expect(torchBtn).not.toBeNull();
    expect(torchBtn!.getAttribute('aria-pressed')).toBe('false');

    // Open lens menu and verify clicking torch button closes it without bubbling to outer container
    component.lensMenuOpen.set(true);
    const parentClickSpy = vi.fn();
    host.addEventListener('click', parentClickSpy);

    applyMainConstraints.mockClear();
    torchBtn!.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    expect(parentClickSpy).not.toHaveBeenCalled();
    expect(component.lensMenuOpen()).toBe(false);
    expect(applyMainConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    expect(component.torchEnabled()).toBe(true);
    expect(torchBtn!.getAttribute('aria-pressed')).toBe('true');

    torchBtn!.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    expect(applyMainConstraints).toHaveBeenLastCalledWith({ advanced: [{ torch: false }] });
    expect(component.torchEnabled()).toBe(false);

    // Enable torch via DOM click, then pause -> turns off hardware torch and keeps torchSupported true
    torchBtn!.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    expect(component.torchEnabled()).toBe(true);

    applyMainConstraints.mockClear();
    fixture.componentRef.setInput('paused', true);
    fixture.detectChanges();
    expect(component.torchEnabled()).toBe(false);
    expect(component.torchSupported()).toBe(true);
    expect(applyMainConstraints).toHaveBeenCalledWith({ advanced: [{ torch: false }] });
    expect(torchBtn!.disabled).toBe(true);

    // Resume, enable torch, then hide tab (document:visibilitychange) -> turns off hardware torch
    fixture.componentRef.setInput('paused', false);
    fixture.detectChanges();
    torchBtn!.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    expect(component.torchEnabled()).toBe(true);

    const originalHiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    applyMainConstraints.mockClear();
    try {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      fixture.detectChanges();
      expect(component.torchEnabled()).toBe(false);
      expect(applyMainConstraints).toHaveBeenCalledWith({ advanced: [{ torch: false }] });
    } finally {
      if (originalHiddenDescriptor) {
        Object.defineProperty(document, 'hidden', originalHiddenDescriptor);
      } else {
        delete (document as unknown as { hidden?: boolean }).hidden;
      }
    }

    // Re-enable torch, then switch to ultra-wide lens without torch
    torchBtn!.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    expect(component.torchEnabled()).toBe(true);

    applyMainConstraints.mockClear();
    component.selectCameraLens('cam-wide');
    await waitForCameraReady(component);
    fixture.detectChanges();

    expect(applyMainConstraints).toHaveBeenCalledWith({ advanced: [{ torch: false }] });
    expect(stopMain).toHaveBeenCalled();
    expect(component.torchEnabled()).toBe(false);
    expect(component.torchSupported()).toBe(false);
    expect(host.querySelector('[data-torch-toggle-btn]')).toBeNull();
    host.removeEventListener('click', parentClickSpy);
    fixture.destroy();

    // 2. Inline mode renders compact header button, toggles via DOM click, and resets on destroy
    applyMainConstraints.mockClear();
    const inlineFixture = TestBed.createComponent(QrCameraScanner);
    inlineFixture.componentRef.setInput('mode', 'inline');
    inlineFixture.detectChanges();
    await waitForCameraReady(inlineFixture.componentInstance);
    inlineFixture.detectChanges();

    const inlineBtn = (inlineFixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-torch-toggle-btn]',
    );
    expect(inlineBtn).not.toBeNull();
    expect(inlineBtn!.textContent).toContain('Ліхтарик');

    inlineBtn!.click();
    await Promise.resolve();
    await Promise.resolve();
    inlineFixture.detectChanges();
    expect(inlineFixture.componentInstance.torchEnabled()).toBe(true);
    expect(inlineBtn!.getAttribute('aria-pressed')).toBe('true');

    applyMainConstraints.mockClear();
    inlineFixture.destroy();
    expect(applyMainConstraints).toHaveBeenCalledWith({ advanced: [{ torch: false }] });
  });

  it('handles applyConstraints failures and serializes rapid pause/resume mid-toggle without desync', async () => {
    mockSecureContext(true);

    let resolveInFlightOn!: () => void;
    let resolveInFlightCleanup!: () => void;
    const applyConstraints = vi
      .fn()
      // 1st call: enableContinuousAutofocus
      .mockResolvedValueOnce(undefined)
      // 2nd call: toggleTorch fails
      .mockRejectedValueOnce(new DOMException('Torch unsupported', 'NotSupportedError'))
      // 3rd call: toggleTorch ON in-flight during rapid pause/resume
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveInFlightOn = resolve;
          }),
      )
      // 4th call: stale cleanup turnOffTrackTorch
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveInFlightCleanup = resolve;
          }),
      )
      // 5th+ call: subsequent clean toggle ON
      .mockResolvedValue(undefined);

    const stopTrack = vi.fn();
    const track = {
      readyState: 'live',
      stop: stopTrack,
      getSettings: () => ({ deviceId: 'cam-main' }),
      getCapabilities: () => ({ torch: true }),
      applyConstraints,
    };
    const fakeStream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { deviceId: 'cam-main', kind: 'videoinput', label: 'Back Main' },
        ]),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);

    TestBed.configureTestingModule({ imports: [QrCameraScanner] });
    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.componentRef.setInput('mode', 'fullscreen');
    fixture.detectChanges();
    await waitForCameraReady(fixture.componentInstance);
    fixture.detectChanges();

    const component = fixture.componentInstance;

    // 1. Rejected applyConstraints leaves torchEnabled false and clears torchBusy
    await component.toggleTorch();
    expect(component.torchEnabled()).toBe(false);
    expect(component.torchBusy()).toBe(false);

    // 2. Rapid pause -> resume while torch ON is still in flight:
    // torchBusy MUST stay true until both the stale ON and its OFF cleanup settle
    const pendingToggle = component.toggleTorch();
    expect(component.torchBusy()).toBe(true);

    fixture.componentRef.setInput('paused', true);
    fixture.detectChanges();
    expect(component.torchBusy()).toBe(true);

    fixture.componentRef.setInput('paused', false);
    fixture.detectChanges();
    expect(component.torchBusy()).toBe(true);

    // Concurrent toggle while still busy must be ignored (no overlapping applyConstraints)
    await component.toggleTorch();
    expect(applyConstraints).toHaveBeenCalledTimes(3);

    // Resolve stale ON -> triggers awaited OFF cleanup; torchBusy stays true until cleanup settles
    resolveInFlightOn();
    await Promise.resolve();
    await Promise.resolve();
    expect(component.torchEnabled()).toBe(false);
    expect(component.torchBusy()).toBe(true);
    expect(applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ torch: false }] });

    // Resolve cleanup -> torchBusy clears cleanly
    resolveInFlightCleanup();
    await pendingToggle;
    expect(component.torchEnabled()).toBe(false);
    expect(component.torchBusy()).toBe(false);

    // 3. Subsequent toggle now works and leaves hardware + UI in sync
    await component.toggleTorch();
    expect(component.torchEnabled()).toBe(true);
    expect(applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ torch: true }] });

    fixture.destroy();
  });

  it('renders fullscreen audio mute button only when showAudioToggle is true, toggles ScanAudioFeedbackService, and stops propagation', async () => {
    const storage = mockMemoryLocalStorage();
    mockSecureContext(true);
    mockCameraEnvironment({
      devices: [{ deviceId: 'cam-main', kind: 'videoinput', label: 'Back Main' }],
    });

    TestBed.configureTestingModule({ imports: [QrCameraScanner] });
    const scanAudio = TestBed.inject(ScanAudioFeedbackService);

    // Hidden by default (showAudioToggle = false)
    const defaultFixture = TestBed.createComponent(QrCameraScanner);
    defaultFixture.componentRef.setInput('mode', 'fullscreen');
    defaultFixture.detectChanges();
    await waitForCameraReady(defaultFixture.componentInstance);
    defaultFixture.detectChanges();

    expect(
      (defaultFixture.nativeElement as HTMLElement).querySelector('[data-audio-mute-btn]'),
    ).toBeNull();
    defaultFixture.destroy();

    // Visible when showAudioToggle = true even if showStopButton=false, torchSupported=false, and single camera
    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.componentRef.setInput('mode', 'fullscreen');
    fixture.componentRef.setInput('showAudioToggle', true);
    fixture.detectChanges();
    await waitForCameraReady(fixture.componentInstance);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const muteBtn = host.querySelector<HTMLButtonElement>('[data-audio-mute-btn]');
    expect(muteBtn).not.toBeNull();
    expect(muteBtn!.getAttribute('aria-pressed')).toBe('false');
    expect(muteBtn!.querySelector('svg[lucideVolume2]')).not.toBeNull();

    const parentClickSpy = vi.fn();
    host.addEventListener('click', parentClickSpy);

    // toggleAudioMute closes lensMenuOpen and stops propagation
    fixture.componentInstance.lensMenuOpen.set(true);
    muteBtn!.click();
    fixture.detectChanges();

    expect(parentClickSpy).not.toHaveBeenCalled();
    expect(fixture.componentInstance.lensMenuOpen()).toBe(false);
    expect(scanAudio.muted()).toBe(true);
    expect(storage.getItem(SCAN_AUDIO_MUTE_STORAGE_KEY)).toBe('true');
    expect(muteBtn!.getAttribute('aria-pressed')).toBe('true');
    expect(muteBtn!.querySelector('svg[lucideVolumeX]')).not.toBeNull();

    muteBtn!.click();
    fixture.detectChanges();
    expect(scanAudio.muted()).toBe(false);
    expect(storage.getItem(SCAN_AUDIO_MUTE_STORAGE_KEY)).toBe('false');
    expect(muteBtn!.getAttribute('aria-pressed')).toBe('false');

    // captureDetected unlocks audio
    const unlockSpy = vi.spyOn(scanAudio, 'unlock').mockImplementation(() => undefined);
    fixture.componentInstance.detectedPayload.set(validPayload);
    fixture.componentInstance.captureDetected();
    expect(unlockSpy).toHaveBeenCalledTimes(1);

    host.removeEventListener('click', parentClickSpy);
    fixture.destroy();
  });

  it('omits static reticle frames in fullscreen and inline modes and projects dynamic BarcodeDetector polygon', async () => {
    const originalBarcodeDetector = (window as unknown as { BarcodeDetector?: unknown })
      .BarcodeDetector;
    const detectSpy = vi.fn().mockResolvedValue([
      {
        rawValue: validPayload,
        cornerPoints: [
          { x: 1100, y: 700 },
          { x: 1300, y: 700 },
          { x: 1300, y: 900 },
          { x: 1100, y: 900 },
        ],
      },
    ]);

    class FakeBarcodeDetector {
      static getSupportedFormats = vi.fn().mockResolvedValue(['qr_code']);
      detect = detectSpy;
    }
    (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector = FakeBarcodeDetector;

    try {
      mockSecureContext(true);
      mockCameraEnvironment();

      TestBed.configureTestingModule({ imports: [QrCameraScanner] });

      // Fullscreen mode: no static square reticle or sweep line
      const fixture = TestBed.createComponent(QrCameraScanner);
      fixture.componentRef.setInput('mode', 'fullscreen');
      fixture.detectChanges();
      await waitForCameraReady(fixture.componentInstance);
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      expect(host.querySelector('.animate-scan-sweep')).toBeNull();
      expect(host.innerHTML).not.toContain('min(54vw,208px)');
      expect(host.querySelector('[data-qr-dynamic-overlay]')).toBeNull();

      const video = host.querySelector('video')!;
      Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1600 });
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1000 });
      Object.defineProperty(video, 'clientWidth', { configurable: true, value: 400 });
      Object.defineProperty(video, 'clientHeight', { configurable: true, value: 500 });

      // object-cover: scale = max(400/1600, 500/1000) = 0.5, offsetX = (400 - 800)/2 = -200, offsetY = 0
      // bottom-right QR [1100..1300, 700..900] -> [350..450, 350..450]
      await (
        fixture.componentInstance as unknown as {
          runDetectionStep: () => Promise<void>;
        }
      ).runDetectionStep();
      fixture.detectChanges();

      const overlay = host.querySelector('[data-qr-dynamic-overlay]');
      const polygon = host.querySelector('[data-qr-polygon]');
      expect(overlay).not.toBeNull();
      expect(overlay!.getAttribute('viewBox')).toBe('0 0 400 500');
      expect(polygon).not.toBeNull();
      expect(polygon!.getAttribute('points')).toBe('350,350 450,350 450,450 350,450');
      expect(polygon!.getAttribute('stroke')).toBe('#34D399');

      // Reproject on window resize
      Object.defineProperty(video, 'clientWidth', { configurable: true, value: 800 });
      Object.defineProperty(video, 'clientHeight', { configurable: true, value: 500 });
      window.dispatchEvent(new Event('resize'));
      fixture.detectChanges();
      expect(overlay!.getAttribute('viewBox')).toBe('0 0 800 500');
      expect(polygon!.getAttribute('points')).toBe('550,350 650,350 650,450 550,450');

      // Feedback tones override stroke color
      fixture.componentRef.setInput('reticleFeedback', 'sky');
      fixture.detectChanges();
      expect(polygon!.getAttribute('stroke')).toBe('#38BDF8');

      fixture.componentRef.setInput('reticleFeedback', 'amber');
      fixture.detectChanges();
      expect(polygon!.getAttribute('stroke')).toBe('#FBBF24');

      fixture.componentRef.setInput('reticleFeedback', 'red');
      fixture.detectChanges();
      expect(polygon!.getAttribute('stroke')).toBe('#F87171');

      fixture.componentRef.setInput('reticleFeedback', 'emerald');
      fixture.detectChanges();
      expect(polygon!.getAttribute('stroke')).toBe('#34D399');

      // Foreign QR turns polygon amber even if a valid QR was previously held
      fixture.componentRef.setInput('reticleFeedback', null);
      fixture.componentInstance.handleDecodedValue('https://example.com/other', Date.now(), [
        { x: 1000, y: 600 },
        { x: 1200, y: 600 },
        { x: 1200, y: 800 },
        { x: 1000, y: 800 },
      ]);
      fixture.detectChanges();
      expect(polygon!.getAttribute('stroke')).toBe('#FBBF24');

      // Pausing clears polygon immediately
      fixture.componentRef.setInput('paused', true);
      fixture.detectChanges();
      expect(fixture.componentInstance.detectedPolygon()).toBeNull();
      expect(host.querySelector('[data-qr-polygon]')).toBeNull();

      // Resuming and re-detecting restores polygon; stopCamera clears it
      fixture.componentRef.setInput('paused', false);
      fixture.detectChanges();
      fixture.componentInstance.handleDecodedValue(validPayload, Date.now(), [
        { x: 1000, y: 600 },
        { x: 1200, y: 600 },
        { x: 1200, y: 800 },
        { x: 1000, y: 800 },
      ]);
      fixture.detectChanges();
      expect(host.querySelector('[data-qr-polygon]')).not.toBeNull();

      fixture.componentInstance.stopCamera();
      fixture.detectChanges();
      expect(fixture.componentInstance.detectedPolygon()).toBeNull();
      expect(host.querySelector('[data-qr-polygon]')).toBeNull();
      fixture.destroy();

      // Inline mode: no static square frame
      const inlineFixture = TestBed.createComponent(QrCameraScanner);
      inlineFixture.componentRef.setInput('mode', 'inline');
      inlineFixture.detectChanges();
      await waitForCameraReady(inlineFixture.componentInstance);
      inlineFixture.detectChanges();

      const inlineHost = inlineFixture.nativeElement as HTMLElement;
      expect(inlineHost.innerHTML).not.toContain('w-44 h-44');
      expect(inlineHost.innerHTML).not.toContain('sm:w-48 sm:h-48');
      inlineFixture.destroy();
    } finally {
      if (originalBarcodeDetector === undefined) {
        delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
      } else {
        (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector =
          originalBarcodeDetector;
      }
    }
  });

  it('tracks jsQR ROI polygon coordinates in inline mode, keeps polygon during cooldown, and clears after timeout', async () => {
    vi.useFakeTimers();
    mockSecureContext(true);
    mockCameraEnvironment();

    TestBed.configureTestingModule({ imports: [QrCameraScanner] });
    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.componentRef.setInput('mode', 'inline');
    fixture.detectChanges();

    // Flush async camera startup under fake timers
    await vi.advanceTimersByTimeAsync(10);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;
    const video = host.querySelector('video')!;
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1000 });
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1000 });
    Object.defineProperty(video, 'clientWidth', { configurable: true, value: 500 });
    Object.defineProperty(video, 'clientHeight', { configurable: true, value: 500 });

    const jsQrSpy = vi.fn().mockReturnValue({
      data: validPayload,
      location: {
        topLeftCorner: { x: 224, y: 224 },
        topRightCorner: { x: 448, y: 224 },
        bottomRightCorner: { x: 448, y: 448 },
        bottomLeftCorner: { x: 224, y: 448 },
      },
    });
    const fakeCtx = {
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4) }),
    };

    const internals = component as unknown as {
      nativeDetector: unknown;
      jsQrFn: unknown;
      offscreenCanvas: HTMLCanvasElement;
      offscreenCtx: typeof fakeCtx;
      jsQrFrameCount: number;
      decodeFrame: (v: HTMLVideoElement) => Promise<{ rawValue: string; quad: unknown } | null>;
    };
    internals.nativeDetector = null;
    internals.jsQrFn = jsQrSpy;
    internals.offscreenCanvas = { width: 0, height: 0 } as HTMLCanvasElement;
    internals.offscreenCtx = fakeCtx;
    internals.jsQrFrameCount = 0;

    // Frame 1 uses center ROI: roiSize = round(1000 * 0.68) = 680, sx = sy = 160, dw = dh = 448
    // Bottom-right corner of ROI maps from (224..448, 224..448) -> video (500..840, 500..840)
    // Video 1000x1000 in 500x500 container (scale 0.5) -> SVG (250..420, 250..420)
    const decoded = await internals.decodeFrame(video);
    expect(decoded?.rawValue).toBe(validPayload);

    component.onAutoScanToggle(true);
    const emitted: string[] = [];
    component.scanned.subscribe((v) => emitted.push(v));

    component.handleDecodedValue(
      decoded!.rawValue,
      10000,
      decoded!.quad as Parameters<QrCameraScanner['handleDecodedValue']>[2],
    );
    fixture.detectChanges();

    const polygon = host.querySelector('[data-qr-polygon]');
    expect(polygon).not.toBeNull();
    expect(polygon!.getAttribute('points')).toBe('250,250 420,250 420,420 250,420');
    expect(emitted.length).toBe(1);

    // Switch jsQR mock to return null so subsequent detection ticks do not refresh the hold timer
    jsQrSpy.mockReturnValue(null);

    // During auto-scan duplicate cooldown, polygon stays updated and hold timer resets
    await vi.advanceTimersByTimeAsync(400);
    component.handleDecodedValue(validPayload, 10400, [
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 300, y: 300 },
      { x: 100, y: 300 },
    ]);
    fixture.detectChanges();
    expect(emitted.length).toBe(1);
    expect(host.querySelector('[data-qr-polygon]')!.getAttribute('points')).toBe(
      '50,50 150,50 150,150 50,150',
    );

    // After 550ms without another detection, polygon clears cleanly
    await vi.advanceTimersByTimeAsync(560);
    fixture.detectChanges();
    expect(component.detectedPolygon()).toBeNull();
    expect(host.querySelector('[data-qr-polygon]')).toBeNull();

    fixture.destroy();
  });

  it('prefers the valid UA1 barcode quad when BarcodeDetector returns multiple QR codes in one frame', async () => {
    const originalBarcodeDetector = (window as unknown as { BarcodeDetector?: unknown })
      .BarcodeDetector;
    const detectSpy = vi.fn().mockResolvedValue([
      {
        rawValue: 'https://example.com/foreign',
        cornerPoints: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
      },
      {
        rawValue: validPayload,
        cornerPoints: [
          { x: 400, y: 200 },
          { x: 600, y: 200 },
          { x: 600, y: 400 },
          { x: 400, y: 400 },
        ],
      },
    ]);

    class MultiBarcodeDetector {
      static getSupportedFormats = vi.fn().mockResolvedValue(['qr_code']);
      detect = detectSpy;
    }
    (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector = MultiBarcodeDetector;

    try {
      mockSecureContext(true);
      mockCameraEnvironment();

      TestBed.configureTestingModule({ imports: [QrCameraScanner] });
      const fixture = TestBed.createComponent(QrCameraScanner);
      fixture.componentRef.setInput('mode', 'fullscreen');
      fixture.detectChanges();
      await waitForCameraReady(fixture.componentInstance);
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      const video = host.querySelector('video')!;
      Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: 800 });
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: 600 });
      Object.defineProperty(video, 'clientWidth', { configurable: true, value: 400 });
      Object.defineProperty(video, 'clientHeight', { configurable: true, value: 300 });

      await (
        fixture.componentInstance as unknown as { runDetectionStep: () => Promise<void> }
      ).runDetectionStep();
      fixture.detectChanges();

      expect(fixture.componentInstance.detectedPayload()).toBe(validPayload);
      const polygon = host.querySelector('[data-qr-polygon]');
      expect(polygon).not.toBeNull();
      expect(polygon!.getAttribute('points')).toBe('200,100 300,100 300,200 200,200');
      expect(polygon!.getAttribute('stroke')).toBe('#34D399');

      fixture.destroy();
    } finally {
      if (originalBarcodeDetector === undefined) {
        delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
      } else {
        (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector =
          originalBarcodeDetector;
      }
    }
  });

  it('keeps foreign QR amber during emerald feedback and clears polygon when switching to a null quad', async () => {
    mockSecureContext(true);
    mockCameraEnvironment();

    TestBed.configureTestingModule({ imports: [QrCameraScanner] });
    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.componentRef.setInput('mode', 'inline');
    fixture.detectChanges();
    await waitForCameraReady(fixture.componentInstance);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const video = host.querySelector('video')!;
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 400 });
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 400 });
    Object.defineProperty(video, 'clientWidth', { configurable: true, value: 400 });
    Object.defineProperty(video, 'clientHeight', { configurable: true, value: 400 });

    const component = fixture.componentInstance;
    fixture.componentRef.setInput('reticleFeedback', 'emerald');
    component.handleDecodedValue('https://example.com/not-ua1', 10000, [
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 150, y: 150 },
      { x: 50, y: 150 },
    ]);
    fixture.detectChanges();

    const polygon = host.querySelector('[data-qr-polygon]');
    expect(polygon).not.toBeNull();
    expect(polygon!.getAttribute('stroke')).toBe('#FBBF24');

    // Valid QR with quad renders emerald
    component.handleDecodedValue(validPayload, 10200, [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 200 },
      { x: 100, y: 200 },
    ]);
    fixture.detectChanges();
    expect(host.querySelector('[data-qr-polygon]')!.getAttribute('stroke')).toBe('#34D399');

    // Transition to foreign QR with quad = null clears previous polygon immediately
    component.handleDecodedValue('https://example.com/no-bounds', 10300, null);
    fixture.detectChanges();
    expect(component.detectedPolygon()).toBeNull();
    expect(host.querySelector('[data-qr-polygon]')).toBeNull();

    fixture.destroy();
  });

  it('ignores stale decodeFrame resolution after stopCamera/destroy and avoids duplicate loops on camera switch', async () => {
    const originalBarcodeDetector = (window as unknown as { BarcodeDetector?: unknown })
      .BarcodeDetector;
    let resolveStaleDetect!: (val: Array<{ rawValue: string; boundingBox: { x: number; y: number; width: number; height: number } }>) => void;
    const detectSpy = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStaleDetect = resolve;
        }),
    );

    class DeferredBarcodeDetector {
      static getSupportedFormats = vi.fn().mockResolvedValue(['qr_code']);
      detect = detectSpy;
    }
    (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector = DeferredBarcodeDetector;

    try {
      mockSecureContext(true);
      mockCameraEnvironment();

      TestBed.configureTestingModule({ imports: [QrCameraScanner] });
      const fixture = TestBed.createComponent(QrCameraScanner);
      fixture.componentRef.setInput('mode', 'fullscreen');
      fixture.detectChanges();
      await waitForCameraReady(fixture.componentInstance);
      fixture.detectChanges();

      const component = fixture.componentInstance;
      const emitted: string[] = [];
      component.scanned.subscribe((v) => emitted.push(v));

      const host = fixture.nativeElement as HTMLElement;
      const video = host.querySelector('video')!;
      Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: 400 });
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: 400 });
      Object.defineProperty(video, 'clientWidth', { configurable: true, value: 400 });
      Object.defineProperty(video, 'clientHeight', { configurable: true, value: 400 });

      const internals = component as unknown as {
        runDetectionStep: () => Promise<void>;
        detectTimerId: ReturnType<typeof setTimeout> | null;
      };

      // 1. Stale decode resolving after camera switch must not emit or replace the active loop timer
      const firstStep = internals.runDetectionStep();
      await component.startCamera('cam-wide');
      const timerAfterSwitch = internals.detectTimerId;
      expect(timerAfterSwitch).not.toBeNull();

      resolveStaleDetect([
        { rawValue: validPayload, boundingBox: { x: 10, y: 10, width: 100, height: 100 } },
      ]);
      await firstStep;
      fixture.detectChanges();

      expect(emitted).toEqual([]);
      expect(component.detectedPolygon()).toBeNull();
      expect(internals.detectTimerId).toBe(timerAfterSwitch);

      // 2. Stale decode resolving after stopCamera() leaves no polygon and no timer
      const secondStep = internals.runDetectionStep();
      component.stopCamera();
      expect(internals.detectTimerId).toBeNull();

      resolveStaleDetect([
        { rawValue: validPayload, boundingBox: { x: 20, y: 20, width: 100, height: 100 } },
      ]);
      await secondStep;
      fixture.detectChanges();

      expect(emitted).toEqual([]);
      expect(component.detectedPolygon()).toBeNull();
      expect(internals.detectTimerId).toBeNull();

      fixture.destroy();
    } finally {
      if (originalBarcodeDetector === undefined) {
        delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
      } else {
        (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector =
          originalBarcodeDetector;
      }
    }
  });

  it('reprojects polygon on ResizeObserver notifications and disconnects on stopCamera and destroy', async () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    let resizeCallback: (() => void) | null = null;
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();

    class FakeResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe = observeSpy;
      disconnect = disconnectSpy;
    }
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;

    try {
      mockSecureContext(true);
      mockCameraEnvironment();

      TestBed.configureTestingModule({ imports: [QrCameraScanner] });
      const fixture = TestBed.createComponent(QrCameraScanner);
      fixture.componentRef.setInput('mode', 'inline');
      fixture.detectChanges();
      await waitForCameraReady(fixture.componentInstance);
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      const video = host.querySelector('video')!;
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1000 });
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1000 });
      Object.defineProperty(video, 'clientWidth', { configurable: true, value: 500 });
      Object.defineProperty(video, 'clientHeight', { configurable: true, value: 500 });

      expect(observeSpy).toHaveBeenCalledWith(video);
      expect(resizeCallback).not.toBeNull();

      fixture.componentInstance.handleDecodedValue(validPayload, 10000, [
        { x: 200, y: 200 },
        { x: 400, y: 200 },
        { x: 400, y: 400 },
        { x: 200, y: 400 },
      ]);
      fixture.detectChanges();
      expect(host.querySelector('[data-qr-polygon]')!.getAttribute('points')).toBe(
        '100,100 200,100 200,200 100,200',
      );

      Object.defineProperty(video, 'clientWidth', { configurable: true, value: 250 });
      Object.defineProperty(video, 'clientHeight', { configurable: true, value: 250 });
      resizeCallback!();
      fixture.detectChanges();
      expect(host.querySelector('[data-qr-polygon]')!.getAttribute('points')).toBe(
        '50,50 100,50 100,100 50,100',
      );

      fixture.componentInstance.stopCamera();
      expect(disconnectSpy).toHaveBeenCalledTimes(1);

      await fixture.componentInstance.startCamera('cam-wide');
      fixture.destroy();
      expect(disconnectSpy).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it('shows green polygon without auto-emitting in manual mode and emits on captureDetected()', async () => {
    mockSecureContext(true);
    mockCameraEnvironment();

    TestBed.configureTestingModule({ imports: [QrCameraScanner] });
    const fixture = TestBed.createComponent(QrCameraScanner);
    fixture.componentRef.setInput('mode', 'inline');
    fixture.componentRef.setInput('defaultAutoScan', false);
    fixture.detectChanges();
    await waitForCameraReady(fixture.componentInstance);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;
    const video = host.querySelector('video')!;
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 400 });
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 400 });
    Object.defineProperty(video, 'clientWidth', { configurable: true, value: 400 });
    Object.defineProperty(video, 'clientHeight', { configurable: true, value: 400 });

    const emitted: string[] = [];
    component.scanned.subscribe((v) => emitted.push(v));

    expect(component.autoScan()).toBe(false);
    component.handleDecodedValue(validPayload, 10000, [
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 300, y: 300 },
      { x: 100, y: 300 },
    ]);
    fixture.detectChanges();

    const polygon = host.querySelector('[data-qr-polygon]');
    expect(polygon).not.toBeNull();
    expect(polygon!.getAttribute('stroke')).toBe('#34D399');
    expect(polygon!.getAttribute('points')).toBe('100,100 300,100 300,300 100,300');
    expect(emitted).toEqual([]);
    expect(component.canCapture()).toBe(true);

    component.captureDetected();
    expect(emitted).toEqual([validPayload]);

    fixture.destroy();
  });
});
