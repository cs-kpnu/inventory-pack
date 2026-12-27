import { DatePipe } from '@angular/common';
import { Component, computed, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { LucideCheck, LucideChevronDown } from '@lucide/angular';
import { InventorySessionProgressSummaryDto } from '../../models/inventory.model';
import { formatScopeFullList, getScopeMvos, getScopeSubaccounts } from '../../utils/inventory-scope.util';

@Component({
  selector: 'app-inventory-session-info-popover',
  imports: [DatePipe, LucideCheck, LucideChevronDown],
  styles: [
    `@keyframes live-dot{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(1.25)}}
     .session-live-dot{animation:live-dot 1.8s ease-in-out infinite}
     @media(prefers-reduced-motion:reduce){.session-live-dot{animation:none}}`,
  ],
  host: {
    class: 'relative min-w-0 max-w-[360px] min-[1440px]:max-w-[520px] 2xl:max-w-[680px]',
    '(document:click)': 'onDocumentClick($event)',
    '(document:keydown.escape)': 'onEscape($event)',
    '(window:resize)': 'onWindowResize()',
  },
  template: `
    @let s = session();
    <button
      #triggerBtn
      (click)="toggle()"
      [attr.aria-expanded]="open()"
      [class]="open() ? 'bg-[#F5F5F5]' : 'hover:bg-[#F5F5F5]'"
      aria-haspopup="dialog"
      class="max-w-full flex items-center gap-1.5 px-2 py-1 rounded-md cursor-pointer transition-colors"
      data-session-info-trigger
      type="button"
    >
      @if (s.status === 'Open') {
        <span aria-hidden="true" class="w-2 h-2 rounded-full bg-[#10B981] session-live-dot shrink-0"></span>
      } @else {
        <svg [size]="14" aria-hidden="true" class="text-[#737373] shrink-0" lucideCheck></svg>
      }
      <span class="sr-only">Інформація про сесію: </span>
      <span #titleEl class="text-sm font-semibold text-[#171717] truncate" data-session-title>{{ s.title }}</span>
      @if (s.registeredInScopeAssets > 0) {
        <span class="font-mono text-xs tabular-nums whitespace-nowrap shrink-0 text-[#737373]">
          · <span [class]="isComplete() ? 'text-[#059669] font-semibold' : 'text-[#525252]'" data-trigger-progress>{{ s.matchedScans }}/{{ s.registeredInScopeAssets }}</span>
        </span>
      }
      <span [class.rotate-180]="open()" aria-hidden="true" class="inline-flex text-[#737373] shrink-0 transition-transform duration-150">
        <svg [size]="15" lucideChevronDown></svg>
      </span>
    </button>

    @if (open()) {
      <div
        aria-label="Інформація про сесію"
        class="absolute left-0 top-full mt-1.5 z-40 w-80 bg-white border border-[#E5E5E5] shadow-lg rounded-md p-4 space-y-3 text-left"
        data-session-info-popover
        role="dialog"
      >
        <div class="space-y-1">
          @if (titleTruncated()) {
            <div class="text-sm font-semibold text-[#171717] leading-snug" data-popover-full-title>{{ s.title }}</div>
          }
          @if (s.status === 'Open') {
            <span class="inline-flex items-center gap-1.5 text-xs font-medium text-[#059669]">
              <span aria-hidden="true" class="w-1.5 h-1.5 rounded-full bg-[#10B981] session-live-dot"></span>
              <span>Триває</span>
            </span>
          } @else {
            <span class="inline-flex items-center gap-1.5 text-xs font-medium text-[#525252]">
              <svg [size]="13" aria-hidden="true" class="text-[#737373]" lucideCheck></svg>
              <span>Завершено</span>
            </span>
          }
        </div>

        <div class="border-t border-[#EFEFEF] pt-3 space-y-2">
          @if (s.registeredInScopeAssets === 0) {
            <div class="text-xs text-[#737373]" data-popover-no-tags>Без зареєстрованих QR-міток</div>
          } @else {
            <div class="flex items-baseline justify-between gap-2 text-xs tabular-nums">
              <span [class]="isComplete() ? 'text-[#059669]' : 'text-[#171717]'" class="font-mono font-semibold">
                {{ s.matchedScans }} / {{ s.registeredInScopeAssets }}
              </span>
              <span [class]="isComplete() ? 'text-[#059669] font-medium' : 'text-[#737373]'" class="font-mono">
                {{ progressPercent() }}%
              </span>
            </div>
            <div
              [attr.aria-valuenow]="progressPercent()"
              aria-valuemax="100"
              aria-valuemin="0"
              class="h-1.5 rounded-full bg-[#EFEFEF] overflow-hidden"
              role="progressbar"
            >
              <div [class]="isComplete() ? 'bg-[#059669]' : 'bg-[#171717]'" [style.width.%]="progressPercent()" class="h-full rounded-full transition-all duration-300"></div>
            </div>
          }
        </div>

        <div class="border-t border-[#EFEFEF] pt-3 space-y-2 text-xs">
          <div class="flex items-start justify-between gap-3">
            <span class="text-[#737373] shrink-0">МВО</span>
            <span class="text-[#171717] text-right font-medium">{{ mvoSummary() }}</span>
          </div>
          <div class="flex items-start justify-between gap-3">
            <span class="text-[#737373] shrink-0">Рахунки</span>
            <span class="text-[#171717] text-right font-mono">{{ subaccountSummary() }}</span>
          </div>
        </div>

        <div class="border-t border-[#EFEFEF] pt-3 space-y-1.5 text-xs">
          <div class="flex items-center justify-between gap-3">
            <span class="text-[#737373]">Автор</span>
            <span class="text-[#171717]">{{ s.createdByName }}</span>
          </div>
          <div class="flex items-center justify-between gap-3">
            <span class="text-[#737373]">Почато</span>
            <span class="font-mono text-[#525252] tabular-nums">{{ s.startedAt | date: 'dd.MM.yyyy HH:mm' }}</span>
          </div>
          @if (s.status === 'Completed' && s.completedAt) {
            <div class="flex items-center justify-between gap-3" data-popover-completed-at>
              <span class="text-[#737373]">Завершено</span>
              <span class="font-mono text-[#525252] tabular-nums">{{ s.completedAt | date: 'dd.MM.yyyy HH:mm' }}</span>
            </div>
          }
        </div>
      </div>
    }
  `,
})
export class InventorySessionInfoPopover {
  readonly session = input.required<InventorySessionProgressSummaryDto>();
  readonly open = signal(false);
  readonly titleTruncated = signal(false);

  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly triggerBtn = viewChild<ElementRef<HTMLButtonElement>>('triggerBtn');
  private readonly titleEl = viewChild<ElementRef<HTMLElement>>('titleEl');

  readonly isComplete = computed(() => {
    const s = this.session();
    return s.registeredInScopeAssets > 0 && s.matchedScans >= s.registeredInScopeAssets;
  });

  readonly progressPercent = computed(() => {
    const s = this.session();
    return s.registeredInScopeAssets > 0
      ? Math.min(100, Math.round((s.matchedScans / s.registeredInScopeAssets) * 100))
      : 0;
  });

  readonly mvoSummary = computed(() => formatScopeFullList(getScopeMvos(this.session()), 'Усі МВО'));
  readonly subaccountSummary = computed(() => formatScopeFullList(getScopeSubaccounts(this.session()), 'Усі рахунки'));

  toggle(): void {
    if (!this.open()) {
      this.updateTitleTruncated();
    }
    this.open.update((v) => !v);
  }

  onWindowResize(): void {
    if (this.open()) {
      this.updateTitleTruncated();
    }
  }

  private updateTitleTruncated(): void {
    const el = this.titleEl()?.nativeElement;
    this.titleTruncated.set(!!el && el.scrollWidth > el.clientWidth);
  }

  onDocumentClick(event: MouseEvent): void {
    if (!this.open()) return;
    const host = this.hostEl.nativeElement;
    const target = event.target as Node | null;
    const inside =
      (typeof event.composedPath === 'function' && event.composedPath().includes(host)) ||
      (target !== null && host.contains(target));
    if (!inside) this.open.set(false);
  }

  onEscape(event: Event): void {
    if (!this.open()) return;
    event.stopImmediatePropagation();
    this.open.set(false);
    this.triggerBtn()?.nativeElement.focus();
  }
}
