using System.Globalization;
using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.LedgerEntries.Handlers;

public class GetMvosHandler(AppDbContext db)
{
    private static readonly StringComparer UkrainianComparer =
        StringComparer.Create(CultureInfo.GetCultureInfo("uk-UA"), ignoreCase: true);

    public Task<IReadOnlyList<MvoSummaryDto>> HandleAsync(CancellationToken ct) =>
        HandleAsync(search: null, status: null, subaccounts: null, printStatus: null, ct: ct);

    public async Task<IReadOnlyList<MvoSummaryDto>> HandleAsync(
        string? search = null,
        LedgerEntryStatus? status = null,
        IReadOnlyList<string>? subaccounts = null,
        LedgerEntryPrintStatus? printStatus = null,
        CancellationToken ct = default)
    {
        var normalizedSubaccounts = LedgerEntryFilterExtensions.NormalizeValues(subaccounts);

        var query = db.LedgerEntries
            .AsNoTracking()
            .Where(e => e.Mvo != null && e.Mvo.Trim() != "")
            .FilterBySearch(search)
            .WhereEqualsAnyIgnoreCase(e => e.Subaccount, normalizedSubaccounts)
            .FilterByStatus(status)
            .FilterByPrintStatus(printStatus);

        var groupedRaw = await query
            .GroupBy(e => e.Mvo!)
            .Select(g => new
            {
                Value = g.Key,
                Count = g.Count()
            })
            .ToListAsync(ct);

        return groupedRaw
            .Select(x => (Normalized: MvoNormalizer.Normalize(x.Value), x.Count))
            .Where(x => x.Normalized is not null)
            .GroupBy(x => x.Normalized!, StringComparer.OrdinalIgnoreCase)
            .Select(group => new MvoSummaryDto(
                Mvo: group
                    .GroupBy(v => v.Normalized!, StringComparer.Ordinal)
                    .Select(variant => new
                    {
                        Value = variant.Key,
                        Count = variant.Sum(x => x.Count)
                    })
                    .OrderByDescending(v => v.Count)
                    .ThenBy(v => v.Value, StringComparer.Ordinal)
                    .First().Value,
                LedgerEntryCount: group.Sum(x => x.Count)))
            .OrderBy(item => item.Mvo, UkrainianComparer)
            .ThenBy(item => item.Mvo, StringComparer.Ordinal)
            .ToList();
    }
}
