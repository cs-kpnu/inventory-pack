using System.Globalization;
using System.Text;

namespace InventoryPack.Features.Reports.Writers;

public sealed class CsvInventoryReportWriter
{
    public const string ContentType = "text/csv; charset=utf-8";

    private const char Delimiter = ';';
    private const string MissingTagsSeparator = " | ";

    private static readonly UTF8Encoding Utf8WithBom = new(encoderShouldEmitUTF8Identifier: true);

    private static readonly string[] Headers =
    [
        "МВО",
        "Субрахунок",
        "Код",
        "Найменування",
        "Од.",
        "За обліком",
        "Зареєстровано",
        "Відскановано",
        "Δ Облік",
        "Статус",
        "Причина розбіжності",
        "Відсутні мітки (UA1)"
    ];

    public byte[] Write(InventoryReconciliationReport report)
    {
        using var stream = new MemoryStream();
        using (var writer = new StreamWriter(stream, Utf8WithBom, leaveOpen: true))
        {
            writer.NewLine = "\r\n";
            WriteRow(writer, Headers);

            foreach (var row in report.Rows)
            {
                var missingPayloads = report.Options.IncludeMissingTags && row.MissingAssets.Count > 0
                    ? string.Join(MissingTagsSeparator, row.MissingAssets.Select(ReportFormatting.FormatMissingTagForCsv))
                    : string.Empty;

                WriteRow(writer,
                [
                    ReportFormatting.SanitizeSpreadsheetText(row.Mvo ?? "Не вказано"),
                    ReportFormatting.SanitizeSpreadsheetText(row.Subaccount),
                    ReportFormatting.SanitizeSpreadsheetText(row.Code),
                    ReportFormatting.SanitizeSpreadsheetText(row.Name),
                    ReportFormatting.SanitizeSpreadsheetText(row.Unit ?? string.Empty),
                    ReportFormatting.FormatQuantity(row.ExpectedQuantity),
                    row.RegisteredCount.ToString(CultureInfo.InvariantCulture),
                    row.ScannedCount.ToString(CultureInfo.InvariantCulture),
                    row.Difference is { } diff
                        ? ReportFormatting.FormatQuantity(diff)
                        : string.Empty,
                    row.Status.ToUkrainian(),
                    row.DiscrepancyReason?.ToUkrainian() ?? string.Empty,
                    ReportFormatting.SanitizeSpreadsheetText(missingPayloads)
                ]);
            }
        }

        return stream.ToArray();
    }

    private static void WriteRow(TextWriter writer, string[] fields)
    {
        for (var i = 0; i < fields.Length; i++)
        {
            if (i > 0)
            {
                writer.Write(Delimiter);
            }

            writer.Write(EscapeField(fields[i]));
        }

        writer.WriteLine();
    }

    private static string EscapeField(string value)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }

        var requiresQuoting = value.Contains(Delimiter, StringComparison.Ordinal)
            || value.Contains('"', StringComparison.Ordinal)
            || value.Contains('\r', StringComparison.Ordinal)
            || value.Contains('\n', StringComparison.Ordinal);

        if (!requiresQuoting)
        {
            return value;
        }

        return "\"" + value.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"";
    }
}
