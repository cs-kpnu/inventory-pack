import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { LucideCheck, LucideRotateCw, LucideTriangleAlert, LucideX } from '@lucide/angular';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { InventorySessionSummaryDto } from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';

export interface InventoryCompleteDialogSession {
  readonly id: string;
  readonly title: string;
  readonly matchedScans: number;
  readonly registeredInScopeAssets: number;
  readonly expectedLedgerRows?: number | null;
}

@Component({
  selector: 'app-inventory-complete-dialog',
  imports: [
    BackdropDismissDirective,
    DecimalPipe,
    LucideCheck,
    LucideRotateCw,
    LucideTriangleAlert,
    LucideX,
  ],
  templateUrl: './inventory-complete-dialog.html',
  host: {
    '(document:keydown.escape)': 'onEscapeKey($event)',
  },
})
export class InventoryCompleteDialog {
  readonly session = input.required<InventoryCompleteDialogSession>();
  readonly returnFocusTo = input<HTMLElement | null>(null);
  readonly showViewUnscanned = input<boolean>(false);
  readonly completed = output<InventorySessionSummaryDto>();
  readonly viewUnscanned = output<void>();
  readonly closed = output<void>();

  readonly confirming = signal(false);
  readonly submitting = signal(false);

  readonly hasRegisteredAssets = computed(() => this.session().registeredInScopeAssets > 0);
  readonly missingCount = computed(() =>
    Math.max(0, this.session().registeredInScopeAssets - this.session().matchedScans),
  );
  readonly expectedLedgerRowsCount = computed(() =>
    Math.max(0, this.session().expectedLedgerRows ?? 0),
  );

  private readonly inventoryApi = inject(InventoryApiService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialogEl = viewChild<ElementRef<HTMLElement>>('dialogEl');
  private readonly completeBtn = viewChild<ElementRef<HTMLButtonElement>>('completeBtn');
  private readonly confirmBtn = viewChild<ElementRef<HTMLButtonElement>>('confirmBtn');

  private completeSub: Subscription | null = null;
  private skipRestoreFocus = false;
  private returnFocus: HTMLElement | null =
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

  constructor() {
    afterNextRender(() => {
      const dialog = this.dialogEl()?.nativeElement;
      if (dialog && dialog.isConnected) {
        dialog.focus();
      }
    });

    this.destroyRef.onDestroy(() => {
      this.completeSub?.unsubscribe();
      this.completeSub = null;
      this.restoreFocus();
    });
  }

  promptComplete(): void {
    if (this.submitting()) {
      return;
    }
    this.confirming.set(true);
    afterNextRender(
      () => {
        this.confirmBtn()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  cancelConfirmation(): void {
    if (this.submitting()) {
      return;
    }
    this.confirming.set(false);
    afterNextRender(
      () => {
        const btn = this.completeBtn()?.nativeElement;
        const target = btn && !btn.disabled ? btn : this.dialogEl()?.nativeElement;
        target?.focus();
      },
      { injector: this.injector },
    );
  }

  requestViewUnscanned(): void {
    if (this.submitting()) {
      return;
    }
    this.skipRestoreFocus = true;
    this.viewUnscanned.emit();
  }

  confirmComplete(): void {
    if (this.submitting()) {
      return;
    }

    this.submitting.set(true);
    this.completeSub?.unsubscribe();

    this.completeSub = this.inventoryApi
      .completeSession(this.session().id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.submitting.set(false);
          this.completed.emit(updated);
        },
        error: (err: unknown) => {
          this.submitting.set(false);
          if (err instanceof HttpErrorResponse && err.status === 401) {
            return;
          }
          const fallback = 'Не вдалося завершити інвентаризацію. Спробуйте ще раз.';
          const detail = this.extractErrorMessage(err, fallback);
          this.toastService.showError(
            detail === fallback
              ? { title: fallback }
              : { title: 'Не вдалося завершити інвентаризацію', detail },
          );
          afterNextRender(
            () => {
              const confirm = this.confirmBtn()?.nativeElement;
              const target =
                confirm && !confirm.disabled ? confirm : this.dialogEl()?.nativeElement;
              target?.focus();
            },
            { injector: this.injector },
          );
        },
      });
  }

  requestClose(): void {
    if (this.submitting()) {
      return;
    }
    this.confirming.set(false);
    this.closed.emit();
  }

  onEscapeKey(event: Event): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (this.submitting()) {
      return;
    }
    if (this.confirming()) {
      this.cancelConfirmation();
      return;
    }
    this.requestClose();
  }

  onDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') {
      event.stopPropagation();
    }
    if (event.key !== 'Tab') {
      return;
    }

    const dialog = this.dialogEl()?.nativeElement;
    if (!dialog) {
      return;
    }

    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (el) => !(el as HTMLButtonElement | HTMLInputElement).disabled && !el.closest('[inert]'),
    );

    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement as HTMLElement | null;

    if (event.shiftKey) {
      if (!active || active === first || active === dialog || !dialog.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  private restoreFocus(): void {
    const target = this.returnFocusTo() ?? this.returnFocus;
    this.returnFocus = null;
    if (this.skipRestoreFocus || !target || !target.isConnected) {
      return;
    }
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const dialog = this.dialogEl()?.nativeElement;
    if (!active || active === document.body || (dialog && dialog.contains(active))) {
      target.focus();
    }
  }

  private extractErrorMessage(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 0) {
        return 'Сервер не відповідає або зникло підключення до інтернету.';
      }
      if (err.status === 404) {
        return 'Сесію інвентаризації не знайдено.';
      }
      if (err.status === 403) {
        return 'У вас немає прав для завершення цієї сесії.';
      }
      if (err.status >= 400 && err.status < 500 && typeof err.error === 'string') {
        const trimmed = err.error.trim();
        if (trimmed.length > 0 && !/^\s*</.test(trimmed)) {
          return trimmed;
        }
      }
      if (err.status < 500 && err.error && typeof err.error === 'object') {
        const body = err.error as {
          error?: unknown;
          detail?: unknown;
          message?: unknown;
          title?: unknown;
        };
        for (const candidate of [body.error, body.detail, body.message, body.title]) {
          if (typeof candidate === 'string') {
            const trimmed = candidate.trim();
            if (trimmed.length > 0 && !/^\s*</.test(trimmed)) {
              return trimmed;
            }
          }
        }
      }
      return fallback;
    }
    return fallback;
  }
}
