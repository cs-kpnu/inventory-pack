import { Component, inject } from '@angular/core';
import { ToastItem, ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-toast-container',
  template: `
    @if (toastService.toasts().length > 0) {
      <div
        aria-live="polite"
        class="fixed bottom-16 left-3 right-3 md:bottom-5 md:right-5 md:left-auto md:w-96 max-w-[calc(100vw-1.5rem)] z-[75] space-y-2 pointer-events-none"
      >
        @for (toast of toastService.toasts(); track toast.id) {
          <div
            [attr.role]="toast.kind === 'error' ? 'alert' : 'status'"
            [class]="
              toast.kind === 'error'
                ? 'border-red-500/50'
                : 'border-white/15'
            "
            class="pointer-events-auto rounded-md bg-[#0F1115] border text-white px-4 py-3 shadow-2xl flex items-start justify-between gap-3 animate-toast-in"
          >
            <div class="min-w-0">
              <div class="text-sm font-semibold flex items-center gap-2">
                <span
                  [class]="toast.kind === 'error' ? 'text-red-400' : 'text-emerald-400'"
                  aria-hidden="true"
                >
                  {{ toast.kind === 'error' ? '✕' : '✓' }}
                </span>
                <span class="break-words">{{ toast.title }}</span>
              </div>
              @if (toast.detail) {
                <div class="text-[13px] text-zinc-300 mt-0.5 break-words">{{ toast.detail }}</div>
              }
              @if (toast.actionLabel && toast.action) {
                <button
                  (click)="runAction(toast)"
                  [class]="
                    toast.kind === 'error'
                      ? 'text-red-300 hover:text-red-200'
                      : 'text-emerald-400 hover:text-emerald-300'
                  "
                  class="mt-2 text-xs font-semibold hover:underline cursor-pointer"
                  type="button"
                >
                  {{ toast.actionLabel }}
                </button>
              }
            </div>
            <button
              (click)="toastService.dismiss(toast.id)"
              aria-label="Закрити сповіщення"
              class="text-zinc-400 hover:text-white cursor-pointer text-sm shrink-0 leading-none p-0.5"
              type="button"
            >
              ✕
            </button>
          </div>
        }
      </div>
    }
  `,
})
export class ToastContainer {
  readonly toastService = inject(ToastService);

  runAction(toast: ToastItem): void {
    const fn = toast.action;
    this.toastService.dismiss(toast.id);
    fn?.();
  }
}
