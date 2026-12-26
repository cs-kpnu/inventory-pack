using System.Globalization;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory;

internal sealed record LedgerEntryScopeInfo(
    Guid LedgerEntryId,
    Guid CodeGroupId,
    string? Mvo,
    string Subaccount,
    string Name,
    int SourceRowNumber
);

internal static class InventoryScopeEvaluator
{
    public const string FallbackItemName = "Без рядка обліку";

    public static readonly StringComparer UkrainianComparer =
        CultureInfo.GetCultureInfo("uk-UA").CompareInfo.GetStringComparer(CompareOptions.IgnoreCase);

    public static IQueryable<LedgerEntry> ApplyLedgerEntryScope(
        IQueryable<LedgerEntry> query,
        string? scopeMvo,
        string? scopeSubaccount)
    {
        return ApplyLedgerEntryScope(query, InventoryScope.FromSingle(scopeMvo, scopeSubaccount));
    }

    public static IQueryable<LedgerEntry> ApplyLedgerEntryScope(
        IQueryable<LedgerEntry> query,
        InventoryScope scope)
    {
        if (scope.HasMvos)
        {
            query = InventoryScope.WhereEqualsAnyIgnoreCase(
                query,
                e => e.Mvo,
                scope.Mvos,
                checkNotNull: true);
        }

        if (scope.HasSubaccounts)
        {
            query = InventoryScope.WhereEqualsAnyIgnoreCase(
                query,
                e => e.Subaccount,
                scope.Subaccounts);
        }

        return query;
    }

    public static Task<int> CountExpectedLedgerRowsAsync(
        AppDbContext db,
        InventoryScope scope,
        CancellationToken ct)
    {
        return ApplyLedgerEntryScope(db.LedgerEntries.AsNoTracking(), scope).CountAsync(ct);
    }

    public static Task<int> CountRegisteredInScopeAssetsAsync(
        AppDbContext db,
        string? scopeMvo,
        string? scopeSubaccount,
        CancellationToken ct)
    {
        return CountRegisteredInScopeAssetsAsync(
            db,
            InventoryScope.FromSingle(scopeMvo, scopeSubaccount),
            ct);
    }

    public static Task<int> CountRegisteredInScopeAssetsAsync(
        AppDbContext db,
        InventoryScope scope,
        CancellationToken ct)
    {
        return BuildRegisteredInScopeAssetsQuery(db, scope).CountAsync(ct);
    }

    internal static IQueryable<Asset> BuildRegisteredInScopeAssetsQuery(
        AppDbContext db,
        string? scopeMvo,
        string? scopeSubaccount)
    {
        return BuildRegisteredInScopeAssetsQuery(db, InventoryScope.FromSingle(scopeMvo, scopeSubaccount));
    }

    internal static IQueryable<Asset> BuildRegisteredInScopeAssetsQuery(
        AppDbContext db,
        InventoryScope scope)
    {
        if (scope.IsGlobal)
        {
            var inScopeCodeGroupIds = db.LedgerEntryCodes
                .AsNoTracking()
                .Select(lec => lec.CodeGroupId)
                .Distinct();

            return db.Assets
                .AsNoTracking()
                .Where(a => inScopeCodeGroupIds.Contains(a.CodeGroupId));
        }

        if (!scope.HasMvos && scope.HasSubaccounts)
        {
            var subaccountCodes = InventoryScope.WhereEqualsAnyIgnoreCase(
                db.LedgerEntryCodes.AsNoTracking(),
                lec => lec.LedgerEntry.Subaccount,
                scope.Subaccounts);

            return db.Assets
                .AsNoTracking()
                .Where(a => subaccountCodes.Any(lec =>
                    lec.CodeGroupId == a.CodeGroupId &&
                    ((string.IsNullOrWhiteSpace(a.RegisteredForMvo) && string.IsNullOrWhiteSpace(lec.LedgerEntry.Mvo)) ||
                     (a.RegisteredForMvo != null && lec.LedgerEntry.Mvo != null &&
                      SqliteCustomFunctions.EqualsIgnoreCase(lec.LedgerEntry.Mvo, a.RegisteredForMvo)))));
        }

        var matchingAssets = InventoryScope.WhereEqualsAnyIgnoreCase(
            db.Assets.AsNoTracking(),
            a => a.RegisteredForMvo,
            scope.Mvos,
            checkNotNull: true);

        var scopedCodes = scope.HasSubaccounts
            ? InventoryScope.WhereEqualsAnyIgnoreCase(
                db.LedgerEntryCodes.AsNoTracking(),
                lec => lec.LedgerEntry.Subaccount,
                scope.Subaccounts)
            : db.LedgerEntryCodes.AsNoTracking();

        return matchingAssets.Where(a => scopedCodes.Any(lec =>
            lec.CodeGroupId == a.CodeGroupId &&
            lec.LedgerEntry.Mvo != null &&
            SqliteCustomFunctions.EqualsIgnoreCase(lec.LedgerEntry.Mvo, a.RegisteredForMvo)));
    }

