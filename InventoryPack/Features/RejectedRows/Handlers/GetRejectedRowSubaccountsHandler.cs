using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.RejectedRows.Handlers;

public class GetRejectedRowSubaccountsHandler(AppDbContext db)
{
    public async Task<IReadOnlyList<RejectedRowSubaccountSummaryDto>> HandleAsync(
        IReadOnlyList<string>? mvos = null,
        CancellationToken ct = default)
    {
        var normalizedMvos = RejectedRowFilterExtensions.NormalizeValues(mvos);

        var query = db.RejectedRows
            .AsNoTracking()
            .Where(r => r.Subaccount != null && r.Subaccount.Trim() != "")
            .WhereEqualsAnyIgnoreCase(r => r.Mvo, normalizedMvos, checkNotNull: true);

        var rawSubaccounts = await query
            .Select(r => r.Subaccount!)
            .ToListAsync(ct);

        return rawSubaccounts
            .Select(sub => sub.Trim())
            .Where(sub => sub.Length > 0)
            .GroupBy(sub => sub, StringComparer.OrdinalIgnoreCase)
            .Select(group => new RejectedRowSubaccountSummaryDto(
                Subaccount: group
                    .GroupBy(v => v, StringComparer.Ordinal)
                    .OrderByDescending(v => v.Count())
                    .ThenBy(v => v.Key, StringComparer.Ordinal)
                    .First().Key,
                RejectedRowCount: group.Count()))
            .OrderBy(item => item.Subaccount, StringComparer.OrdinalIgnoreCase)
            .ThenBy(item => item.Subaccount, StringComparer.Ordinal)
            .ToList();
    }
}
