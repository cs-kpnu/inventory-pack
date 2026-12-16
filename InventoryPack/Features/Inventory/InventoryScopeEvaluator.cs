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

    public static IQueryable<LedgerEntry> ApplyLedgerEntryScope(
        IQueryable<LedgerEntry> query,
        string? scopeMvo,
        string? scopeSubaccount)
    {
        if (scopeMvo is not null)
        {
            query = query.Where(e =>
                e.Mvo != null &&
                SqliteCustomFunctions.EqualsIgnoreCase(e.Mvo, scopeMvo));
        }

        if (scopeSubaccount is not null)
        {
            query = query.Where(e =>
                SqliteCustomFunctions.EqualsIgnoreCase(e.Subaccount, scopeSubaccount));
        }

        return query;
    }

    public static Task<int> CountRegisteredInScopeAssetsAsync(
        AppDbContext db,
        string? scopeMvo,
        string? scopeSubaccount,
        CancellationToken ct)
    {
        return BuildRegisteredInScopeAssetsQuery(db, scopeMvo, scopeSubaccount).CountAsync(ct);
    }

    internal static IQueryable<Asset> BuildRegisteredInScopeAssetsQuery(
        AppDbContext db,
        string? scopeMvo,
        string? scopeSubaccount)
    {
        if (scopeMvo is null && scopeSubaccount is not null)
        {
            return db.Assets
                .AsNoTracking()
                .Where(a => db.LedgerEntryCodes.Any(lec =>
                    lec.CodeGroupId == a.CodeGroupId &&
                    SqliteCustomFunctions.EqualsIgnoreCase(lec.LedgerEntry.Subaccount, scopeSubaccount) &&
                    ((string.IsNullOrWhiteSpace(a.RegisteredForMvo) && string.IsNullOrWhiteSpace(lec.LedgerEntry.Mvo)) ||
                     (a.RegisteredForMvo != null && lec.LedgerEntry.Mvo != null &&
                      SqliteCustomFunctions.EqualsIgnoreCase(lec.LedgerEntry.Mvo, a.RegisteredForMvo)))));
        }

        var inScopeLedgerEntries = ApplyLedgerEntryScope(
            db.LedgerEntries.AsNoTracking(),
            scopeMvo,
            scopeSubaccount);

        var inScopeCodeGroupIds = db.LedgerEntryCodes
            .AsNoTracking()
            .Where(lec => inScopeLedgerEntries.Any(e => e.Id == lec.LedgerEntryId))
            .Select(lec => lec.CodeGroupId)
            .Distinct();

        var registeredAssetsQuery = db.Assets
            .AsNoTracking()
            .Where(a => inScopeCodeGroupIds.Contains(a.CodeGroupId));

        if (scopeMvo is not null)
        {
            registeredAssetsQuery = registeredAssetsQuery.Where(a =>
                a.RegisteredForMvo != null &&
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, scopeMvo));
        }

        return registeredAssetsQuery;
    }

    public static bool IsLedgerEntryInScope(
        string? entryMvo,
        string entrySubaccount,
        string? scopeMvo,
        string? scopeSubaccount)
    {
        if (scopeMvo is not null && !MvoNormalizer.Equals(entryMvo, scopeMvo))
        {
            return false;
        }

        if (scopeSubaccount is not null &&
            !string.Equals(entrySubaccount.Trim(), scopeSubaccount.Trim(), StringComparison.OrdinalIgnoreCase))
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
        if (scopeMvo is not null && !MvoNormalizer.Equals(assetRegisteredForMvo, scopeMvo))
        {
            return ScanOutcome.OutOfScopeMvo;
        }

        if (scopeMvo is null && scopeSubaccount is null)
        {
            return ScanOutcome.Matched;
        }

        var hasInScopeEntry = linkedEntries.Any(e =>
            IsLedgerEntryInScope(e.Mvo, e.Subaccount, scopeMvo, scopeSubaccount) &&
            MvoNormalizer.Equals(e.Mvo, assetRegisteredForMvo));

        if (hasInScopeEntry)
        {
            return ScanOutcome.Matched;
        }

        if (scopeMvo is not null)
        {
            var existsOnMvoLedger = linkedEntries.Any(e => MvoNormalizer.Equals(e.Mvo, scopeMvo));
            if (!existsOnMvoLedger)
            {
                return ScanOutcome.OutOfScopeMvo;
            }
        }

        if (scopeSubaccount is not null)
        {
            return ScanOutcome.OutOfScopeSubaccount;
        }

        return ScanOutcome.Matched;
    }

    public static string ResolveDisplayName(
        IReadOnlyList<LedgerEntryScopeInfo> linkedEntries,
        string? scopeMvo,
        string? scopeSubaccount,
        Guid? registeredFromLedgerEntryId,
        string? assetRegisteredForMvo)
    {
        if (linkedEntries.Count == 0)
        {
            return FallbackItemName;
        }

        var inScope = linkedEntries
            .Where(e =>
                IsLedgerEntryInScope(e.Mvo, e.Subaccount, scopeMvo, scopeSubaccount) &&
                (scopeMvo is null && scopeSubaccount is null || MvoNormalizer.Equals(e.Mvo, assetRegisteredForMvo)))
            .OrderBy(e => e.SourceRowNumber)
            .ToList();

        if (inScope.Count > 0)
        {
            if (registeredFromLedgerEntryId is { } preferredInScopeId)
            {
                var preferred = inScope.FirstOrDefault(e => e.LedgerEntryId == preferredInScopeId);
                if (preferred is not null)
                {
                    return preferred.Name;
                }
            }

            return inScope[0].Name;
        }

        if (scopeMvo is not null)
        {
            var mvoMatch = linkedEntries
                .Where(e => MvoNormalizer.Equals(e.Mvo, scopeMvo))
                .OrderBy(e => e.SourceRowNumber)
                .FirstOrDefault();

            if (mvoMatch is not null)
            {
                return mvoMatch.Name;
            }
        }

        if (registeredFromLedgerEntryId is { } registeredId)
        {
            var registered = linkedEntries.FirstOrDefault(e => e.LedgerEntryId == registeredId);
            if (registered is not null)
            {
                return registered.Name;
            }
        }

        return linkedEntries
            .OrderBy(e => e.SourceRowNumber)
            .First()
            .Name;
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
