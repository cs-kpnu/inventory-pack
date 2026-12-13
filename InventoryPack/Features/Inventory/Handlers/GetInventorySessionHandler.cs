using InventoryPack.Data;
using InventoryPack.Features.Printing;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public sealed class GetInventorySessionHandler(AppDbContext db)
{
    public async Task<InventorySessionDetailDto?> HandleAsync(Guid sessionId, CancellationToken ct = default)
    {
        var session = await db.InventorySessions
            .AsNoTracking()
            .Where(s => s.Id == sessionId)
            .Select(s => new
            {
                s.Id,
                s.Title,
                s.ScopeMvo,
                s.ScopeSubaccount,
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

        var inScopeLedgerEntries = InventoryScopeEvaluator.ApplyLedgerEntryScope(
            db.LedgerEntries.AsNoTracking(),
            session.ScopeMvo,
            session.ScopeSubaccount);

        var expectedLedgerRows = await inScopeLedgerEntries.CountAsync(ct);

        var inScopeCodeGroupIds = db.LedgerEntryCodes
            .AsNoTracking()
            .Where(lec => inScopeLedgerEntries.Any(e => e.Id == lec.LedgerEntryId))
            .Select(lec => lec.CodeGroupId)
            .Distinct();

        var registeredAssetsQuery = db.Assets
            .AsNoTracking()
            .Where(a => inScopeCodeGroupIds.Contains(a.CodeGroupId));

        if (session.ScopeMvo is not null)
        {
            registeredAssetsQuery = registeredAssetsQuery.Where(a =>
                a.RegisteredForMvo != null &&
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, session.ScopeMvo));
        }

        var registeredInScopeAssets = await registeredAssetsQuery.CountAsync(ct);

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

        var scannedCodeGroupIds = rawScans
            .Select(s => s.CodeGroupId)
            .Distinct()
            .ToList();

        var entriesByCodeGroup = await InventoryScopeEvaluator.LoadLedgerEntriesByCodeGroupsAsync(
            db,
            scannedCodeGroupIds,
            ct);

        var matchedScans = 0;
        var outOfScopeScans = 0;
        List<InventoryScanItemDto> scanItems = new(rawScans.Count);

        foreach (var scan in rawScans)
        {
            var linkedEntries = entriesByCodeGroup.TryGetValue(scan.CodeGroupId, out var entries)
                ? entries
                : [];

            var outcome = InventoryScopeEvaluator.EvaluateScanOutcome(
                scan.RegisteredForMvo,
                linkedEntries,
                session.ScopeMvo,
                session.ScopeSubaccount);

            if (outcome == ScanOutcome.Matched)
            {
                matchedScans++;
            }
            else
            {
                outOfScopeScans++;
            }

            var itemName = InventoryScopeEvaluator.ResolveDisplayName(
                linkedEntries,
                session.ScopeMvo,
                session.ScopeSubaccount,
                scan.RegisteredFromLedgerEntryId);

            scanItems.Add(new InventoryScanItemDto(
                scan.ScanId,
                scan.AssetId,
                TagPayloadFormatter.Format(scan.AssetId),
                scan.Code,
                itemName,
                scan.RegisteredForMvo,
                outcome.ToString(),
                InventoryScopeEvaluator.FormatUserName(scan.ScannedByDisplayName, scan.ScannedByEmail),
                InventoryScopeEvaluator.SpecifyUtc(scan.ScannedAt)));
        }

        return new InventorySessionDetailDto(
            session.Id,
            session.Title,
            session.ScopeMvo,
            session.ScopeSubaccount,
            session.Status.ToString(),
            InventoryScopeEvaluator.FormatUserName(session.CreatedByDisplayName, session.CreatedByEmail),
            InventoryScopeEvaluator.SpecifyUtc(session.StartedAt),
            InventoryScopeEvaluator.SpecifyUtc(session.CompletedAt),
            expectedLedgerRows,
            registeredInScopeAssets,
            matchedScans,
            outOfScopeScans,
            scanItems);
    }
}
