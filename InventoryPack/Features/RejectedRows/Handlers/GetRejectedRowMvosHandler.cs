using System.Globalization;
using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.RejectedRows.Handlers;

public class GetRejectedRowMvosHandler(AppDbContext db)
{
    private static readonly StringComparer UkrainianComparer =
        StringComparer.Create(CultureInfo.GetCultureInfo("uk-UA"), ignoreCase: true);

    public async Task<IReadOnlyList<RejectedRowMvoSummaryDto>> HandleAsync(CancellationToken ct = default)
    {
        var groupedRaw = await db.RejectedRows
            .AsNoTracking()
            .Where(r => r.Mvo != null && r.Mvo.Trim() != "")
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
