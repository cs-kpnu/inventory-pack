import { DecimalPipe } from '@angular/common';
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
import { concatMap, toArray } from 'rxjs/operators';
import {
  LucideAlertCircle,
  LucideCheck,
  LucideMinus,
  LucidePlus,
  LucideRotateCw,
  LucideX,
} from '@lucide/angular';
import {
  LedgerEntryCodeDto,
  LedgerEntrySummaryDto,
  RegisterAssetsRequest,
  RegisteredAssetDto,
} from '../../models/ledger-entry.model';
import { AssetRegistrationService } from '../../services/asset-registration.service';

const MIN_QUANTITY = 1;
const MAX_QUANTITY = 50;

@Component({
  selector: 'app-asset-registration-dialog',
  imports: [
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
  }>();

  readonly quantities = signal<Map<string, string>>(new Map());
  readonly submitting = signal(false);
  readonly confirming = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly registeredAssetCount = signal<number | null>(null);
  readonly registeredCodeCount = signal(0);
  readonly registrationService = inject(AssetRegistrationService);

  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialogEl = viewChild<ElementRef<HTMLElement>>('dialogEl');
  private readonly doneBtn = viewChild<ElementRef<HTMLButtonElement>>('doneBtn');
  private readonly confirmBtn = viewChild<ElementRef<HTMLButtonElement>>('confirmBtn');
  private readonly registerBtn = viewChild<ElementRef<HTMLButtonElement>>('registerBtn');
  private previousFocus: HTMLElement | null = null;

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

  readonly visibleCodeCount = computed(() =>
    this.groups().reduce((count, group) => count + group.codes.length, 0),
  );

  readonly invalidQuantityCount = computed(() =>
    this.groups().reduce(
      (count, group) =>
        count + group.codes.filter((code) => !this.isQuantityValid(group.entry.id, code.id)).length,
      0,
    ),
  );

  readonly totalQuantity = computed(() =>
    this.groups().reduce(
      (total, group) =>
        total +
        group.codes.reduce((groupTotal, code) => {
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
      this.visibleCodeCount() > 0 &&
      this.invalidQuantityCount() === 0,
  );

  entryQuantityTotal(group: { entry: LedgerEntrySummaryDto; codes: LedgerEntryCodeDto[] }): number {
    return group.codes.reduce((sum, code) => {
      const quantity = this.quantityFor(group.entry.id, code.id);
      return sum + (this.isQuantityValid(group.entry.id, code.id) ? Number(quantity) : 0);
    }, 0);
  }

  formatAssetCount(count: number): string {
    const abs = Math.abs(count);
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (mod100 >= 11 && mod100 <= 19) {
      return `${count} об’єктів`;
    }
    if (mod10 === 1) {
      return `${count} об’єкт`;
    }
    if (mod10 >= 2 && mod10 <= 4) {
      return `${count} об’єкти`;
    }
    return `${count} об’єктів`;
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
    return Number.isFinite(parsed) && parsed <= MIN_QUANTITY;
  }

  isAtMax(entryId: string, codeId: string): boolean {
    const raw = this.quantityFor(entryId, codeId).trim();
    if (raw === '') return false;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= MAX_QUANTITY;
  }

  updateQuantity(entryId: string, codeId: string, event: Event): void {
    const input = event.target as HTMLInputElement;
    this.setQuantityValue(entryId, codeId, input.value);
  }

  stepQuantity(entryId: string, codeId: string, delta: -1 | 1): void {
    if (this.submitting()) return;

    const raw = this.quantityFor(entryId, codeId).trim();
    const parsed = raw === '' ? 0 : Number(raw);
    const base = Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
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
          this.registerBtn()?.nativeElement.focus();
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
    this.errorMessage.set(null);

    from(requests)
      .pipe(
        concatMap((request) => this.registrationService.register(request)),
        toArray(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (results) => {
          const registeredCount = results.reduce((count, assets) => count + assets.length, 0);
          this.registrationService.complete(requests);
          this.confirming.set(false);
          this.registeredCodeCount.set(requests.length);
          this.registeredAssetCount.set(registeredCount);
          this.submitting.set(false);

          afterNextRender(
            () => {
              const target = this.doneBtn()?.nativeElement ?? this.dialogEl()?.nativeElement;
              target?.focus();
            },
            { injector: this.injector },
          );

          this.registered.emit({ requests, results });
        },
        error: (error: unknown) => {
          this.errorMessage.set(this.registrationError(error));
          this.submitting.set(false);
        },
      });
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    event.stopPropagation();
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
    this.errorMessage.set(null);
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

  private registrationError(error: unknown): string {
    if (typeof error === 'object' && error !== null && 'error' in error) {
      const body = (error as { error?: unknown }).error;
      if (typeof body === 'object' && body !== null) {
        const message =
          (body as { error?: unknown; message?: unknown }).error ??
          (body as { message?: unknown }).message;
        if (typeof message === 'string' && message.trim() !== '') return message;
      }
    }

    if (error instanceof Error && error.message) return error.message;
    return 'Не вдалося зареєструвати об’єкти. Перевірте з’єднання та повторіть спробу.';
  }
}
