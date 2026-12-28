using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.LedgerEntries.Handlers;

public class GetSubaccountsHandler(AppDbContext db)
{
    public Task<IReadOnlyList<SubaccountSummaryDto>> HandleAsync(
        IReadOnlyList<string>? mvos,
        CancellationToken ct) =>
        HandleAsync(mvos: mvos, search: null, status: null, printStatus: null, ct: ct);

    public async Task<IReadOnlyList<SubaccountSummaryDto>> HandleAsync(
        IReadOnlyList<string>? mvos = null,
        string? search = null,
        LedgerEntryStatus? status = null,
        LedgerEntryPrintStatus? printStatus = null,
        CancellationToken ct = default)
    {
        var normalizedMvos = LedgerEntryFilterExtensions.NormalizeValues(mvos);

        var query = db.LedgerEntries
            .AsNoTracking()
            .Where(e => e.Subaccount.Trim() != "")
            .FilterBySearch(search)
            .WhereEqualsAnyIgnoreCase(e => e.Mvo, normalizedMvos, checkNotNull: true)
            .FilterByStatus(status)
            .FilterByPrintStatus(printStatus);

        var groupedRaw = await query
            .GroupBy(e => e.Subaccount)
            .Select(g => new
            {
                Value = g.Key,
                Count = g.Count()
            })
            .ToListAsync(ct);

        return groupedRaw
            .Select(x => (Normalized: x.Value.Trim(), x.Count))
            .Where(x => x.Normalized.Length > 0)
            .GroupBy(x => x.Normalized, StringComparer.OrdinalIgnoreCase)
            .Select(group => new SubaccountSummaryDto(
                Subaccount: group
                    .GroupBy(v => v.Normalized, StringComparer.Ordinal)
                    .Select(variant => new
                    {
                        Value = variant.Key,
                        Count = variant.Sum(x => x.Count)
                    })
                    .OrderByDescending(v => v.Count)
                    .ThenBy(v => v.Value, StringComparer.Ordinal)
                    .First().Value,
                LedgerEntryCount: group.Sum(x => x.Count)))
            .OrderBy(item => item.Subaccount, StringComparer.OrdinalIgnoreCase)
            .ThenBy(item => item.Subaccount, StringComparer.Ordinal)
            .ToList();
    }
}
