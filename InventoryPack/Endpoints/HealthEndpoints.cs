using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Endpoints;

public static class HealthEndpoints
{
    public static void MapHealthEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/health");

        group.MapGet("/db", async (AppDbContext db) =>
        {
            var canConnect = await db.Database.CanConnectAsync();
            var applied = (await db.Database.GetAppliedMigrationsAsync()).ToList();
            var assetCount = await db.Assets.CountAsync();
            var ledgerEntryCount = await db.LedgerEntries.CountAsync();
            var rejectedCount = await db.RejectedRows.CountAsync();
            var rejectionIssueCount = await db.RejectionIssues.CountAsync();
            var rejectedRowIssueCount = await db.RejectedRowIssues.CountAsync();
            var userCount = await db.Users.CountAsync();
            var inventorySessionCount = await db.InventorySessions.CountAsync();
            var inventoryScanCount = await db.InventoryScans.CountAsync();

            return Results.Ok(new
            {
                provider = db.Database.ProviderName,
                connected = canConnect,
                appliedMigrations = applied,
                ledgerEntries = ledgerEntryCount,
                assets = assetCount,
                rejectedRows = rejectedCount,
                rejectionIssues = rejectionIssueCount,
                rejectedRowIssues = rejectedRowIssueCount,
                users = userCount,
                inventorySessions = inventorySessionCount,
                inventoryScans = inventoryScanCount
            });
        });
    }
}
