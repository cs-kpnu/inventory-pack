import {
  Component,
  computed,
  ElementRef,
  HostListener,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { LucideX } from '@lucide/angular';

export interface D3MultiSelectOption {
  value: string;
  label: string;
  count?: number;
}

let nextMultiSelectId = 0;

@Component({
  selector: 'app-d3-multi-select',
  imports: [LucideX],
  host: {
    class: 'block',
    '(keydown.escape)': 'onEscape($event)',
    '(focusout)': 'onFocusOut($event)',
  },
  template: `
    <div class="space-y-1.5 relative">
      <div class="flex items-center justify-between gap-2">
        <label
          [attr.for]="inputId"
          [class]="
            optionalHint()
              ? 'text-xs font-semibold text-[#171717]'
              : 'text-xs font-semibold uppercase tracking-wider text-[#525252]'
          "
        >
          {{ label() }}
          @if (optionalHint(); as hint) {
            <span class="font-normal text-[#737373]"> {{ hint }}</span>
          }
        </label>

        @if (uniqueSelected().length > 0) {
          <button
            (click)="clearAll()"
            class="text-xs text-[#737373] hover:text-[#171717] underline cursor-pointer whitespace-nowrap"
            type="button"
          >
            Скинути
          </button>
        }
      </div>

      <div
        (click)="openAndFocus()"
        [class]="open() ? 'border-[#171717]' : 'border-[#D4D4D4]'"
        class="min-h-[38px] px-2 py-1.5 rounded-md bg-white border flex flex-wrap items-center gap-1.5 cursor-text transition-colors"
      >
        @for (item of uniqueSelected(); track item.key) {
          <span
            [class.font-mono]="mono()"
            class="inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded bg-[#F5F5F5] border border-[#E5E5E5] text-xs font-medium text-[#171717]"
            data-ms-chip
          >
            <span class="truncate">{{ item.value }}</span>
            <button
              (click)="removeValue(item.value, $event)"
              [attr.aria-label]="'Видалити ' + item.value"
              class="text-[#737373] hover:text-[#171717] cursor-pointer shrink-0 inline-flex items-center"
              type="button"
            >
              <svg [size]="12" lucideX></svg>
            </button>
          </span>
        }

        <input
          #searchInput
          [id]="inputId"
          [placeholder]="uniqueSelected().length > 0 ? 'Додати…' : placeholder()"
          [value]="query()"
          (focus)="onInputFocus()"
          (input)="onQueryInput($event)"
          (keydown.backspace)="onBackspace()"
          autocomplete="off"
          class="flex-1 min-w-[75px] text-sm outline-none bg-transparent text-[#171717] placeholder-[#737373]"
          type="text"
        />
      </div>

      @if (open()) {
        <div
          [attr.aria-label]="label()"
          [id]="panelId"
          (click)="$event.stopPropagation()"
          class="absolute left-0 right-0 top-full mt-1 z-40 rounded-md border border-[#E5E5E5] bg-white shadow-lg max-h-44 overflow-y-auto p-1 space-y-0.5"
          data-ms-panel
          role="group"
        >
          @if (loading()) {
            <div class="py-2 text-center text-xs text-[#737373]">Завантаження…</div>
          } @else if (filteredOptions().length === 0) {
            <div class="py-2 text-center text-xs text-[#737373]">{{ emptyText() }}</div>
          } @else {
            @for (opt of filteredOptions(); track opt.value) {
              @let checked = isSelected(opt.value);
              <label
                [class]="
                  checked
                    ? 'bg-[#FAFAFA] font-semibold text-[#171717]'
                    : 'text-[#262626] hover:bg-[#F5F5F5]'
                "
                class="flex items-center gap-2.5 px-2.5 py-1.5 rounded cursor-pointer text-sm transition-colors"
                data-ms-option
              >
                <input
                  (change)="toggleValue(opt.value)"
                  [checked]="checked"
                  class="h-4 w-4 accent-[#171717] cursor-pointer shrink-0"
                  type="checkbox"
                />
                <span [class]="mono() ? 'font-mono text-[13px] truncate' : 'truncate'">
                  {{ opt.label }}
                </span>
                @if (opt.count !== undefined) {
                  <span class="ml-auto font-mono text-xs text-[#737373] font-normal shrink-0">
                    {{ opt.count }}
                  </span>
                }
              </label>
            }
          }
        </div>
      }
    </div>
  `,
})
export class D3MultiSelect {
  readonly label = input.required<string>();
  readonly optionalHint = input<string>('');
  readonly placeholder = input<string>('Пошук…');
  readonly options = input.required<readonly D3MultiSelectOption[]>();
  readonly selected = input.required<readonly string[]>();
  readonly mono = input<boolean>(false);
  readonly loading = input<boolean>(false);
  readonly emptyText = input<string>('Нічого не знайдено');

  readonly selectedChange = output<string[]>();

  readonly inputId = `d3-ms-input-${++nextMultiSelectId}`;
  readonly panelId = `d3-ms-panel-${nextMultiSelectId}`;
  readonly open = signal(false);
  readonly query = signal('');

  private readonly elRef = inject(ElementRef<HTMLElement>);
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private suppressNextFocusOpen = false;

  readonly uniqueSelected = computed(() => {
    const seen = new Set<string>();
    const result: { key: string; value: string }[] = [];
    for (const raw of this.selected()) {
      const trimmed = raw.trim();
      if (!trimmed) {
        continue;
      }
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push({ key, value: trimmed });
      }
    }
    return result;
  });

  private readonly selectedKeys = computed(
    () => new Set(this.uniqueSelected().map((item) => item.key)),
  );

  readonly filteredOptions = computed(() => {
    const q = this.query().trim().toLowerCase();
    const list = this.options();
    if (!q) {
      return list;
    }
    return list.filter(
      (opt) => opt.label.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q),
    );
  });

  isSelected(value: string): boolean {
    return this.selectedKeys().has(value.trim().toLowerCase());
  }

  onInputFocus(): void {
    if (this.suppressNextFocusOpen) {
      this.suppressNextFocusOpen = false;
      return;
    }
    this.open.set(true);
  }

  openAndFocus(): void {
    this.open.set(true);
    this.searchInput()?.nativeElement.focus();
  }

  onQueryInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    if (!this.open()) {
      this.open.set(true);
    }
  }

  onBackspace(): void {
    const current = this.uniqueSelected();
    if (this.query().length > 0 || current.length === 0) {
      return;
    }
    this.selectedChange.emit(current.slice(0, -1).map((item) => item.value));
  }

  toggleValue(value: string): void {
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }
    const key = trimmed.toLowerCase();
    const current = this.uniqueSelected();
    if (this.isSelected(trimmed)) {
      this.selectedChange.emit(current.filter((item) => item.key !== key).map((item) => item.value));
    } else {
      this.selectedChange.emit([...current.map((item) => item.value), trimmed]);
    }
  }

  removeValue(value: string, event: MouseEvent): void {
    event.stopPropagation();
    const key = value.trim().toLowerCase();
    this.selectedChange.emit(
      this.uniqueSelected()
        .filter((item) => item.key !== key)
        .map((item) => item.value),
    );
  }

  clearAll(): void {
    this.query.set('');
    this.selectedChange.emit([]);
  }

  onFocusOut(event: FocusEvent): void {
    if (!this.open()) {
      return;
    }
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && !this.elRef.nativeElement.contains(nextTarget)) {
      this.open.set(false);
    }
  }

  onEscape(event: Event): void {
    if (!this.open()) {
      return;
    }
    event.stopPropagation();
    this.open.set(false);
    const inputEl = this.searchInput()?.nativeElement;
    if (inputEl && document.activeElement !== inputEl) {
      this.suppressNextFocusOpen = true;
      try {
        inputEl.focus();
      } finally {
        this.suppressNextFocusOpen = false;
      }
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.open()) {
      return;
    }
    const target = event.target as Node | null;
    if (target && !this.elRef.nativeElement.contains(target)) {
      this.open.set(false);
    }
  }
}
