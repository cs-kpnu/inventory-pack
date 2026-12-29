using InventoryPack.Data;
using InventoryPack.Features.Printing;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public abstract record GetInventoryItemTagsResult
{
    public sealed record Success(InventoryItemTagsResponse Response) : GetInventoryItemTagsResult;

    public sealed record NotFound(string Message) : GetInventoryItemTagsResult;
}

public sealed class GetInventoryItemTagsHandler(AppDbContext db)
{
    public async Task<GetInventoryItemTagsResult> HandleAsync(
        Guid sessionId,
        Guid ledgerEntryId,
        CancellationToken ct = default)
    {
        var session = await db.InventorySessions
            .AsNoTracking()
            .Where(s => s.Id == sessionId)
            .Select(s => new
            {
                s.Id,
                s.ScopeMvo,
                s.ScopeMvosJson,
                s.ScopeSubaccount,
                s.ScopeSubaccountsJson
            })
            .FirstOrDefaultAsync(ct);

        if (session is null)
        {
            return new GetInventoryItemTagsResult.NotFound("Сесію інвентаризації не знайдено.");
        }

        var scope = InventoryScope.FromStorage(
            session.ScopeMvo,
            session.ScopeMvosJson,
            session.ScopeSubaccount,
            session.ScopeSubaccountsJson);

        var entry = await db.LedgerEntries
            .AsNoTracking()
            .Where(e => e.Id == ledgerEntryId)
            .Select(e => new
            {
                e.Id,
                e.Mvo,
                e.Subaccount
            })
            .FirstOrDefaultAsync(ct);

        if (entry is null || !InventoryScopeEvaluator.IsLedgerEntryInScope(entry.Mvo, entry.Subaccount, scope))
        {
            return new GetInventoryItemTagsResult.NotFound(
                "Позицію обліку не знайдено у межах цієї сесії інвентаризації.");
        }

        var codes = await BuildEntryCodesQuery(db, ledgerEntryId).ToListAsync(ct);
        if (codes.Count == 0)
        {
            return new GetInventoryItemTagsResult.Success(new InventoryItemTagsResponse(entry.Id, []));
        }

        var codeGroupIds = codes.Select(c => c.CodeGroupId).Distinct().ToList();
        var matchingAssets = await BuildMatchingAssetsForEntryQuery(db, codeGroupIds, entry.Mvo).ToListAsync(ct);

        var assetIds = matchingAssets.Select(a => a.AssetId).ToList();
        var scansByAssetId = assetIds.Count == 0
            ? []
            : await BuildAssetScansQuery(db, sessionId, assetIds)
                .ToDictionaryAsync(scan => scan.AssetId, ct);

        var assetsByCodeGroupId = matchingAssets.ToLookup(a => a.CodeGroupId);

        var orderedCodes = codes
            .OrderBy(c => c.Code, StringComparer.OrdinalIgnoreCase)
            .ThenBy(c => c.Code, StringComparer.Ordinal)
            .ThenBy(c => c.CodeGroupId)
            .Select(code =>
            {
                var assets = assetsByCodeGroupId[code.CodeGroupId]
                    .OrderBy(a => a.AllocatedAt)
                    .ThenBy(a => a.AssetId)
                    .Select(asset =>
                    {
                        if (scansByAssetId.TryGetValue(asset.AssetId, out var scan))
                        {
                            return new InventoryItemTagDto(
                                asset.AssetId,
                                TagPayloadFormatter.Format(asset.AssetId),
                                IsScanned: true,
                                ScannedByName: InventoryScopeEvaluator.FormatUserName(
                                    scan.ScannedByDisplayName,
                                    scan.ScannedByEmail),
                                ScannedAt: InventoryScopeEvaluator.SpecifyUtc(scan.ScannedAt),
                                ScanId: scan.ScanId,
                                ScannedByUserId: scan.ScannedByUserId);
                        }

                        return new InventoryItemTagDto(
                            asset.AssetId,
                            TagPayloadFormatter.Format(asset.AssetId),
                            IsScanned: false,
                            ScannedByName: null,
                            ScannedAt: null,
                            ScanId: null,
                            ScannedByUserId: null);
                    })
                    .ToList();

                return new InventoryItemCodeTagsDto(
                    code.CodeGroupId,
                    code.Code,
                    code.SourceRowCount,
                    RegisteredTagCount: assets.Count,
                    ScannedTagCount: assets.Count(a => a.IsScanned),
                    Assets: assets);
            })
            .ToList();

        return new GetInventoryItemTagsResult.Success(
            new InventoryItemTagsResponse(entry.Id, orderedCodes));
    }

    internal static IQueryable<EntryCodeProjection> BuildEntryCodesQuery(
        AppDbContext db,
        Guid ledgerEntryId) =>
        db.LedgerEntryCodes
            .AsNoTracking()
            .Where(c => c.LedgerEntryId == ledgerEntryId)
            .Select(c => new EntryCodeProjection(
                c.CodeGroupId,
                c.CodeGroup.Code,
                c.CodeGroup.LedgerCodes.Count()));

    internal static IQueryable<MatchingAssetProjection> BuildMatchingAssetsForEntryQuery(
        AppDbContext db,
        IReadOnlyCollection<Guid> codeGroupIds,
        string? entryMvo)
    {
        var normalizedMvo = MvoNormalizer.Normalize(entryMvo);
        var query = db.Assets
            .AsNoTracking()
            .Where(a => codeGroupIds.Contains(a.CodeGroupId));

        query = normalizedMvo is null
            ? query.Where(a => string.IsNullOrWhiteSpace(a.RegisteredForMvo))
            : query.Where(a =>
                a.RegisteredForMvo != null &&
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, normalizedMvo));

        return query
            .OrderBy(a => a.AllocatedAt)
            .ThenBy(a => a.Id)
            .Select(a => new MatchingAssetProjection(
                a.Id,
                a.CodeGroupId,
                a.AllocatedAt));
    }

    internal static IQueryable<AssetScanProjection> BuildAssetScansQuery(
        AppDbContext db,
        Guid sessionId,
        IReadOnlyCollection<Guid> assetIds) =>
        db.InventoryScans
            .AsNoTracking()
            .Where(scan => scan.SessionId == sessionId && assetIds.Contains(scan.AssetId))
            .Select(scan => new AssetScanProjection(
                scan.Id,
                scan.AssetId,
                scan.ScannedByUserId,
                scan.ScannedByUser.DisplayName,
                scan.ScannedByUser.Email,
                scan.ScannedAt));

    internal sealed record EntryCodeProjection(
        Guid CodeGroupId,
        string Code,
        int SourceRowCount
    );

    internal sealed record MatchingAssetProjection(
        Guid AssetId,
        Guid CodeGroupId,
        DateTime AllocatedAt
    );

    internal sealed record AssetScanProjection(
        Guid ScanId,
        Guid AssetId,
        Guid ScannedByUserId,
        string? ScannedByDisplayName,
        string? ScannedByEmail,
        DateTime ScannedAt
    );
}
