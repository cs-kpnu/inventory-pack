import { canCancelInventoryScan, OPERATOR_SCAN_UNDO_WINDOW_MS } from './inventory-scan.util';

describe('canCancelInventoryScan', () => {
  const baseMs = Date.parse('2026-12-29T10:00:00.000Z');
  const scannedAt = new Date(baseMs).toISOString();

  it('returns false when session is not Open', () => {
    expect(
      canCancelInventoryScan({
        sessionStatus: 'Completed',
        isAdmin: true,
        currentUserId: 'user-1',
        scannedByUserId: 'user-1',
        scannedAt,
        nowMs: baseMs,
      }),
    ).toBe(false);
  });

  it('allows Admin to cancel any scan in an Open session regardless of age or owner', () => {
    expect(
      canCancelInventoryScan({
        sessionStatus: 'Open',
        isAdmin: true,
        currentUserId: 'admin-1',
        scannedByUserId: 'op-1',
        scannedAt,
        nowMs: baseMs + 3_600_000,
      }),
    ).toBe(true);
  });

  it('allows Operator to cancel own scan within and at 30s window, rejects after 30s', () => {
    expect(
      canCancelInventoryScan({
        sessionStatus: 'Open',
        isAdmin: false,
        currentUserId: 'op-1',
        scannedByUserId: 'op-1',
        scannedAt,
        nowMs: baseMs,
      }),
    ).toBe(true);

    expect(
      canCancelInventoryScan({
        sessionStatus: 'Open',
        isAdmin: false,
        currentUserId: 'op-1',
        scannedByUserId: 'op-1',
        scannedAt,
        nowMs: baseMs + OPERATOR_SCAN_UNDO_WINDOW_MS,
      }),
    ).toBe(true);

    expect(
      canCancelInventoryScan({
        sessionStatus: 'Open',
        isAdmin: false,
        currentUserId: 'op-1',
        scannedByUserId: 'op-1',
        scannedAt,
        nowMs: baseMs + OPERATOR_SCAN_UNDO_WINDOW_MS + 1,
      }),
    ).toBe(false);
  });

  it('rejects Operator cancelling another user scan or invalid/missing metadata', () => {
    expect(
      canCancelInventoryScan({
        sessionStatus: 'Open',
        isAdmin: false,
        currentUserId: 'op-1',
        scannedByUserId: 'op-2',
        scannedAt,
        nowMs: baseMs + 1000,
      }),
    ).toBe(false);

    expect(
      canCancelInventoryScan({
        sessionStatus: 'Open',
        isAdmin: false,
        currentUserId: null,
        scannedByUserId: 'op-1',
        scannedAt,
        nowMs: baseMs,
      }),
    ).toBe(false);

    expect(
      canCancelInventoryScan({
        sessionStatus: 'Open',
        isAdmin: false,
        currentUserId: 'op-1',
        scannedByUserId: 'op-1',
        scannedAt: 'not-a-date',
        nowMs: baseMs,
      }),
    ).toBe(false);
  });
});
