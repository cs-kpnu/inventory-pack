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

export interface MultiSelectOption {
  value: string;
  label: string;
  count?: number;
}

let nextMultiSelectId = 0;

@Component({
  selector: 'app-multi-select',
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
          (mousedown)="$event.preventDefault()"
          [attr.for]="inputId"
          [class]="
            labelVariant() === 'form' || optionalHint()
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
            (mousedown)="$event.preventDefault()"
            [attr.aria-label]="'Скинути ' + label()"
            class="text-xs text-[#737373] hover:text-[#171717] underline cursor-pointer whitespace-nowrap"
            type="button"
          >
            Скинути
          </button>
        }
      </div>

      <div
        (click)="openAndFocus()"
        (mousedown)="onBoxMouseDown($event)"
        [class]="open() ? 'border-[#171717]' : 'border-[#D4D4D4]'"
        class="min-h-[38px] px-2 py-1.5 rounded-md bg-white border flex flex-wrap items-center gap-1.5 cursor-text transition-colors"
      >
        @for (item of uniqueSelected(); track item.key) {
          <span
            [class.font-mono]="mono()"
            class="inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded bg-[#F5F5F5] border border-[#E5E5E5] text-xs font-medium text-[#171717]"
            data-ms-chip
          >
            <span class="truncate">{{ item.label }}</span>
            <button
              (click)="removeValue(item.value, $event)"
              (mousedown)="$event.preventDefault()"
              [attr.aria-label]="'Видалити ' + item.label"
              class="text-[#737373] hover:text-[#171717] cursor-pointer shrink-0 inline-flex items-center"
              type="button"
            >
              <svg [size]="12" lucideX></svg>
            </button>
          </span>
        }

        <input
          #searchInput
          [attr.aria-controls]="open() ? panelId : null"
          [id]="inputId"
          [placeholder]="uniqueSelected().length > 0 ? 'Додати…' : placeholder()"
          [value]="query()"
          (focus)="onInputFocus()"
          (input)="onQueryInput($event)"
          (keydown)="onInputKeydown($event)"
          autocomplete="off"
          class="flex-1 min-w-[75px] text-base md:text-sm outline-none bg-transparent text-[#171717] placeholder-[#737373]"
          type="text"
        />
      </div>

      @if (open()) {
        <div
          [attr.aria-label]="label()"
          [id]="panelId"
          (keydown)="onPanelKeydown($event)"
          class="absolute left-0 right-0 top-full mt-1 z-40 rounded-md border border-[#E5E5E5] bg-white shadow-lg max-h-44 overflow-y-auto p-1 space-y-0.5 outline-none"
          data-ms-panel
          role="group"
          tabindex="-1"
        >
          @if (loading()) {
            <div class="py-2 text-center text-xs text-[#737373]">Завантаження…</div>
          } @else if (filteredOptions().length === 0) {
            <div class="py-2 text-center text-xs text-[#737373]">{{ emptyText() }}</div>
          } @else {
            @for (opt of filteredOptions(); track opt.value) {
              @let checked = isSelected(opt.value);
              <label
                (mousedown)="$event.preventDefault()"
                [class]="
                  checked
                    ? 'bg-[#FAFAFA] font-semibold text-[#171717]'
                    : 'text-[#262626] hover:bg-[#F5F5F5]'
                "
                class="flex items-center gap-2.5 px-2.5 py-1.5 rounded cursor-pointer text-sm transition-colors"
                data-ms-option
              >
                <input
                  (change)="toggleValue(opt.value, $event)"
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
export class MultiSelect {
  readonly label = input.required<string>();
  readonly labelVariant = input<'sidebar' | 'form'>('sidebar');
  readonly optionalHint = input<string>('');
  readonly placeholder = input<string>('Пошук…');
  readonly options = input.required<readonly MultiSelectOption[]>();
  readonly selected = input.required<readonly string[]>();
  readonly mono = input<boolean>(false);
  readonly loading = input<boolean>(false);
  readonly emptyText = input<string>('Нічого не знайдено');

  readonly selectedChange = output<string[]>();

  readonly inputId = `ms-input-${++nextMultiSelectId}`;
  readonly panelId = `ms-panel-${nextMultiSelectId}`;
  readonly open = signal(false);
  readonly query = signal('');

  private readonly elRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private suppressNextFocusOpen = false;

  private readonly labelByKey = computed(() => {
    const map = new Map<string, string>();
    for (const opt of this.options()) {
      const key = opt.value.trim().toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, opt.label);
      }
    }
    return map;
  });

  readonly uniqueSelected = computed(() => {
    const labels = this.labelByKey();
    const seen = new Set<string>();
    const result: { key: string; value: string; label: string }[] = [];
    for (const raw of this.selected()) {
      const trimmed = raw.trim();
      if (!trimmed) {
        continue;
      }
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push({ key, value: trimmed, label: labels.get(key) ?? trimmed });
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

  onBoxMouseDown(event: MouseEvent): void {
    if (event.target !== this.searchInput()?.nativeElement) {
      event.preventDefault();
    }
  }

  onQueryInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    if (!this.open()) {
      this.open.set(true);
    }
  }

  onInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      return;
    }
    if (event.key === 'Backspace') {
      this.onBackspace(event);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      if (!this.open()) {
        this.open.set(true);
        return;
      }
      this.focusOptionCheckbox(0);
      return;
    }
    if (event.key === 'ArrowUp' && this.open()) {
      event.preventDefault();
      event.stopPropagation();
      this.focusOptionCheckbox(-1);
    }
  }

  onPanelKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const checkboxes = this.getOptionCheckboxes();
    if (checkboxes.length === 0) {
      return;
    }
    const activeIndex = checkboxes.indexOf(document.activeElement as HTMLInputElement);
    if (event.key === 'ArrowDown') {
      const nextIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % checkboxes.length;
      checkboxes[nextIndex].focus();
    } else if (activeIndex <= 0) {
      this.focusInputWithoutReopen();
    } else {
      checkboxes[activeIndex - 1].focus();
    }
  }

  onBackspace(event?: Event): void {
    if (event instanceof KeyboardEvent && event.repeat) {
      return;
    }
    const current = this.uniqueSelected();
    if (this.query().length > 0 || current.length === 0) {
      return;
    }
    this.selectedChange.emit(current.slice(0, -1).map((item) => item.value));
  }

  toggleValue(value: string, event?: Event): void {
    const trimmed = value.trim();
    const wasSelected = trimmed ? this.isSelected(trimmed) : false;
    if (event?.target instanceof HTMLInputElement) {
      event.target.checked = wasSelected;
    }
    if (!trimmed) {
      return;
    }
    const key = trimmed.toLowerCase();
    const current = this.uniqueSelected();
    if (wasSelected) {
      this.selectedChange.emit(current.filter((item) => item.key !== key).map((item) => item.value));
    } else {
      this.selectedChange.emit([...current.map((item) => item.value), trimmed]);
    }
  }

  removeValue(value: string, event: MouseEvent): void {
    event.stopPropagation();
    const wasOpen = this.open();
    const key = value.trim().toLowerCase();
    this.selectedChange.emit(
      this.uniqueSelected()
        .filter((item) => item.key !== key)
        .map((item) => item.value),
    );
    if (wasOpen) {
      this.focusInputWithoutReopen();
    }
  }

  clearAll(): void {
    const wasOpen = this.open();
    this.query.set('');
    this.selectedChange.emit([]);
    if (wasOpen) {
      this.focusInputWithoutReopen();
    }
  }

  onFocusOut(event: FocusEvent): void {
    if (!this.open()) {
      return;
    }
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && !this.elRef.nativeElement.contains(nextTarget)) {
      this.closeDropdown();
    }
  }

  onEscape(event: Event): void {
    if (!this.open()) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    this.closeDropdown();
    this.focusInputWithoutReopen();
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.open()) {
      return;
    }
    const host = this.elRef.nativeElement;
    const target = event.target as Node | null;
    const clickedInside =
      (typeof event.composedPath === 'function' && event.composedPath().includes(host)) ||
      (target !== null && host.contains(target));
    if (!clickedInside) {
      this.closeDropdown();
    }
  }

  private closeDropdown(): void {
    this.open.set(false);
    this.query.set('');
  }

  private focusInputWithoutReopen(): void {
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

  private getOptionCheckboxes(): HTMLInputElement[] {
    return Array.from(
      this.elRef.nativeElement.querySelectorAll<HTMLInputElement>(
        '[data-ms-option] input[type="checkbox"]',
      ),
    );
  }

  private focusOptionCheckbox(index: number): void {
    const checkboxes = this.getOptionCheckboxes();
    if (checkboxes.length === 0) {
      return;
    }
    const target = index < 0 ? checkboxes[checkboxes.length - 1] : checkboxes[index];
    target?.focus();
  }
}
