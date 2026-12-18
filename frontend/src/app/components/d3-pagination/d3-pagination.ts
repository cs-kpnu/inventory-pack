import { Component, computed, input, output } from '@angular/core';
import { LucideChevronLeft, LucideChevronRight } from '@lucide/angular';

type PageToken = number | 'ellipsis-left' | 'ellipsis-right';

@Component({
  selector: 'app-d3-pagination',
  imports: [LucideChevronLeft, LucideChevronRight],
  host: {
    class: 'block',
  },
  template: `
    <nav
      [class.opacity-40]="dimmed()"
      [class.pointer-events-none]="dimmed()"
      aria-label="Пагінація"
      class="px-4 lg:px-5 py-2.5 bg-[#FAFAFA] border-t border-[#E5E5E5] flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#525252] shrink-0 transition-opacity"
    >
      <span class="whitespace-nowrap">
        Показано
        <strong class="font-mono text-[#171717]">{{ rangeStart() }}–{{ rangeEnd() }}</strong>
        з
        <strong class="font-mono text-[#171717]">{{ totalCount() }}</strong>
      </span>

      <div class="flex items-center gap-1">
        <button
          (click)="goToPage(page() - 1)"
          [disabled]="page() <= 1 || dimmed()"
          aria-label="Попередня сторінка"
          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#D4D4D4] bg-white hover:bg-[#F5F5F5] text-[#171717] text-[13px] whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white transition-colors"
          type="button"
        >
          <svg [size]="14" lucideChevronLeft></svg>
          <span>Назад</span>
        </button>

        @for (token of pageTokens(); track token) {
          @if (token === 'ellipsis-left' || token === 'ellipsis-right') {
            <span aria-hidden="true" class="w-7 h-8 inline-flex items-center justify-center text-[#737373] font-mono text-xs">
              …
            </span>
          } @else {
            <button
              (click)="goToPage(token)"
              [attr.aria-current]="token === page() ? 'page' : null"
              [class]="
                token === page()
                  ? 'bg-[#171717] text-white font-semibold'
                  : 'text-[#525252] hover:bg-[#EFEFEF]'
              "
              class="min-w-8 h-8 px-2 inline-flex items-center justify-center rounded-md font-mono text-[13px] cursor-pointer transition-colors"
              type="button"
            >
              {{ token }}
            </button>
          }
        }

        <button
          (click)="goToPage(page() + 1)"
          [disabled]="page() >= totalPages() || dimmed()"
          aria-label="Наступна сторінка"
          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#D4D4D4] bg-white hover:bg-[#F5F5F5] text-[#171717] text-[13px] whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white transition-colors"
          type="button"
        >
          <span>Далі</span>
          <svg [size]="14" lucideChevronRight></svg>
        </button>
      </div>

      <div class="flex items-center gap-2 whitespace-nowrap">
        <span class="text-xs text-[#737373]">На сторінці:</span>
        <div
          aria-label="Кількість записів на сторінці"
          class="inline-flex rounded-md border border-[#D4D4D4] overflow-hidden font-mono text-xs bg-white divide-x divide-[#E5E5E5]"
          role="group"
        >
          @for (size of pageSizes(); track size) {
            <button
              (click)="selectPageSize(size)"
              [attr.aria-pressed]="size === pageSize()"
              [class]="
                size === pageSize()
                  ? 'bg-[#171717] text-white font-semibold'
                  : 'text-[#525252] hover:bg-[#F5F5F5]'
              "
              class="px-2 py-1 cursor-pointer transition-colors"
              type="button"
            >
              {{ size }}
            </button>
          }
        </div>
      </div>
    </nav>
  `,
})
export class D3Pagination {
  readonly page = input.required<number>();
  readonly pageSize = input.required<number>();
  readonly totalCount = input.required<number>();
  readonly rangeStart = input.required<number>();
  readonly rangeEnd = input.required<number>();
  readonly pageSizes = input<readonly number[]>([25, 50, 100]);
  readonly dimmed = input<boolean>(false);

  readonly pageChange = output<number>();
  readonly pageSizeChange = output<number>();

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalCount() / this.pageSize())));

  readonly pageTokens = computed<PageToken[]>(() => {
    const total = this.totalPages();
    const current = Math.max(1, Math.min(this.page(), total));

    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }

    const tokens: PageToken[] = [1];
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);

    if (start > 2) {
      tokens.push('ellipsis-left');
    }

    for (let p = start; p <= end; p++) {
      tokens.push(p);
    }

    if (end < total - 1) {
      tokens.push('ellipsis-right');
    }

    tokens.push(total);
    return tokens;
  });

  goToPage(next: number): void {
    const clamped = Math.max(1, Math.min(next, this.totalPages()));
    if (clamped !== this.page()) {
      this.pageChange.emit(clamped);
    }
  }

  selectPageSize(size: number): void {
    if (size !== this.pageSize()) {
      this.pageSizeChange.emit(size);
    }
  }
}
