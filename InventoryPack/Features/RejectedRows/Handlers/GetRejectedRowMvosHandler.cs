using System.Globalization;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.RejectedRows.Handlers;

public class GetRejectedRowMvosHandler(AppDbContext db)
{
    private static readonly StringComparer UkrainianComparer =
        StringComparer.Create(CultureInfo.GetCultureInfo("uk-UA"), ignoreCase: true);

    public Task<IReadOnlyList<RejectedRowMvoSummaryDto>> HandleAsync(CancellationToken ct) =>
        HandleAsync(search: null, reason: null, subaccounts: null, ct: ct);

    public async Task<IReadOnlyList<RejectedRowMvoSummaryDto>> HandleAsync(
        string? search = null,
        RejectionReason? reason = null,
        IReadOnlyList<string>? subaccounts = null,
        CancellationToken ct = default)
    {
        var normalizedSubaccounts = RejectedRowFilterExtensions.NormalizeValues(subaccounts);

        var query = RejectedRowQueryHelper
            .BuildBaseQuery(db, search, [], normalizedSubaccounts)
            .Where(r => r.Mvo != null && r.Mvo.Trim() != "");
        query = RejectedRowQueryHelper.FilterByReason(query, reason);

        var groupedRaw = await query
            .GroupBy(r => r.Mvo!)
            .Select(g => new { Value = g.Key, Count = g.Count() })
            .ToListAsync(ct);

        return groupedRaw
            .Select(x => (Normalized: MvoNormalizer.Normalize(x.Value), x.Count))
            .Where(x => x.Normalized is not null)
            .GroupBy(x => x.Normalized!, StringComparer.OrdinalIgnoreCase)
            .Select(group => new RejectedRowMvoSummaryDto(
                Mvo: group
                    .GroupBy(v => v.Normalized!, StringComparer.Ordinal)
                    .Select(variant => new { Value = variant.Key, Count = variant.Sum(x => x.Count) })
                    .OrderByDescending(v => v.Count)
                    .ThenBy(v => v.Value, StringComparer.Ordinal)
                    .First().Value,
                RejectedRowCount: group.Sum(x => x.Count)))
            .OrderBy(item => item.Mvo, UkrainianComparer)
            .ThenBy(item => item.Mvo, StringComparer.Ordinal)
            .ToList();
    }
}
