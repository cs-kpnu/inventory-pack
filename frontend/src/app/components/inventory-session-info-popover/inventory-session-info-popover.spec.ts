import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { InventorySessionInfoPopover } from './inventory-session-info-popover';
import { makeSessionProgress } from '../../testing/inventory-workspace.fixtures';

describe('InventorySessionInfoPopover', () => {
  it('renders trigger progress in uniform green when complete and hides full title when untruncated', () => {
    const fixture = TestBed.createComponent(InventorySessionInfoPopover);
    fixture.componentRef.setInput(
      'session',
      makeSessionProgress({
        matchedScans: 4,
        registeredInScopeAssets: 4,
        scopeMvos: ['Іванчук М.І.', 'Коваль І.В.'],
        scopeSubaccounts: ['1014', '1113'],
      }),
    );
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const progress = el.querySelector('[data-trigger-progress]')!;
    expect(progress.textContent?.trim()).toBe('4/4');
    expect(progress.className).toContain('text-[#059669]');

    el.querySelector<HTMLButtonElement>('[data-session-info-trigger]')!.click();
    fixture.detectChanges();

    const popover = el.querySelector('[data-session-info-popover]')!;
    expect(popover).not.toBeNull();
    expect(popover.querySelector('[data-popover-full-title]')).toBeNull();
    expect(popover.textContent).toContain('100%');
    expect(popover.textContent).toContain('Іванчук М.І., Коваль І.В.');
    expect(popover.textContent).toContain('1014, 1113');
    expect(popover.querySelector('.italic')).toBeNull();
  });

  it('shows full title inside popover only when toolbar title is truncated and handles Escape focus return', () => {
    const fixture = TestBed.createComponent(InventorySessionInfoPopover);
    fixture.componentRef.setInput(
      'session',
      makeSessionProgress({
        status: 'Completed',
        completedAt: '2026-12-26T15:30:00Z',
        registeredInScopeAssets: 0,
        matchedScans: 0,
      }),
    );
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-trigger-progress]')).toBeNull();
    const titleSpan = el.querySelector<HTMLElement>('[data-session-title]')!;
    Object.defineProperty(titleSpan, 'scrollWidth', { value: 300, configurable: true });
    Object.defineProperty(titleSpan, 'clientWidth', { value: 180, configurable: true });

    const trigger = el.querySelector<HTMLButtonElement>('[data-session-info-trigger]')!;
    const focusSpy = vi.spyOn(trigger, 'focus');
    trigger.click();
    fixture.detectChanges();

    const popover = el.querySelector('[data-session-info-popover]')!;
    expect(popover.querySelector('[data-popover-full-title]')?.textContent).toContain(
      'Інвентаризація — Іванчук М.І.',
    );
    expect(popover.querySelector('[data-popover-no-tags]')).not.toBeNull();
    expect(popover.querySelector('[data-popover-completed-at]')).not.toBeNull();

    // Resizing viewport wide enough while open hides full title inside popover
    Object.defineProperty(titleSpan, 'scrollWidth', { value: 180, configurable: true });
    Object.defineProperty(titleSpan, 'clientWidth', { value: 180, configurable: true });
    window.dispatchEvent(new Event('resize'));
    fixture.detectChanges();
    expect(popover.querySelector('[data-popover-full-title]')).toBeNull();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(el.querySelector('[data-session-info-popover]')).toBeNull();
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });

  it('closes popover on outside click', () => {
    const fixture = TestBed.createComponent(InventorySessionInfoPopover);
    fixture.componentRef.setInput('session', makeSessionProgress());
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-session-info-trigger]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-session-info-popover]')).not.toBeNull();

    document.body.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-session-info-popover]')).toBeNull();
  });
});
