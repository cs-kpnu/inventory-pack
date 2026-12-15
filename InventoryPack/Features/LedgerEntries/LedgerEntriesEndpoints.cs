using InventoryPack.Features.LedgerEntries.Handlers;

namespace InventoryPack.Features.LedgerEntries;

public static class LedgerEntriesEndpoints
{
    public static void MapLedgerEntriesEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/ledger-entries")
            .RequireAuthorization()
            .WithTags("LedgerEntries");

        group.MapGet("/", GetPagedAsync)
            .WithSummary("Get paginated accountant source rows with their codes");

        group.MapGet("/{id:guid}", GetByIdAsync)
            .WithSummary("Get a source row with its codes and registered assets");

        app.MapGet("/api/mvos", GetMvosAsync)
            .RequireAuthorization()
            .WithTags("LedgerEntries")
            .WithSummary("Get distinct MVOs with ledger entry counts");

        app.MapGet("/api/subaccounts", GetSubaccountsAsync)
            .RequireAuthorization()
            .WithTags("LedgerEntries")
            .WithSummary("Get distinct subaccounts with optional MVO filter");
    }

    private static async Task<IResult> GetPagedAsync(
        string? search,
        string? status,
        string? mvo,
        int? page,
        int? pageSize,
        GetLedgerEntriesHandler handler,
        CancellationToken ct)
    {
        var pageNumber = page ?? 1;
        var effectivePageSize = pageSize ?? 25;

        if (pageNumber < 1 || effectivePageSize is < 1 or > 100)
            return Results.BadRequest("Page must be >= 1 and pageSize must be between 1 and 100.");

        LedgerEntryStatus? filterStatus = null;
        if (!string.IsNullOrWhiteSpace(status) &&
            !string.Equals(status.Trim(), "all", StringComparison.OrdinalIgnoreCase))
        {
            if (!Enum.TryParse<LedgerEntryStatus>(status.Trim(), true, out var parsed))
                return Results.BadRequest(
                    $"Status must be 'all' or one of: {string.Join(", ", Enum.GetNames<LedgerEntryStatus>().Select(s => s.ToLowerInvariant()))}.");
            filterStatus = parsed;
        }

        var response = await handler.HandleAsync(search, filterStatus, mvo, pageNumber, effectivePageSize, ct);
        return Results.Ok(response);
    }

    private static async Task<IResult> GetMvosAsync(
        GetMvosHandler handler,
        CancellationToken ct)
    {
        var mvos = await handler.HandleAsync(ct);
        return Results.Ok(mvos);
    }

    private static async Task<IResult> GetSubaccountsAsync(
        string? mvo,
        GetSubaccountsHandler handler,
        CancellationToken ct)
    {
        var subaccounts = await handler.HandleAsync(mvo, ct);
        return Results.Ok(subaccounts);
    }

    private static async Task<IResult> GetByIdAsync(
        Guid id,
        GetLedgerEntryHandler handler,
        CancellationToken ct)
    {
        var detail = await handler.HandleAsync(id, ct);
        return detail is not null ? Results.Ok(detail) : Results.NotFound();
    }
}
