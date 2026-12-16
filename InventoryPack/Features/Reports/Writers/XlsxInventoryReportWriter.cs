using MiniExcelLibs;
using MiniExcelLibs.Attributes;
using MiniExcelLibs.OpenXml;

namespace InventoryPack.Features.Reports.Writers;

public sealed class XlsxInventoryReportWriter
{
    public const string ContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    private const string ComparisonSheetName = "Порівняльна відомість";
    private const string DiscrepanciesSheetName = "Розбіжності та чужі мітки";

    public byte[] Write(InventoryReconciliationReport report)
    {
        var comparisonRows = report.Rows
            .Select(row => new ComparisonSheetRow
            {
                Mvo = ReportFormatting.SanitizeSpreadsheetText(row.Mvo ?? "Не вказано"),
                Subaccount = ReportFormatting.SanitizeSpreadsheetText(row.Subaccount),
                Code = ReportFormatting.SanitizeSpreadsheetText(row.Code),
                Name = ReportFormatting.SanitizeSpreadsheetText(row.Name),
                Unit = ReportFormatting.SanitizeSpreadsheetText(row.Unit ?? string.Empty),
                ExpectedQuantity = row.ExpectedQuantity,
                RegisteredCount = row.RegisteredCount,
                ScannedCount = row.ScannedCount,
                Difference = row.Difference,
                Status = row.Status.ToUkrainian()
            })
            .ToList();

        List<DiscrepancySheetRow> discrepancyRows = [];

        foreach (var missing in report.MissingTags)
        {
            discrepancyRows.Add(new DiscrepancySheetRow
            {
                Type = "Відсутня мітка",
                Payload = ReportFormatting.SanitizeSpreadsheetText(missing.Payload),
                Code = ReportFormatting.SanitizeSpreadsheetText(missing.Code),
                Name = ReportFormatting.SanitizeSpreadsheetText(missing.Name),
                RegisteredForMvo = ReportFormatting.SanitizeSpreadsheetText(missing.RegisteredForMvo ?? "Не вказано"),
                EventTimestamp = ReportFormatting.FormatTimestamp(missing.AllocatedAt),
                Auditor = string.Empty,
                Detail = $"Субрахунок {ReportFormatting.SanitizeSpreadsheetText(missing.Subaccount)}"
            });
        }

        foreach (var scan in report.OutOfScopeScans)
        {
            discrepancyRows.Add(new DiscrepancySheetRow
            {
                Type = "Поза межами",
                Payload = ReportFormatting.SanitizeSpreadsheetText(scan.Payload),
                Code = ReportFormatting.SanitizeSpreadsheetText(scan.Code),
                Name = ReportFormatting.SanitizeSpreadsheetText(scan.Name),
                RegisteredForMvo = ReportFormatting.SanitizeSpreadsheetText(scan.RegisteredForMvo ?? "Не вказано"),
                EventTimestamp = ReportFormatting.FormatTimestamp(scan.ScannedAt),
                Auditor = ReportFormatting.SanitizeSpreadsheetText(scan.ScannedByName),
                Detail = scan.Outcome.ToUkrainian()
            });
        }

        var sheets = new Dictionary<string, object>
        {
            [ComparisonSheetName] = comparisonRows
        };

        if (report.Options.IncludeMissingTags || report.Options.IncludeOutOfScope)
        {
            sheets[DiscrepanciesSheetName] = discrepancyRows;
        }

        var config = new OpenXmlConfiguration
        {
            AutoFilter = true,
            FreezeRowCount = 1
        };

        using var stream = new MemoryStream();
        stream.SaveAs(sheets, configuration: config);
        return stream.ToArray();
    }

    private sealed class ComparisonSheetRow
    {
        [ExcelColumnName("МВО")]
        [ExcelColumnWidth(24)]
        public string Mvo { get; init; } = string.Empty;

        [ExcelColumnName("Субрахунок")]
        [ExcelColumnWidth(14)]
        public string Subaccount { get; init; } = string.Empty;

        [ExcelColumnName("Код")]
        [ExcelColumnWidth(18)]
        public string Code { get; init; } = string.Empty;

        [ExcelColumnName("Найменування")]
        [ExcelColumnWidth(42)]
        public string Name { get; init; } = string.Empty;

        [ExcelColumnName("Од.")]
        [ExcelColumnWidth(10)]
        public string Unit { get; init; } = string.Empty;

        [ExcelColumnName("За обліком")]
        [ExcelColumnWidth(13)]
        public decimal ExpectedQuantity { get; init; }

        [ExcelColumnName("Зареєстровано")]
        [ExcelColumnWidth(16)]
        public int RegisteredCount { get; init; }

        [ExcelColumnName("Відскановано")]
        [ExcelColumnWidth(15)]
        public int ScannedCount { get; init; }

        [ExcelColumnName("Δ Облік")]
        [ExcelColumnWidth(12)]
        public decimal? Difference { get; init; }

        [ExcelColumnName("Статус")]
        [ExcelColumnWidth(16)]
        public string Status { get; init; } = string.Empty;
    }

    private sealed class DiscrepancySheetRow
    {
        [ExcelColumnName("Тип")]
        [ExcelColumnWidth(18)]
        public string Type { get; init; } = string.Empty;

        [ExcelColumnName("Мітка (UA1)")]
        [ExcelColumnWidth(38)]
        public string Payload { get; init; } = string.Empty;

        [ExcelColumnName("Код")]
        [ExcelColumnWidth(18)]
        public string Code { get; init; } = string.Empty;

        [ExcelColumnName("Найменування")]
        [ExcelColumnWidth(40)]
        public string Name { get; init; } = string.Empty;

        [ExcelColumnName("МВО мітки")]
        [ExcelColumnWidth(24)]
        public string RegisteredForMvo { get; init; } = string.Empty;

        [ExcelColumnName("Дата / час")]
        [ExcelColumnWidth(20)]
        public string EventTimestamp { get; init; } = string.Empty;

        [ExcelColumnName("Сканував")]
        [ExcelColumnWidth(24)]
        public string Auditor { get; init; } = string.Empty;

        [ExcelColumnName("Причина / деталі")]
        [ExcelColumnWidth(22)]
        public string Detail { get; init; } = string.Empty;
    }
}
