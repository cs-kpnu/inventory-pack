import { convertToParamMap } from '@angular/router';
import {
  areWorkspaceStatesEqual,
  createDefaultWorkspaceState,
  parseWorkspaceQueryParams,
  serializeWorkspaceQueryParams,
} from './inventory-workspace-url.util';

describe('inventory-workspace-url.util', () => {
  it('parses defaults cleanly and omits defaults on serialization', () => {
    const parsed = parseWorkspaceQueryParams(convertToParamMap({}));
    expect(parsed.dirty).toBe(false);
    expect(parsed.state).toEqual(createDefaultWorkspaceState('reconciliation'));
    expect(serializeWorkspaceQueryParams(parsed.state)).toEqual({});
  });

  it('normalizes dirty query params and strips cross-tab params', () => {
    const parsed = parseWorkspaceQueryParams(
      convertToParamMap({
        tab: 'RECONCILIATION',
        search: '  dell  ',
        status: 'MISSING',
        outcome: 'matched',
        scanner: ['Коваль'],
        mvo: ['Іванчук', 'іванчук', ' '],
        sortBy: 'PROGRESS',
        sortDir: 'DESC',
        page: '0',
        pageSize: '999',
      }),
    );

    expect(parsed.dirty).toBe(true);
    expect(parsed.state).toEqual({
      tab: 'reconciliation',
      search: 'dell',
      status: 'missing',
      outcome: 'all',
      mvo: ['Іванчук'],
      subaccount: [],
      scanner: [],
      sortBy: 'progress',
      sortDir: 'desc',
      page: 1,
      pageSize: 25,
    });
    expect(serializeWorkspaceQueryParams(parsed.state)).toEqual({
      search: 'dell',
      status: 'missing',
      mvo: ['Іванчук'],
      sortBy: 'progress',
      sortDir: 'desc',
    });
  });

  it('round-trips feed tab state cleanly with scanner/outcome/pagination/sortDir', () => {
    const feedParams = {
      tab: 'feed',
      outcome: 'outofscope',
      scanner: ['Коваль І.В.'],
      mvo: ['Петров П.П.'],
      subaccount: ['1016'],
      sortDir: 'asc',
      page: '2',
      pageSize: '50',
    };
    const parsed = parseWorkspaceQueryParams(convertToParamMap(feedParams));
    expect(parsed.dirty).toBe(false);
    expect(parsed.state.sortBy).toBe('scannedAt');
    expect(parsed.state.sortDir).toBe('asc');
    expect(serializeWorkspaceQueryParams(parsed.state)).toEqual(feedParams);
    expect(areWorkspaceStatesEqual(parsed.state, { ...parsed.state })).toBe(true);
  });

  it('flags explicit defaults and negative or non-numeric page values as dirty', () => {
    const explicitDefaults = parseWorkspaceQueryParams(
      convertToParamMap({
        tab: 'reconciliation',
        status: 'all',
        sortBy: 'status',
        sortDir: 'asc',
        page: '1',
        pageSize: '25',
      }),
    );
    expect(explicitDefaults.dirty).toBe(true);
    expect(serializeWorkspaceQueryParams(explicitDefaults.state)).toEqual({});

    for (const badPage of ['-3', 'abc', '1.5']) {
      const parsed = parseWorkspaceQueryParams(convertToParamMap({ page: badPage }));
      expect(parsed.dirty).toBe(true);
      expect(parsed.state.page).toBe(1);
    }
  });
});
