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
                s.ScopeSubaccount,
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

        Dictionary<(string MvoKey, string SubaccountKey), int> registeredCountsByScope = [];
        List<InventorySessionSummaryDto> result = new(sessions.Count);
        foreach (var session in sessions)
        {
            var scopeKey = (
                session.ScopeMvo?.ToUpperInvariant() ?? string.Empty,
                session.ScopeSubaccount?.ToUpperInvariant() ?? string.Empty);

            if (!registeredCountsByScope.TryGetValue(scopeKey, out var registeredInScopeAssets))
            {
                registeredInScopeAssets = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
                    db,
                    session.ScopeMvo,
                    session.ScopeSubaccount,
                    ct);
                registeredCountsByScope[scopeKey] = registeredInScopeAssets;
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
                    session.ScopeMvo,
                    session.ScopeSubaccount);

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
                session.ScopeMvo,
                session.ScopeSubaccount,
                session.Status.ToString(),
                InventoryScopeEvaluator.FormatUserName(session.CreatedByDisplayName, session.CreatedByEmail),
                InventoryScopeEvaluator.SpecifyUtc(session.StartedAt),
                InventoryScopeEvaluator.SpecifyUtc(session.CompletedAt),
                session.Scans.Count,
                matched,
                outOfScope,
                registeredInScopeAssets));
        }

        return result;
    }
}
