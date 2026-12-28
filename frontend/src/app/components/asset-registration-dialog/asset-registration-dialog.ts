import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  Injector,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { from } from 'rxjs';
import { concatMap, tap, toArray } from 'rxjs/operators';
import {
  LucideAlertCircle,
  LucideCheck,
  LucideMinus,
  LucidePlus,
  LucideRotateCw,
  LucideX,
} from '@lucide/angular';
import { BackdropDismissDirective } from '../../directives/backdrop-dismiss.directive';
import {
  LedgerEntryCodeDto,
  LedgerEntrySummaryDto,
  RegisterAssetsRequest,
  RegisteredAssetDto,
} from '../../models/ledger-entry.model';
import { AssetRegistrationService } from '../../services/asset-registration.service';
import { ToastService } from '../../services/toast.service';

const MIN_QUANTITY = 1;
const MAX_QUANTITY = 50;

@Component({
  selector: 'app-asset-registration-dialog',
  imports: [
    BackdropDismissDirective,
    DecimalPipe,
    LucideAlertCircle,
    LucideCheck,
    LucideMinus,
    LucidePlus,
    LucideRotateCw,
    LucideX,
  ],
  templateUrl: './asset-registration-dialog.html',
  styleUrl: './asset-registration-dialog.css',
})
export class AssetRegistrationDialog {
  readonly entries = input.required<LedgerEntrySummaryDto[]>();
  readonly selectedCodeIdsByEntry = input.required<Map<string, Set<string>>>();
  readonly unlistedCodeCount = input(0);
  readonly dismiss = output<void>();
  readonly registered = output<{
    requests: RegisterAssetsRequest[];
    results: RegisteredAssetDto[][];
    completed?: boolean;
  }>();

  readonly quantities = signal<Map<string, string>>(new Map());
  readonly completedCountByKey = signal<Map<string, number>>(new Map());
  readonly submitting = signal(false);
  readonly confirming = signal(false);
  readonly registeredAssetCount = signal<number | null>(null);
  readonly registeredCodeCount = signal(0);
  readonly registrationService = inject(AssetRegistrationService);
  private readonly toastService = inject(ToastService);

  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialogEl = viewChild<ElementRef<HTMLElement>>('dialogEl');
  private readonly doneBtn = viewChild<ElementRef<HTMLButtonElement>>('doneBtn');
  private readonly confirmBtn = viewChild<ElementRef<HTMLButtonElement>>('confirmBtn');
  private readonly registerBtn = viewChild<ElementRef<HTMLButtonElement>>('registerBtn');
  private previousFocus: HTMLElement | null = null;
  private sessionRegisteredAssetTotal = 0;
  private sessionRegisteredCodeTotal = 0;

  constructor() {
    this.previousFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    afterNextRender(() => {
      this.dialogEl()?.nativeElement.focus();
    });

    this.destroyRef.onDestroy(() => {
      this.restoreFocus();
    });
  }

  readonly groups = computed(() => {
    const selection = this.selectedCodeIdsByEntry();

    return this.entries()
      .map((entry) => ({
        entry,
        codes: entry.codes.filter((code) => selection.get(entry.id)?.has(code.id)),
      }))
      .filter((group) => group.codes.length > 0);
  });

  readonly pendingCodeCount = computed(() =>
    this.groups().reduce(
      (count, group) =>
        count +
        group.codes.filter((code) => !this.isCodeCompleted(group.entry.id, code.id)).length,
      0,
    ),
  );

  readonly visibleCodeCount = computed(() => this.pendingCodeCount());

  readonly invalidQuantityCount = computed(() =>
    this.groups().reduce(
      (count, group) =>
        count +
        group.codes.filter(
          (code) =>
            !this.isCodeCompleted(group.entry.id, code.id) &&
            !this.isQuantityValid(group.entry.id, code.id),
        ).length,
      0,
    ),
  );

  readonly totalQuantity = computed(() =>
    this.groups().reduce(
      (total, group) =>
        total +
        group.codes.reduce((groupTotal, code) => {
          if (this.isCodeCompleted(group.entry.id, code.id)) {
            return groupTotal;
          }
          const quantity = this.quantityFor(group.entry.id, code.id);
          return (
            groupTotal + (this.isQuantityValid(group.entry.id, code.id) ? Number(quantity) : 0)
          );
        }, 0),
      0,
    ),
  );

  readonly canRegister = computed(
    () =>
      !this.submitting() &&
      this.registeredAssetCount() === null &&
      this.unlistedCodeCount() === 0 &&
      this.pendingCodeCount() > 0 &&
      this.invalidQuantityCount() === 0,
  );

  isCodeCompleted(entryId: string, codeId: string): boolean {
    return this.completedCountByKey().has(this.quantityKey(entryId, codeId));
  }

  completedCountFor(entryId: string, codeId: string): number {
    return this.completedCountByKey().get(this.quantityKey(entryId, codeId)) ?? 0;
  }

