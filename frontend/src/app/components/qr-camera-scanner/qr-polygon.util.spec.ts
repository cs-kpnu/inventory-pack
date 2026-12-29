import {
  extractNativeBarcodeQuad,
  mapJsQrLocationToVideo,
  projectVideoQuadToCoverSvg,
  QrQuad,
} from './qr-polygon.util';

describe('qr-polygon.util', () => {
  describe('mapJsQrLocationToVideo', () => {
    it('maps full-frame jsQR corners with downscale factor', () => {
      const quad = mapJsQrLocationToVideo(
        {
          topLeftCorner: { x: 10, y: 20 },
          topRightCorner: { x: 110, y: 20 },
          bottomRightCorner: { x: 110, y: 120 },
          bottomLeftCorner: { x: 10, y: 120 },
        },
        { sx: 0, sy: 0, sw: 1280, sh: 720, dw: 320, dh: 180 },
      );

      expect(quad).toEqual([
        { x: 40, y: 80 },
        { x: 440, y: 80 },
        { x: 440, y: 480 },
        { x: 40, y: 480 },
      ]);
    });

    it('maps center-ROI jsQR corners with crop offset and downscale', () => {
      const quad = mapJsQrLocationToVideo(
        {
          topLeftCorner: { x: 50, y: 100 },
          topRightCorner: { x: 250, y: 100 },
          bottomRightCorner: { x: 250, y: 300 },
          bottomLeftCorner: { x: 50, y: 300 },
        },
        { sx: 273, sy: 173, sw: 734, sh: 734, dw: 367, dh: 367 },
      );

      expect(quad).toEqual([
        { x: 373, y: 373 },
        { x: 773, y: 373 },
        { x: 773, y: 773 },
        { x: 373, y: 773 },
      ]);
    });

    it('returns null for missing corners, non-finite coordinates, or invalid crop sizes', () => {
      const validLocation = {
        topLeftCorner: { x: 1, y: 2 },
        topRightCorner: { x: 3, y: 4 },
        bottomRightCorner: { x: 5, y: 6 },
        bottomLeftCorner: { x: 7, y: 8 },
      };

      expect(
        mapJsQrLocationToVideo(null, { sx: 0, sy: 0, sw: 100, sh: 100, dw: 100, dh: 100 }),
      ).toBeNull();
      expect(
        mapJsQrLocationToVideo(
          { ...validLocation, bottomLeftCorner: undefined },
          { sx: 0, sy: 0, sw: 100, sh: 100, dw: 100, dh: 100 },
        ),
      ).toBeNull();
      expect(
        mapJsQrLocationToVideo(
          { ...validLocation, topRightCorner: { x: Number.NaN, y: 4 } },
          { sx: 0, sy: 0, sw: 100, sh: 100, dw: 100, dh: 100 },
        ),
      ).toBeNull();
      expect(
        mapJsQrLocationToVideo(validLocation, { sx: 0, sy: 0, sw: 100, sh: 100, dw: 0, dh: 100 }),
      ).toBeNull();
      expect(
        mapJsQrLocationToVideo(validLocation, {
          sx: Number.POSITIVE_INFINITY,
          sy: 0,
          sw: 100,
          sh: 100,
          dw: 100,
          dh: 100,
        }),
      ).toBeNull();
    });
  });

  describe('extractNativeBarcodeQuad', () => {
    it('prefers the first four finite cornerPoints when available', () => {
      const quad = extractNativeBarcodeQuad({
        cornerPoints: [
          { x: 12, y: 18 },
          { x: 112, y: 24 },
          { x: 108, y: 124 },
          { x: 10, y: 118 },
          { x: 999, y: 999 },
        ],
        boundingBox: { x: 0, y: 0, width: 200, height: 200 },
      });

      expect(quad).toEqual([
        { x: 12, y: 18 },
        { x: 112, y: 24 },
        { x: 108, y: 124 },
        { x: 10, y: 118 },
      ]);
    });

    it('falls back to boundingBox when cornerPoints are absent or incomplete', () => {
      const quad = extractNativeBarcodeQuad({
        cornerPoints: [
          { x: 1, y: 2 },
          { x: 3, y: 4 },
        ],
        boundingBox: { x: 50, y: 80, width: 120, height: 100 },
      });

      expect(quad).toEqual([
        { x: 50, y: 80 },
        { x: 170, y: 80 },
        { x: 170, y: 180 },
        { x: 50, y: 180 },
      ]);
    });

    it('returns null when neither valid cornerPoints nor valid boundingBox exist', () => {
      expect(extractNativeBarcodeQuad(null)).toBeNull();
      expect(extractNativeBarcodeQuad({})).toBeNull();
      expect(
        extractNativeBarcodeQuad({
          cornerPoints: [
            { x: 0, y: 0 },
            { x: Number.NaN, y: 0 },
            { x: 10, y: 10 },
            { x: 0, y: 10 },
          ],
          boundingBox: { x: 0, y: 0, width: 0, height: 50 },
        }),
      ).toBeNull();
    });
  });

  describe('projectVideoQuadToCoverSvg', () => {
    it('projects landscape video inside a portrait container (horizontal object-cover crop)', () => {
      // Video 1920x1080 in container 400x800:
      // scale = max(400/1920, 800/1080) = 800/1080 = 20/27 (~0.74074)
      // offsetX = (400 - 1920 * 20/27) / 2 = (400 - 1422.222) / 2 = -511.111
      // offsetY = 0
      const quad: QrQuad = [
        { x: 960, y: 270 },
        { x: 1230, y: 270 },
        { x: 1230, y: 540 },
        { x: 960, y: 540 },
      ];

      const projected = projectVideoQuadToCoverSvg(quad, 1920, 1080, 400, 800);
      expect(projected).toEqual({
        viewBox: '0 0 400 800',
        points: '200,200 400,200 400,400 200,400',
      });
    });

    it('projects portrait video inside a landscape container (vertical object-cover crop)', () => {
      // Video 1080x1920 in container 540x400:
      // scale = max(540/1080, 400/1920) = 0.5
      // offsetX = 0
      // offsetY = (400 - 1920 * 0.5) / 2 = -280
      const quad: QrQuad = [
        { x: 200, y: 760 },
        { x: 400, y: 760 },
        { x: 400, y: 960 },
        { x: 200, y: 960 },
      ];

      const projected = projectVideoQuadToCoverSvg(quad, 1080, 1920, 540, 400);
      expect(projected).toEqual({
        viewBox: '0 0 540 400',
        points: '100,100 200,100 200,200 100,200',
      });
    });

    it('rounds projected coordinates to one decimal place', () => {
      const quad: QrQuad = [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: 200 },
        { x: 100, y: 200 },
      ];

      const projected = projectVideoQuadToCoverSvg(quad, 300, 300, 400, 400);
      expect(projected).toEqual({
        viewBox: '0 0 400 400',
        points: '133.3,133.3 266.7,133.3 266.7,266.7 133.3,266.7',
      });
    });

    it('returns null for zero, negative, or non-finite dimensions or coordinates', () => {
      const quad: QrQuad = [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
        { x: 20, y: 20 },
        { x: 10, y: 20 },
      ];

      expect(projectVideoQuadToCoverSvg(null, 640, 480, 320, 240)).toBeNull();
      expect(projectVideoQuadToCoverSvg(quad, 0, 480, 320, 240)).toBeNull();
      expect(projectVideoQuadToCoverSvg(quad, 640, -1, 320, 240)).toBeNull();
      expect(projectVideoQuadToCoverSvg(quad, 640, 480, 0, 240)).toBeNull();
      expect(projectVideoQuadToCoverSvg(quad, 640, 480, 320, Number.NaN)).toBeNull();
      expect(
        projectVideoQuadToCoverSvg(
          [
            { x: Number.POSITIVE_INFINITY, y: 10 },
            { x: 20, y: 10 },
            { x: 20, y: 20 },
            { x: 10, y: 20 },
          ],
          640,
          480,
          320,
          240,
        ),
      ).toBeNull();
    });
  });
});
