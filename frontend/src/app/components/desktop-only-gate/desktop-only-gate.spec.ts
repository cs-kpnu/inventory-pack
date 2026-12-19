import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DesktopOnlyGate } from './desktop-only-gate';

@Component({
  imports: [DesktopOnlyGate],
  template: `
    <app-desktop-only-gate
      bannerText="Режим перегляду · Повна робота на ПК"
      bypassLabel="Все одно відкрити каталог"
      description="Таблиця оптимізована для комп’ютера."
      heading="Каталог краще відкрити на комп’ютері"
    >
      <div data-projected-content>Таблиця каталогу</div>
    </app-desktop-only-gate>
  `,
})
class TestHost {}

describe('DesktopOnlyGate', () => {
  it('renders mobile gate card, allows bypassing to content, and returns to gate via Back', () => {
    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [provideRouter([])],
    });

    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const gateHost = el.querySelector('app-desktop-only-gate') as HTMLElement | null;
    expect(gateHost).not.toBeNull();
    expect(gateHost?.hasAttribute('title')).toBe(false);
    expect(el.querySelector('[data-desktop-only-gate]')).not.toBeNull();
    expect(el.querySelector('[data-desktop-only-bypass-banner]')).toBeNull();
    expect(el.textContent).toContain('Каталог краще відкрити на комп’ютері');
    expect(el.textContent).toContain('Перейти до інвентаризації');
    expect(el.querySelector('[data-projected-content]')?.textContent).toContain('Таблиця каталогу');
    const contentWrapper = el.querySelector('.desktop-only-gate-content') as HTMLElement | null;
    expect(contentWrapper).not.toBeNull();
    expect(contentWrapper?.className).toContain('print:block');

    const bypassBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Все одно відкрити каталог'),
    );
    expect(bypassBtn).toBeDefined();
    bypassBtn!.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-desktop-only-gate]')).toBeNull();
    expect(el.querySelector('[data-desktop-only-bypass-banner]')).not.toBeNull();
    expect(el.textContent).toContain('Режим перегляду · Повна робота на ПК');

    const backBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Назад'),
    );
    expect(backBtn).toBeDefined();
    backBtn!.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-desktop-only-gate]')).not.toBeNull();
    expect(el.querySelector('[data-desktop-only-bypass-banner]')).toBeNull();
  });
});
