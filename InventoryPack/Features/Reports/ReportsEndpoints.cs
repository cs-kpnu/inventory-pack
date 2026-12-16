using InventoryPack.Features.Reports.Handlers;
using InventoryPack.Features.Reports.Writers;

namespace InventoryPack.Features.Reports;

public static class ReportsEndpoints
{
    public static IServiceCollection AddReportsFeature(this IServiceCollection services)
    {
        PdfInventoryReportWriter.EnsureInitialized();

        services.AddScoped<InventoryReportBuilder>();
        services.AddSingleton<XlsxInventoryReportWriter>();
        services.AddSingleton<CsvInventoryReportWriter>();
        services.AddSingleton<PdfInventoryReportWriter>();
        services.AddScoped<ExportInventoryReportHandler>();

        return services;
    }

    public static IEndpointRouteBuilder MapReportsEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/inventory-sessions")
            .RequireAuthorization()
            .WithTags("Reports");

        group.MapGet("/{id:guid}/report/export", ExportReportAsync)
            .WithSummary("Export an inventory session reconciliation report as xlsx, pdf, or csv");

        return app;
    }

    private static async Task<IResult> ExportReportAsync(
        Guid id,
        ExportInventoryReportHandler handler,
        string? format = "xlsx",
        bool excludeUnlabeled = true,
        bool onlyDiscrepancies = false,
        bool includeMissingTags = true,
        bool includeOutOfScope = true,
        string? sortBy = "status",
        CancellationToken ct = default)
    {
        var result = await handler.HandleAsync(
            id,
            format,
            excludeUnlabeled,
            onlyDiscrepancies,
            includeMissingTags,
            includeOutOfScope,
            sortBy,
            ct);

        return result switch
        {
            ExportInventoryReportResult.File file => Results.File(
                file.Content,
                file.ContentType,
                file.FileName),
            ExportInventoryReportResult.BadRequest badRequest => Results.BadRequest(
                new { error = badRequest.Message }),
            ExportInventoryReportResult.NotFound notFound => Results.NotFound(
                new { error = notFound.Message }),
            _ => Results.StatusCode(StatusCodes.Status500InternalServerError)
        };
    }
}
