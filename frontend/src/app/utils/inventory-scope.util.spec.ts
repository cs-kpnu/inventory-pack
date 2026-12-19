import {
  formatCardScopeMvo,
  formatCardScopeSubaccounts,
  formatHudScopeSubtitle,
  formatScopeFullList,
  getScopeMvos,
  getScopeSubaccounts,
  normalizeScopeList,
} from './inventory-scope.util';

describe('inventory-scope.util', () => {
  it('normalizes and deduplicates single and multi-value scope lists', () => {
    expect(normalizeScopeList(null, null)).toEqual([]);
    expect(normalizeScopeList('  Іванчук М.І. ', null)).toEqual(['Іванчук М.І.']);
    expect(
      normalizeScopeList('Ігнорувати', [' Іванчук М.І. ', 'іванчук м.і.', '', 'Мельник Т.В.']),
    ).toEqual(['Іванчук М.І.', 'Мельник Т.В.']);
    expect(normalizeScopeList('1014', ['  ', ''])).toEqual(['1014']);

    expect(
      getScopeMvos({ scopeMvo: null, scopeMvos: ['Косінов С.В.', 'Шафранський А.М.'] }),
    ).toEqual(['Косінов С.В.', 'Шафранський А.М.']);
    expect(
      getScopeSubaccounts({ scopeSubaccount: null, scopeSubaccounts: ['1014', '1016'] }),
    ).toEqual(['1014', '1016']);
    expect(formatScopeFullList([], 'Усі МВО')).toBe('Усі МВО');
    expect(formatScopeFullList(['1014', '1016'], 'Усі субрахунки')).toBe('1014, 1016');
  });

  it('formats empty, single, and multi-MVO scope values for cards and HUD', () => {
    expect(formatCardScopeMvo({ scopeMvo: null })).toBe('Усі МВО');
    expect(formatCardScopeMvo({ scopeMvo: 'Іванчук М.І.' })).toBe('Іванчук М.І.');
    expect(
      formatCardScopeMvo({ scopeMvos: ['Іванчук М.І.', 'Коваленко О.П.', 'Мельник Т.В.'] }),
    ).toBe('Іванчук М.І. +2');

    expect(formatCardScopeSubaccounts({ scopeSubaccount: null })).toBeNull();
    expect(formatCardScopeSubaccounts({ scopeSubaccount: '1014' })).toBe('Рах. 1014');
    expect(formatCardScopeSubaccounts({ scopeSubaccounts: ['1014', '1113'] })).toBe(
      'Рах. 1014, 1113',
    );
    expect(formatCardScopeSubaccounts({ scopeSubaccounts: ['1014', '1113', '1016'] })).toBe(
      'Рах. 1014, 1113 +1',
    );

    expect(formatHudScopeSubtitle({ scopeMvo: null, scopeSubaccount: null })).toBe('Усі МВО');
    expect(formatHudScopeSubtitle({ scopeMvo: 'Іванчук М.І.', scopeSubaccount: '1014' })).toBe(
      'Іванчук М.І. · Рах. 1014',
    );
    expect(
      formatHudScopeSubtitle({
        scopeMvos: ['Іванчук М.І.', 'Коваленко О.П.', 'Мельник Т.В.'],
        scopeSubaccounts: ['1014', '1113'],
      }),
    ).toBe('3 МВО · 2 рах.');
  });
});
