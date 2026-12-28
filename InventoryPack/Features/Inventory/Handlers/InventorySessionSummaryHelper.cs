using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

internal static class InventorySessionSummaryHelper
{
    public static async Task<InventorySessionSummaryDto> BuildSummaryAsync(
        AppDbContext db,
        InventorySession session,
        CancellationToken ct = default)
    {
        var scans = await db.InventoryScans
            .AsNoTracking()
            .Where(scan => scan.SessionId == session.Id)
            .Select(scan => new
            {
                scan.Asset.CodeGroupId,
                scan.Asset.RegisteredForMvo
            })
            .ToListAsync(ct);

        var codeGroupIds = scans
            .Select(s => s.CodeGroupId)
            .Distinct()
            .ToList();

        var entriesByCodeGroup = await InventoryScopeEvaluator.LoadLedgerEntriesByCodeGroupsAsync(
            db,
            codeGroupIds,
            ct);

        var scope = InventoryScope.FromStorage(
            session.ScopeMvo,
            session.ScopeMvosJson,
            session.ScopeSubaccount,
            session.ScopeSubaccountsJson);

        var matched = 0;
        var outOfScope = 0;

        foreach (var scan in scans)
        {
            var linkedEntries = entriesByCodeGroup.TryGetValue(scan.CodeGroupId, out var entries)
                ? entries
                : [];

            var outcome = InventoryScopeEvaluator.EvaluateScanOutcome(
                scan.RegisteredForMvo,
                linkedEntries,
                scope);

            if (outcome == ScanOutcome.Matched)
            {
                matched++;
            }
            else
            {
                outOfScope++;
            }
        }

        var registeredInScopeAssets = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
            db,
            scope,
            ct);
        var expectedLedgerRows = await InventoryScopeEvaluator.CountExpectedLedgerRowsAsync(
            db,
            scope,
            ct);

        return new InventorySessionSummaryDto(
            session.Id,
            session.Title,
            scope.SingleMvo,
            scope.SingleSubaccount,
            scope.Mvos,
            scope.Subaccounts,
            session.Status.ToString(),
            InventoryScopeEvaluator.FormatUserName(session.CreatedByUser.DisplayName, session.CreatedByUser.Email),
            InventoryScopeEvaluator.SpecifyUtc(session.StartedAt),
            InventoryScopeEvaluator.SpecifyUtc(session.CompletedAt),
            scans.Count,
            matched,
            outOfScope,
            registeredInScopeAssets,
            expectedLedgerRows);
    }
}
