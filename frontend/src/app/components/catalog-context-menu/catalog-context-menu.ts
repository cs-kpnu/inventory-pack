import { afterNextRender, Component, ElementRef, input, output, viewChild } from '@angular/core';
import { LucideCheck, LucidePlus, LucidePrinter, LucideRotateCw, LucideX } from '@lucide/angular';

@Component({
  selector: 'app-catalog-context-menu',
  imports: [LucideCheck, LucidePlus, LucidePrinter, LucideRotateCw, LucideX],
  host: {
    class: 'block',
  },
  template: `
    <div
      #menuEl
      (click)="$event.stopPropagation()"
      (keydown)="onMenuKeydown($event)"
      aria-label="Дії з обраними позиціями"
      class="w-64 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto rounded-md p-1.5 bg-white border border-[#E5E5E5] text-[#171717] shadow-xl animate-fade-in outline-none"
      role="menu"
      tabindex="-1"
    >
      @if (selectedCodeCount() > 0) {
        <div
          class="px-3 pt-1.5 pb-1 text-xs font-semibold uppercase tracking-wider text-[#737373]"
          role="presentation"
        >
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
          <div class="my-1 border-t border-[#EFEFEF]" role="separator"></div>
        }
        <div
          class="px-3 pt-1.5 pb-1 text-xs font-semibold uppercase tracking-wider text-[#737373]"
          role="presentation"
        >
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

      @if (selectedAssetCount() === 0 && loadingAssets()) {
        @if (selectedCodeCount() > 0) {
          <div class="my-1 border-t border-[#EFEFEF]" role="separator"></div>
        }
        <div
          class="px-3 py-2 flex items-center gap-2 text-xs text-[#737373]"
          data-context-menu-loading-assets
          role="status"
        >
          <svg [size]="14" class="animate-spin shrink-0" lucideRotateCw></svg>
          <span>Завантаження QR-об’єктів…</span>
        </div>
      }

      @if (selectedCodeCount() === 0 && selectedAssetCount() === 0 && !loadingAssets()) {
        <div class="px-3 py-2 text-xs text-[#737373]" role="presentation">
          Оберіть рядки, коди або QR-об’єкти галочкою.
        </div>
      } @else {
        <div class="my-1 border-t border-[#EFEFEF]" role="separator"></div>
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
  readonly loadingAssets = input<boolean>(false);
  readonly printSaving = input<boolean>(false);
  readonly printSelectionReady = input<boolean>(true);

  readonly register = output<void>();
  readonly printLabels = output<void>();
  readonly markPrinted = output<boolean>();
  readonly clearSelection = output<void>();

  private readonly menuEl = viewChild<ElementRef<HTMLElement>>('menuEl');

  constructor() {
    afterNextRender(() => {
      const menu = this.menuEl()?.nativeElement;
      if (!menu || !menu.isConnected) {
        return;
      }
      const items = this.getEnabledMenuItems();
      (items[0] ?? menu).focus();
    });
  }

  onMenuKeydown(event: KeyboardEvent): void {
    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const items = this.getEnabledMenuItems();
    if (items.length === 0) {
      return;
    }
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Home') {
      items[0].focus();
      return;
    }
    if (event.key === 'End') {
      items[items.length - 1].focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      const nextIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % items.length;
      items[nextIndex].focus();
    } else {
      const prevIndex = activeIndex <= 0 ? items.length - 1 : activeIndex - 1;
      items[prevIndex].focus();
    }
  }

  private getEnabledMenuItems(): HTMLButtonElement[] {
    const menu = this.menuEl()?.nativeElement;
    if (!menu) {
      return [];
    }
    return Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).filter(
      (btn) => !btn.disabled,
    );
  }
}
