import { DatePipe, DecimalPipe } from '@angular/common';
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
import { LucideRotateCw, LucideX } from '@lucide/angular';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import { SheetSwipeDismissDirective } from '../../directives/sheet-swipe-dismiss.directive';
import { InventorySessionSummaryDto } from '../../models/inventory.model';
import { InventoryApiService } from '../../services/inventory-api.service';
import { ToastService } from '../../services/toast.service';
import { extractApiErrorMessage } from '../../utils/api-error.util';

export interface InventoryReopenDialogSession {
  readonly id: string;
  readonly title: string;
  readonly completedAt?: string | null;
  readonly matchedScans?: number;
  readonly registeredInScopeAssets?: number;
}

@Component({
  selector: 'app-inventory-reopen-dialog',
  imports: [
    BackdropDismissDirective,
    SheetSwipeDismissDirective,
    DatePipe,
    DecimalPipe,
    LucideRotateCw,
    LucideX,
  ],
  templateUrl: './inventory-reopen-dialog.html',
  host: {
    '(document:keydown.escape)': 'onEscapeKey($event)',
  },
})
export class InventoryReopenDialog {
  readonly session = input.required<InventoryReopenDialogSession>();
  readonly returnFocusTo = input<HTMLElement | null>(null);
  readonly reopened = output<InventorySessionSummaryDto>();
  readonly closed = output<void>();

  readonly submitting = signal(false);

  readonly hasProgress = computed(() => (this.session().registeredInScopeAssets ?? 0) > 0);
  readonly matchedCount = computed(() => Math.max(0, this.session().matchedScans ?? 0));
  readonly registeredCount = computed(() =>
    Math.max(0, this.session().registeredInScopeAssets ?? 0),
  );
  readonly hasContextLine = computed(() => Boolean(this.session().completedAt) || this.hasProgress());

  private readonly inventoryApi = inject(InventoryApiService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialogEl = viewChild<ElementRef<HTMLElement>>('dialogEl');
  private readonly confirmBtn = viewChild<ElementRef<HTMLButtonElement>>('confirmBtn');

  private reopenSub: Subscription | null = null;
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
      this.reopenSub?.unsubscribe();
      this.reopenSub = null;
      this.restoreFocus();
    });
  }

  confirmReopen(): void {
    if (this.submitting()) {
      return;
    }

    this.submitting.set(true);
    this.reopenSub?.unsubscribe();

    const sub = this.inventoryApi
      .reopenSession(this.session().id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.reopenSub = null;
          this.skipRestoreFocus = true;
          this.reopened.emit(updated);
        },
        error: (err: unknown) => {
          this.reopenSub = null;
          this.submitting.set(false);
          if (err instanceof HttpErrorResponse && err.status === 401) {
            return;
          }
          const fallback = 'Не вдалося відкрити сесію знову.';
          const detail = extractApiErrorMessage(err, fallback);
          this.toastService.showError(
            detail === fallback
              ? { title: fallback }
              : { title: 'Не вдалося відкрити сесію знову', detail },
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
    this.reopenSub = sub.closed ? null : sub;
  }

  requestClose(): void {
    if (this.submitting()) {
      return;
    }
    this.closed.emit();
  }

  onEscapeKey(event: Event): void {
    event.preventDefault();
    event.stopImmediatePropagation();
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
}
