import {
  AfterViewInit,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  OnInit,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  LucideAlertCircle,
  LucideCamera,
  LucideCameraOff,
  LucideCheck,
  LucideFlashlight,
  LucideFlashlightOff,
  LucideQrCode,
  LucideRotateCw,
  LucideSwitchCamera,
  LucideTriangleAlert,
  LucideVolume2,
  LucideVolumeX,
} from '@lucide/angular';
import { ScanAudioFeedbackService } from '../../services/scan-audio-feedback.service';
import {
  extractNativeBarcodeQuad,
  JsQrLocation,
  mapJsQrLocationToVideo,
  projectVideoQuadToCoverSvg,
  QrPoint,
  QrProjectedPolygon,
  QrQuad,
} from './qr-polygon.util';

const UA1_PAYLOAD_REGEX = /^UA1:[0-9A-Fa-f]{32}$/i;
const NATIVE_DETECT_INTERVAL_MS = 65; // ~15 FPS for hardware BarcodeDetector
const JSQR_DETECT_INTERVAL_MS = 100; // ~10 FPS for jsQR center-ROI decode (leaves frame budget for 60fps UI)
const DETECTION_HOLD_MS = 900;
const POLYGON_HOLD_MS = 550;
const FOREIGN_QR_HINT_MS = 1600;
const AUTO_SCAN_COOLDOWN_MS = 1500;
const LENS_TOAST_MS = 1600;
const MAX_CANVAS_DIMENSION = 448;
const ROI_CROP_RATIO = 0.68;
const FULL_FRAME_FALLBACK_EVERY_N = 3;

export type ReticleFeedbackTone = 'emerald' | 'amber' | 'sky' | 'red' | null;

interface DetectedBarcode {
  rawValue?: string;
  cornerPoints?: ReadonlyArray<QrPoint>;
  boundingBox?: DOMRectReadOnly | { x: number; y: number; width: number; height: number } | null;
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
) => { data: string; location?: JsQrLocation } | null;

interface DecodedFrameResult {
  readonly rawValue: string;
  readonly quad: QrQuad | null;
}

export interface CameraDeviceOption {
  deviceId: string;
  label: string;
}

@Component({
  selector: 'app-qr-camera-scanner',
  imports: [
    CommonModule,
    LucideCamera,
    LucideCameraOff,
    LucideCheck,
    LucideFlashlight,
    LucideFlashlightOff,
    LucideQrCode,
    LucideRotateCw,
    LucideSwitchCamera,
    LucideAlertCircle,
    LucideTriangleAlert,
    LucideVolume2,
    LucideVolumeX,
  ],
  templateUrl: './qr-camera-scanner.html',
  host: {
    class: 'block w-full',
    '[class.h-full]': "mode() === 'fullscreen'",
    '(document:visibilitychange)': 'onVisibilityChange()',
    '(window:resize)': 'reprojectLastQuad()',
  },
})
export class QrCameraScanner implements OnInit, AfterViewInit {
  private readonly destroyRef = inject(DestroyRef);
  protected readonly scanAudio = inject(ScanAudioFeedbackService);
  private readonly videoEl = viewChild<ElementRef<HTMLVideoElement>>('videoEl');

  readonly disabled = input(false);
  readonly mode = input<'inline' | 'fullscreen'>('inline');
  readonly paused = input(false);
  readonly defaultAutoScan = input<boolean | null>(null);
  readonly persistAutoScanKey = input<string | null>(null);
  readonly reticleFeedback = input<ReticleFeedbackTone>(null);
  readonly showStopButton = input(false);
  readonly showAudioToggle = input(false);

  readonly scanned = output<string>();
  readonly requestManualInput = output<void>();
  readonly requestStopCamera = output<void>();

  readonly starting = signal(true);
  readonly cameraActive = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly detectorEngine = signal<'native' | 'jsqr' | null>(null);

  readonly cameras = signal<CameraDeviceOption[]>([]);
  readonly selectedDeviceId = signal('');