  entryQuantityTotal(group: { entry: LedgerEntrySummaryDto; codes: LedgerEntryCodeDto[] }): number {
    return group.codes.reduce((sum, code) => {
      if (this.isCodeCompleted(group.entry.id, code.id)) {
        return sum;
      }
      const quantity = this.quantityFor(group.entry.id, code.id);
      return sum + (this.isQuantityValid(group.entry.id, code.id) ? Number(quantity) : 0);
    }, 0);
  }

  formatAssetCount(count: number): string {
    return `${count} ${this.pluralizeUk(count, 'об’єкт', 'об’єкти', 'об’єктів')}`;
  }

  formatQrAssetNoun(count: number): string {
    return this.pluralizeUk(count, 'QR-об’єкт', 'QR-об’єкти', 'QR-об’єктів');
  }

  formatCodeGenitiveNoun(count: number): string {
    const abs = Math.abs(count);
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    return mod10 === 1 && mod100 !== 11 ? 'коду' : 'кодів';
  }

  private pluralizeUk(count: number, one: string, few: string, many: string): string {
    const abs = Math.abs(count);
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (mod100 >= 11 && mod100 <= 19) {
      return many;
    }
    if (mod10 === 1) {
      return one;
    }
    if (mod10 >= 2 && mod10 <= 4) {
      return few;
    }
    return many;
  }

  quantityFor(entryId: string, codeId: string): string {
    const selectedQuantity = this.quantities().get(this.quantityKey(entryId, codeId));
    if (selectedQuantity !== undefined) return selectedQuantity;

    const draftQuantity = this.registrationService.quantityFor(entryId, codeId);
    if (draftQuantity !== undefined) return draftQuantity;

    const entry = this.entries().find((candidate) => candidate.id === entryId);
    if (!entry || !this.isPieceUnit(entry.unit)) return '';

    const ledgerQuantity = entry.quantity;
    if (!Number.isInteger(ledgerQuantity) || ledgerQuantity < MIN_QUANTITY) return '';
    if (entry.codes.length === 1 && ledgerQuantity <= MAX_QUANTITY) return String(ledgerQuantity);
    if (ledgerQuantity === entry.codes.length) return '1';
    return '';
  }

  isQuantityValid(entryId: string, codeId: string): boolean {
    const value = this.quantityFor(entryId, codeId).trim();
    if (value === '') return false;

    const quantity = Number(value);
    return Number.isInteger(quantity) && quantity >= MIN_QUANTITY && quantity <= MAX_QUANTITY;
  }

  isAtMin(entryId: string, codeId: string): boolean {
    const raw = this.quantityFor(entryId, codeId).trim();
    if (raw === '') return true;
    const parsed = Number(raw);
    if (parsed === -Infinity) return true;
    return Number.isFinite(parsed) && parsed <= MIN_QUANTITY;
  }

  isAtMax(entryId: string, codeId: string): boolean {
    const raw = this.quantityFor(entryId, codeId).trim();
    if (raw === '') return false;
    const parsed = Number(raw);
    if (parsed === Infinity) return true;
    return Number.isFinite(parsed) && parsed >= MAX_QUANTITY;
  }

  updateQuantity(entryId: string, codeId: string, event: Event): void {
    if (this.submitting() || this.isCodeCompleted(entryId, codeId)) return;
    const input = event.target as HTMLInputElement;
    this.setQuantityValue(entryId, codeId, input.value);
  }

  onQuantityWheel(event: WheelEvent): void {
    if (typeof document !== 'undefined' && document.activeElement === event.currentTarget) {
      event.preventDefault();
    }
  }

  stepQuantity(entryId: string, codeId: string, delta: -1 | 1): void {
    if (this.submitting() || this.isCodeCompleted(entryId, codeId)) return;

    const raw = this.quantityFor(entryId, codeId).trim();
    const parsed = raw === '' ? 0 : Number(raw);
    const base =
      parsed === Infinity
        ? MAX_QUANTITY
        : parsed === -Infinity
          ? 0
          : Number.isFinite(parsed)
            ? Math.trunc(parsed)
            : 0;
    const clamped = Math.max(MIN_QUANTITY, Math.min(MAX_QUANTITY, base + delta));
    this.setQuantityValue(entryId, codeId, String(clamped));
  }

  promptRegister(): void {
    if (this.canRegister()) {
      this.confirming.set(true);
      afterNextRender(
        () => {
          this.confirmBtn()?.nativeElement.focus();
        },
        { injector: this.injector },
      );
    }
  }

  cancelConfirmation(): void {
    if (!this.submitting()) {
      this.confirming.set(false);
      afterNextRender(
        () => {
          const btn = this.registerBtn()?.nativeElement;
          const target = btn && !btn.disabled ? btn : this.dialogEl()?.nativeElement;
          target?.focus();
        },
        { injector: this.injector },
      );
    }
  }

