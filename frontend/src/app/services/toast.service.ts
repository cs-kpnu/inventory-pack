import { Injectable, signal } from '@angular/core';

export type ToastKind = 'success' | 'error';

export interface ToastInput {
  title: string;
  detail?: string;
  actionLabel?: string;
  actionRoute?: string;
  durationMs?: number;
}

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
  actionLabel?: string;
  actionRoute?: string;
}

const MAX_TOASTS = 3;
const DEFAULT_SUCCESS_DURATION_MS = 5000;

@Injectable({
  providedIn: 'root',
})
export class ToastService {
  private nextId = 1;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly _toasts = signal<ToastItem[]>([]);

  readonly toasts = this._toasts.asReadonly();

  showSuccess(input: ToastInput): number {
    return this.push('success', input);
  }

  showError(input: ToastInput): number {
    return this.push('error', input);
  }

  dismiss(id: number): void {
    this.clearTimer(id);
    this._toasts.update((list) => list.filter((item) => item.id !== id));
  }

  private push(kind: ToastKind, input: ToastInput): number {
    const id = this.nextId++;
    const item: ToastItem = {
      id,
      kind,
      title: input.title,
      detail: input.detail,
      actionLabel: input.actionLabel,
      actionRoute: input.actionRoute,
    };

    this._toasts.update((list) => {
      const kept = list.slice(0, MAX_TOASTS - 1);
      const evicted = list.slice(MAX_TOASTS - 1);
      for (const old of evicted) {
        this.clearTimer(old.id);
      }
      return [item, ...kept];
    });

    if (kind === 'success') {
      const duration = input.durationMs ?? DEFAULT_SUCCESS_DURATION_MS;
      const timer = setTimeout(() => {
        this.timers.delete(id);
        this._toasts.update((list) => list.filter((t) => t.id !== id));
      }, duration);
      this.timers.set(id, timer);
    }

    return id;
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
  }
}
