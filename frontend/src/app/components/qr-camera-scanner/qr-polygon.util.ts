export interface QrPoint {
  readonly x: number;
  readonly y: number;
}

export type QrQuad = readonly [QrPoint, QrPoint, QrPoint, QrPoint];

export interface QrProjectedPolygon {
  readonly viewBox: string;
  readonly points: string;
}

export interface JsQrLocation {
  readonly topLeftCorner?: QrPoint;
  readonly topRightCorner?: QrPoint;
  readonly bottomRightCorner?: QrPoint;
  readonly bottomLeftCorner?: QrPoint;
}

export interface QrCropRect {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  readonly dw: number;
  readonly dh: number;
}

export interface NativeBarcodeBounds {
  readonly cornerPoints?: ReadonlyArray<QrPoint>;
  readonly boundingBox?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
}

function isFinitePoint(point: QrPoint | null | undefined): point is QrPoint {
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Maps jsQR canvas corner coordinates into source video pixel coordinates
 * for both full-frame and cropped ROI decodes.
 */
export function mapJsQrLocationToVideo(
  location: JsQrLocation | null | undefined,
  roi: QrCropRect,
): QrQuad | null {
  if (
    !location ||
    !Number.isFinite(roi.sx) ||
    !Number.isFinite(roi.sy) ||
    !isPositiveFinite(roi.sw) ||
    !isPositiveFinite(roi.sh) ||
    !isPositiveFinite(roi.dw) ||
    !isPositiveFinite(roi.dh)
  ) {
    return null;
  }

  const { topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner } = location;
  if (
    !isFinitePoint(topLeftCorner) ||
    !isFinitePoint(topRightCorner) ||
    !isFinitePoint(bottomRightCorner) ||
    !isFinitePoint(bottomLeftCorner)
  ) {
    return null;
  }

  const scaleX = roi.sw / roi.dw;
  const scaleY = roi.sh / roi.dh;

  return [
    { x: roi.sx + topLeftCorner.x * scaleX, y: roi.sy + topLeftCorner.y * scaleY },
    { x: roi.sx + topRightCorner.x * scaleX, y: roi.sy + topRightCorner.y * scaleY },
    { x: roi.sx + bottomRightCorner.x * scaleX, y: roi.sy + bottomRightCorner.y * scaleY },
    { x: roi.sx + bottomLeftCorner.x * scaleX, y: roi.sy + bottomLeftCorner.y * scaleY },
  ];
}

/**
 * Extracts a 4-corner quad from a BarcodeDetector result, falling back to boundingBox.
 */
export function extractNativeBarcodeQuad(
  barcode: NativeBarcodeBounds | null | undefined,
): QrQuad | null {
  if (!barcode) {
    return null;
  }

  const corners = barcode.cornerPoints;
  if (
    Array.isArray(corners) &&
    corners.length >= 4 &&
    isFinitePoint(corners[0]) &&
    isFinitePoint(corners[1]) &&
    isFinitePoint(corners[2]) &&
    isFinitePoint(corners[3])
  ) {
    return [
      { x: corners[0].x, y: corners[0].y },
      { x: corners[1].x, y: corners[1].y },
      { x: corners[2].x, y: corners[2].y },
      { x: corners[3].x, y: corners[3].y },
    ];
  }

  const box = barcode.boundingBox;
  if (
    box &&
    Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    isPositiveFinite(box.width) &&
    isPositiveFinite(box.height)
  ) {
    return [
      { x: box.x, y: box.y },
      { x: box.x + box.width, y: box.y },
      { x: box.x + box.width, y: box.y + box.height },
      { x: box.x, y: box.y + box.height },
    ];
  }

  return null;
}

/**
 * Projects a quad from video pixel coordinates onto an object-cover SVG overlay.
 */
export function projectVideoQuadToCoverSvg(
  quad: QrQuad | null | undefined,
  videoWidth: number,
  videoHeight: number,
  containerWidth: number,
  containerHeight: number,
): QrProjectedPolygon | null {
  if (
    !quad ||
    !isPositiveFinite(videoWidth) ||
    !isPositiveFinite(videoHeight) ||
    !isPositiveFinite(containerWidth) ||
    !isPositiveFinite(containerHeight) ||
    !quad.every(isFinitePoint)
  ) {
    return null;
  }

  const scale = Math.max(containerWidth / videoWidth, containerHeight / videoHeight);
  const offsetX = (containerWidth - videoWidth * scale) / 2;
  const offsetY = (containerHeight - videoHeight * scale) / 2;

  const points = quad
    .map((pt) => `${round1(pt.x * scale + offsetX)},${round1(pt.y * scale + offsetY)}`)
    .join(' ');

  return {
    viewBox: `0 0 ${containerWidth} ${containerHeight}`,
    points,
  };
}
