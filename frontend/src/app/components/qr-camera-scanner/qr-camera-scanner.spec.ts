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

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    });
    if (originalSecureContextDescriptor) {
      Object.defineProperty(window, 'isSecureContext', originalSecureContextDescriptor);
    }
    vi.restoreAllMocks();
  });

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
    await new Promise((resolve) => setTimeout(resolve, 20));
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
    await new Promise((resolve) => setTimeout(resolve, 20));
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
    await new Promise((resolve) => setTimeout(resolve, 20));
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
});
