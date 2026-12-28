import { Component, computed, input, output } from '@angular/core';
import { LucideChevronLeft, LucideChevronRight } from '@lucide/angular';

type PageToken = number | 'ellipsis-left' | 'ellipsis-right';

@Component({
  selector: 'app-table-pagination',
  imports: [LucideChevronLeft, LucideChevronRight],
  host: {
    class: 'block',
  },
  template: `
    <nav
      [class.opacity-40]="dimmed()"
      [class.pointer-events-none]="dimmed()"
      aria-label="Пагінація"
      class="bg-[#FAFAFA] border-t border-[#E5E5E5] text-[13px] text-[#525252] shrink-0 transition-opacity"
    >
      <!-- Compact mobile footer (< 768px) -->
      <div class="flex md:hidden items-center justify-between gap-2 px-3 py-2.5 bg-white">
        <span class="min-w-0 truncate">
          {{ rangeStart() }}–{{ rangeEnd() }} з {{ totalCount() }}
          @if (summaryNote(); as note) {
            <span class="text-xs text-[#737373] ml-1">{{ note }}</span>
          }
        </span>
        <div class="flex items-center gap-1.5">
          <button
            (click)="goToPage(currentPage() - 1)"
            [disabled]="currentPage() <= 1 || dimmed()"
            aria-label="Попередня сторінка"
            class="w-7 h-7 inline-flex items-center justify-center rounded-md border border-[#D4D4D4] bg-white text-[#171717] disabled:opacity-40 disabled:cursor-not-allowed"
            type="button"
          >
            <svg [size]="14" lucideChevronLeft></svg>
          </button>
          <span class="font-mono font-semibold text-[#171717] whitespace-nowrap px-1">
            {{ currentPage() }} / {{ totalPages() }}
          </span>
          <button
            (click)="goToPage(currentPage() + 1)"
            [disabled]="currentPage() >= totalPages() || dimmed()"
            aria-label="Наступна сторінка"
            class="w-7 h-7 inline-flex items-center justify-center rounded-md border border-[#D4D4D4] bg-white text-[#171717] disabled:opacity-40 disabled:cursor-not-allowed"
            type="button"
          >
            <svg [size]="14" lucideChevronRight></svg>
          </button>
        </div>
      </div>

      <!-- Desktop footer (>= 768px) -->
      <div class="hidden md:flex flex-wrap items-center justify-between gap-3 px-4 lg:px-5 py-2.5">
        <span class="whitespace-nowrap">
          Показано
          <strong class="font-mono text-[#171717]">{{ rangeStart() }}–{{ rangeEnd() }}</strong>
          з
          <strong class="font-mono text-[#171717]">{{ totalCount() }}</strong>
          @if (summaryNote(); as note) {
            <span class="text-xs text-[#737373] ml-1.5" data-pagination-summary-note>{{ note }}</span>
          }
        </span>

        <div class="flex items-center gap-1">
          <button
            (click)="goToPage(currentPage() - 1)"
            [disabled]="currentPage() <= 1 || dimmed()"
            aria-label="Попередня сторінка"
            class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#D4D4D4] bg-white hover:bg-[#F5F5F5] text-[#171717] text-[13px] whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white transition-colors"
            data-page-prev
            type="button"
          >
            <svg [size]="14" lucideChevronLeft></svg>
            <span>Назад</span>
          </button>

          @for (token of pageTokens(); track token) {
            @if (token === 'ellipsis-left' || token === 'ellipsis-right') {
              <span
                aria-hidden="true"
                class="w-7 h-8 inline-flex items-center justify-center text-[#737373] font-mono text-xs"
              >
                …
              </span>
            } @else {
              <button
                (click)="goToPage(token)"
                [attr.aria-current]="token === normalizedPage() ? 'page' : null"
                [class]="
                  token === normalizedPage()
                    ? 'bg-[#171717] text-white font-semibold'
                    : 'text-[#525252] hover:bg-[#EFEFEF]'
                "
                [disabled]="dimmed()"
                class="min-w-8 h-8 px-2 inline-flex items-center justify-center rounded-md font-mono text-[13px] cursor-pointer disabled:cursor-not-allowed transition-colors"
                data-page-number
                type="button"
              >
                {{ token }}
              </button>
            }
          }

          <button
            (click)="goToPage(currentPage() + 1)"
            [disabled]="currentPage() >= totalPages() || dimmed()"
            aria-label="Наступна сторінка"
            class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#D4D4D4] bg-white hover:bg-[#F5F5F5] text-[#171717] text-[13px] whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white transition-colors"
            data-page-next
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
                [attr.aria-pressed]="size === safePageSize()"
                [class]="
                  size === safePageSize()
                    ? 'bg-[#171717] text-white font-semibold'
                    : 'text-[#525252] hover:bg-[#F5F5F5]'
                "
                [disabled]="dimmed()"
                class="px-2 py-1 cursor-pointer disabled:cursor-not-allowed transition-colors"
                data-page-size
                type="button"
              >
                {{ size }}
              </button>
            }
          </div>
        </div>
      </div>
    </nav>
  `,
})
export class TablePagination {
  readonly page = input.required<number>();
  readonly pageSize = input.required<number>();
  readonly totalCount = input.required<number>();
  readonly rangeStart = input.required<number>();
  readonly rangeEnd = input.required<number>();
  readonly pageSizes = input<readonly number[]>([25, 50, 100]);
  readonly dimmed = input<boolean>(false);
  readonly summaryNote = input<string | null>(null);

  readonly pageChange = output<number>();
  readonly pageSizeChange = output<number>();

  readonly safePageSize = computed(() => {
    const raw = this.pageSize();
    return Number.isFinite(raw) && raw >= 1 ? Math.trunc(raw) : 1;
  });

  readonly safeTotalCount = computed(() => {
    const raw = this.totalCount();
    return Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 0;
  });

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.safeTotalCount() / this.safePageSize())),
  );

  readonly normalizedPage = computed(() => {
    const raw = this.page();
    return Number.isFinite(raw) ? Math.max(1, Math.trunc(raw)) : 1;
  });

  readonly currentPage = computed(() => Math.min(this.normalizedPage(), this.totalPages()));

  readonly pageTokens = computed<PageToken[]>(() => {
    const total = this.totalPages();
    const current = this.currentPage();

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
    if (this.dimmed() || !Number.isFinite(next)) {
      return;
    }
    const clamped = Math.max(1, Math.min(Math.trunc(next), this.totalPages()));
    if (clamped !== this.normalizedPage()) {
      this.pageChange.emit(clamped);
    }
  }

  selectPageSize(size: number): void {
    if (this.dimmed()) {
      return;
    }
    if (size >= 1 && size !== this.safePageSize()) {
      this.pageSizeChange.emit(size);
    }
  }
}
