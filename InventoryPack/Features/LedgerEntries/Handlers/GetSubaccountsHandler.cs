using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.LedgerEntries.Handlers;

public class GetSubaccountsHandler(AppDbContext db)
{
    public async Task<IReadOnlyList<SubaccountSummaryDto>> HandleAsync(
        IReadOnlyList<string>? mvos = null,
        CancellationToken ct = default)
    {
        var normalizedMvos = LedgerEntryFilterExtensions.NormalizeValues(mvos);

        var query = db.LedgerEntries
            .AsNoTracking()
            .Where(e => e.Subaccount.Trim() != "")
            .WhereEqualsAnyIgnoreCase(e => e.Mvo, normalizedMvos, checkNotNull: true);

        var rawSubaccounts = await query
            .Select(e => e.Subaccount)
            .ToListAsync(ct);

        return rawSubaccounts
            .Select(sub => sub.Trim())
            .Where(sub => sub.Length > 0)
            .GroupBy(sub => sub, StringComparer.OrdinalIgnoreCase)
            .Select(group => new SubaccountSummaryDto(
                Subaccount: group
                    .GroupBy(v => v, StringComparer.Ordinal)
                    .OrderByDescending(v => v.Count())
                    .ThenBy(v => v.Key, StringComparer.Ordinal)
                    .First().Key,
                LedgerEntryCount: group.Count()))
            .OrderBy(item => item.Subaccount, StringComparer.OrdinalIgnoreCase)
            .ThenBy(item => item.Subaccount, StringComparer.Ordinal)
            .ToList();
    }
}
