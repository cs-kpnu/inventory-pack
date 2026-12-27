import { ComponentFixture, TestBed } from '@angular/core/testing';
import { InventoryMobileScanFeed } from './inventory-mobile-scan-feed';
import { InventoryScanItemDto } from '../../models/inventory.model';

describe('InventoryMobileScanFeed', () => {
  const matchedScan: InventoryScanItemDto = {
    scanId: 'scan-1',
    assetId: 'asset-1',
    payload: 'UA1:00000000000000000000000000000001',
    code: '1113001',
    name: 'Стілець офісний',
    registeredForMvo: 'Іванчук М.І.',
    outcome: 'Matched',
    scannedByName: 'Оператор',
    scannedAt: '2026-12-13T10:05:12Z',
  };

  const outOfScopeMvoScan: InventoryScanItemDto = {
    scanId: 'scan-2',
    assetId: 'asset-2',
    payload: 'UA1:ABCDEF0123456789ABCDEF0123456789',
    code: '1014999',
    name: 'Проєктор Epson',
    registeredForMvo: 'Свідрук О.О.',
    outcome: 'OutOfScopeMvo',
    scannedByName: 'Оператор',
    scannedAt: '2026-12-13T10:07:00Z',
  };

  const outOfScopeSubaccountScan: InventoryScanItemDto = {
    scanId: 'scan-3',
    assetId: 'asset-3',
    payload: 'UA1:99999999888877776666555544443333',
    code: '1016007',
    name: 'Комутатор Cisco',
    registeredForMvo: null,
    outcome: 'OutOfScopeSubaccount',
    scannedByName: 'Оператор',
    scannedAt: '2026-12-13T10:08:00Z',
  };

  const allScans: readonly InventoryScanItemDto[] = [
    matchedScan,
    outOfScopeMvoScan,
    outOfScopeSubaccountScan,
  ];

  function createComponent(
    scans: readonly InventoryScanItemDto[] = allScans,
    resetKey: string | null = 'session-1',
  ): {
    fixture: ComponentFixture<InventoryMobileScanFeed>;
    component: InventoryMobileScanFeed;
    el: HTMLElement;
  } {
    TestBed.configureTestingModule({
      imports: [InventoryMobileScanFeed],
    });

    const fixture = TestBed.createComponent(InventoryMobileScanFeed);
    fixture.componentRef.setInput('scans', scans);
    fixture.componentRef.setInput('resetKey', resetKey);
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      el: fixture.nativeElement as HTMLElement,
    };
  }

  function typeSearch(fixture: ComponentFixture<InventoryMobileScanFeed>, value: string): void {
    const input = fixture.nativeElement.querySelector(
      '[data-mobile-scan-search]',
    ) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function clickPill(
    fixture: ComponentFixture<InventoryMobileScanFeed>,
    value: 'all' | 'matched' | 'outofscope',
  ): void {
    const btn = fixture.nativeElement.querySelector(
      `[data-mobile-scan-filter="${value}"]`,
    ) as HTMLButtonElement;
    btn.click();
    fixture.detectChanges();
  }

  function getListText(el: HTMLElement): string {
    return el.querySelector('[data-mobile-scan-list]')?.textContent ?? '';
  }

  function getPillText(el: HTMLElement, value: 'all' | 'matched' | 'outofscope'): string {
    return (
      el.querySelector(`[data-mobile-scan-filter="${value}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ??
      ''
    );
  }

  it('renders all scans with accurate counts and hides filter bar when scans is empty', () => {
    const empty = createComponent([]);
    expect(empty.el.querySelector('[data-mobile-scan-search]')).toBeNull();
    expect(empty.el.querySelector('[data-mobile-scan-filter="all"]')).toBeNull();
    expect(empty.el.textContent).toContain('Сканів ще немає');

    TestBed.resetTestingModule();

    const populated = createComponent(allScans);
    expect(populated.el.querySelector('[data-mobile-scan-search]')).not.toBeNull();
    expect(populated.el.querySelector('[data-mobile-scan-filtered-count]')).toBeNull();
    expect(getPillText(populated.el, 'all')).toBe('Усі 3');
    expect(getPillText(populated.el, 'matched')).toBe('Знайдено 1');
    expect(getPillText(populated.el, 'outofscope')).toBe('Поза межами 2');
    expect(getListText(populated.el)).toContain('Стілець офісний');
    expect(getListText(populated.el)).toContain('Проєктор Epson');
    expect(getListText(populated.el)).toContain('Комутатор Cisco');
  });

  it('filters client-side case-insensitively by name, code, payload, and registeredForMvo', () => {
    const { fixture, el } = createComponent(allScans);

    // By name (mixed case + surrounding whitespace)
    typeSearch(fixture, '  пРоЄкТоР  ');
    expect(getListText(el)).toContain('Проєктор Epson');
    expect(getListText(el)).not.toContain('Стілець офісний');
    expect(getListText(el)).not.toContain('Комутатор Cisco');

    // By code
    typeSearch(fixture, '1016007');
    expect(getListText(el)).toContain('Комутатор Cisco');
    expect(getListText(el)).not.toContain('Проєктор Epson');

    // By payload (lowercase)
    typeSearch(fixture, 'abcdef012345');
    expect(getListText(el)).toContain('Проєктор Epson');
    expect(getListText(el)).not.toContain('Комутатор Cisco');

    // By registeredForMvo (scan with null registeredForMvo does not match or throw)
    typeSearch(fixture, 'іванчук');
    expect(getListText(el)).toContain('Стілець офісний');
    expect(getListText(el)).not.toContain('Комутатор Cisco');
    expect(getListText(el)).not.toContain('Проєктор Epson');
  });

  it('filters by outcome pills, updates aria-pressed, and updates counts dynamically with active search', () => {
    const { fixture, el } = createComponent(allScans);

    const allBtn = el.querySelector('[data-mobile-scan-filter="all"]') as HTMLButtonElement;
    const matchedBtn = el.querySelector('[data-mobile-scan-filter="matched"]') as HTMLButtonElement;
    const outBtn = el.querySelector('[data-mobile-scan-filter="outofscope"]') as HTMLButtonElement;

    expect(allBtn.getAttribute('aria-pressed')).toBe('true');
    expect(matchedBtn.getAttribute('aria-pressed')).toBe('false');
    expect(outBtn.getAttribute('aria-pressed')).toBe('false');

    // Out of scope covers both OutOfScopeMvo and OutOfScopeSubaccount
    clickPill(fixture, 'outofscope');
    expect(outBtn.getAttribute('aria-pressed')).toBe('true');
    expect(allBtn.getAttribute('aria-pressed')).toBe('false');
    expect(getListText(el)).not.toContain('Стілець офісний');
    expect(getListText(el)).toContain('Проєктор Epson');
    expect(getListText(el)).toContain('Комутатор Cisco');

    // Matched
    clickPill(fixture, 'matched');
    expect(matchedBtn.getAttribute('aria-pressed')).toBe('true');
    expect(getListText(el)).toContain('Стілець офісний');
    expect(getListText(el)).not.toContain('Проєктор Epson');

    // Active search updates pill counts dynamically
    clickPill(fixture, 'all');
    typeSearch(fixture, 'epson');
    expect(getPillText(el, 'all')).toBe('Усі 1');
    expect(getPillText(el, 'matched')).toBe('Знайдено 0');
    expect(getPillText(el, 'outofscope')).toBe('Поза межами 1');
  });

  it('shows filtered count summary and clears search with the X button', () => {
    const { fixture, el } = createComponent(allScans);

    expect(el.querySelector('[data-mobile-scan-search-clear]')).toBeNull();

    typeSearch(fixture, 'cisco');
    expect(el.querySelector('[data-mobile-scan-filtered-count]')?.textContent).toContain(
      'Показано 1 із 3',
    );

    const clearBtn = el.querySelector('[data-mobile-scan-search-clear]') as HTMLButtonElement;
    expect(clearBtn).not.toBeNull();
    clearBtn.click();
    fixture.detectChanges();

    expect((el.querySelector('[data-mobile-scan-search]') as HTMLInputElement).value).toBe('');
    expect(el.querySelector('[data-mobile-scan-search-clear]')).toBeNull();
    expect(el.querySelector('[data-mobile-scan-filtered-count]')).toBeNull();
    expect(getListText(el)).toContain('Стілець офісний');
    expect(getListText(el)).toContain('Комутатор Cisco');
  });

  it('shows filtered empty state and resets filters via both CTA and inline buttons', () => {
    const { fixture, el, component } = createComponent(allScans);

    typeSearch(fixture, 'cisco');
    clickPill(fixture, 'matched');

    const emptyFiltered = el.querySelector('[data-mobile-scan-empty-filtered]') as HTMLElement;
    expect(emptyFiltered).not.toBeNull();
    expect(emptyFiltered.textContent).toContain('За обраними фільтрами сканів не знайдено');
    expect(el.querySelector('[data-mobile-scan-filtered-count]')?.textContent).toContain(
      'Показано 0 із 3',
    );

    // Reset via empty-state CTA button
    (el.querySelector('[data-mobile-scan-reset-filters]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.searchQuery()).toBe('');
    expect(component.outcomeFilter()).toBe('all');
    expect(el.querySelector('[data-mobile-scan-empty-filtered]')).toBeNull();
    expect(getListText(el)).toContain('Стілець офісний');

    // Reset via inline summary button
    typeSearch(fixture, 'epson');
    clickPill(fixture, 'outofscope');
    (el.querySelector('[data-mobile-scan-reset-inline]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.searchQuery()).toBe('');
    expect(component.outcomeFilter()).toBe('all');
    expect(getListText(el)).toContain('Комутатор Cisco');
  });

  it('preserves active filters on polling updates and resets them when resetKey changes', () => {
    const { fixture, component, el } = createComponent(allScans, 'session-1');

    typeSearch(fixture, 'проєктор');
    clickPill(fixture, 'outofscope');

    // Simulated 3s polling update with same resetKey
    const newScan: InventoryScanItemDto = {
      scanId: 'scan-4',
      assetId: 'asset-4',
      payload: 'UA1:12345678123456781234567812345678',
      code: '1014888',
      name: 'Проєктор BenQ',
      registeredForMvo: 'Петренко П.П.',
      outcome: 'OutOfScopeMvo',
      scannedByName: 'Оператор',
      scannedAt: '2026-12-13T10:09:00Z',
    };
    fixture.componentRef.setInput('scans', [newScan, ...allScans]);
    fixture.detectChanges();

    expect(component.searchQuery()).toBe('проєктор');
    expect(component.outcomeFilter()).toBe('outofscope');
    expect(getListText(el)).toContain('Проєктор Epson');
    expect(getListText(el)).toContain('Проєктор BenQ');
    expect(getListText(el)).not.toContain('Стілець офісний');

    // Switching to another session resets filters
    fixture.componentRef.setInput('resetKey', 'session-2');
    fixture.detectChanges();

    expect(component.searchQuery()).toBe('');
    expect(component.outcomeFilter()).toBe('all');
    expect(getListText(el)).toContain('Стілець офісний');
    expect(getListText(el)).toContain('Комутатор Cisco');
  });
});
