export interface ScopeLike {
  scopeMvo?: string | null;
  scopeSubaccount?: string | null;
  scopeMvos?: readonly string[] | null;
  scopeSubaccounts?: readonly string[] | null;
}

export function normalizeScopeList(
  single?: string | null,
  multiple?: readonly string[] | null,
): string[] {
  if (multiple && multiple.length > 0) {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of multiple) {
      const trimmed = raw.trim();
      if (!trimmed) {
        continue;
      }
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(trimmed);
      }
    }
    if (result.length > 0) {
      return result;
    }
  }
  const trimmed = single?.trim() ?? '';
  return trimmed.length > 0 ? [trimmed] : [];
}

export function getScopeMvos(scope: ScopeLike): string[] {
  return normalizeScopeList(scope.scopeMvo, scope.scopeMvos);
}

export function getScopeSubaccounts(scope: ScopeLike): string[] {
  return normalizeScopeList(scope.scopeSubaccount, scope.scopeSubaccounts);
}

export function formatScopeFullList(values: readonly string[], emptyLabel: string): string {
  return values.length > 0 ? values.join(', ') : emptyLabel;
}

export function formatCardScopeMvo(scope: ScopeLike): string {
  const list = getScopeMvos(scope);
  if (list.length === 0) {
    return 'Усі МВО';
  }
  if (list.length === 1) {
    return list[0];
  }
  return `${list[0]} +${list.length - 1}`;
}

export function formatCardScopeSubaccounts(scope: ScopeLike): string | null {
  const list = getScopeSubaccounts(scope);
  if (list.length === 0) {
    return null;
  }
  if (list.length <= 2) {
    return `Рах. ${list.join(', ')}`;
  }
  return `Рах. ${list[0]}, ${list[1]} +${list.length - 2}`;
}

export function formatHudScopeSubtitle(scope: ScopeLike): string {
  const mvos = getScopeMvos(scope);
  const subs = getScopeSubaccounts(scope);

  const mvoText =
    mvos.length === 0 ? 'Усі МВО' : mvos.length === 1 ? mvos[0] : `${mvos.length} МВО`;
  const subText =
    subs.length === 0 ? null : subs.length === 1 ? `Рах. ${subs[0]}` : `${subs.length} рах.`;

  return subText ? `${mvoText} · ${subText}` : mvoText;
}
