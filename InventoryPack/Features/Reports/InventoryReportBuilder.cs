using System.Globalization;
using InventoryPack.Data;
using InventoryPack.Features.Inventory;
using InventoryPack.Features.Printing;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Reports;

public sealed class InventoryReportBuilder(AppDbContext db)
{
    private static readonly StringComparer UkrainianComparer =
        CultureInfo.GetCultureInfo("uk-UA").CompareInfo.GetStringComparer(CompareOptions.IgnoreCase);

    private static readonly HashSet<string> CountableUnits = new(StringComparer.OrdinalIgnoreCase)
    {
        "шт",
        "шт.",
        "компл",
        "компл.",
        "кмп",
        "пар",
        "пар.",
        "пара",
        "пари",
        "наб",
        "наб.",
        "екз",
        "екз.",
        "прим",
        "прим."
    };

    public async Task<InventoryReconciliationReport?> BuildAsync(
        Guid sessionId,
        InventoryReportOptions options,
        CancellationToken ct = default)
    {
        var session = await db.InventorySessions
            .AsNoTracking()
            .Where(s => s.Id == sessionId)
            .Select(s => new
            {
                s.Id,
                s.Title,
                s.ScopeMvo,
                s.ScopeMvosJson,
                s.ScopeSubaccount,
                s.ScopeSubaccountsJson,
                s.Status,
                CreatedByDisplayName = s.CreatedByUser.DisplayName,
                CreatedByEmail = s.CreatedByUser.Email,
                s.StartedAt,
                s.CompletedAt
            })
            .FirstOrDefaultAsync(ct);

        if (session is null)
        {
            return null;
        }

        var scope = InventoryScope.FromStorage(
            session.ScopeMvo,
            session.ScopeMvosJson,
            session.ScopeSubaccount,
            session.ScopeSubaccountsJson);

        var inScopeEntries = await InventoryScopeEvaluator
            .ApplyLedgerEntryScope(
                db.LedgerEntries.AsNoTracking(),
                scope)
            .Select(e => new InScopeLedgerEntryProjection(
                e.Id,
                e.SourceRowNumber,
                e.Mvo,
                e.Subaccount,
                e.Name,
                e.Unit,
                e.Quantity,
                e.Codes.Select(c => new LedgerCodeProjection(c.CodeGroupId, c.CodeGroup.Code)).ToList()))
            .ToListAsync(ct);

        var registeredAssets = await LoadInScopeRegisteredAssetsAsync(
            inScopeEntries,
            scope,
            ct);

        var rawScans = await db.InventoryScans
            .AsNoTracking()
            .Where(scan => scan.SessionId == sessionId)
            .OrderByDescending(scan => scan.ScannedAt)
            .ThenByDescending(scan => scan.Id)
            .Select(scan => new
            {
                ScanId = scan.Id,
                scan.AssetId,
                scan.Asset.CodeGroupId,
                Code = scan.Asset.CodeGroup.Code,
                scan.Asset.RegisteredForMvo,
                scan.Asset.RegisteredFromLedgerEntryId,
                ScannedByDisplayName = scan.ScannedByUser.DisplayName,
                ScannedByEmail = scan.ScannedByUser.Email,
                scan.ScannedAt
            })
            .ToListAsync(ct);

        var scannedAssetIds = rawScans.Select(s => s.AssetId).ToHashSet();

        var scannedCodeGroupIds = rawScans
            .Select(s => s.CodeGroupId)
            .Distinct()
            .ToList();

        var entriesByScannedCodeGroup = await InventoryScopeEvaluator.LoadLedgerEntriesByCodeGroupsAsync(
            db,
            scannedCodeGroupIds,
            ct);

        List<OutOfScopeScanReportItem> outOfScopeScans = [];
        var totalMatchedScans = 0;

        foreach (var scan in rawScans)
        {
            var linkedEntries = entriesByScannedCodeGroup.TryGetValue(scan.CodeGroupId, out var entries)
                ? entries
                : [];

            var outcome = InventoryScopeEvaluator.EvaluateScanOutcome(
                scan.RegisteredForMvo,
                linkedEntries,
                scope);

            if (outcome == ScanOutcome.Matched)
            {
                totalMatchedScans++;
                continue;
            }

            var itemName = InventoryScopeEvaluator.ResolveDisplayName(
                linkedEntries,
                scope,
                scan.RegisteredFromLedgerEntryId,
                scan.RegisteredForMvo);

            outOfScopeScans.Add(new OutOfScopeScanReportItem(
                scan.ScanId,
                scan.AssetId,
                TagPayloadFormatter.Format(scan.AssetId),
                scan.Code,
                itemName,
                MvoNormalizer.Normalize(scan.RegisteredForMvo),
                outcome,
                InventoryScopeEvaluator.FormatUserName(scan.ScannedByDisplayName, scan.ScannedByEmail),
                InventoryScopeEvaluator.SpecifyUtc(scan.ScannedAt)));
        }

        var assetsByCodeGroup = registeredAssets
            .GroupBy(a => a.CodeGroupId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var groupedLinks = inScopeEntries
            .SelectMany(entry =>
            {
                var contributedQuantity = ComputeContributedQuantity(entry.Quantity, entry.Codes.Count);
                var normalizedMvo = MvoNormalizer.Normalize(entry.Mvo);
                return entry.Codes.Select(code => new InScopeCodeLink(
                    normalizedMvo,
                    code.CodeGroupId,
                    code.Code,
                    entry.SourceRowNumber,
                    entry.Subaccount.Trim(),
                    entry.Name,
                    entry.Unit,
                    contributedQuantity));
            })
            .GroupBy(
                link => new MvoCodeGroupKey(link.NormalizedMvo, link.CodeGroupId),
                MvoCodeGroupKeyComparer.Instance);

        List<InventoryReportRow> allRows = [];
        List<MissingRegisteredTagItem> allMissingTags = [];

        foreach (var group in groupedLinks)
        {
            var representative = group
                .OrderBy(link => link.SourceRowNumber)
                .First();

            var groupMvo = representative.NormalizedMvo;
            var expectedQuantity = group.Sum(link => link.ContributedQuantity);

            var matchingAssets = assetsByCodeGroup.TryGetValue(representative.CodeGroupId, out var codeGroupAssets)
                ? codeGroupAssets
                    .Where(a => MvoNormalizer.Equals(a.RegisteredForMvo, groupMvo))
                    .OrderBy(a => a.AllocatedAt)
                    .ThenBy(a => a.Id)
                    .ToList()
                : [];

            var registeredCount = matchingAssets.Count;
            var scannedCount = matchingAssets.Count(a => scannedAssetIds.Contains(a.Id));

            var missingAssets = matchingAssets
                .Where(a => !scannedAssetIds.Contains(a.Id))
                .Select(a => new MissingRegisteredTagItem(
                    a.Id,
                    TagPayloadFormatter.Format(a.Id),
                    representative.Code,
                    representative.Name,
                    representative.Subaccount,
                    MvoNormalizer.Normalize(a.RegisteredForMvo),
                    InventoryScopeEvaluator.SpecifyUtc(a.AllocatedAt),
                    InventoryScopeEvaluator.SpecifyUtc(a.PrintConfirmedAt)))
                .ToList();

            allMissingTags.AddRange(missingAssets);

            var isCountable = IsCountableWholeUnit(representative.Unit, expectedQuantity);
            var discrepancyReason = ClassifyDiscrepancyReason(isCountable, expectedQuantity, registeredCount, scannedCount);
            var status = registeredCount == 0
                ? ReconciliationStatus.Unlabeled
                : discrepancyReason is not null
                    ? ReconciliationStatus.Discrepancy
                    : ReconciliationStatus.Matched;
            decimal? difference = isCountable && registeredCount > 0
                ? scannedCount - expectedQuantity
                : null;

            allRows.Add(new InventoryReportRow(
                groupMvo,
                representative.Subaccount,
                representative.Code,
                representative.Name,
                representative.Unit,
                expectedQuantity,
                isCountable,
                registeredCount,
                scannedCount,
                difference,
                status,
                missingAssets,
                discrepancyReason));
        }

        allRows.Sort((left, right) => CompareReportRows(left, right, options.SortBy));
        allMissingTags.Sort(CompareMissingTags);

        var summary = new InventoryReportSummary(
            TotalInScopeItems: allRows.Count,
            LabeledItems: allRows.Count(r => r.Status != ReconciliationStatus.Unlabeled),
            UnlabeledItems: allRows.Count(r => r.Status == ReconciliationStatus.Unlabeled),
            MatchedItems: allRows.Count(r => r.Status == ReconciliationStatus.Matched),
            DiscrepancyItems: allRows.Count(r => r.Status == ReconciliationStatus.Discrepancy),
            TotalRegisteredTags: allRows.Sum(r => r.RegisteredCount),
            TotalMatchedScans: totalMatchedScans,
            MissingTagsCount: allMissingTags.Count,
            OutOfScopeScansCount: outOfScopeScans.Count,
            MissingTagsDiscrepancyItems: allRows.Count(r => r.DiscrepancyReason == DiscrepancyReason.MissingTags),
            PartiallyLabeledDiscrepancyItems: allRows.Count(r => r.DiscrepancyReason == DiscrepancyReason.PartiallyLabeled),
            SurplusDiscrepancyItems: allRows.Count(r => r.DiscrepancyReason == DiscrepancyReason.Surplus),
            UnconfirmedPrintMissingTagsCount: allMissingTags.Count(t => t.PrintConfirmedAt is null));

        var filteredRows = allRows
            .Where(row =>
            {
                if (options.ExcludeUnlabeled && row.Status == ReconciliationStatus.Unlabeled)
                {
                    return false;
                }

                if (options.OnlyDiscrepancies && row.Status == ReconciliationStatus.Matched)
                {
                    return false;
                }

                return true;
            })
            .ToList();

        var sessionInfo = new InventoryReportSessionInfo(
            session.Id,
            session.Title,
            scope.SingleMvo,
            scope.SingleSubaccount,
            scope.Mvos,
            scope.Subaccounts,
            session.Status,
            InventoryScopeEvaluator.FormatUserName(session.CreatedByDisplayName, session.CreatedByEmail),
            InventoryScopeEvaluator.SpecifyUtc(session.StartedAt),
            InventoryScopeEvaluator.SpecifyUtc(session.CompletedAt),
            DateTime.UtcNow);

        return new InventoryReconciliationReport(
            sessionInfo,
            options,
            summary,
            filteredRows,
            options.IncludeMissingTags ? allMissingTags : [],
            options.IncludeOutOfScope ? outOfScopeScans : []);
    }

    internal static bool IsCountableWholeUnit(string? unit, decimal expectedQuantity)
    {
        if (expectedQuantity % 1m != 0m)
        {
            return false;
        }

        var normalized = unit?.Trim();
        return !string.IsNullOrEmpty(normalized) && CountableUnits.Contains(normalized);
    }

    internal static DiscrepancyReason? ClassifyDiscrepancyReason(
        bool isCountableUnit,
        decimal expectedQuantity,
        int registeredCount,
        int scannedCount)
    {
        if (registeredCount == 0)
        {
            return null;
        }

        if (scannedCount < registeredCount)
        {
            return DiscrepancyReason.MissingTags;
        }

        if (scannedCount > registeredCount)
        {
            return DiscrepancyReason.Surplus;
        }

        if (isCountableUnit)
        {
            if (scannedCount < expectedQuantity)
            {
                return DiscrepancyReason.PartiallyLabeled;
            }

            if (scannedCount > expectedQuantity)
            {
                return DiscrepancyReason.Surplus;
            }
        }

        return null;
    }

    internal static ReconciliationStatus ClassifyStatus(
        bool isCountableUnit,
        decimal expectedQuantity,
        int registeredCount,
        int scannedCount)
    {
        if (registeredCount == 0)
        {
            return ReconciliationStatus.Unlabeled;
        }

        return ClassifyDiscrepancyReason(isCountableUnit, expectedQuantity, registeredCount, scannedCount) is not null
            ? ReconciliationStatus.Discrepancy
            : ReconciliationStatus.Matched;
    }

    internal static int GetStatusSortRank(InventoryReportRow row)
    {
        return row.Status switch
        {
            ReconciliationStatus.Discrepancy => row.DiscrepancyReason switch
            {
                DiscrepancyReason.MissingTags => 0,
                DiscrepancyReason.Surplus => 1,
                DiscrepancyReason.PartiallyLabeled => 2,
                _ => 3
            },
            ReconciliationStatus.Unlabeled => 4,
            ReconciliationStatus.Matched when !row.IsCountableUnit => 5,
            ReconciliationStatus.Matched => 6,
            _ => 7
        };
    }

    private async Task<List<RegisteredAssetProjection>> LoadInScopeRegisteredAssetsAsync(
        List<InScopeLedgerEntryProjection> inScopeEntries,
        InventoryScope scope,
        CancellationToken ct)
    {
        if (inScopeEntries.Count == 0)
        {
            return [];
        }

        return await InventoryScopeEvaluator
            .BuildRegisteredInScopeAssetsQuery(db, scope)
            .Select(a => new RegisteredAssetProjection(
                a.Id,
                a.CodeGroupId,
                a.RegisteredForMvo,
                a.AllocatedAt,
                a.PrintConfirmedAt))
            .ToListAsync(ct);
    }

    private static decimal ComputeContributedQuantity(decimal entryQuantity, int codeCount)
    {
        if (codeCount <= 1)
        {
            return entryQuantity;
        }

        return entryQuantity == codeCount
            ? 1m
            : entryQuantity / codeCount;
    }

    private static int CompareReportRows(
        InventoryReportRow left,
        InventoryReportRow right,
        InventoryReportSortBy sortBy)
    {
        var mvoCompare = CompareNullableStrings(left.Mvo, right.Mvo);
        if (mvoCompare != 0)
        {
            return mvoCompare;
        }

        if (sortBy == InventoryReportSortBy.Status)
        {
            var rankCompare = GetStatusSortRank(left).CompareTo(GetStatusSortRank(right));
            if (rankCompare != 0)
            {
                return rankCompare;
            }
        }
        else if (sortBy == InventoryReportSortBy.Name)
        {
            var nameCompare = UkrainianComparer.Compare(left.Name, right.Name);
            if (nameCompare != 0)
            {
                return nameCompare;
            }
        }

        var subaccountCompare = StringComparer.OrdinalIgnoreCase.Compare(left.Subaccount, right.Subaccount);
        if (subaccountCompare != 0)
        {
            return subaccountCompare;
        }

        return StringComparer.OrdinalIgnoreCase.Compare(left.Code, right.Code);
    }

    private static int CompareMissingTags(MissingRegisteredTagItem left, MissingRegisteredTagItem right)
    {
        var mvoCompare = CompareNullableStrings(left.RegisteredForMvo, right.RegisteredForMvo);
        if (mvoCompare != 0)
        {
            return mvoCompare;
        }

        var codeCompare = StringComparer.OrdinalIgnoreCase.Compare(left.Code, right.Code);
        if (codeCompare != 0)
        {
            return codeCompare;
        }

        var allocatedCompare = left.AllocatedAt.CompareTo(right.AllocatedAt);
        if (allocatedCompare != 0)
        {
            return allocatedCompare;
        }

        return left.AssetId.CompareTo(right.AssetId);
    }

    private static int CompareNullableStrings(string? left, string? right)
    {
        if (left is null && right is null)
        {
            return 0;
        }

        if (left is null)
        {
            return 1;
        }

        if (right is null)
        {
            return -1;
        }

        return UkrainianComparer.Compare(left, right);
    }

    private sealed record LedgerCodeProjection(Guid CodeGroupId, string Code);

    private sealed record InScopeLedgerEntryProjection(
        Guid Id,
        int SourceRowNumber,
        string? Mvo,
        string Subaccount,
        string Name,
        string? Unit,
        decimal Quantity,
        List<LedgerCodeProjection> Codes
    );

    private sealed record RegisteredAssetProjection(
        Guid Id,
        Guid CodeGroupId,
        string? RegisteredForMvo,
        DateTime AllocatedAt,
        DateTime? PrintConfirmedAt
    );

    private sealed record InScopeCodeLink(
        string? NormalizedMvo,
        Guid CodeGroupId,
        string Code,
        int SourceRowNumber,
        string Subaccount,
        string Name,
        string? Unit,
        decimal ContributedQuantity
    );

    private readonly record struct MvoCodeGroupKey(string? NormalizedMvo, Guid CodeGroupId);

    private sealed class MvoCodeGroupKeyComparer : IEqualityComparer<MvoCodeGroupKey>
    {
        public static readonly MvoCodeGroupKeyComparer Instance = new();

        public bool Equals(MvoCodeGroupKey x, MvoCodeGroupKey y)
        {
            return x.CodeGroupId == y.CodeGroupId
                && MvoNormalizer.Equals(x.NormalizedMvo, y.NormalizedMvo);
        }

        public int GetHashCode(MvoCodeGroupKey obj)
        {
            var mvoHash = obj.NormalizedMvo is null
                ? 0
                : StringComparer.OrdinalIgnoreCase.GetHashCode(obj.NormalizedMvo);
            return HashCode.Combine(mvoHash, obj.CodeGroupId);
        }
    }
}
