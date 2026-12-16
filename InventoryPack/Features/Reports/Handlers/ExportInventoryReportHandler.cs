using InventoryPack.Features.Reports.Writers;

namespace InventoryPack.Features.Reports.Handlers;

public abstract record ExportInventoryReportResult
{
    public sealed record File(byte[] Content, string ContentType, string FileName) : ExportInventoryReportResult;
    public sealed record BadRequest(string Message) : ExportInventoryReportResult;
    public sealed record NotFound(string Message) : ExportInventoryReportResult;
}

public sealed class ExportInventoryReportHandler(
    InventoryReportBuilder reportBuilder,
    XlsxInventoryReportWriter xlsxWriter,
    CsvInventoryReportWriter csvWriter,
    PdfInventoryReportWriter pdfWriter)
{
    public async Task<ExportInventoryReportResult> HandleAsync(
        Guid sessionId,
        string? format,
        bool excludeUnlabeled,
        bool onlyDiscrepancies,
        bool includeMissingTags = true,
        bool includeOutOfScope = true,
        string? sortBy = "status",
        CancellationToken ct = default)
    {
        var normalizedFormat = string.IsNullOrWhiteSpace(format)
            ? "xlsx"
            : format.Trim().ToLowerInvariant();

        if (normalizedFormat is not ("xlsx" or "pdf" or "csv"))
        {
            return new ExportInventoryReportResult.BadRequest(
                "Непідтримуваний формат звіту. Доступні формати: xlsx, pdf, csv.");
        }

        if (!TryParseSortBy(sortBy, out var parsedSortBy))
        {
            return new ExportInventoryReportResult.BadRequest(
                "Непідтримуваний параметр сортування. Доступні значення: status, code, name.");
        }

        var options = new InventoryReportOptions(
            ExcludeUnlabeled: excludeUnlabeled,
            OnlyDiscrepancies: onlyDiscrepancies,
            IncludeMissingTags: includeMissingTags,
            IncludeOutOfScope: includeOutOfScope,
            SortBy: parsedSortBy);

        var report = await reportBuilder.BuildAsync(sessionId, options, ct);

        if (report is null)
        {
            return new ExportInventoryReportResult.NotFound("Сесію інвентаризації не знайдено.");
        }

        var shortId = sessionId.ToString("N")[..8];

        return normalizedFormat switch
        {
            "xlsx" => new ExportInventoryReportResult.File(
                xlsxWriter.Write(report),
                XlsxInventoryReportWriter.ContentType,
                $"inventory-report-{shortId}.xlsx"),
            "pdf" => new ExportInventoryReportResult.File(
                pdfWriter.Write(report),
                PdfInventoryReportWriter.ContentType,
                $"inventory-report-{shortId}.pdf"),
            "csv" => new ExportInventoryReportResult.File(
                csvWriter.Write(report),
                CsvInventoryReportWriter.ContentType,
                $"inventory-report-{shortId}.csv"),
            _ => new ExportInventoryReportResult.BadRequest(
                "Непідтримуваний формат звіту. Доступні формати: xlsx, pdf, csv.")
        };
    }

    private static bool TryParseSortBy(string? raw, out InventoryReportSortBy sortBy)
    {
        var normalized = string.IsNullOrWhiteSpace(raw)
            ? "status"
            : raw.Trim().ToLowerInvariant();

        switch (normalized)
        {
            case "status":
                sortBy = InventoryReportSortBy.Status;
                return true;
            case "code":
            case "subaccount":
                sortBy = InventoryReportSortBy.Code;
                return true;
            case "name":
                sortBy = InventoryReportSortBy.Name;
                return true;
            default:
                sortBy = InventoryReportSortBy.Status;
                return false;
        }
    }
}
