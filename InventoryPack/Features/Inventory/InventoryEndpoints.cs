using InventoryPack.Features.Auth;
using InventoryPack.Features.Inventory.Handlers;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace InventoryPack.Features.Inventory;

public static class InventoryEndpoints
{
    internal const int MaxFilterValues = 100;

    public static IServiceCollection AddInventoryFeature(this IServiceCollection services)
    {
        services.TryAddSingleton(TimeProvider.System);
        services.AddScoped<CreateInventorySessionHandler>();
        services.AddScoped<GetInventorySessionsHandler>();
        services.AddScoped<GetInventorySessionHandler>();
        services.AddScoped<GetInventorySessionItemsHandler>();
        services.AddScoped<GetInventoryItemTagsHandler>();
        services.AddScoped<GetInventorySessionScansHandler>();
        services.AddScoped<CompleteInventorySessionHandler>();
        services.AddScoped<ReopenInventorySessionHandler>();
        services.AddScoped<RecordInventoryScanHandler>();
        services.AddScoped<DeleteInventoryScanHandler>();
        return services;
    }

    public static IEndpointRouteBuilder MapInventoryEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/inventory-sessions")
            .RequireAuthorization()
            .WithTags("Inventory");

        group.MapPost("/", CreateSessionAsync)
            .WithSummary("Create a new inventory session");

        group.MapGet("/", GetSessionsAsync)
            .WithSummary("List all inventory sessions ordered by most recent first");

        group.MapGet("/{id:guid}", GetSessionAsync)
            .WithSummary("Get inventory session details, progress counters, and scan feed");

        group.MapGet("/{id:guid}/items", GetSessionItemsAsync)
            .WithSummary("Get paginated reconciliation items for an inventory session");

        group.MapGet("/{id:guid}/items/{ledgerEntryId:guid}/tags", GetItemTagsAsync)
            .WithSummary("Get registered tags and scan statuses for a ledger entry in an inventory session");

        group.MapGet("/{id:guid}/scans", GetSessionScansAsync)
            .WithSummary("Get paginated scan feed for an inventory session");

        group.MapPost("/{id:guid}/scans", RecordScanAsync)
            .WithSummary("Record a QR tag scan for an open inventory session");

        group.MapDelete("/{sessionId:guid}/scans/{scanId:guid}", DeleteScanAsync)
            .WithSummary("Cancel a recorded scan in an open inventory session");

        group.MapPatch("/{id:guid}/complete", CompleteSessionAsync)
            .WithSummary("Mark an inventory session as completed");

        group.MapPost("/{id:guid}/reopen", ReopenSessionAsync)
            .RequireAuthorization(AuthServiceExtensions.AdminOnlyPolicy)
            .WithSummary("Reopen a completed inventory session (Admin only)");

