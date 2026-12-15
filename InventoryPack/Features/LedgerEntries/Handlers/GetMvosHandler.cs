using System.Globalization;
using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.LedgerEntries.Handlers;

public class GetMvosHandler(AppDbContext db)
{
    private static readonly StringComparer UkrainianComparer =
        StringComparer.Create(CultureInfo.GetCultureInfo("uk-UA"), ignoreCase: true);

    public async Task<IReadOnlyList<MvoSummaryDto>> HandleAsync(CancellationToken ct = default)
    {
        var rawMvos = await db.LedgerEntries
            .AsNoTracking()
            .Where(e => e.Mvo != null && e.Mvo.Trim() != "")
            .Select(e => e.Mvo!)
            .ToListAsync(ct);

        return rawMvos
            .Select(MvoNormalizer.Normalize)
            .OfType<string>()
            .GroupBy(mvo => mvo, StringComparer.OrdinalIgnoreCase)
            .Select(group => new MvoSummaryDto(
                Mvo: group
                    .GroupBy(v => v, StringComparer.Ordinal)
                    .OrderByDescending(v => v.Count())
                    .ThenBy(v => v.Key, StringComparer.Ordinal)
                    .First().Key,
                LedgerEntryCount: group.Count()))
            .OrderBy(item => item.Mvo, UkrainianComparer)
            .ThenBy(item => item.Mvo, StringComparer.Ordinal)
            .ToList();
    }
}
