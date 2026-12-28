using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public sealed class ReopenInventorySessionHandler(AppDbContext db)
{
    public async Task<InventorySessionSummaryDto?> HandleAsync(Guid sessionId, CancellationToken ct = default)
    {
        var session = await db.InventorySessions
            .Include(s => s.CreatedByUser)
            .FirstOrDefaultAsync(s => s.Id == sessionId, ct);

        if (session is null)
        {
            return null;
        }

        if (session.Status == InventorySessionStatus.Completed)
        {
            session.Status = InventorySessionStatus.Open;
            session.CompletedAt = null;
            await db.SaveChangesAsync(ct);
        }

        return await InventorySessionSummaryHelper.BuildSummaryAsync(db, session, ct);
    }
}
