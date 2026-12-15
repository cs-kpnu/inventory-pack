using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.LedgerEntries.Handlers;

public class GetSubaccountsHandler(AppDbContext db)
{
    public async Task<IReadOnlyList<SubaccountSummaryDto>> HandleAsync(
        string? mvo = null,
        CancellationToken ct = default)
    {
        var query = db.LedgerEntries
            .AsNoTracking()
            .Where(e => e.Subaccount.Trim() != "");

        var normalizedMvo = MvoNormalizer.Normalize(mvo);
        if (normalizedMvo is not null)
        {
            query = query.Where(e =>
                e.Mvo != null &&
                SqliteCustomFunctions.EqualsIgnoreCase(e.Mvo, normalizedMvo));
        }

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
