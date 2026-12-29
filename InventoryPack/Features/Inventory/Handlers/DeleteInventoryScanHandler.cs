using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public abstract record DeleteInventoryScanResult
{
    public sealed record Deleted(InventorySessionSummaryDto Session) : DeleteInventoryScanResult;

    public sealed record NotFound(string Message) : DeleteInventoryScanResult;

    public sealed record Forbidden(string Message) : DeleteInventoryScanResult;

    public sealed record Conflict(string Message) : DeleteInventoryScanResult;
}

public sealed class DeleteInventoryScanHandler(AppDbContext db, TimeProvider timeProvider)
{
    public static readonly TimeSpan OperatorUndoWindow = TimeSpan.FromSeconds(30);

    public async Task<DeleteInventoryScanResult> HandleAsync(
        Guid sessionId,
        Guid scanId,
        Guid currentUserId,
        bool isAdmin,
        CancellationToken ct = default)
    {
        var session = await db.InventorySessions
            .Include(s => s.CreatedByUser)
            .FirstOrDefaultAsync(s => s.Id == sessionId, ct);

        if (session is null)
        {
            return new DeleteInventoryScanResult.NotFound("Сесію інвентаризації не знайдено.");
        }

        if (session.Status != InventorySessionStatus.Open)
        {
            return new DeleteInventoryScanResult.Conflict(
                "Інвентаризацію вже завершено. Скасувати скан можна лише у відкритій сесії.");
        }

        var scan = await db.InventoryScans
            .FirstOrDefaultAsync(s => s.Id == scanId && s.SessionId == sessionId, ct);

        if (scan is null)
        {
            return new DeleteInventoryScanResult.NotFound("Скан не знайдено.");
        }

        if (!isAdmin)
        {
            if (scan.ScannedByUserId != currentUserId)
            {
                return new DeleteInventoryScanResult.Forbidden(
                    "Скасувати чужий скан може лише адміністратор.");
            }

            var scannedAtUtc = scan.ScannedAt.Kind == DateTimeKind.Utc
                ? scan.ScannedAt
                : DateTime.SpecifyKind(scan.ScannedAt, DateTimeKind.Utc);
            var elapsed = timeProvider.GetUtcNow().UtcDateTime - scannedAtUtc;
            if (elapsed > OperatorUndoWindow)
            {
                return new DeleteInventoryScanResult.Forbidden(
                    "Час для самостійного скасування скану (30 с) вичерпано. Зверніться до адміністратора.");
            }
        }

        db.InventoryScans.Remove(scan);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            return new DeleteInventoryScanResult.NotFound("Скан не знайдено.");
        }

        var summary = await InventorySessionSummaryHelper.BuildSummaryAsync(db, session, ct);
        return new DeleteInventoryScanResult.Deleted(summary);
    }
}
