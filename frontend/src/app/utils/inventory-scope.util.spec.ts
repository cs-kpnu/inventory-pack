import {
  formatCardScopeMvo,
  formatCardScopeSubaccounts,
  formatHudScopeSubtitle,
} from './inventory-scope.util';

describe('inventory-scope.util', () => {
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
