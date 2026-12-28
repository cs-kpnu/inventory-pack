import { TestBed } from '@angular/core/testing';
import { SwUpdate, UnrecoverableStateEvent, VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import { PwaUpdateService } from './pwa-update.service';
import { ToastInput, ToastService } from './toast.service';

describe('PwaUpdateService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setup(isEnabled: boolean) {
    const versionUpdates = new Subject<VersionEvent>();
    const unrecoverable = new Subject<UnrecoverableStateEvent>();
    const checkForUpdate = vi.fn().mockResolvedValue(false);
    const activateUpdate = vi.fn().mockResolvedValue(true);
    const showWarning = vi.fn((_input: ToastInput) => 1);

    TestBed.configureTestingModule({
      providers: [
        PwaUpdateService,
        {
          provide: SwUpdate,
          useValue: {
            isEnabled,
            versionUpdates: versionUpdates.asObservable(),
            unrecoverable: unrecoverable.asObservable(),
            checkForUpdate,
            activateUpdate,
          },
        },
        {
          provide: ToastService,
          useValue: { showWarning },
        },
      ],
    });

    const service = TestBed.inject(PwaUpdateService);
    const reloadSpy = vi
      .spyOn(service as unknown as { reloadPage: () => void }, 'reloadPage')
      .mockImplementation(() => undefined);

    return {
      service,
      versionUpdates,
      unrecoverable,
      checkForUpdate,
      activateUpdate,
      showWarning,
      reloadSpy,
    };
  }

  it('does nothing when SwUpdate is disabled', () => {
    const { checkForUpdate, showWarning, versionUpdates } = setup(false);
    expect(checkForUpdate).not.toHaveBeenCalled();

    versionUpdates.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'old' },
      latestVersion: { hash: 'new' },
    });
    expect(showWarning).not.toHaveBeenCalled();
  });

  it('checks on boot, shows a single update toast on VERSION_READY, and activates+reloads on action', async () => {
    const { versionUpdates, checkForUpdate, activateUpdate, showWarning, reloadSpy } = setup(true);
    expect(checkForUpdate).toHaveBeenCalledTimes(1);

    versionUpdates.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'old' },
      latestVersion: { hash: 'new' },
    });
    versionUpdates.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'old' },
      latestVersion: { hash: 'new-2' },
    });

    expect(showWarning).toHaveBeenCalledTimes(1);
    const toastArg = showWarning.mock.calls[0][0];
    expect(toastArg.title).toContain('оновлення');
    expect(toastArg.actionLabel).toBe('Оновити');
    expect(toastArg.onAction).toBeDefined();

    toastArg.onAction!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(activateUpdate).toHaveBeenCalledTimes(1);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('reloads immediately on unrecoverable Service Worker state', () => {
    const { unrecoverable, reloadSpy } = setup(true);
    unrecoverable.next({ type: 'UNRECOVERABLE_STATE', reason: 'hash mismatch' });
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });
});