  readonly autoScan = signal(false);
  readonly detectedPayload = signal<string | null>(null);
  readonly foreignQrDetected = signal(false);
  readonly detectedPolygon = signal<QrProjectedPolygon | null>(null);
  private readonly polygonIsForeign = signal(false);

  readonly lensMenuOpen = signal(false);
  readonly lensToast = signal<string | null>(null);

  readonly torchSupported = signal(false);
  readonly torchEnabled = signal(false);
  readonly torchBusy = signal(false);

  readonly canCapture = computed(
    () =>
      this.cameraActive() &&
      !this.disabled() &&
      !this.paused() &&
      this.detectedPayload() !== null,
  );

  readonly polygonColors = computed(() => {
    if (this.polygonIsForeign()) {
      return { stroke: '#FBBF24', fill: 'rgba(251, 191, 36, 0.14)' };
    }
    switch (this.reticleFeedback()) {
      case 'sky':
        return { stroke: '#38BDF8', fill: 'rgba(56, 189, 248, 0.14)' };
      case 'amber':
        return { stroke: '#FBBF24', fill: 'rgba(251, 191, 36, 0.14)' };
      case 'red':
        return { stroke: '#F87171', fill: 'rgba(248, 113, 113, 0.16)' };
      case 'emerald':
      default:
        return { stroke: '#34D399', fill: 'rgba(16, 185, 129, 0.14)' };
    }
  });

  private destroyed = false;
  private startGeneration = 0;
  private torchGeneration = 0;
  private activeStream: MediaStream | null = null;
  private detectTimerId: ReturnType<typeof setTimeout> | null = null;
  private polygonClearTimerId: ReturnType<typeof setTimeout> | null = null;
  private lensToastTimerId: ReturnType<typeof setTimeout> | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private nativeDetector: BarcodeDetectorLike | null = null;
  private nativeDetectorFailed = false;
  private jsQrFn: JsQrFunction | null = null;
  private offscreenCanvas: HTMLCanvasElement | null = null;
  private offscreenCtx: CanvasRenderingContext2D | null = null;

  private lastValidSeenAt = 0;
  private lastForeignSeenAt = 0;
  private lastVideoQuad: QrQuad | null = null;
  private jsQrFrameCount = 0;
  private readonly autoScanCooldowns = new Map<string, number>();

