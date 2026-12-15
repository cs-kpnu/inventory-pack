import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SearchableSelect, SearchableSelectOption } from './searchable-select';

@Component({
  imports: [SearchableSelect],
  template: `
    <app-searchable-select
      (valueChange)="onValueChange($event)"
      [options]="options()"
      [value]="value()"
      allLabel="Усі МВО"
      inputId="test-select"
    />
  `,
})
class TestHost {
  readonly options = signal<SearchableSelectOption[]>([
    { value: 'Абросімова З.Б.', label: 'Абросімова З.Б.', count: 54 },
    { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 18 },
    { value: 'Свідрук О.О.', label: 'Свідрук О.О.', count: 12 },
  ]);
  readonly value = signal('');
  readonly changes: string[] = [];

  onValueChange(next: string): void {
    this.changes.push(next);
    this.value.set(next);
  }
}

describe('SearchableSelect', () => {
  function setup() {
    TestBed.configureTestingModule({
      imports: [TestHost],
    });

    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector('input#test-select') as HTMLInputElement;

    return {
      fixture,
      host: fixture.componentInstance,
      el,
      input,
    };
  }

  it('opens on focus, filters options, selects via click, and reopens when clicking the already-focused input', () => {
    const { fixture, host, el, input } = setup();

    input.focus();
    input.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();

    expect(el.querySelector('[role="listbox"]')).not.toBeNull();
    expect(el.querySelectorAll('[role="option"]').length).toBe(4);

    input.value = 'Аброс';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const options = el.querySelectorAll<HTMLButtonElement>('[role="option"]');
    expect(options.length).toBe(1);
    expect(options[0].textContent).toContain('Абросімова З.Б.');

    options[0].click();
    fixture.detectChanges();

    expect(host.value()).toBe('Абросімова З.Б.');
    expect(host.changes).toEqual(['Абросімова З.Б.']);
    expect(el.querySelector('[role="listbox"]')).toBeNull();

    // Clicking the input again while it still has focus must reopen the listbox
    input.click();
    fixture.detectChanges();

    expect(el.querySelector('[role="listbox"]')).not.toBeNull();
  });

  it('supports keyboard navigation, Enter selection, and Escape stopping propagation while open', () => {
    const { fixture, host, el, input } = setup();

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[role="listbox"]')).not.toBeNull();

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();

    expect(host.value()).toBe('Абросімова З.Б.');
    expect(el.querySelector('[role="listbox"]')).toBeNull();

    // Open again and verify Escape stops propagation when closing the dropdown
    input.click();
    fixture.detectChanges();
    expect(el.querySelector('[role="listbox"]')).not.toBeNull();

    const docEscapeSpy = vi.fn();
    document.addEventListener('keydown', docEscapeSpy);
    try {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
      expect(el.querySelector('[role="listbox"]')).toBeNull();
      expect(docEscapeSpy).not.toHaveBeenCalled();

      // Second Escape while closed should bubble to document
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      expect(docEscapeSpy).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', docEscapeSpy);
    }
  });

  it('clears selection via the X button and commits exact matches on outside click', () => {
    const { fixture, host, el, input } = setup();

    input.dispatchEvent(new FocusEvent('focus'));
    input.value = 'іванчук м.і.';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Outside pointerdown should commit exact case-insensitive match
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    fixture.detectChanges();

    expect(host.value()).toBe('Іванчук М.І.');
    expect(el.querySelector('[role="listbox"]')).toBeNull();

    const clearBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Скинути вибір"]');
    expect(clearBtn).not.toBeNull();
    clearBtn!.click();
    fixture.detectChanges();

    expect(host.value()).toBe('');
  });
});
