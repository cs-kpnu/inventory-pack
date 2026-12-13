using InventoryPack.Features.Auth;
using InventoryPack.Features.Inventory.Handlers;

namespace InventoryPack.Features.Inventory;

public static class InventoryEndpoints
{
    public static IServiceCollection AddInventoryFeature(this IServiceCollection services)
    {
        services.AddScoped<CreateInventorySessionHandler>();
        services.AddScoped<GetInventorySessionsHandler>();
        services.AddScoped<GetInventorySessionHandler>();
        services.AddScoped<CompleteInventorySessionHandler>();
        return services;
    }

    public static IEndpointRouteBuilder MapInventoryEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/inventory-sessions")
            .WithTags("Inventory");

        group.MapPost("/", CreateSessionAsync)
            .WithSummary("Create a new inventory session");

        group.MapGet("/", GetSessionsAsync)
            .WithSummary("List all inventory sessions ordered by most recent first");

        group.MapGet("/{id:guid}", GetSessionAsync)
            .WithSummary("Get inventory session details, progress counters, and scan feed");

        group.MapPatch("/{id:guid}/complete", CompleteSessionAsync)
            .WithSummary("Mark an inventory session as completed");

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
}