        return app;
    }

    private static async Task<IResult> CreateSessionAsync(
        CreateInventorySessionRequest request,
        CreateInventorySessionHandler handler,
        HttpContext httpContext,
        CancellationToken ct)
    {
        var userId = httpContext.User.GetRequiredUserId();
        var result = await handler.HandleAsync(request, userId, ct);

        return result switch
        {
            CreateInventorySessionResult.Success success => Results.Created(
                $"/api/inventory-sessions/{success.Session.Id}",
                success.Session),
            CreateInventorySessionResult.BadRequest badRequest => Results.BadRequest(
                new { error = badRequest.Message }),
            _ => Results.StatusCode(StatusCodes.Status500InternalServerError)
        };
    }

    private static async Task<IResult> GetSessionsAsync(
        GetInventorySessionsHandler handler,
        CancellationToken ct)
    {
        var sessions = await handler.HandleAsync(ct);
        return Results.Ok(sessions);
    }

    private static async Task<IResult> GetSessionAsync(
        Guid id,
        GetInventorySessionHandler handler,
        CancellationToken ct)
    {
        var session = await handler.HandleAsync(id, ct);
        return session is not null
            ? Results.Ok(session)
            : Results.NotFound(new { error = "Сесію інвентаризації не знайдено." });
    }

    internal static async Task<IResult> GetSessionItemsAsync(
        Guid id,
        string? search,
        string? status,
        [FromQuery] string[]? mvo,
        [FromQuery] string[]? subaccount,
        string? sortBy,
        string? sortDir,
        int? page,
        int? pageSize,
        GetInventorySessionItemsHandler handler,
        CancellationToken ct)
    {
        var pageNumber = page ?? 1;
        var effectivePageSize = pageSize ?? 25;

        if (pageNumber < 1 || effectivePageSize is < 1 or > 100)
        {
            return Results.BadRequest(new
            {
                error = "Параметр page має бути >= 1, а pageSize — від 1 до 100."
            });
        }

        if (!TryParseReconciliationStatus(status, out var filterStatus))
        {
            return Results.BadRequest(new
            {
                error = "Параметр status має бути 'all' або одним із: missing, partial, found, unlabeled."
            });
        }

        if (!TryParseReconciliationSortBy(sortBy, out var parsedSortBy))
        {
            return Results.BadRequest(new
            {
                error = "Параметр sortBy має бути одним із: code, status, progress, name, mvo, subaccount, quantity."
            });
        }

        if (!TryParseSortDirection(sortDir, InventorySortDirection.Desc, out var parsedSortDir))
        {
            return Results.BadRequest(new
            {
                error = "Параметр sortDir має бути 'asc' або 'desc'."
            });
        }

        var normalizedMvos = InventoryScope.NormalizeList(mvo);
        var normalizedSubaccounts = InventoryScope.NormalizeList(subaccount);

        if (normalizedMvos.Count > MaxFilterValues || normalizedSubaccounts.Count > MaxFilterValues)
        {
            return Results.BadRequest(new
            {
                error = $"Допускається не більше {MaxFilterValues} унікальних значень для одного фільтра."
            });
        }

        var query = new InventoryReconciliationListQuery(
            search,
            filterStatus,
            normalizedMvos,
            normalizedSubaccounts,
            parsedSortBy,
            parsedSortDir,
            pageNumber,
            effectivePageSize);

        var response = await handler.HandleAsync(id, query, ct);
        return response is not null
            ? Results.Ok(response)
            : Results.NotFound(new { error = "Сесію інвентаризації не знайдено." });
    }

    internal static async Task<IResult> GetItemTagsAsync(
        Guid id,
        Guid ledgerEntryId,
        GetInventoryItemTagsHandler handler,
        CancellationToken ct)
    {
        var result = await handler.HandleAsync(id, ledgerEntryId, ct);

        return result switch
        {
            GetInventoryItemTagsResult.Success success => Results.Ok(success.Response),
            GetInventoryItemTagsResult.NotFound notFound => Results.NotFound(new { error = notFound.Message }),
            _ => Results.StatusCode(StatusCodes.Status500InternalServerError)
        };
    }

    internal static async Task<IResult> GetSessionScansAsync(
        Guid id,
        string? search,
        string? outcome,
        [FromQuery] string[]? scanner,
        [FromQuery] string[]? mvo,
        [FromQuery] string[]? subaccount,
        string? sortBy,
        string? sortDir,
        int? page,
        int? pageSize,
        GetInventorySessionScansHandler handler,
        CancellationToken ct)
    {
        var pageNumber = page ?? 1;
        var effectivePageSize = pageSize ?? 25;

        if (pageNumber < 1 || effectivePageSize is < 1 or > 100)
        {
            return Results.BadRequest(new
            {
                error = "Параметр page має бути >= 1, а pageSize — від 1 до 100."
            });
        }

        if (!TryParseScanFeedOutcome(outcome, out var filterOutcome))
        {
            return Results.BadRequest(new
            {
                error = "Параметр outcome має бути 'all', 'matched' або 'outofscope'."
            });
        }

        if (!TryParseScanFeedSortBy(sortBy, out var parsedSortBy))
        {
            return Results.BadRequest(new
            {
                error = "Параметр sortBy має бути 'scannedAt'."
            });
        }

        if (!TryParseSortDirection(sortDir, InventorySortDirection.Desc, out var parsedSortDir))
        {
            return Results.BadRequest(new
            {
                error = "Параметр sortDir має бути 'asc' або 'desc'."
            });
        }

        var normalizedScanners = InventoryScope.NormalizeList(scanner);
        var normalizedMvos = InventoryScope.NormalizeList(mvo);
        var normalizedSubaccounts = InventoryScope.NormalizeList(subaccount);

        if (normalizedScanners.Count > MaxFilterValues ||
            normalizedMvos.Count > MaxFilterValues ||
            normalizedSubaccounts.Count > MaxFilterValues)
        {
            return Results.BadRequest(new
            {
                error = $"Допускається не більше {MaxFilterValues} унікальних значень для одного фільтра."
            });
        }

        var query = new InventoryScanFeedQuery(
            search,
            filterOutcome,
            normalizedScanners,
            normalizedMvos,
            normalizedSubaccounts,
            parsedSortBy,
            parsedSortDir,
            pageNumber,
            effectivePageSize);

        var response = await handler.HandleAsync(id, query, ct);
        return response is not null
            ? Results.Ok(response)
            : Results.NotFound(new { error = "Сесію інвентаризації не знайдено." });
    }

    private static async Task<IResult> RecordScanAsync(
        Guid id,
        RecordInventoryScanRequest request,
        RecordInventoryScanHandler handler,
        HttpContext httpContext,
        CancellationToken ct)
    {
        var userId = httpContext.User.GetRequiredUserId();
        var result = await handler.HandleAsync(id, request, userId, ct);

        return result switch
        {
            RecordInventoryScanResult.Created created => Results.Created(
                $"/api/inventory-sessions/{id}",
                created.Response),
            RecordInventoryScanResult.Duplicate duplicate => Results.Ok(duplicate.Response),
            RecordInventoryScanResult.BadRequest badRequest => Results.BadRequest(
                new { error = badRequest.Message }),
            RecordInventoryScanResult.NotFound notFound => Results.NotFound(
                new { error = notFound.Message }),
            RecordInventoryScanResult.Conflict conflict => Results.Conflict(
                new { error = conflict.Message }),
            _ => Results.StatusCode(StatusCodes.Status500InternalServerError)
        };
    }

    private static async Task<IResult> DeleteScanAsync(
        Guid sessionId,
        Guid scanId,
        DeleteInventoryScanHandler handler,
        HttpContext httpContext,
        CancellationToken ct)
    {
        var currentUserId = httpContext.User.GetRequiredUserId();
        var isAdmin = httpContext.User.IsAdmin();
        var result = await handler.HandleAsync(sessionId, scanId, currentUserId, isAdmin, ct);

        return result switch
        {
            DeleteInventoryScanResult.Deleted deleted => Results.Ok(deleted.Session),
            DeleteInventoryScanResult.NotFound notFound => Results.NotFound(
                new { error = notFound.Message }),
            DeleteInventoryScanResult.Forbidden forbidden => Results.Json(
                new { error = forbidden.Message },
                statusCode: StatusCodes.Status403Forbidden),
            DeleteInventoryScanResult.Conflict conflict => Results.Conflict(
                new { error = conflict.Message }),
            _ => Results.StatusCode(StatusCodes.Status500InternalServerError)
        };
    }

    private static async Task<IResult> CompleteSessionAsync(
        Guid id,
        CompleteInventorySessionHandler handler,
        CancellationToken ct)
    {
        var session = await handler.HandleAsync(id, ct);
        return session is not null
            ? Results.Ok(session)
            : Results.NotFound(new { error = "Сесію інвентаризації не знайдено." });
    }

    private static async Task<IResult> ReopenSessionAsync(
        Guid id,
        ReopenInventorySessionHandler handler,
        CancellationToken ct)
    {
        var session = await handler.HandleAsync(id, ct);
        return session is null
            ? Results.NotFound(new { error = "Сесію інвентаризації не знайдено." })
            : Results.Ok(session);
    }

    private static bool TryParseReconciliationStatus(string? raw, out InventoryReconciliationStatus? status)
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
            case "missing":
                status = InventoryReconciliationStatus.Missing;
                return true;
            case "partial":
                status = InventoryReconciliationStatus.Partial;
                return true;
            case "found":
                status = InventoryReconciliationStatus.Found;
                return true;
            case "unlabeled":
                status = InventoryReconciliationStatus.Unlabeled;
                return true;
            default:
                status = null;
                return false;
        }
    }

    private static bool TryParseReconciliationSortBy(string? raw, out InventoryReconciliationSortBy sortBy)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            sortBy = InventoryReconciliationSortBy.Status;
            return true;
        }

        switch (raw.Trim().ToLowerInvariant())
        {
            case "code":
                sortBy = InventoryReconciliationSortBy.Code;
                return true;
            case "status":
                sortBy = InventoryReconciliationSortBy.Status;
                return true;
            case "progress":
                sortBy = InventoryReconciliationSortBy.Progress;
                return true;
            case "name":
                sortBy = InventoryReconciliationSortBy.Name;
                return true;
            case "mvo":
                sortBy = InventoryReconciliationSortBy.Mvo;
                return true;
            case "subaccount":
                sortBy = InventoryReconciliationSortBy.Subaccount;
                return true;
            case "quantity":
                sortBy = InventoryReconciliationSortBy.Quantity;
                return true;
            default:
                sortBy = default;
                return false;
        }
    }

    private static bool TryParseScanFeedOutcome(string? raw, out InventoryScanFeedOutcomeFilter? outcome)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            outcome = null;
            return true;
        }

        switch (raw.Trim().ToLowerInvariant())
        {
            case "all":
                outcome = null;
                return true;
            case "matched":
                outcome = InventoryScanFeedOutcomeFilter.Matched;
                return true;
            case "outofscope":
                outcome = InventoryScanFeedOutcomeFilter.OutOfScope;
                return true;
            default:
                outcome = null;
                return false;
        }
    }

    private static bool TryParseScanFeedSortBy(string? raw, out InventoryScanFeedSortBy sortBy)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            sortBy = InventoryScanFeedSortBy.ScannedAt;
            return true;
        }

        switch (raw.Trim().ToLowerInvariant())
        {
            case "scannedat":
                sortBy = InventoryScanFeedSortBy.ScannedAt;
                return true;
            default:
                sortBy = default;
                return false;
        }
    }

    private static bool TryParseSortDirection(
        string? raw,
        InventorySortDirection defaultDirection,
        out InventorySortDirection sortDir)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            sortDir = defaultDirection;
            return true;
        }

        switch (raw.Trim().ToLowerInvariant())
        {
            case "asc":
                sortDir = InventorySortDirection.Asc;
                return true;
            case "desc":
                sortDir = InventorySortDirection.Desc;
                return true;
            default:
                sortDir = default;
                return false;
        }
    }
}
