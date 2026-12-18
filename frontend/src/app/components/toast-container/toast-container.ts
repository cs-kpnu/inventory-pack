import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { LucideCheck, LucideX } from '@lucide/angular';
import { ToastItem, ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-toast-container',
  imports: [LucideCheck, LucideX],
  template: `
    @if (toastService.toasts().length > 0) {
      <div
        class="fixed bottom-20 md:bottom-5 right-5 z-[75] w-96 max-w-[calc(100vw-2rem)] space-y-2 pointer-events-none print:hidden"
      >
        @for (toast of toastService.toasts(); track toast.id) {
          <div
            [attr.aria-live]="toast.kind === 'error' ? 'assertive' : 'polite'"
            [attr.role]="toast.kind === 'error' ? 'alert' : 'status'"
            [class]="
              toast.kind === 'error' ? 'border-red-500/50' : 'border-white/15'
            "
            class="pointer-events-auto rounded-md bg-[#0F1115] border text-white px-4 py-3 shadow-2xl flex items-start justify-between gap-3 animate-fade-in"
          >
            <div class="min-w-0">
              <div class="text-sm font-semibold flex items-center gap-2">
                @if (toast.kind === 'error') {
                  <svg [size]="16" class="text-red-400 shrink-0" lucideX></svg>
                } @else {
                  <svg [size]="16" class="text-emerald-400 shrink-0" lucideCheck></svg>
                }
                <span class="break-words">{{ toast.title }}</span>
              </div>
              @if (toast.detail) {
                <div class="text-[13px] text-zinc-300 mt-0.5 break-words">{{ toast.detail }}</div>
              }
              @if (toast.actionLabel && toast.actionRoute) {
                <button
                  (click)="runAction(toast)"
                  class="mt-2 text-xs font-semibold text-emerald-400 hover:underline cursor-pointer"
                  type="button"
                >
                  {{ toast.actionLabel }}
                </button>
              }
            </div>
            <button
              (click)="toastService.dismiss(toast.id)"
              aria-label="Закрити сповіщення"
              class="text-zinc-400 hover:text-white cursor-pointer p-0.5 rounded shrink-0"
              type="button"
            >
              <svg [size]="16" lucideX></svg>
            </button>
          </div>
        }
      </div>
    }
  `,
})
export class ToastContainer {
  readonly toastService = inject(ToastService);
  private readonly router = inject(Router);

  runAction(toast: ToastItem): void {
    const route = toast.actionRoute;
    this.toastService.dismiss(toast.id);
    if (route) {
      void this.router.navigateByUrl(route);
    }
  }
}
