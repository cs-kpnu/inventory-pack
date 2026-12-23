using System.Globalization;
using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.RejectedRows.Handlers;

public class GetRejectedRowSubaccountsHandler(AppDbContext db)
{
    private static readonly StringComparer UkrainianComparer =
        StringComparer.Create(CultureInfo.GetCultureInfo("uk-UA"), ignoreCase: true);

    public async Task<IReadOnlyList<RejectedRowSubaccountSummaryDto>> HandleAsync(
        IReadOnlyList<string>? mvos = null,
        CancellationToken ct = default)
    {
        var normalizedMvos = RejectedRowFilterExtensions.NormalizeValues(mvos);

        var query = db.RejectedRows
            .AsNoTracking()
            .Where(r => r.Subaccount != null && r.Subaccount.Trim() != "")
            .WhereEqualsAnyIgnoreCase(r => r.Mvo, normalizedMvos, checkNotNull: true);

        var groupedRaw = await query
            .GroupBy(r => r.Subaccount!)
            .Select(g => new { Value = g.Key, Count = g.Count() })
            .ToListAsync(ct);

        return groupedRaw
            .Select(x => (Normalized: x.Value.Trim(), x.Count))
            .Where(x => x.Normalized.Length > 0)
            .GroupBy(x => x.Normalized, StringComparer.OrdinalIgnoreCase)
            .Select(group => new RejectedRowSubaccountSummaryDto(
                Subaccount: group
                    .GroupBy(v => v.Normalized, StringComparer.Ordinal)
                    .Select(variant => new { Value = variant.Key, Count = variant.Sum(x => x.Count) })
                    .OrderByDescending(v => v.Count)
                    .ThenBy(v => v.Value, StringComparer.Ordinal)
                    .First().Value,
                RejectedRowCount: group.Sum(x => x.Count)))
            .OrderBy(item => item.Subaccount, UkrainianComparer)
            .ThenBy(item => item.Subaccount, StringComparer.Ordinal)
            .ToList();
    }
}
