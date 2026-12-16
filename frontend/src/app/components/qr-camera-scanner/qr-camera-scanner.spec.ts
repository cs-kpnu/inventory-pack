import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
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
});
