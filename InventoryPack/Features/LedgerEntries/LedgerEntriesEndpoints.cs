using InventoryPack.Features.LedgerEntries.Handlers;
using Microsoft.AspNetCore.Mvc;

namespace InventoryPack.Features.LedgerEntries;

public static class LedgerEntriesEndpoints
{
    internal const int MaxFilterValues = 100;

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
            .WithSummary("Get distinct MVOs with optional search, status, printStatus, and subaccount cross-filters");

        app.MapGet("/api/subaccounts", GetSubaccountsAsync)
            .RequireAuthorization()
            .WithTags("LedgerEntries")
            .WithSummary("Get distinct subaccounts with optional MVO, search, status, and printStatus cross-filters");
    }

    internal static async Task<IResult> GetPagedAsync(
        string? search,
        string? status,
        [FromQuery] string[]? mvo,
        [FromQuery] string[]? subaccount,
        string? sortBy,
        string? sortDir,
        int? page,
        int? pageSize,
        GetLedgerEntriesHandler handler,
        CancellationToken ct,
        string? printStatus = null)
    {
        var pageNumber = page ?? 1;
        var effectivePageSize = pageSize ?? 25;

        if (pageNumber < 1 || effectivePageSize is < 1 or > 100)
        {
            return Results.BadRequest("Page must be >= 1 and pageSize must be between 1 and 100.");
        }

        if (!TryParseStatus(status, out var filterStatus))
        {
            return Results.BadRequest("Status must be 'all' or one of: unregistered, partial, registered.");
        }

        if (!TryParsePrintStatus(printStatus, out var filterPrintStatus))
        {
            return Results.BadRequest("printStatus must be 'all' or one of: unprinted, partial, printed.");
        }

        if (!TryParseSortBy(sortBy, out var parsedSortBy))
        {
            return Results.BadRequest("sortBy must be one of: rowNumber, subaccount, name, mvo, quantity.");
        }

        if (!TryParseSortDirection(sortDir, out var parsedSortDir))
        {
            return Results.BadRequest("sortDir must be 'asc' or 'desc'.");
        }

        var normalizedMvos = LedgerEntryFilterExtensions.NormalizeValues(mvo);
        var normalizedSubaccounts = LedgerEntryFilterExtensions.NormalizeValues(subaccount);

        if (normalizedMvos.Count > MaxFilterValues || normalizedSubaccounts.Count > MaxFilterValues)
        {
            return Results.BadRequest($"At most {MaxFilterValues} distinct filter values are allowed per parameter.");
        }

        var query = new LedgerEntryListQuery(
            search,
            filterStatus,
            normalizedMvos,
            normalizedSubaccounts,
            parsedSortBy,
            parsedSortDir,
            pageNumber,
            effectivePageSize,
            filterPrintStatus);

        var response = await handler.HandleAsync(query, ct);
        return Results.Ok(response);
    }

    internal static async Task<IResult> GetMvosAsync(
        string? search,
        string? status,
        [FromQuery] string[]? subaccount,
        GetMvosHandler handler,
        CancellationToken ct,
        string? printStatus = null)
    {
        if (!TryParseStatus(status, out var filterStatus))
        {
            return Results.BadRequest("Status must be 'all' or one of: unregistered, partial, registered.");
        }

        if (!TryParsePrintStatus(printStatus, out var filterPrintStatus))
        {
            return Results.BadRequest("printStatus must be 'all' or one of: unprinted, partial, printed.");
        }

        var normalizedSubaccounts = LedgerEntryFilterExtensions.NormalizeValues(subaccount);
        if (normalizedSubaccounts.Count > MaxFilterValues)
        {
            return Results.BadRequest($"At most {MaxFilterValues} distinct filter values are allowed per parameter.");
        }

        var mvos = await handler.HandleAsync(search, filterStatus, normalizedSubaccounts, filterPrintStatus, ct);
        return Results.Ok(mvos);
    }

    internal static async Task<IResult> GetSubaccountsAsync(
        [FromQuery] string[]? mvo,
        string? search,
        string? status,
        GetSubaccountsHandler handler,
        CancellationToken ct,
        string? printStatus = null)
    {
        if (!TryParseStatus(status, out var filterStatus))
        {
            return Results.BadRequest("Status must be 'all' or one of: unregistered, partial, registered.");
        }

        if (!TryParsePrintStatus(printStatus, out var filterPrintStatus))
        {
            return Results.BadRequest("printStatus must be 'all' or one of: unprinted, partial, printed.");
        }

        var normalizedMvos = LedgerEntryFilterExtensions.NormalizeValues(mvo);
        if (normalizedMvos.Count > MaxFilterValues)
        {
            return Results.BadRequest($"At most {MaxFilterValues} distinct filter values are allowed per parameter.");
        }

        var subaccounts = await handler.HandleAsync(normalizedMvos, search, filterStatus, filterPrintStatus, ct);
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

    private static bool TryParseStatus(string? raw, out LedgerEntryStatus? status)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            status = null;
            return true;
        }

        switch (raw.Trim().ToLowerInvariant())
        {
            case "all":
                status = null;
                return true;
            case "unregistered":
                status = LedgerEntryStatus.Unregistered;
                return true;
            case "partial":
                status = LedgerEntryStatus.Partial;
                return true;
            case "registered":
                status = LedgerEntryStatus.Registered;
                return true;
            default:
                status = null;
                return false;
        }
    }

    private static bool TryParsePrintStatus(string? raw, out LedgerEntryPrintStatus? printStatus)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            printStatus = null;
            return true;
        }

        switch (raw.Trim().ToLowerInvariant())
        {
            case "all":
                printStatus = null;
                return true;
            case "unprinted":
                printStatus = LedgerEntryPrintStatus.Unprinted;
                return true;
            case "partial":
                printStatus = LedgerEntryPrintStatus.Partial;
                return true;
            case "printed":
                printStatus = LedgerEntryPrintStatus.Printed;
                return true;
            default:
                printStatus = null;
                return false;
        }
    }

    private static bool TryParseSortBy(string? raw, out LedgerEntrySortBy sortBy)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            sortBy = LedgerEntrySortBy.RowNumber;
            return true;
        }

        switch (raw.Trim().ToLowerInvariant())
        {
            case "rownumber":
                sortBy = LedgerEntrySortBy.RowNumber;
                return true;
            case "subaccount":
                sortBy = LedgerEntrySortBy.Subaccount;
                return true;
            case "name":
                sortBy = LedgerEntrySortBy.Name;
                return true;
            case "mvo":
                sortBy = LedgerEntrySortBy.Mvo;
                return true;
            case "quantity":
                sortBy = LedgerEntrySortBy.Quantity;
                return true;
            default:
                sortBy = default;
                return false;
        }
    }

    private static bool TryParseSortDirection(string? raw, out SortDirection sortDir)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            sortDir = SortDirection.Asc;
            return true;
        }

        switch (raw.Trim().ToLowerInvariant())
        {
            case "asc":
                sortDir = SortDirection.Asc;
                return true;
            case "desc":
                sortDir = SortDirection.Desc;
                return true;
            default:
                sortDir = default;
                return false;
        }
    }
}