    public static bool IsLedgerEntryInScope(
        string? entryMvo,
        string entrySubaccount,
        string? scopeMvo,
        string? scopeSubaccount)
    {
        return IsLedgerEntryInScope(
            entryMvo,
            entrySubaccount,
            InventoryScope.FromSingle(scopeMvo, scopeSubaccount));
    }

    public static bool IsLedgerEntryInScope(
        string? entryMvo,
        string entrySubaccount,
        InventoryScope scope)
    {
        if (scope.HasMvos && !scope.ContainsMvo(entryMvo))
        {
            return false;
        }

        if (scope.HasSubaccounts && !scope.ContainsSubaccount(entrySubaccount))
        {
            return false;
        }

        return true;
    }

    public static ScanOutcome EvaluateScanOutcome(
        string? assetRegisteredForMvo,
        IReadOnlyList<LedgerEntryScopeInfo> linkedEntries,
        string? scopeMvo,
        string? scopeSubaccount)
    {
        return EvaluateScanOutcome(
            assetRegisteredForMvo,
            linkedEntries,
            InventoryScope.FromSingle(scopeMvo, scopeSubaccount));
    }

    public static ScanOutcome EvaluateScanOutcome(
        string? assetRegisteredForMvo,
        IReadOnlyList<LedgerEntryScopeInfo> linkedEntries,
        InventoryScope scope)
    {
        if (scope.HasMvos && !scope.ContainsMvo(assetRegisteredForMvo))
        {
            return ScanOutcome.OutOfScopeMvo;
        }

        if (scope.IsGlobal)
        {
            return ScanOutcome.Matched;
        }

        var hasInScopeEntry = linkedEntries.Any(e =>
            IsLedgerEntryInScope(e.Mvo, e.Subaccount, scope) &&
            MvoNormalizer.Equals(e.Mvo, assetRegisteredForMvo));

        if (hasInScopeEntry)
        {
            return ScanOutcome.Matched;
        }

        if (scope.HasMvos)
        {
            var existsOnAssetMvoLedger = linkedEntries.Any(e =>
                MvoNormalizer.Equals(e.Mvo, assetRegisteredForMvo));
            if (!existsOnAssetMvoLedger)
            {
                return ScanOutcome.OutOfScopeMvo;
            }
        }

        if (scope.HasSubaccounts)
        {
            return ScanOutcome.OutOfScopeSubaccount;
        }

        return ScanOutcome.Matched;
    }

    public static LedgerEntryScopeInfo? ResolvePreferredEntry(
        IReadOnlyList<LedgerEntryScopeInfo> linkedEntries,
        string? scopeMvo,
        string? scopeSubaccount,
        Guid? registeredFromLedgerEntryId,
        string? assetRegisteredForMvo)
    {
        return ResolvePreferredEntry(
            linkedEntries,
            InventoryScope.FromSingle(scopeMvo, scopeSubaccount),
            registeredFromLedgerEntryId,
            assetRegisteredForMvo);
    }

    public static LedgerEntryScopeInfo? ResolvePreferredEntry(
        IReadOnlyList<LedgerEntryScopeInfo> linkedEntries,
        InventoryScope scope,
        Guid? registeredFromLedgerEntryId,
        string? assetRegisteredForMvo)
    {
        if (linkedEntries.Count == 0)
        {
            return null;
        }

        var inScopeMatchingMvo = linkedEntries
            .Where(e =>
                IsLedgerEntryInScope(e.Mvo, e.Subaccount, scope) &&
                MvoNormalizer.Equals(e.Mvo, assetRegisteredForMvo))
            .OrderBy(e => e.SourceRowNumber)
            .ThenBy(e => e.LedgerEntryId)
            .ToList();

        if (inScopeMatchingMvo.Count > 0)
        {
            if (registeredFromLedgerEntryId is { } preferredInScopeId)
            {
                var preferred = inScopeMatchingMvo.FirstOrDefault(e => e.LedgerEntryId == preferredInScopeId);
                if (preferred is not null)
                {
                    return preferred;
                }
            }

            return inScopeMatchingMvo[0];
        }

        if (!scope.IsGlobal)
        {
            var assetMvoMatches = linkedEntries
                .Where(e => MvoNormalizer.Equals(e.Mvo, assetRegisteredForMvo))
                .OrderBy(e => e.SourceRowNumber)
                .ThenBy(e => e.LedgerEntryId)
                .ToList();

            if (assetMvoMatches.Count > 0)
            {
                if (registeredFromLedgerEntryId is { } preferredAssetMvoId)
                {
                    var preferred = assetMvoMatches.FirstOrDefault(e => e.LedgerEntryId == preferredAssetMvoId);
                    if (preferred is not null)
                    {
                        return preferred;
                    }
                }

                return assetMvoMatches[0];
            }
        }

        if (registeredFromLedgerEntryId is { } registeredId)
        {
            var registered = linkedEntries.FirstOrDefault(e => e.LedgerEntryId == registeredId);
            if (registered is not null)
            {
                return registered;
            }
        }

        if (scope.HasMvos)
        {
            var scopeMvoMatch = linkedEntries
                .Where(e => scope.ContainsMvo(e.Mvo))
                .OrderBy(e => e.SourceRowNumber)
                .ThenBy(e => e.LedgerEntryId)
                .FirstOrDefault();

            if (scopeMvoMatch is not null)
            {
                return scopeMvoMatch;
            }
        }

        return linkedEntries
            .OrderBy(e => e.SourceRowNumber)
            .ThenBy(e => e.LedgerEntryId)
            .First();
    }

