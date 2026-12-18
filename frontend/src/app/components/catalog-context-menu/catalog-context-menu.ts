import { Component, input, output } from '@angular/core';
import { LucideCheck, LucidePlus, LucidePrinter, LucideX } from '@lucide/angular';

@Component({
  selector: 'app-catalog-context-menu',
  imports: [LucideCheck, LucidePlus, LucidePrinter, LucideX],
  host: {
    class: 'block',
  },
  template: `
    <div
      (click)="$event.stopPropagation()"
      class="w-64 rounded-md p-1.5 bg-white border border-[#E5E5E5] text-[#171717] shadow-xl animate-fade-in"
      role="menu"
    >
      @if (selectedCodeCount() > 0) {
        <div class="px-3 pt-1.5 pb-1 text-xs font-semibold uppercase tracking-wider text-[#737373]">
          Коди ({{ selectedCodeCount() }})
        </div>
        <button
          (click)="register.emit()"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded text-left text-sm text-[#171717] hover:bg-[#F5F5F5] cursor-pointer transition-colors"
          role="menuitem"
          type="button"
        >
          <svg [size]="16" class="shrink-0" lucidePlus></svg>
          <span>Зареєструвати активи</span>
        </button>
      }

      @if (selectedAssetCount() > 0) {
        @if (selectedCodeCount() > 0) {
          <div class="my-1 border-t border-[#EFEFEF]"></div>
        }
        <div class="px-3 pt-1.5 pb-1 text-xs font-semibold uppercase tracking-wider text-[#737373]">
          QR-об’єкти ({{ selectedAssetCount() }})
        </div>
        <button
          (click)="printLabels.emit()"
          [disabled]="printSaving()"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded text-left text-sm text-[#171717] hover:bg-[#F5F5F5] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          role="menuitem"
          type="button"
        >
          <svg [size]="16" class="shrink-0" lucidePrinter></svg>
          <span>Друк етикеток</span>
        </button>
        <button
          (click)="markPrinted.emit(true)"
          [disabled]="printSaving() || !printSelectionReady()"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded text-left text-sm text-[#525252] hover:bg-[#F5F5F5] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          role="menuitem"
          type="button"
        >
          <svg [size]="16" class="shrink-0" lucideCheck></svg>
          <span>Позначити надрукованими</span>
        </button>
        <button
          (click)="markPrinted.emit(false)"
          [disabled]="printSaving() || !printSelectionReady()"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded text-left text-sm text-[#525252] hover:bg-[#F5F5F5] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          role="menuitem"
          type="button"
        >
          <svg [size]="16" class="shrink-0" lucideX></svg>
          <span>Зняти позначку друку</span>
        </button>
      }

      @if (selectedCodeCount() === 0 && selectedAssetCount() === 0) {
        <div class="px-3 py-2 text-xs text-[#737373]">
          Оберіть рядки, коди або QR-об’єкти галочкою.
        </div>
      } @else {
        <div class="my-1 border-t border-[#EFEFEF]"></div>
        <button
          (click)="clearSelection.emit()"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded text-left text-sm text-[#737373] hover:bg-[#F5F5F5] cursor-pointer transition-colors"
          role="menuitem"
          type="button"
        >
          <svg [size]="16" class="shrink-0" lucideX></svg>
          <span>Скинути вибір</span>
        </button>
      }
    </div>
  `,
})
export class CatalogContextMenu {
  readonly selectedCodeCount = input.required<number>();
  readonly selectedAssetCount = input.required<number>();
  readonly printSaving = input<boolean>(false);
  readonly printSelectionReady = input<boolean>(true);

  readonly register = output<void>();
  readonly printLabels = output<void>();
  readonly markPrinted = output<boolean>();
  readonly clearSelection = output<void>();
}