  constructor() {
    effect(() => {
      if (this.paused()) {
        this.lensMenuOpen.set(false);
        this.detectedPayload.set(null);
        this.foreignQrDetected.set(false);
        this.clearDetectTimer();
        this.clearDetectedPolygon();
        this.resetTorchOnPause();
      } else {
        untracked(() => this.scheduleNextDetect());
      }
    });

    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.clearLensToastTimer();
      this.stopCamera();
    });
  }

  ngOnInit(): void {
    this.initializeAutoScanPreference();
  }

  ngAfterViewInit(): void {
    void this.startCamera();
  }

  async startCamera(preferredDeviceId?: string): Promise<void> {
    if (this.destroyed) {
      return;
    }

    this.stopCamera();
    const generation = ++this.startGeneration;
    this.starting.set(true);
    this.errorMessage.set(null);
    this.detectedPayload.set(null);
    this.foreignQrDetected.set(false);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      this.starting.set(false);
      this.errorMessage.set(
        'Мобільні браузери дозволяють доступ до камери лише через HTTPS (Heroku) або localhost. Скористайтесь ручним вводом коду UA1:...',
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

      if (this.isStaleStart(generation)) {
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

      if (this.isStaleStart(generation)) {
        this.releaseStream(stream);
        return;
      }

      const videoTrack = stream.getVideoTracks()[0];
      await this.enableContinuousAutofocus(videoTrack);

      if (this.isStaleStart(generation)) {
        this.releaseStream(stream);
        return;
      }

      const activeTrackDeviceId = videoTrack?.getSettings().deviceId ?? '';
      if (activeTrackDeviceId) {
        this.selectedDeviceId.set(activeTrackDeviceId);
      }

      const supportsTorch = this.detectTorchSupport(videoTrack);

      await this.loadAvailableCameras(activeTrackDeviceId);
      await this.ensureQrDetector();

      if (this.isStaleStart(generation)) {
        this.releaseStream(stream);
        return;
      }

      this.torchSupported.set(supportsTorch);
      this.torchEnabled.set(false);
      this.torchBusy.set(false);
      this.observeVideoResize(video);
      this.cameraActive.set(true);
      this.starting.set(false);
      this.scheduleNextDetect();
    } catch (err: unknown) {
      if (this.isStaleStart(generation)) {
        return;
      }
      this.stopCamera();
      this.starting.set(false);
      this.errorMessage.set(this.mapCameraError(err));
    }
  }

  stopCamera(): void {
    this.startGeneration++;
    this.torchGeneration++;

    this.clearDetectTimer();

    this.disconnectResizeObserver();
    this.clearDetectedPolygon();

    if (this.activeStream) {
      if (this.torchEnabled()) {
        void this.turnOffTrackTorch(this.activeStream.getVideoTracks()[0]);
      }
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
    this.torchSupported.set(false);
    this.torchEnabled.set(false);
    this.torchBusy.set(false);
    this.detectedPayload.set(null);
    this.foreignQrDetected.set(false);
  }

  async toggleTorch(event?: Event): Promise<void> {
    event?.stopPropagation();
    this.lensMenuOpen.set(false);

    if (
      this.destroyed ||
      !this.cameraActive() ||
      !this.torchSupported() ||
      this.torchBusy() ||
      this.paused()
    ) {
      return;
    }

    const track = this.activeStream?.getVideoTracks()[0];
    if (!track || track.readyState === 'ended' || typeof track.applyConstraints !== 'function') {
      this.torchSupported.set(false);
      this.torchEnabled.set(false);
      return;
    }

    const next = !this.torchEnabled();
    const generation = ++this.torchGeneration;
    const streamGeneration = this.startGeneration;
    this.torchBusy.set(true);

    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });

      if (
        this.destroyed ||
        generation !== this.torchGeneration ||
        streamGeneration !== this.startGeneration
      ) {
        if (next) {
          await this.turnOffTrackTorch(track);
        }
        return;
      }

      this.torchEnabled.set(next);
    } catch {
      // Non-fatal: some camera drivers advertise torch in capabilities but reject applyConstraints
    } finally {
      if (!this.destroyed && streamGeneration === this.startGeneration) {
        this.torchBusy.set(false);
      }
    }
  }

  onVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.hidden) {
      this.resetTorchOnPause();
    }
  }

  onCameraDeviceChange(deviceId: string): void {
    if (!deviceId || deviceId === this.selectedDeviceId()) {
      return;
    }
    this.selectedDeviceId.set(deviceId);
    void this.startCamera(deviceId);
  }

  onSwitchCameraClick(event?: Event): void {
    event?.stopPropagation();
    const list = this.cameras();
    if (list.length <= 1) {
      return;
    }

    if (list.length === 2) {
      const currentIdx = list.findIndex((c) => c.deviceId === this.selectedDeviceId());
      const next = list[(currentIdx + 1) % list.length];
      if (next) {
        this.selectCameraLens(next.deviceId);
      }
      return;
    }

    this.lensMenuOpen.update((open) => !open);
  }

  selectCameraLens(deviceId: string): void {
    this.lensMenuOpen.set(false);
    if (!deviceId || deviceId === this.selectedDeviceId()) {
      return;
    }

    const chosen = this.cameras().find((c) => c.deviceId === deviceId);
    this.onCameraDeviceChange(deviceId);
    if (chosen) {
      this.showLensToast(chosen.label);
    }
  }

  closeLensMenu(): void {
    if (this.lensMenuOpen()) {
      this.lensMenuOpen.set(false);
    }
  }

  onAutoScanToggle(checked: boolean): void {
    this.autoScan.set(checked);
    this.persistAutoScanPreference(checked);
  }

  toggleAutoScan(): void {
    const next = !this.autoScan();
    this.detectedPayload.set(null);
    this.clearDetectedPolygon();
    this.onAutoScanToggle(next);
  }

  toggleAudioMute(event?: Event): void {
    event?.stopPropagation();
    this.lensMenuOpen.set(false);
    this.scanAudio.toggleMuted();
  }

  captureDetected(): void {
    const payload = this.detectedPayload();
    if (!payload || this.disabled() || this.paused() || !this.cameraActive()) {
      return;
    }

    this.scanAudio.unlock();
    this.triggerHapticFeedback();
    this.scanned.emit(payload);
  }

  reprojectLastQuad(): void {
    if (!this.lastVideoQuad) {
      this.detectedPolygon.set(null);
      return;
    }
    const video = this.videoEl()?.nativeElement;
    if (!video) {
      this.detectedPolygon.set(null);
      return;
    }
    this.detectedPolygon.set(
      projectVideoQuadToCoverSvg(
        this.lastVideoQuad,
        video.videoWidth,
        video.videoHeight,
        video.clientWidth,
        video.clientHeight,
      ),
    );
  }

  /**
   * Processes a single decoded QR string and optional video-space quad (exposed for unit testing).
   */
  handleDecodedValue(rawValue: string | null, now = Date.now(), quad: QrQuad | null = null): void {
    if (this.paused()) {
      return;
    }

    const trimmed = rawValue?.trim() ?? '';

    if (trimmed && UA1_PAYLOAD_REGEX.test(trimmed)) {
      const normalized = trimmed.toUpperCase();
      this.lastValidSeenAt = now;
      this.detectedPayload.set(normalized);
      this.foreignQrDetected.set(false);
      this.updateDetectedPolygon(quad, false);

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
      this.updateDetectedPolygon(quad, true);
    } else if (this.foreignQrDetected() && now - this.lastForeignSeenAt > FOREIGN_QR_HINT_MS) {
      this.foreignQrDetected.set(false);
    }

    if (this.detectedPayload() !== null && now - this.lastValidSeenAt > DETECTION_HOLD_MS) {
      this.detectedPayload.set(null);
    }
  }

  private updateDetectedPolygon(quad: QrQuad | null, isForeign: boolean): void {
    if (!quad) {
      this.clearDetectedPolygon();
      return;
    }

    this.lastVideoQuad = quad;
    this.polygonIsForeign.set(isForeign);
    this.reprojectLastQuad();

    if (this.polygonClearTimerId !== null) {
      clearTimeout(this.polygonClearTimerId);
    }
    this.polygonClearTimerId = setTimeout(() => {
      this.polygonClearTimerId = null;
      this.lastVideoQuad = null;
      this.polygonIsForeign.set(false);
      this.detectedPolygon.set(null);
    }, POLYGON_HOLD_MS);
  }

  private clearDetectedPolygon(): void {
    if (this.polygonClearTimerId !== null) {
      clearTimeout(this.polygonClearTimerId);
      this.polygonClearTimerId = null;
    }
    this.lastVideoQuad = null;
    this.polygonIsForeign.set(false);
    this.detectedPolygon.set(null);
  }

  private observeVideoResize(video: HTMLVideoElement): void {
    this.disconnectResizeObserver();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    this.resizeObserver = new ResizeObserver(() => this.reprojectLastQuad());
    this.resizeObserver.observe(video);
  }

  private disconnectResizeObserver(): void {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
  }

  private initializeAutoScanPreference(): void {
    const storageKey = this.persistAutoScanKey();
    if (storageKey) {
      try {
        const stored = window.localStorage?.getItem(storageKey);
        if (stored === 'true') {
          this.autoScan.set(true);
          return;
        }
        if (stored === 'false') {
          this.autoScan.set(false);
          return;
        }
      } catch {
        // Ignore storage errors (private browsing / disabled storage)
      }
    }

    const explicitDefault = this.defaultAutoScan();
    if (explicitDefault !== null) {
      this.autoScan.set(explicitDefault);
      return;
    }

    this.autoScan.set(this.mode() === 'fullscreen');
  }

  private persistAutoScanPreference(value: boolean): void {
    const storageKey = this.persistAutoScanKey();
    if (!storageKey) {
      return;
    }
    try {
      window.localStorage?.setItem(storageKey, String(value));
    } catch {
      // Ignore storage errors
    }
  }

  private showLensToast(label: string): void {
    this.clearLensToastTimer();
    this.lensToast.set(label);
    this.lensToastTimerId = setTimeout(() => {
      this.lensToastTimerId = null;
      this.lensToast.set(null);
    }, LENS_TOAST_MS);
  }

  private clearLensToastTimer(): void {
    if (this.lensToastTimerId !== null) {
      clearTimeout(this.lensToastTimerId);
      this.lensToastTimerId = null;
    }
  }

  private async acquireMediaStream(preferredDeviceId?: string): Promise<MediaStream> {
    const primaryConstraints: MediaStreamConstraints = {
      video: preferredDeviceId
        ? {
            deviceId: { exact: preferredDeviceId },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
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

  private async enableContinuousAutofocus(track: MediaStreamTrack | undefined): Promise<void> {
    if (!track || typeof track.applyConstraints !== 'function') {
      return;
    }

    try {
      const capabilities =
        typeof track.getCapabilities === 'function'
          ? (track.getCapabilities() as MediaTrackCapabilities & { focusMode?: string[] })
          : null;

      if (capabilities?.focusMode && !capabilities.focusMode.includes('continuous')) {
        return;
      }

      await track.applyConstraints({
        advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
      });
    } catch {
      // Non-fatal: many desktop/iOS drivers ignore or reject focusMode constraints
    }
  }

  private detectTorchSupport(track: MediaStreamTrack | undefined): boolean {
    if (
      !track ||
      typeof track.getCapabilities !== 'function' ||
      typeof track.applyConstraints !== 'function'
    ) {
      return false;
    }

    try {
      const capabilities = track.getCapabilities() as MediaTrackCapabilities & {
        torch?: unknown;
      };
      return 'torch' in capabilities && Boolean(capabilities.torch);
    } catch {
      return false;
    }
  }

  private resetTorchOnPause(): void {
    this.torchGeneration++;

    if (!this.torchEnabled()) {
      return;
    }

    this.torchEnabled.set(false);
    void this.turnOffTrackTorch(this.activeStream?.getVideoTracks()[0]);
  }

  private async turnOffTrackTorch(track: MediaStreamTrack | undefined): Promise<void> {
    if (!track || track.readyState === 'ended' || typeof track.applyConstraints !== 'function') {
      return;
    }

    try {
      await track.applyConstraints({
        advanced: [{ torch: false } as MediaTrackConstraintSet],
      });
    } catch {
      // Best-effort cleanup; track stop / driver reset handles fallback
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

  private isStaleStart(generation: number): boolean {
    return this.destroyed || generation !== this.startGeneration;
  }

  private async ensureQrDetector(): Promise<void> {
    if (this.nativeDetector || this.jsQrFn) {
      return;
    }

    const nativeCtor = this.nativeDetectorFailed ? null : this.getNativeBarcodeDetectorCtor();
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

  private clearDetectTimer(): void {
    if (this.detectTimerId !== null) {
      clearTimeout(this.detectTimerId);
      this.detectTimerId = null;
    }
  }

  private scheduleNextDetect(): void {
    if (this.destroyed || !this.cameraActive() || this.paused() || this.detectTimerId !== null) {
      return;
    }

    const intervalMs = this.nativeDetector ? NATIVE_DETECT_INTERVAL_MS : JSQR_DETECT_INTERVAL_MS;
    this.detectTimerId = setTimeout(() => {
      this.detectTimerId = null;
      void this.runDetectionStep();
    }, intervalMs);
  }

  private async runDetectionStep(): Promise<void> {
    if (this.destroyed || !this.cameraActive() || this.paused()) {
      return;
    }

    const generation = this.startGeneration;
    try {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }

      const video = this.videoEl()?.nativeElement;
      if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
        return;
      }

      const decoded = await this.decodeFrame(video);
      if (this.destroyed || !this.cameraActive() || this.paused() || generation !== this.startGeneration) {
        return;
      }
      this.handleDecodedValue(decoded?.rawValue ?? null, Date.now(), decoded?.quad ?? null);
    } catch {
      // Ignore transient frame decode errors and continue loop
    } finally {
      if (!this.destroyed && this.cameraActive() && !this.paused() && generation === this.startGeneration) {
        this.scheduleNextDetect();
      }
    }
  }

  private async decodeFrame(video: HTMLVideoElement): Promise<DecodedFrameResult | null> {
    if (this.nativeDetector) {
      try {
        const barcodes = await this.nativeDetector.detect(video);
        const validMatch = barcodes.find(
          (b) => typeof b.rawValue === 'string' && UA1_PAYLOAD_REGEX.test(b.rawValue.trim()),
        );
        const chosen =
          validMatch ?? barcodes.find((b) => typeof b.rawValue === 'string' && b.rawValue.trim());
        if (chosen?.rawValue) {
          return {
            rawValue: chosen.rawValue,
            quad: extractNativeBarcodeQuad(chosen),
          };
        }
        return null;
      } catch {
        // If native detector fails at runtime on this platform, switch lazily to jsQR
        this.nativeDetectorFailed = true;
        this.nativeDetector = null;
        await this.ensureQrDetector();
      }
    }

    if (!this.jsQrFn) {
      return null;
    }

    if (!this.offscreenCanvas) {
      this.offscreenCanvas = document.createElement('canvas');
      this.offscreenCtx = this.offscreenCanvas.getContext('2d', { willReadFrequently: true });
    }

    if (!this.offscreenCtx) {
      return null;
    }

    this.jsQrFrameCount++;
    const useFullFrame = this.jsQrFrameCount % FULL_FRAME_FALLBACK_EVERY_N === 0;

    if (!useFullFrame) {
      return this.decodeCenterRoiWithJsQr(video);
    }

    const { width, height } = this.computeDownscaledSize(video.videoWidth, video.videoHeight);
    return this.drawAndDecodeWithJsQr(
      video,
      0,
      0,
      video.videoWidth,
      video.videoHeight,
      width,
      height,
    );
  }

  private decodeCenterRoiWithJsQr(video: HTMLVideoElement): DecodedFrameResult | null {
    const srcW = video.videoWidth;
    const srcH = video.videoHeight;
    const roiSize = Math.max(1, Math.round(Math.min(srcW, srcH) * ROI_CROP_RATIO));
    const sx = Math.max(0, Math.round((srcW - roiSize) / 2));
    const sy = Math.max(0, Math.round((srcH - roiSize) / 2));
    const targetSize = Math.min(roiSize, MAX_CANVAS_DIMENSION);

    return this.drawAndDecodeWithJsQr(video, sx, sy, roiSize, roiSize, targetSize, targetSize);
  }

  private drawAndDecodeWithJsQr(
    video: HTMLVideoElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dw: number,
    dh: number,
  ): DecodedFrameResult | null {
    if (!this.offscreenCanvas || !this.offscreenCtx || !this.jsQrFn) {
      return null;
    }

    if (this.offscreenCanvas.width !== dw || this.offscreenCanvas.height !== dh) {
      this.offscreenCanvas.width = dw;
      this.offscreenCanvas.height = dh;
    }

    this.offscreenCtx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
    const imageData = this.offscreenCtx.getImageData(0, 0, dw, dh);
    const result = this.jsQrFn(imageData.data, dw, dh, { inversionAttempts: 'dontInvert' });
    if (!result?.data) {
      return null;
    }

    return {
      rawValue: result.data,
      quad: mapJsQrLocationToVideo(result.location, { sx, sy, sw, sh, dw, dh }),
    };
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