    public static string ResolveDisplayName(
        IReadOnlyList<LedgerEntryScopeInfo> linkedEntries,
        string? scopeMvo,
        string? scopeSubaccount,
        Guid? registeredFromLedgerEntryId,
        string? assetRegisteredForMvo)
    {
        return ResolveDisplayName(
            linkedEntries,
            InventoryScope.FromSingle(scopeMvo, scopeSubaccount),
            registeredFromLedgerEntryId,
            assetRegisteredForMvo);
    }

    public static string ResolveDisplayName(
        IReadOnlyList<LedgerEntryScopeInfo> linkedEntries,
        InventoryScope scope,
        Guid? registeredFromLedgerEntryId,
        string? assetRegisteredForMvo)
    {
        return ResolvePreferredEntry(
            linkedEntries,
            scope,
            registeredFromLedgerEntryId,
            assetRegisteredForMvo)?.Name ?? FallbackItemName;
    }

    public static IReadOnlyList<InventoryFacetOptionDto> BuildFacetOptions(
        IEnumerable<string?> rawValues,
        StringComparer sortComparer)
    {
        return rawValues
            .Select(MvoNormalizer.Normalize)
            .OfType<string>()
            .GroupBy(value => value, StringComparer.OrdinalIgnoreCase)
            .Select(group => new InventoryFacetOptionDto(
                Value: group
                    .GroupBy(variant => variant, StringComparer.Ordinal)
                    .OrderByDescending(variant => variant.Count())
                    .ThenBy(variant => variant.Key, StringComparer.Ordinal)
                    .First().Key,
                Count: group.Count()))
            .OrderBy(option => option.Value, sortComparer)
            .ThenBy(option => option.Value, StringComparer.Ordinal)
            .ToList();
    }

    public static async Task<Dictionary<Guid, List<LedgerEntryScopeInfo>>> LoadLedgerEntriesByCodeGroupsAsync(
        AppDbContext db,
        IReadOnlyCollection<Guid> codeGroupIds,
        CancellationToken ct)
    {
        if (codeGroupIds.Count == 0)
        {
            return [];
        }

        var rows = await db.LedgerEntryCodes
            .AsNoTracking()
            .Where(lec => codeGroupIds.Contains(lec.CodeGroupId))
            .Select(lec => new LedgerEntryScopeInfo(
                lec.LedgerEntryId,
                lec.CodeGroupId,
                lec.LedgerEntry.Mvo,
                lec.LedgerEntry.Subaccount,
                lec.LedgerEntry.Name,
                lec.LedgerEntry.SourceRowNumber))
            .ToListAsync(ct);

        return rows
            .GroupBy(r => r.CodeGroupId)
            .ToDictionary(g => g.Key, g => g.ToList());
    }

    public static string FormatUserName(string? displayName, string? email)
    {
        if (!string.IsNullOrWhiteSpace(displayName))
        {
            return displayName.Trim();
        }

        if (!string.IsNullOrWhiteSpace(email))
        {
            return email.Trim();
        }

        return "Невідомий користувач";
    }

    public static DateTime SpecifyUtc(DateTime value)
    {
        return DateTime.SpecifyKind(value, DateTimeKind.Utc);
    }

    public static DateTime? SpecifyUtc(DateTime? value)
    {
        return value is { } dt ? DateTime.SpecifyKind(dt, DateTimeKind.Utc) : null;
    }
}
