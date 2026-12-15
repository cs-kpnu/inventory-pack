using System.Globalization;
using MiniExcelLibs;

namespace InventoryPack.Features.Assets.Import.Excel;

public static class ExcelAssetParser
{
    public static bool TryExtractCodeSuffix(
        string title,
        out string name,
        out IReadOnlyList<string> codes)
    {
        name = title;
        codes = [];

        var trimmed = title.Trim();
        if (!trimmed.EndsWith(')'))
            return false;

        var openParenIndex = trimmed.LastIndexOf('(');
        if (openParenIndex < 0)
            return false;

        var suffixContent = trimmed.Substring(openParenIndex + 1, trimmed.Length - openParenIndex - 2);
        if (string.IsNullOrWhiteSpace(suffixContent))
            return false;

        var tokenStrings = suffixContent.Split(',');
        var extractedCodes = new List<string>(tokenStrings.Length);

        foreach (var rawToken in tokenStrings)
        {
            var token = rawToken.Trim();
            if (token.Length is < 6 or > 32)
                return false;

            if (!token.All(char.IsAsciiDigit))
                return false;

            extractedCodes.Add(token);
        }

        if (extractedCodes.Count == 0)
            return false;

        name = trimmed[..openParenIndex].Trim();
        codes = extractedCodes;
        return true;
    }

    private static bool IsBlankQuantity(object? rawQuantity)
    {
        return rawQuantity is null || (rawQuantity is string s && string.IsNullOrWhiteSpace(s));
    }

    internal static decimal? ParseQuantity(object? rawQuantity)
    {
        return rawQuantity switch
        {
            null => null,
            decimal d => d,
            double d when !double.IsNaN(d) && !double.IsInfinity(d) => TryConvertToDecimal(d),
            float f when !float.IsNaN(f) && !float.IsInfinity(f) => TryConvertToDecimal(f),
            int i => i,
            long l => l,
            short s => s,
            byte b => b,
            uint ui => ui,
            ulong ul => ul,
            ushort us => us,
            sbyte sb => sb,
            string text => ParseQuantityString(text),
            _ => null
        };
    }

    private static decimal? TryConvertToDecimal(double value)
    {
        try
        {
            return Convert.ToDecimal(value);
        }
        catch (OverflowException)
        {
            return null;
        }
    }

    private static decimal? ParseQuantityString(string text)
    {
        var normalized = text.Trim();
        if (normalized.Length == 0)
            return null;

        normalized = normalized
            .Replace(" ", string.Empty, StringComparison.Ordinal)
            .Replace("\u00A0", string.Empty, StringComparison.Ordinal)
            .Replace("\u202F", string.Empty, StringComparison.Ordinal)
            .Replace(',', '.');

        return decimal.TryParse(
            normalized,
            NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture,
            out var parsed)
            ? parsed
            : null;
    }

    private static bool IsBlankRow(ExcelAssetRow row)
    {
        return string.IsNullOrWhiteSpace(row.Title)
               && IsBlankQuantity(row.Quantity)
               && string.IsNullOrWhiteSpace(row.Mvo)
               && string.IsNullOrWhiteSpace(row.Subaccount)
               && string.IsNullOrWhiteSpace(row.Unit);
    }

    private static bool IsReportHeaderOrDivider(ExcelAssetRow row)
    {
        if (IsBlankRow(row))
            return true;

        if (IsSummaryText(row.Title) || IsSummaryText(row.Mvo))
            return true;

        var title = row.Title?.Trim();
        if (string.IsNullOrEmpty(title))
            return false;

        if (title.Contains("Найменування", StringComparison.OrdinalIgnoreCase))
            return true;

        return title.StartsWith("---", StringComparison.Ordinal);
    }

    private static bool IsSummaryText(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
            return false;

        var trimmed = text.Trim();
        return trimmed.StartsWith("Всього", StringComparison.OrdinalIgnoreCase) ||
               trimmed.StartsWith("- Всього", StringComparison.OrdinalIgnoreCase) ||
               trimmed.StartsWith("Разом", StringComparison.OrdinalIgnoreCase) ||
               trimmed.StartsWith("- Разом", StringComparison.OrdinalIgnoreCase);
    }

    public static List<ParsedAssetRow> Parse(Stream stream)
    {
        var rows = new List<ParsedAssetRow>();
        var rowNumber = 0;

        foreach (var row in stream.Query<ExcelAssetRow>(hasHeader: false))
        {
            rowNumber++;

            if (IsReportHeaderOrDivider(row))
                continue;

            var rawTitle = row.Title ?? string.Empty;
            var title = rawTitle.Trim();
            var name = title;
            IReadOnlyList<string> codes = [];

            if (!string.IsNullOrEmpty(title) &&
                TryExtractCodeSuffix(title, out var extractedName, out var extractedCodes))
            {
                name = extractedName;
                codes = extractedCodes;
            }

            rows.Add(new ParsedAssetRow(
                rowNumber,
                rawTitle,
                name,
                codes,
                row.Mvo?.Trim(),
                row.Subaccount?.Trim(),
                ParseQuantity(row.Quantity),
                row.Unit?.Trim()
            ));
        }

        return rows;
    }
}
