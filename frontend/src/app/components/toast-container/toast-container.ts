import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
  LucideAlertCircle,
  LucideAlertTriangle,
  LucideCheck,
  LucideInfo,
  LucideX,
} from '@lucide/angular';
import { ToastItem, ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-toast-container',
  imports: [LucideAlertCircle, LucideAlertTriangle, LucideCheck, LucideInfo, LucideX],
  template: `
    @if (toastService.toasts().length > 0) {
      <div
        class="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-5 right-4 md:right-5 z-[75] w-96 max-w-[calc(100vw-2rem)] space-y-2 pointer-events-none print:hidden"
      >
        @for (toast of toastService.toasts(); track toast.id) {
          <div
            (focusin)="toastService.pause(toast.id, 'focus')"
            (focusout)="onToastFocusOut($event, toast.id)"
            (mouseenter)="toastService.pause(toast.id, 'hover')"
            (mouseleave)="toastService.resume(toast.id, 'hover')"
            [attr.aria-live]="toast.kind === 'error' ? 'assertive' : 'polite'"
            [attr.role]="toast.kind === 'error' ? 'alert' : 'status'"
            [class]="
              toast.kind === 'error'
                ? 'border-red-500/50'
                : toast.kind === 'warning'
                  ? 'border-amber-500/50'
                  : toast.kind === 'info'
                    ? 'border-sky-500/50'
                    : 'border-white/15'
            "
            class="pointer-events-auto rounded-md bg-[#0F1115] border text-white px-4 py-3 shadow-2xl flex items-start justify-between gap-3 animate-fade-in"
            data-toast-item
          >
            <div class="min-w-0">
              <div class="text-sm font-semibold flex items-start gap-2">
                @if (toast.kind === 'error') {
                  <svg [size]="16" class="text-red-400 shrink-0 mt-0.5" lucideAlertCircle></svg>
                } @else if (toast.kind === 'warning') {
                  <svg [size]="16" class="text-amber-400 shrink-0 mt-0.5" lucideAlertTriangle></svg>
                } @else if (toast.kind === 'info') {
                  <svg [size]="16" class="text-sky-400 shrink-0 mt-0.5" lucideInfo></svg>
                } @else {
                  <svg [size]="16" class="text-emerald-400 shrink-0 mt-0.5" lucideCheck></svg>
                }
                <span class="break-words">{{ toast.title }}</span>
              </div>
              @if (toast.detail) {
                <div class="text-[13px] text-zinc-300 mt-0.5 break-words">{{ toast.detail }}</div>
              }
              @if (toast.monoDetail) {
                <div
                  class="font-mono text-xs text-zinc-400 mt-0.5 break-all"
                  data-toast-mono-detail
                >
                  {{ toast.monoDetail }}
                </div>
              }
              @if (toast.actionLabel && (toast.actionRoute || toast.onAction)) {
                <button
                  (click)="runAction(toast)"
                  [class]="
                    toast.kind === 'warning'
                      ? 'text-amber-400'
                      : toast.kind === 'info'
                        ? 'text-sky-400'
                        : toast.kind === 'error'
                          ? 'text-red-400'
                          : 'text-emerald-400'
                  "
                  class="mt-2 text-xs font-semibold hover:underline cursor-pointer"
                  data-toast-action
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
              data-toast-dismiss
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

  onToastFocusOut(event: FocusEvent, toastId: number): void {
    const container = event.currentTarget as HTMLElement | null;
    const nextTarget = event.relatedTarget as Node | null;
    if (container && nextTarget && container.contains(nextTarget)) {
      return;
    }
    this.toastService.resume(toastId, 'focus');
  }

  runAction(toast: ToastItem): void {
    const { actionRoute, onAction } = toast;
    this.toastService.dismiss(toast.id);
    if (onAction) {
      onAction();
    } else if (actionRoute) {
      void this.router.navigateByUrl(actionRoute);
    }
  }
}