  register(): void {
    if (!this.canRegister()) return;

    const requests: RegisterAssetsRequest[] = [];
    for (const group of this.groups()) {
      for (const code of group.codes) {
        if (this.isCodeCompleted(group.entry.id, code.id)) {
          continue;
        }
        const count = Number(this.quantityFor(group.entry.id, code.id));
        requests.push({
          ledgerEntryId: group.entry.id,
          codeGroupId: code.id,
          requestId: this.registrationService.requestIdFor(group.entry.id, code.id, count),
          count,
        });
      }
    }

    if (requests.length === 0) return;

    this.registrationService.markAttempted(requests);
    this.submitting.set(true);

    const batchSucceededRequests: RegisterAssetsRequest[] = [];
    const batchSucceededResults: RegisteredAssetDto[][] = [];

    from(requests)
      .pipe(
        concatMap((request) =>
          this.registrationService.register(request).pipe(
            tap((assets) => {
              batchSucceededRequests.push(request);
              batchSucceededResults.push(assets);
              this.registrationService.complete([request]);
              this.sessionRegisteredAssetTotal += assets.length;
              this.sessionRegisteredCodeTotal += 1;
              const key = this.quantityKey(request.ledgerEntryId, request.codeGroupId);
              this.completedCountByKey.update((prev) => {
                const next = new Map(prev);
                next.set(key, assets.length);
                return next;
              });
            }),
          ),
        ),
        toArray(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.confirming.set(false);
          this.registeredCodeCount.set(this.sessionRegisteredCodeTotal);
          this.registeredAssetCount.set(this.sessionRegisteredAssetTotal);
          this.submitting.set(false);

          afterNextRender(
            () => {
              const target = this.doneBtn()?.nativeElement ?? this.dialogEl()?.nativeElement;
              target?.focus();
            },
            { injector: this.injector },
          );

          if (batchSucceededRequests.length > 0) {
            this.registered.emit({
              requests: batchSucceededRequests,
              results: batchSucceededResults,
              completed: true,
            });
          }
        },
        error: (error: unknown) => {
          if (batchSucceededRequests.length > 0) {
            this.registered.emit({
              requests: batchSucceededRequests,
              results: batchSucceededResults,
              completed: false,
            });
          }
          this.submitting.set(false);
          if (error instanceof HttpErrorResponse && error.status === 401) {
            return;
          }
          const retryable = this.isRetryableError(error);
          const message = this.registrationError(error);
          this.toastService.showError({
            title: 'Не вдалося зареєструвати активи',
            detail: retryable
              ? `${message} Повторна спроба з тими самими кількостями безпечна та не створить дублікатів.`
              : message,
          });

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

    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button, input'))
      .filter((el) => !(el as HTMLButtonElement | HTMLInputElement).disabled)
      .sort((a, b) =>
        a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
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

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    event.stopImmediatePropagation();
    if (this.submitting()) {
      return;
    }
    if (this.confirming()) {
      this.cancelConfirmation();
      return;
    }
    this.requestDismiss();
  }

  requestDismiss(): void {
    if (this.submitting()) return;
    this.restoreFocus();
    this.dismiss.emit();
  }

  private setQuantityValue(entryId: string, codeId: string, value: string): void {
    this.confirming.set(false);
    this.registrationService.setQuantity(entryId, codeId, value);
    this.quantities.update((quantities) => {
      const next = new Map(quantities);
      next.set(this.quantityKey(entryId, codeId), value);
      return next;
    });
  }

  private restoreFocus(): void {
    const target = this.previousFocus;
    this.previousFocus = null;
    if (target && target.isConnected) {
      target.focus();
    }
  }

  private isPieceUnit(unit: string | null | undefined): boolean {
    const normalized = unit?.trim().toLowerCase();
    return normalized === 'шт' || normalized === 'шт.';
  }

  private quantityKey(entryId: string, codeId: string): string {
    return `${entryId}:${codeId}`;
  }

  private isRetryableError(error: unknown): boolean {
    if (error instanceof HttpErrorResponse) {
      return (
        error.status === 0 ||
        error.status === 408 ||
        error.status === 429 ||
        error.status >= 500
      );
    }
    return true;
  }

  private registrationError(error: unknown): string {
    if (typeof error === 'object' && error !== null && 'error' in error) {
      const body = (error as { error?: unknown }).error;
      if (typeof body === 'object' && body !== null) {
        const message =
          (body as { error?: unknown; detail?: unknown; message?: unknown }).error ??
          (body as { detail?: unknown }).detail ??
          (body as { message?: unknown }).message;
        if (typeof message === 'string' && message.trim() !== '') return message.trim();
      }
    }

    if (error instanceof Error && error.message) return error.message;
    return 'Не вдалося зареєструвати об’єкти. Перевірте з’єднання та повторіть спробу.';
  }
}
