using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Assets.Handlers;

public abstract record UpdatePrintConfirmationResult
{
    public sealed record Success(IReadOnlyList<AssetPrintConfirmationDto> Assets) : UpdatePrintConfirmationResult;

    public sealed record BadRequest(string Message) : UpdatePrintConfirmationResult;

    public sealed record NotFound(string Message) : UpdatePrintConfirmationResult;
}

public class UpdatePrintConfirmationHandler(AppDbContext db)
{
    public async Task<UpdatePrintConfirmationResult> HandleAsync(
        UpdatePrintConfirmationRequest request, CancellationToken ct = default)
    {
        if (request.AssetIds is not { Count: > 0 and <= 10000 } || request.AssetIds.Contains(Guid.Empty))
            return new UpdatePrintConfirmationResult.BadRequest("Provide 1–10000 nonempty asset IDs.");

        if (request.Printed is null)
            return new UpdatePrintConfirmationResult.BadRequest("Printed must be explicitly true or false.");

        var ids = request.AssetIds.Distinct().ToList();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var assets = await db.Assets.Where(a => ids.Contains(a.Id)).ToListAsync(ct);
        if (assets.Count != ids.Count)
            return new UpdatePrintConfirmationResult.NotFound("One or more assets were not found. No marks were changed.");

        var now = DateTime.UtcNow;
        foreach (var asset in assets)
            // Repeated confirmation preserves the original timestamp, including after a lost response.
            asset.PrintConfirmedAt = request.Printed.Value ? asset.PrintConfirmedAt ?? now : null;

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return new UpdatePrintConfirmationResult.Success(assets.OrderBy(a => a.Id)
            .Select(a => new AssetPrintConfirmationDto(a.Id, a.PrintConfirmedAt is { } confirmedAt
                ? DateTime.SpecifyKind(confirmedAt, DateTimeKind.Utc)
                : null)).ToList());
    }
}
