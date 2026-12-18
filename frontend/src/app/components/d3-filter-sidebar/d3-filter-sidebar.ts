import { Component, input, output } from '@angular/core';
import { LucideX } from '@lucide/angular';

@Component({
  selector: 'app-d3-filter-sidebar',
  imports: [LucideX],
  host: {
    class: 'block h-full',
  },
  template: `
    <div class="flex flex-col h-full bg-[#FAFAFA] border-l border-[#E5E5E5]">
      <div class="px-4 py-3.5 border-b border-[#E5E5E5] flex items-center justify-between gap-2 bg-white shrink-0">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-sm font-semibold text-[#171717]">Фільтри</span>
          @if (activeCount() > 0) {
            <span class="font-mono text-[13px] text-[#059669] font-semibold">
              ({{ activeCount() }})
            </span>
          }
        </div>
        <div class="flex items-center gap-3 shrink-0">
          @if (activeCount() > 0) {
            <button
              (click)="resetAll.emit()"
              class="text-xs text-[#737373] hover:text-[#171717] underline cursor-pointer whitespace-nowrap"
              type="button"
            >
              Скинути все
            </button>
          }
          <button
            (click)="closePanel.emit()"
            aria-label="Закрити панель фільтрів"
            class="p-1 rounded hover:bg-[#F5F5F5] text-[#737373] hover:text-[#171717] cursor-pointer inline-flex items-center justify-center transition-colors"
            type="button"
          >
            <svg [size]="16" lucideX></svg>
          </button>
        </div>
      </div>

      <div class="p-4 space-y-5 flex-1 overflow-y-auto">
        <ng-content />
      </div>
    </div>
  `,
})
export class D3FilterSidebar {
  readonly activeCount = input<number>(0);
  readonly resetAll = output<void>();
  readonly closePanel = output<void>();
}
