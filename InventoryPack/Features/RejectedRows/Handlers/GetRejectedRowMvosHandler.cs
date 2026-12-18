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
        var rawMvos = await db.RejectedRows
            .AsNoTracking()
            .Where(r => r.Mvo != null && r.Mvo.Trim() != "")
            .Select(r => r.Mvo!)
            .ToListAsync(ct);

        return rawMvos
            .Select(MvoNormalizer.Normalize)
            .OfType<string>()
            .GroupBy(mvo => mvo, StringComparer.OrdinalIgnoreCase)
            .Select(group => new RejectedRowMvoSummaryDto(
                Mvo: group
                    .GroupBy(v => v, StringComparer.Ordinal)
                    .OrderByDescending(v => v.Count())
                    .ThenBy(v => v.Key, StringComparer.Ordinal)
                    .First().Key,
                RejectedRowCount: group.Count()))
            .OrderBy(item => item.Mvo, UkrainianComparer)
            .ThenBy(item => item.Mvo, StringComparer.Ordinal)
            .ToList();
    }
}
