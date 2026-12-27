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

    public static async Task<Dictionary<string, int>> CountExpectedLedgerRowsByScopeAsync(
        AppDbContext db,
        IReadOnlyList<InventoryScope> scopes,
        CancellationToken ct)
    {
        Dictionary<string, InventoryScope> distinctScopes = new(StringComparer.Ordinal);
        foreach (var scope in scopes)
        {
            distinctScopes.TryAdd(scope.GetCacheKey(), scope);
        }

        if (distinctScopes.Count == 0)
        {
            return new Dictionary<string, int>(StringComparer.Ordinal);
        }

        if (distinctScopes.Count == 1)
        {
            var single = distinctScopes.First();
            var count = await CountExpectedLedgerRowsAsync(db, single.Value, ct);
            return new Dictionary<string, int>(1, StringComparer.Ordinal)
            {
                [single.Key] = count
            };
        }

        var groupedRows = await BuildGroupedExpectedLedgerRowCountsQuery(db).ToListAsync(ct);
        var result = new Dictionary<string, int>(distinctScopes.Count, StringComparer.Ordinal);

        foreach (var (scopeKey, scope) in distinctScopes)
        {
            var total = 0;
            foreach (var group in groupedRows)
            {
                if (IsLedgerEntryInScope(group.Mvo, group.Subaccount, scope))
                {
                    total += group.Count;
                }
            }

            result[scopeKey] = total;
        }

        return result;
    }

    internal static IQueryable<GroupedExpectedLedgerRowCountProjection> BuildGroupedExpectedLedgerRowCountsQuery(
        AppDbContext db)
    {
        return db.LedgerEntries
            .AsNoTracking()
            .GroupBy(e => new { e.Mvo, e.Subaccount })
            .Select(g => new GroupedExpectedLedgerRowCountProjection(
                g.Key.Mvo,
                g.Key.Subaccount,
                g.Count()));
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

    public static async Task<Dictionary<string, int>> CountRegisteredInScopeAssetsByScopeAsync(
        AppDbContext db,
        IReadOnlyList<InventoryScope> scopes,
        CancellationToken ct)
    {
        Dictionary<string, InventoryScope> distinctScopes = new(StringComparer.Ordinal);
        foreach (var scope in scopes)
        {
            distinctScopes.TryAdd(scope.GetCacheKey(), scope);
        }

        if (distinctScopes.Count == 0)
        {
            return new Dictionary<string, int>(StringComparer.Ordinal);
        }

        if (distinctScopes.Count == 1)
        {
            var single = distinctScopes.First();
            var count = await CountRegisteredInScopeAssetsAsync(db, single.Value, ct);
            return new Dictionary<string, int>(1, StringComparer.Ordinal)
            {
                [single.Key] = count
            };
        }

        return await CountRegisteredInScopeAssetsBatchedAsync(db, distinctScopes, ct);
    }

    internal static async Task<Dictionary<string, int>> CountRegisteredInScopeAssetsBatchedAsync(
        AppDbContext db,
        IReadOnlyDictionary<string, InventoryScope> distinctScopes,
        CancellationToken ct)
    {
        var result = new Dictionary<string, int>(distinctScopes.Count, StringComparer.Ordinal);
        if (distinctScopes.Count == 0)
        {
            return result;
        }

        var rawAssetGroups = await BuildGroupedAssetCountsQuery(db).ToListAsync(ct);
        if (rawAssetGroups.Count == 0)
        {
            foreach (var key in distinctScopes.Keys)
            {
                result[key] = 0;
            }

            return result;
        }

        var rawLedgerLinks = await BuildDistinctLedgerScopeLinksQuery(db).ToListAsync(ct);
        if (rawLedgerLinks.Count == 0)
        {
            foreach (var key in distinctScopes.Keys)
            {
                result[key] = 0;
            }

            return result;
        }

        var mergedAssetBuckets = new Dictionary<AssetMvoKey, int>(AssetMvoKeyComparer.Instance);
        foreach (var group in rawAssetGroups)
        {
            var key = new AssetMvoKey(group.CodeGroupId, MvoNormalizer.Normalize(group.RegisteredForMvo));
            mergedAssetBuckets[key] = mergedAssetBuckets.GetValueOrDefault(key) + group.Count;
        }

        var linkedCodeGroups = new HashSet<Guid>();
        var subaccountsByAssetKey = new Dictionary<AssetMvoKey, HashSet<string>>(AssetMvoKeyComparer.Instance);
        foreach (var link in rawLedgerLinks)
        {
            linkedCodeGroups.Add(link.CodeGroupId);

            var key = new AssetMvoKey(link.CodeGroupId, MvoNormalizer.Normalize(link.Mvo));
            if (!subaccountsByAssetKey.TryGetValue(key, out var subaccounts))
            {
                subaccounts = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                subaccountsByAssetKey[key] = subaccounts;
            }

            var normalizedSubaccount = string.IsNullOrWhiteSpace(link.Subaccount)
                ? null
                : link.Subaccount.Trim();
            if (normalizedSubaccount is not null)
            {
                subaccounts.Add(normalizedSubaccount);
            }
        }

        var globalCount = 0;
        var totalByMvo = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var bucketsByMvo = new Dictionary<string, List<LinkedAssetBucket>>(StringComparer.OrdinalIgnoreCase);
        var totalBySubaccount = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var singleSubaccountTotal = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        List<LinkedAssetBucket> multiSubaccountBuckets = [];

        foreach (var (assetKey, count) in mergedAssetBuckets)
        {
            if (linkedCodeGroups.Contains(assetKey.CodeGroupId))
            {
                globalCount += count;
            }

            if (!subaccountsByAssetKey.TryGetValue(assetKey, out var subaccounts))
            {
                continue;
            }

            var bucket = new LinkedAssetBucket(count, subaccounts);

            if (assetKey.NormalizedMvo is not null)
            {
                totalByMvo[assetKey.NormalizedMvo] = totalByMvo.GetValueOrDefault(assetKey.NormalizedMvo) + count;

                if (subaccounts.Count > 0)
                {
                    if (!bucketsByMvo.TryGetValue(assetKey.NormalizedMvo, out var mvoBuckets))
                    {
                        mvoBuckets = [];
                        bucketsByMvo[assetKey.NormalizedMvo] = mvoBuckets;
                    }

                    mvoBuckets.Add(bucket);
                }
            }

            if (subaccounts.Count == 1)
            {
                foreach (var onlySubaccount in subaccounts)
                {
                    totalBySubaccount[onlySubaccount] = totalBySubaccount.GetValueOrDefault(onlySubaccount) + count;
                    singleSubaccountTotal[onlySubaccount] = singleSubaccountTotal.GetValueOrDefault(onlySubaccount) + count;
                }
            }
            else if (subaccounts.Count > 1)
            {
                multiSubaccountBuckets.Add(bucket);
                foreach (var subaccount in subaccounts)
                {
                    totalBySubaccount[subaccount] = totalBySubaccount.GetValueOrDefault(subaccount) + count;
                }
            }
        }

        foreach (var (scopeKey, scope) in distinctScopes)
        {
            result[scopeKey] = ResolveBatchedScopeCount(
                scope,
                globalCount,
                totalByMvo,
                bucketsByMvo,
                totalBySubaccount,
                singleSubaccountTotal,
                multiSubaccountBuckets);
        }

        return result;
    }

    internal static IQueryable<GroupedAssetCountProjection> BuildGroupedAssetCountsQuery(AppDbContext db)
    {
        return db.Assets
            .AsNoTracking()
            .GroupBy(a => new { a.CodeGroupId, a.RegisteredForMvo })
            .Select(g => new GroupedAssetCountProjection(
                g.Key.CodeGroupId,
                g.Key.RegisteredForMvo,
                g.Count()));
    }

    internal static IQueryable<DistinctLedgerScopeLinkProjection> BuildDistinctLedgerScopeLinksQuery(AppDbContext db)
    {
        return db.LedgerEntryCodes
            .AsNoTracking()
            .Select(lec => new DistinctLedgerScopeLinkProjection(
                lec.CodeGroupId,
                lec.LedgerEntry.Mvo,
                lec.LedgerEntry.Subaccount))
            .Distinct();
    }

    private static int ResolveBatchedScopeCount(
        InventoryScope scope,
        int globalCount,
        Dictionary<string, int> totalByMvo,
        Dictionary<string, List<LinkedAssetBucket>> bucketsByMvo,
        Dictionary<string, int> totalBySubaccount,
        Dictionary<string, int> singleSubaccountTotal,
        List<LinkedAssetBucket> multiSubaccountBuckets)
    {
        if (scope.IsGlobal)
        {
            return globalCount;
        }

        if (scope.HasMvos && !scope.HasSubaccounts)
        {
            var sum = 0;
            foreach (var mvo in scope.Mvos)
            {
                sum += totalByMvo.GetValueOrDefault(mvo);
            }

            return sum;
        }

        if (scope.HasMvos && scope.HasSubaccounts)
        {
            var sum = 0;
            foreach (var mvo in scope.Mvos)
            {
                if (!bucketsByMvo.TryGetValue(mvo, out var mvoBuckets))
                {
                    continue;
                }

                foreach (var bucket in mvoBuckets)
                {
                    if (MatchesAnySubaccount(bucket.Subaccounts, scope))
                    {
                        sum += bucket.Count;
                    }
                }
            }

            return sum;
        }

        if (scope.Subaccounts.Count == 1)
        {
            return totalBySubaccount.GetValueOrDefault(scope.Subaccounts[0]);
        }

        var subaccountSum = 0;
        foreach (var subaccount in scope.Subaccounts)
        {
            subaccountSum += singleSubaccountTotal.GetValueOrDefault(subaccount);
        }

        foreach (var bucket in multiSubaccountBuckets)
        {
            if (MatchesAnySubaccount(bucket.Subaccounts, scope))
            {
                subaccountSum += bucket.Count;
            }
        }

        return subaccountSum;
    }

    private static bool MatchesAnySubaccount(HashSet<string> bucketSubaccounts, InventoryScope scope)
    {
        if (bucketSubaccounts.Count <= scope.Subaccounts.Count)
        {
            foreach (var bucketSub in bucketSubaccounts)
            {
                if (scope.ContainsSubaccount(bucketSub))
                {
                    return true;
                }
            }

            return false;
        }

        for (var i = 0; i < scope.Subaccounts.Count; i++)
        {
            if (bucketSubaccounts.Contains(scope.Subaccounts[i]))
            {
                return true;
            }
        }

        return false;
    }

    internal sealed record GroupedAssetCountProjection(
        Guid CodeGroupId,
        string? RegisteredForMvo,
        int Count);

    internal sealed record GroupedExpectedLedgerRowCountProjection(
        string? Mvo,
        string Subaccount,
        int Count);

    internal sealed record DistinctLedgerScopeLinkProjection(
        Guid CodeGroupId,
        string? Mvo,
        string Subaccount);

    private readonly record struct AssetMvoKey(Guid CodeGroupId, string? NormalizedMvo);

    private readonly record struct LinkedAssetBucket(int Count, HashSet<string> Subaccounts);

    private sealed class AssetMvoKeyComparer : IEqualityComparer<AssetMvoKey>
    {
        public static readonly AssetMvoKeyComparer Instance = new();

        public bool Equals(AssetMvoKey x, AssetMvoKey y)
        {
            return x.CodeGroupId == y.CodeGroupId
                && StringComparer.OrdinalIgnoreCase.Equals(x.NormalizedMvo, y.NormalizedMvo);
        }

        public int GetHashCode(AssetMvoKey obj)
        {
            var mvoHash = obj.NormalizedMvo is null
                ? 0
                : StringComparer.OrdinalIgnoreCase.GetHashCode(obj.NormalizedMvo);
            return HashCode.Combine(obj.CodeGroupId, mvoHash);
        }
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
