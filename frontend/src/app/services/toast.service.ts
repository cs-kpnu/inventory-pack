import { Injectable, signal } from '@angular/core';

export interface ToastItem {
  id: number;
  kind: 'success' | 'error';
  title: string;
  detail?: string;
  actionLabel?: string;
  action?: () => void;
}

export interface ToastOptions {
  title: string;
  detail?: string;
  actionLabel?: string;
  action?: () => void;
  durationMs?: number;
}

@Injectable({
  providedIn: 'root',
})
export class ToastService {
  private readonly _toasts = signal<ToastItem[]>([]);
  private nextId = 1;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  readonly toasts = this._toasts.asReadonly();

  showSuccess(options: ToastOptions): number {
    return this.push('success', options, options.durationMs ?? 5000);
  }

  showError(options: ToastOptions): number {
    return this.push('error', options, options.durationMs ?? 0);
  }

  dismiss(id: number): void {
    const timer = this.timers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
    this._toasts.update((items) => items.filter((t) => t.id !== id));
  }

  clear(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this._toasts.set([]);
  }

  private push(kind: 'success' | 'error', options: ToastOptions, durationMs: number): number {
    const id = this.nextId++;
    const toast: ToastItem = {
      id,
      kind,
      title: options.title,
      detail: options.detail,
      actionLabel: options.actionLabel,
      action: options.action,
    };

    this._toasts.update((items) => [toast, ...items.slice(0, 2)]);

    if (durationMs > 0) {
      const timer = setTimeout(() => {
        this.dismiss(id);
      }, durationMs);
      this.timers.set(id, timer);
    }

    return id;
  }
}
