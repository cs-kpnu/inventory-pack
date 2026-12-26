using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public sealed class GetInventorySessionsHandler(AppDbContext db)
{
    public async Task<IReadOnlyList<InventorySessionSummaryDto>> HandleAsync(CancellationToken ct = default)
    {
        var sessions = await db.InventorySessions
            .AsNoTracking()
            .OrderByDescending(s => s.StartedAt)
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
                s.CompletedAt,
                Scans = s.Scans.Select(scan => new
                {
                    scan.Asset.CodeGroupId,
                    scan.Asset.RegisteredForMvo
                }).ToList()
            })
            .ToListAsync(ct);

        if (sessions.Count == 0)
        {
            return [];
        }

        var codeGroupIds = sessions
            .SelectMany(s => s.Scans)
            .Select(s => s.CodeGroupId)
            .Distinct()
            .ToList();

        var entriesByCodeGroup = await InventoryScopeEvaluator.LoadLedgerEntriesByCodeGroupsAsync(
            db,
            codeGroupIds,
            ct);

        Dictionary<string, int> registeredCountsByScope = new(StringComparer.Ordinal);
        Dictionary<string, int> expectedRowsByScope = new(StringComparer.Ordinal);
        List<InventorySessionSummaryDto> result = new(sessions.Count);
        foreach (var session in sessions)
        {
            var scope = InventoryScope.FromStorage(
                session.ScopeMvo,
                session.ScopeMvosJson,
                session.ScopeSubaccount,
                session.ScopeSubaccountsJson);

            var scopeKey = scope.GetCacheKey();

            if (!registeredCountsByScope.TryGetValue(scopeKey, out var registeredInScopeAssets))
            {
                registeredInScopeAssets = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
                    db,
                    scope,
                    ct);
                registeredCountsByScope[scopeKey] = registeredInScopeAssets;
            }

            if (!expectedRowsByScope.TryGetValue(scopeKey, out var expectedLedgerRows))
            {
                expectedLedgerRows = await InventoryScopeEvaluator.CountExpectedLedgerRowsAsync(
                    db,
                    scope,
                    ct);
                expectedRowsByScope[scopeKey] = expectedLedgerRows;
            }

            var matched = 0;
            var outOfScope = 0;

            foreach (var scan in session.Scans)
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

            result.Add(new InventorySessionSummaryDto(
                session.Id,
                session.Title,
                scope.SingleMvo,
                scope.SingleSubaccount,
                scope.Mvos,
                scope.Subaccounts,
                session.Status.ToString(),
                InventoryScopeEvaluator.FormatUserName(session.CreatedByDisplayName, session.CreatedByEmail),
                InventoryScopeEvaluator.SpecifyUtc(session.StartedAt),
                InventoryScopeEvaluator.SpecifyUtc(session.CompletedAt),
                session.Scans.Count,
                matched,
                outOfScope,
                registeredInScopeAssets,
                expectedLedgerRows));
        }

        return result;
    }
}
