import {
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideCheck, LucideChevronDown, LucideRotateCw, LucideX } from '@lucide/angular';

export interface SearchableSelectOption {
  value: string;
  label: string;
  count?: number;
}

interface DropdownOption {
  value: string;
  label: string;
  count?: number;
  isAll: boolean;
}

let nextListboxId = 0;

@Component({
  selector: 'app-searchable-select',
  imports: [CommonModule, LucideChevronDown, LucideCheck, LucideX, LucideRotateCw],
  templateUrl: './searchable-select.html',
  host: {
    class: 'block relative',
    '(document:pointerdown)': 'onDocumentPointerDown($event)',
  },
})
export class SearchableSelect {
  readonly options = input<readonly SearchableSelectOption[]>([]);
  readonly value = input<string>('');
  readonly allLabel = input<string>('Усі');
  readonly searchPlaceholder = input<string>('Пошук…');
  readonly emptyText = input<string>('Нічого не знайдено');
  readonly disabled = input<boolean>(false);
  readonly loading = input<boolean>(false);
  readonly inputId = input<string>('');
  readonly ariaLabel = input<string>('');
  readonly monospace = input<boolean>(false);
  readonly mobileInline = input<boolean>(false);

  readonly valueChange = output<string>();

  readonly listboxId = `searchable-select-listbox-${++nextListboxId}`;
  readonly isOpen = signal(false);
  readonly searchText = signal('');
  readonly activeIndex = signal(0);

  private readonly hostRef = inject(ElementRef<HTMLElement>);
  private readonly inputEl = viewChild<ElementRef<HTMLInputElement>>('inputEl');
  private readonly listboxEl = viewChild<ElementRef<HTMLElement>>('listboxEl');

  readonly selectedOption = computed(() => {
    const current = this.value().trim();
    if (!current) {
      return null;
    }

    const lower = current.toLowerCase();
    return (
      this.options().find((opt) => opt.value.toLowerCase() === lower) ?? {
        value: current,
        label: current,
      }
    );
  });

  readonly displayValue = computed(() => {
    if (this.isOpen()) {
      return this.searchText();
    }
    return this.selectedOption()?.label ?? '';
  });

  readonly currentPlaceholder = computed(() => {
    if (this.loading()) {
      return 'Завантаження…';
    }
    if (this.isOpen()) {
      return this.selectedOption()?.label ?? this.searchPlaceholder();
    }
    return this.allLabel();
  });

  readonly filteredItems = computed<readonly DropdownOption[]>(() => {
    const query = this.searchText().trim().toLowerCase();
    const allOption: DropdownOption = {
      value: '',
      label: this.allLabel(),
      isAll: true,
    };

    const matched: DropdownOption[] = this.options()
      .filter(
        (opt) =>
          !query ||
          opt.label.toLowerCase().includes(query) ||
          opt.value.toLowerCase().includes(query),
      )
      .map((opt) => ({
        value: opt.value,
        label: opt.label,
        count: opt.count,
        isAll: false,
      }));

    if (!query || allOption.label.toLowerCase().includes(query)) {
      return [allOption, ...matched];
    }

    return matched;
  });

  readonly hasSelection = computed(() => this.value().trim().length > 0);

  onDocumentPointerDown(event: PointerEvent): void {
    if (!this.isOpen()) {
      return;
    }

    const target = event.target as Node | null;
    if (target && !this.hostRef.nativeElement.contains(target)) {
      this.close(true);
    }
  }

  open(): void {
    if (this.disabled()) {
      return;
    }

    if (!this.isOpen()) {
      this.searchText.set('');
      this.isOpen.set(true);
      this.syncActiveIndexToSelection();
    }
  }

  toggleDropdown(): void {
    if (this.disabled()) {
      return;
    }

    if (this.isOpen()) {
      this.close(false);
    } else {
      this.open();
      this.inputEl()?.nativeElement.focus();
    }
  }

  onInputChange(nextText: string): void {
    if (this.disabled()) {
      return;
    }

    if (!this.isOpen()) {
      this.isOpen.set(true);
    }

    this.searchText.set(nextText);
    this.activeIndex.set(0);
  }

  onKeyDown(event: KeyboardEvent): void {
    if (this.disabled()) {
      return;
    }

    const items = this.filteredItems();

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!this.isOpen()) {
          this.open();
          return;
        }
        if (items.length > 0) {
          this.activeIndex.set((this.activeIndex() + 1) % items.length);
          this.scrollActiveOptionIntoView();
        }
        break;

      case 'ArrowUp':
        event.preventDefault();
        if (!this.isOpen()) {
          this.open();
          return;
        }
        if (items.length > 0) {
          this.activeIndex.set((this.activeIndex() - 1 + items.length) % items.length);
          this.scrollActiveOptionIntoView();
        }
        break;

      case 'Enter':
        if (this.isOpen()) {
          event.preventDefault();
          const chosen = items[this.activeIndex()] ?? items[0];
          if (chosen) {
            this.selectOption(chosen.value);
          } else {
            this.close(false);
          }
        }
        break;

      case 'Escape':
        if (this.isOpen()) {
          event.preventDefault();
          event.stopPropagation();
          this.close(false);
        }
        break;

      case 'Tab':
        if (this.isOpen()) {
          this.close(true);
        }
        break;
    }
  }

  selectOption(nextValue: string): void {
    const normalizedCurrent = this.value().trim();
    const normalizedNext = nextValue.trim();

    this.isOpen.set(false);
    this.searchText.set('');

    if (normalizedCurrent.toLowerCase() !== normalizedNext.toLowerCase()) {
      this.valueChange.emit(normalizedNext);
    }
  }

  clearSelection(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();

    if (this.disabled()) {
      return;
    }

    this.searchText.set('');
    this.isOpen.set(false);

    if (this.value().trim().length > 0) {
      this.valueChange.emit('');
    }
  }

  isSelected(optionValue: string): boolean {
    return this.value().trim().toLowerCase() === optionValue.trim().toLowerCase();
  }

  private close(commitExactMatch: boolean): void {
    if (commitExactMatch) {
      const typed = this.searchText().trim();
      if (typed.length > 0) {
        const lower = typed.toLowerCase();
        const exact = this.options().find(
          (opt) => opt.value.toLowerCase() === lower || opt.label.toLowerCase() === lower,
        );
        if (exact && exact.value.toLowerCase() !== this.value().trim().toLowerCase()) {
          this.valueChange.emit(exact.value);
        }
      }
    }

    this.isOpen.set(false);
    this.searchText.set('');
  }

  private syncActiveIndexToSelection(): void {
    const current = this.value().trim().toLowerCase();
    const items = this.filteredItems();
    const idx = items.findIndex((item) => item.value.toLowerCase() === current);
    this.activeIndex.set(idx >= 0 ? idx : 0);
  }

  private scrollActiveOptionIntoView(): void {
    queueMicrotask(() => {
      const container = this.listboxEl()?.nativeElement;
      const option = container?.querySelector<HTMLElement>(
        `[data-option-index="${this.activeIndex()}"]`,
      );
      option?.scrollIntoView({ block: 'nearest' });
    });
  }
}
