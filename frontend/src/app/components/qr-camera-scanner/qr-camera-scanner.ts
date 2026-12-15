import {
  AfterViewInit,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  LucideAlertCircle,
  LucideCamera,
  LucideCheck,
  LucideQrCode,
  LucideRotateCw,
  LucideTriangleAlert,
} from '@lucide/angular';

const UA1_PAYLOAD_REGEX = /^UA1:[0-9A-Fa-f]{32}$/i;
const DETECT_INTERVAL_MS = 120; // ~8 FPS
const DETECTION_HOLD_MS = 900;
const FOREIGN_QR_HINT_MS = 1600;
const AUTO_SCAN_COOLDOWN_MS = 1500;
const MAX_CANVAS_DIMENSION = 640;

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<DetectedBarcode[]>;
}

interface BarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

type JsQrFunction = (
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst' },
) => { data: string } | null;

export interface CameraDeviceOption {
  deviceId: string;
  label: string;
}

@Component({
  selector: 'app-qr-camera-scanner',
  imports: [
    CommonModule,
    LucideCamera,
    LucideCheck,
    LucideQrCode,
    LucideRotateCw,
    LucideAlertCircle,
    LucideTriangleAlert,
  ],
  templateUrl: './qr-camera-scanner.html',
})
export class QrCameraScanner implements AfterViewInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly videoEl = viewChild<ElementRef<HTMLVideoElement>>('videoEl');

  readonly disabled = input(false);
  readonly scanned = output<string>();

  readonly starting = signal(true);
  readonly cameraActive = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly detectorEngine = signal<'native' | 'jsqr' | null>(null);

  readonly cameras = signal<CameraDeviceOption[]>([]);
  readonly selectedDeviceId = signal('');

  readonly autoScan = signal(false);
  readonly detectedPayload = signal<string | null>(null);
  readonly foreignQrDetected = signal(false);

  readonly canCapture = computed(
    () => this.cameraActive() && !this.disabled() && this.detectedPayload() !== null,
  );

  private destroyed = false;
  private activeStream: MediaStream | null = null;
  private detectTimerId: ReturnType<typeof setTimeout> | null = null;
  private nativeDetector: BarcodeDetectorLike | null = null;
  private jsQrFn: JsQrFunction | null = null;
  private offscreenCanvas: HTMLCanvasElement | null = null;
  private offscreenCtx: CanvasRenderingContext2D | null = null;

  private lastValidSeenAt = 0;
  private lastForeignSeenAt = 0;
  private readonly autoScanCooldowns = new Map<string, number>();

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.stopCamera();
    });
  }

  ngAfterViewInit(): void {
    void this.startCamera();
  }

  async startCamera(preferredDeviceId?: string): Promise<void> {
    if (this.destroyed) {
      return;
    }

    this.stopCamera();
    this.starting.set(true);
    this.errorMessage.set(null);
    this.detectedPayload.set(null);
    this.foreignQrDetected.set(false);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      this.starting.set(false);
      this.errorMessage.set(
        'Мобільні браузери дозволяють доступ до камери лише через HTTPS (Heroku) або localhost. Скористайтесь полем ручного вводу UA1:... вище.',
      );
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.starting.set(false);
      this.errorMessage.set(
        'Ваш браузер не підтримує доступ до камери. Скористайтесь ручним вводом або USB-сканером.',
      );
      return;
    }

    try {
      const stream = await this.acquireMediaStream(preferredDeviceId);

      if (this.destroyed) {
        this.releaseStream(stream);
        return;
      }

      this.activeStream = stream;
      const video = this.videoEl()?.nativeElement;
      if (!video) {
        this.stopCamera();
        this.starting.set(false);
        return;
      }

      video.srcObject = stream;
      await video.play();

      if (this.destroyed) {
        this.stopCamera();
        return;
      }

      const activeTrackDeviceId = stream.getVideoTracks()[0]?.getSettings().deviceId ?? '';
      if (activeTrackDeviceId) {
        this.selectedDeviceId.set(activeTrackDeviceId);
      }

      await this.loadAvailableCameras(activeTrackDeviceId);
      await this.ensureQrDetector();

      if (this.destroyed) {
        this.stopCamera();
        return;
      }

      this.cameraActive.set(true);
      this.starting.set(false);
      this.scheduleNextDetect();
    } catch (err: unknown) {
      this.stopCamera();
      this.starting.set(false);
      this.errorMessage.set(this.mapCameraError(err));
    }
  }

  stopCamera(): void {
    if (this.detectTimerId !== null) {
      clearTimeout(this.detectTimerId);
      this.detectTimerId = null;
    }

    if (this.activeStream) {
      this.releaseStream(this.activeStream);
      this.activeStream = null;
    }

    const video = this.videoEl()?.nativeElement;
    if (video && video.srcObject !== null) {
      try {
        video.pause();
      } catch {
        // Ignore in non-media test environments
      }
      video.srcObject = null;
    }

    this.cameraActive.set(false);
    this.detectedPayload.set(null);
    this.foreignQrDetected.set(false);
  }

  onCameraDeviceChange(deviceId: string): void {
    if (!deviceId || deviceId === this.selectedDeviceId()) {
      return;
    }
    this.selectedDeviceId.set(deviceId);
    void this.startCamera(deviceId);
  }

  onAutoScanToggle(checked: boolean): void {
    this.autoScan.set(checked);
  }

  captureDetected(): void {
    const payload = this.detectedPayload();
    if (!payload || this.disabled() || !this.cameraActive()) {
      return;
    }

    this.triggerHapticFeedback();
    this.scanned.emit(payload);
  }

  /**
   * Processes a single decoded QR string (exposed for deterministic unit testing).
   */
  handleDecodedValue(rawValue: string | null, now = Date.now()): void {
    const trimmed = rawValue?.trim() ?? '';

    if (trimmed && UA1_PAYLOAD_REGEX.test(trimmed)) {
      const normalized = trimmed.toUpperCase();
      this.lastValidSeenAt = now;
      this.detectedPayload.set(normalized);
      this.foreignQrDetected.set(false);

      if (this.autoScan() && !this.disabled()) {
        const lastEmittedAt = this.autoScanCooldowns.get(normalized) ?? 0;
        if (now - lastEmittedAt >= AUTO_SCAN_COOLDOWN_MS) {
          this.autoScanCooldowns.set(normalized, now);
          this.triggerHapticFeedback();
          this.scanned.emit(normalized);
        }
      }
      return;
    }

    if (trimmed) {
      this.lastForeignSeenAt = now;
      this.foreignQrDetected.set(true);
    } else if (this.foreignQrDetected() && now - this.lastForeignSeenAt > FOREIGN_QR_HINT_MS) {
      this.foreignQrDetected.set(false);
    }

    if (this.detectedPayload() !== null && now - this.lastValidSeenAt > DETECTION_HOLD_MS) {
      this.detectedPayload.set(null);
    }
  }

  private async acquireMediaStream(preferredDeviceId?: string): Promise<MediaStream> {
    const primaryConstraints: MediaStreamConstraints = {
      video: preferredDeviceId
        ? {
            deviceId: { exact: preferredDeviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
      audio: false,
    };

    try {
      return await navigator.mediaDevices.getUserMedia(primaryConstraints);
    } catch (err: unknown) {
      const errName = this.getErrorName(err);
      if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      throw err;
    }
  }

  private async loadAvailableCameras(activeDeviceId: string): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return;
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices
        .filter((d) => d.kind === 'videoinput' && d.deviceId)
        .map((d, index) => ({
          deviceId: d.deviceId,
          label: d.label.trim() || `Камера ${index + 1}`,
        }));

      this.cameras.set(videoInputs);
      if (!activeDeviceId && videoInputs.length > 0 && !this.selectedDeviceId()) {
        this.selectedDeviceId.set(videoInputs[0].deviceId);
      }
    } catch {
      // Non-fatal: keep default camera running
    }
  }

  private async ensureQrDetector(): Promise<void> {
    if (this.nativeDetector || this.jsQrFn) {
      return;
    }

    const nativeCtor = this.getNativeBarcodeDetectorCtor();
    if (nativeCtor) {
      try {
        const supported = nativeCtor.getSupportedFormats
          ? await nativeCtor.getSupportedFormats()
          : ['qr_code'];
        if (supported.includes('qr_code')) {
          this.nativeDetector = new nativeCtor({ formats: ['qr_code'] });
          this.detectorEngine.set('native');
          return;
        }
      } catch {
        // Fall through to lazy jsqr
      }
    }

    const mod = await import('jsqr');
    const resolved =
      typeof mod.default === 'function'
        ? mod.default
        : typeof (mod as unknown as { default?: { default?: JsQrFunction } }).default?.default ===
            'function'
          ? (mod as unknown as { default: { default: JsQrFunction } }).default.default
          : (mod as unknown as JsQrFunction);

    this.jsQrFn = resolved;
    this.detectorEngine.set('jsqr');
  }

  private scheduleNextDetect(): void {
    if (this.destroyed || !this.cameraActive()) {
      return;
    }

    this.detectTimerId = setTimeout(() => {
      void this.runDetectionStep();
    }, DETECT_INTERVAL_MS);
  }

  private async runDetectionStep(): Promise<void> {
    if (this.destroyed || !this.cameraActive()) {
      return;
    }

    try {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }

      const video = this.videoEl()?.nativeElement;
      if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
        return;
      }

      const decoded = await this.decodeFrame(video);
      this.handleDecodedValue(decoded);
    } catch {
      // Ignore transient frame decode errors and continue loop
    } finally {
      this.scheduleNextDetect();
    }
  }

  private async decodeFrame(video: HTMLVideoElement): Promise<string | null> {
    if (this.nativeDetector) {
      try {
        const barcodes = await this.nativeDetector.detect(video);
        const validMatch = barcodes.find(
          (b) => typeof b.rawValue === 'string' && UA1_PAYLOAD_REGEX.test(b.rawValue.trim()),
        );
        if (validMatch?.rawValue) {
          return validMatch.rawValue;
        }
        return barcodes.find((b) => typeof b.rawValue === 'string' && b.rawValue.trim())?.rawValue ?? null;
      } catch {
        // If native detector fails at runtime on this platform, switch lazily to jsQR
        this.nativeDetector = null;
        await this.ensureQrDetector();
      }
    }

    if (!this.jsQrFn) {
      return null;
    }

    const { width, height } = this.computeDownscaledSize(video.videoWidth, video.videoHeight);
    if (!this.offscreenCanvas) {
      this.offscreenCanvas = document.createElement('canvas');
      this.offscreenCtx = this.offscreenCanvas.getContext('2d', { willReadFrequently: true });
    }

    if (!this.offscreenCtx) {
      return null;
    }

    if (this.offscreenCanvas.width !== width || this.offscreenCanvas.height !== height) {
      this.offscreenCanvas.width = width;
      this.offscreenCanvas.height = height;
    }

    this.offscreenCtx.drawImage(video, 0, 0, width, height);
    const imageData = this.offscreenCtx.getImageData(0, 0, width, height);
    const result = this.jsQrFn(imageData.data, width, height, { inversionAttempts: 'dontInvert' });
    return result?.data ?? null;
  }

  private computeDownscaledSize(srcWidth: number, srcHeight: number): { width: number; height: number } {
    const maxDim = Math.max(srcWidth, srcHeight);
    if (maxDim <= MAX_CANVAS_DIMENSION) {
      return { width: srcWidth, height: srcHeight };
    }
    const scale = MAX_CANVAS_DIMENSION / maxDim;
    return {
      width: Math.max(1, Math.round(srcWidth * scale)),
      height: Math.max(1, Math.round(srcHeight * scale)),
    };
  }

  private getNativeBarcodeDetectorCtor(): BarcodeDetectorConstructor | null {
    if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
      return null;
    }
    return (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector ?? null;
  }

  private releaseStream(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }

  private triggerHapticFeedback(): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(60);
    }
  }

  private getErrorName(err: unknown): string {
    return typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name: unknown }).name)
      : '';
  }

  private mapCameraError(err: unknown): string {
    switch (this.getErrorName(err)) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
      case 'SecurityError':
        return 'Доступ до камери заборонено. Дозвольте камеру в налаштуваннях браузера та спробуйте ще раз.';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'Камеру на цьому пристрої не знайдено. Скористайтесь полем ручного вводу або USB-сканером.';
      case 'NotReadableError':
      case 'TrackStartError':
        return 'Камера зайнята іншою програмою. Закрийте її та натисніть «Спробувати ще раз».';
      default:
        return 'Не вдалося запустити камеру. Перевірте дозволи браузера або введіть код UA1:... вручну.';
    }
  }
}
