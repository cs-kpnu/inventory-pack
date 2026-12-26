import { DestroyRef, inject, Injectable, signal } from '@angular/core';

export type ToastKind = 'success' | 'warning' | 'error';

export interface ToastInput {
  title: string;
  detail?: string;
  actionLabel?: string;
  actionRoute?: string;
  onAction?: () => void;
  durationMs?: number;
}

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
  actionLabel?: string;
  actionRoute?: string;
  onAction?: () => void;
}

interface ToastTimerState {
  handle: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
}

const MAX_TOASTS = 3;
const DEFAULT_SUCCESS_DURATION_MS = 5000;

@Injectable({
  providedIn: 'root',
})
export class ToastService {
  private nextId = 1;
  private readonly timers = new Map<number, ToastTimerState>();
  private readonly _toasts = signal<ToastItem[]>([]);

  readonly toasts = this._toasts.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.clearAllTimers();
    });
  }

  showSuccess(input: ToastInput): number {
    return this.push('success', input);
  }

  showWarning(input: ToastInput): number {
    return this.push('warning', input);
  }

  showError(input: Omit<ToastInput, 'durationMs'>): number {
    return this.push('error', input);
  }

  dismiss(id: number): void {
    this.clearTimer(id);
    this._toasts.update((list) => list.filter((item) => item.id !== id));
  }

  clearAll(): void {
    this.clearAllTimers();
    this._toasts.set([]);
  }

  pause(id: number): void {
    const state = this.timers.get(id);
    if (!state || state.handle === null) {
      return;
    }
    clearTimeout(state.handle);
    const elapsed = Math.max(0, Date.now() - state.startedAt);
    state.handle = null;
    state.remainingMs = Math.max(250, state.remainingMs - elapsed);
  }

  resume(id: number): void {
    const state = this.timers.get(id);
    if (!state || state.handle !== null) {
      return;
    }
    this.scheduleDismiss(id, state.remainingMs);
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
      onAction: input.onAction,
    };

    const current = [...this._toasts()];
    while (current.length >= MAX_TOASTS) {
      let evictIdx = -1;
      for (let i = current.length - 1; i >= 0; i--) {
        if (current[i].kind !== 'error') {
          evictIdx = i;
          break;
        }
      }
      if (evictIdx === -1) {
        evictIdx = current.length - 1;
      }
      const [evicted] = current.splice(evictIdx, 1);
      this.clearTimer(evicted.id);
    }
    this._toasts.set([item, ...current]);

    if (kind !== 'error') {
      const duration = input.durationMs ?? DEFAULT_SUCCESS_DURATION_MS;
      this.scheduleDismiss(id, duration);
    }

    return id;
  }

  private scheduleDismiss(id: number, durationMs: number): void {
    const startedAt = Date.now();
    const handle = setTimeout(() => {
      this.timers.delete(id);
      this._toasts.update((list) => list.filter((t) => t.id !== id));
    }, durationMs);
    this.timers.set(id, { handle, remainingMs: durationMs, startedAt });
  }

  private clearTimer(id: number): void {
    const state = this.timers.get(id);
    if (state !== undefined) {
      if (state.handle !== null) {
        clearTimeout(state.handle);
      }
      this.timers.delete(id);
    }
  }

  private clearAllTimers(): void {
    for (const state of this.timers.values()) {
      if (state.handle !== null) {
        clearTimeout(state.handle);
      }
    }
    this.timers.clear();
  }
}
