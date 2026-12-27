using MiniExcelLibs;
using MiniExcelLibs.Attributes;
using MiniExcelLibs.OpenXml;

namespace InventoryPack.Features.Reports.Writers;

public sealed class XlsxInventoryReportWriter
{
    public const string ContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    internal const string SummarySheetName = "Зведення";
    internal const string ComparisonSheetName = "Порівняльна відомість";
    internal const string DiscrepanciesSheetName = "Розбіжності та чужі мітки";

    internal const int MaxExcelCellLength = 32_767;

    private const string SummarySectionColumn = "Розділ";
    private const string SummaryMetricColumn = "Показник";
    private const string SummaryValueColumn = "Значення";

    public byte[] Write(InventoryReconciliationReport report)
    {
        var summaryRows = BuildSummaryRows(report);

        var comparisonRows = report.Rows
            .Select(row => new ComparisonSheetRow
            {
                Mvo = SanitizeCellText(row.Mvo ?? "Не вказано"),
                Subaccount = SanitizeCellText(row.Subaccount),
                Code = SanitizeCellText(row.Code),
                Name = SanitizeCellText(row.Name),
                Unit = SanitizeCellText(row.Unit ?? string.Empty),
                ExpectedQuantity = row.ExpectedQuantity,
                RegisteredCount = row.RegisteredCount,
                ScannedCount = row.ScannedCount,
                Difference = row.Difference,
                Status = row.Status.ToUkrainian(),
                DiscrepancyReason = row.DiscrepancyReason?.ToUkrainian() ?? string.Empty
            })
            .ToList();

        List<DiscrepancySheetRow> discrepancyRows = [];

        foreach (var missing in report.MissingTags)
        {
            discrepancyRows.Add(new DiscrepancySheetRow
            {
                Type = "Відсутня мітка",
                Payload = SanitizeCellText(missing.Payload),
                Code = SanitizeCellText(missing.Code),
                Name = SanitizeCellText(missing.Name),
                RegisteredForMvo = SanitizeCellText(missing.RegisteredForMvo ?? "Не вказано"),
                EventTimestamp = ReportFormatting.FormatTimestamp(missing.AllocatedAt),
                Auditor = string.Empty,
                Detail = SanitizeCellText(ReportFormatting.FormatMissingTagDetail(missing))
            });
        }

        foreach (var scan in report.OutOfScopeScans)
        {
            discrepancyRows.Add(new DiscrepancySheetRow
            {
                Type = "Поза межами",
                Payload = SanitizeCellText(scan.Payload),
                Code = SanitizeCellText(scan.Code),
                Name = SanitizeCellText(scan.Name),
                RegisteredForMvo = SanitizeCellText(scan.RegisteredForMvo ?? "Не вказано"),
                EventTimestamp = ReportFormatting.FormatTimestamp(scan.ScannedAt),
                Auditor = SanitizeCellText(scan.ScannedByName),
                Detail = scan.Outcome.ToUkrainian()
            });
        }

        var sheets = new Dictionary<string, object>
        {
            [SummarySheetName] = summaryRows,
            [ComparisonSheetName] = comparisonRows
        };

        if (report.Options.IncludeMissingTags || report.Options.IncludeOutOfScope)
        {
            sheets[DiscrepanciesSheetName] = discrepancyRows;
        }

        var config = new OpenXmlConfiguration
        {
            AutoFilter = true,
            FreezeRowCount = 1,
            DynamicColumns =
            [
                new DynamicExcelColumn(SummarySectionColumn) { Width = 22 },
                new DynamicExcelColumn(SummaryMetricColumn) { Width = 44 },
                new DynamicExcelColumn(SummaryValueColumn) { Width = 56 }
            ]
        };

        using var stream = new MemoryStream();
        stream.SaveAs(sheets, configuration: config);
        return stream.ToArray();
    }

    private static List<Dictionary<string, object>> BuildSummaryRows(InventoryReconciliationReport report)
    {
        var session = report.Session;
        var summary = report.Summary;

        return
        [
            SummaryRow("Сесія", "Назва сесії", SanitizeCellText(session.Title)),
            SummaryRow("Сесія", "Статус", session.Status.ToUkrainian()),
            SummaryRow(
                "Сесія",
                "МВО",
                SanitizeCellText(ReportFormatting.FormatScopeSummary(session.ScopeMvos, "Усі МВО"))),
            SummaryRow(
                "Сесія",
                session.ScopeSubaccounts.Count > 1 ? "Субрахунки" : "Субрахунок",
                SanitizeCellText(ReportFormatting.FormatScopeSummary(session.ScopeSubaccounts, "Усі субрахунки"))),
            SummaryRow("Сесія", "Період", ReportFormatting.FormatSessionPeriod(session.StartedAt, session.CompletedAt)),
            SummaryRow("Сесія", "Відповідальний", SanitizeCellText(session.CreatedByName)),
            SummaryRow("Сесія", "Сформовано", ReportFormatting.FormatTimestamp(session.GeneratedAt)),
            SummaryRow("Параметри експорту", "Фільтри та сортування", ReportFormatting.FormatOptionsSummary(report.Options)),
            SummaryRow("Параметри експорту", "Показано рядків у відомості", report.Rows.Count),
            SummaryRow("Підсумки", "Усього позицій в області", summary.TotalInScopeItems),
            SummaryRow("Підсумки", "Промаркованих позицій", summary.LabeledItems),
            SummaryRow("Підсумки", "Позицій без міток", summary.UnlabeledItems),
            SummaryRow("Підсумки", "Збігається", summary.MatchedItems),
            SummaryRow("Підсумки", "Розбіжностей", summary.DiscrepancyItems),
            SummaryRow("Підсумки", "Розбіжності: не знайдено мітки", summary.MissingTagsDiscrepancyItems),
            SummaryRow("Підсумки", "Розбіжності: неповне маркування", summary.PartiallyLabeledDiscrepancyItems),
            SummaryRow("Підсумки", "Розбіжності: надлишок", summary.SurplusDiscrepancyItems),
            SummaryRow("Підсумки", "Зареєстровано міток", summary.TotalRegisteredTags),
            SummaryRow("Підсумки", "Відскановано міток (в області)", summary.TotalMatchedScans),
            SummaryRow("Підсумки", "Відсутніх міток", summary.MissingTagsCount),
            SummaryRow("Підсумки", "Відсутніх міток (друк не підтверджено)", summary.UnconfirmedPrintMissingTagsCount),
            SummaryRow("Підсумки", "Сканувань поза межами", summary.OutOfScopeScansCount)
        ];
    }

    private static Dictionary<string, object> SummaryRow(string section, string metric, object value)
    {
        return new Dictionary<string, object>
        {
            [SummarySectionColumn] = section,
            [SummaryMetricColumn] = metric,
            [SummaryValueColumn] = value
        };
    }

    private static string SanitizeCellText(string? value)
    {
        var sanitized = ReportFormatting.SanitizeSpreadsheetText(value);
        if (sanitized.Length <= MaxExcelCellLength)
        {
            return sanitized;
        }

        return string.Concat(sanitized.AsSpan(0, MaxExcelCellLength - 1), "…");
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

        [ExcelColumnName("Причина розбіжності")]
        [ExcelColumnWidth(24)]
        public string DiscrepancyReason { get; init; } = string.Empty;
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
        [ExcelColumnWidth(44)]
        public string Detail { get; init; } = string.Empty;
    }
}
