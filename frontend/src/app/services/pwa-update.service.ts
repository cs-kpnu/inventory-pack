import { DestroyRef, inject, Injectable } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastService } from './toast.service';

const UPDATE_CHECK_MIN_INTERVAL_MS = 60_000;
const UPDATE_TOAST_DURATION_MS = 60_000;

@Injectable({
  providedIn: 'root',
})
export class PwaUpdateService {
  private readonly swUpdate = inject(SwUpdate, { optional: true });
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private updateToastShown = false;
  private lastCheckAt = 0;

  constructor() {
    if (!this.swUpdate?.isEnabled) {
      return;
    }

    this.swUpdate.versionUpdates
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (event.type === 'VERSION_READY') {
          this.notifyUpdateReady();
        }
      });

    this.swUpdate.unrecoverable
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.reloadPage();
      });

    if (typeof document !== 'undefined') {
      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          this.checkForUpdate();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      this.destroyRef.onDestroy(() => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      });
    }

    this.checkForUpdate(true);
  }

  checkForUpdate(force = false): void {
    if (!this.swUpdate?.isEnabled) {
      return;
    }
    const now = Date.now();
    if (!force && now - this.lastCheckAt < UPDATE_CHECK_MIN_INTERVAL_MS) {
      return;
    }
    this.lastCheckAt = now;
    void this.swUpdate.checkForUpdate().catch(() => undefined);
  }

  async applyUpdate(): Promise<void> {
    if (this.swUpdate?.isEnabled) {
      await this.swUpdate.activateUpdate().catch(() => undefined);
    }
    this.reloadPage();
  }

  protected reloadPage(): void {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }

  private notifyUpdateReady(): void {
    if (this.updateToastShown) {
      return;
    }
    this.updateToastShown = true;
    this.toast.showWarning({
      title: 'Доступне оновлення застосунку',
      detail: 'Перезавантажте сторінку, щоб застосувати нову версію.',
      actionLabel: 'Оновити',
      durationMs: UPDATE_TOAST_DURATION_MS,
      onAction: () => {
        void this.applyUpdate();
      },
    });
  }
}
