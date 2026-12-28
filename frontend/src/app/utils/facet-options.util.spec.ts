import { mergeSelectedFacetOptions } from './facet-options.util';

describe('mergeSelectedFacetOptions', () => {
  it('hides unselected zero-count options and keeps selected options visible with count 0', () => {
    const result = mergeSelectedFacetOptions(
      [
        { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 4 },
        { value: 'Порожній М.В.', label: 'Порожній М.В.', count: 0 },
      ],
      ['Косінов С.В.', 'іванчук м.і.'],
      'alpha',
    );

    expect(result).toEqual([
      { value: 'Іванчук М.І.', label: 'Іванчук М.І.', count: 4 },
      { value: 'Косінов С.В.', label: 'Косінов С.В.', count: 0 },
    ]);
  });

  it('preserves incoming order when all selected values are already present and sorts numerically when merging missing subaccounts', () => {
    const preserved = mergeSelectedFacetOptions(
      [
        { value: '1113', label: '1113', count: 2 },
        { value: '1014', label: '1014', count: 5 },
      ],
      ['1014'],
      'numeric',
    );
    expect(preserved.map((o) => o.value)).toEqual(['1113', '1014']);

    const merged = mergeSelectedFacetOptions(
      [{ value: '1113', label: '1113', count: 2 }],
      ['1014'],
      'numeric',
    );
    expect(merged).toEqual([
      { value: '1014', label: '1014', count: 0 },
      { value: '1113', label: '1113', count: 2 },
    ]);
  });
});
