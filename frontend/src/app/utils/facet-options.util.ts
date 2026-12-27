import { MultiSelectOption } from '../components/multi-select/multi-select';

/**
 * Ensures options with 0 matching items are hidden unless currently selected,
 * keeping selected values visible with count 0 so users can inspect or clear them.
 */
export function mergeSelectedFacetOptions(
  options: readonly MultiSelectOption[],
  selected: readonly string[],
  sortMode: 'alpha' | 'numeric' = 'alpha',
): MultiSelectOption[] {
  const selectedKeys = new Set<string>();
  const uniqueSelected: { key: string; value: string }[] = [];

  for (const raw of selected) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (!selectedKeys.has(key)) {
      selectedKeys.add(key);
      uniqueSelected.push({ key, value: trimmed });
    }
  }

  const presentKeys = new Set<string>();
  const result: MultiSelectOption[] = [];

  for (const opt of options) {
    const trimmed = opt.value.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    const count = opt.count ?? 0;
    if (count <= 0 && !selectedKeys.has(key)) {
      continue;
    }
    if (!presentKeys.has(key)) {
      presentKeys.add(key);
      result.push(opt);
    }
  }

  let addedMissing = false;
  for (const item of uniqueSelected) {
    if (!presentKeys.has(item.key)) {
      presentKeys.add(item.key);
      result.push({ value: item.value, label: item.value, count: 0 });
      addedMissing = true;
    }
  }

  if (addedMissing) {
    result.sort((a, b) =>
      a.label.localeCompare(b.label, 'uk', {
        numeric: sortMode === 'numeric',
        sensitivity: 'base',
      }),
    );
  }

  return result;
}
