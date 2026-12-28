using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public sealed class CompleteInventorySessionHandler(AppDbContext db)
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

        if (session.Status == InventorySessionStatus.Open)
        {
            session.Status = InventorySessionStatus.Completed;
            session.CompletedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
        }

        return await InventorySessionSummaryHelper.BuildSummaryAsync(db, session, ct);
    }
}
