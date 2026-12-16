using System.Globalization;

namespace InventoryPack.Features.Reports.Writers;

internal static class ReportFormatting
{
    private static readonly TimeZoneInfo KyivTimeZone = ResolveKyivTimeZone();

    public static string SanitizeSpreadsheetText(string? value)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }

        var trimmedStart = value.TrimStart();
        if (trimmedStart.Length > 0 && trimmedStart[0] is '=' or '+' or '-' or '@')
        {
            return "'" + value;
        }

        if (value[0] is '\t' or '\r')
        {
            return "'" + value;
        }

        return value;
    }

    public static string FormatQuantity(decimal value)
    {
        return value.ToString("0.####", CultureInfo.InvariantCulture);
    }

    public static string FormatQuantityWithUnit(decimal value, string? unit)
    {
        var qty = FormatQuantity(value);
        var trimmedUnit = unit?.Trim();
        return string.IsNullOrEmpty(trimmedUnit) ? qty : $"{qty} {trimmedUnit}";
    }

    public static string FormatDifference(decimal? value)
    {
        if (value is null)
        {
            return "—";
        }

        return value.Value > 0m
            ? "+" + value.Value.ToString("0.####", CultureInfo.InvariantCulture)
            : value.Value.ToString("0.####", CultureInfo.InvariantCulture);
    }

    public static string FormatTimestamp(DateTime utcTimestamp)
    {
        var utc = DateTime.SpecifyKind(utcTimestamp, DateTimeKind.Utc);
        var local = TimeZoneInfo.ConvertTimeFromUtc(utc, KyivTimeZone);
        return local.ToString("dd.MM.yyyy HH:mm", CultureInfo.InvariantCulture);
    }

    public static string FormatTimeShort(DateTime utcTimestamp)
    {
        var utc = DateTime.SpecifyKind(utcTimestamp, DateTimeKind.Utc);
        var local = TimeZoneInfo.ConvertTimeFromUtc(utc, KyivTimeZone);
        return local.ToString("HH:mm", CultureInfo.InvariantCulture);
    }

    public static string FormatTimestamp(DateTime? utcTimestamp)
    {
        return utcTimestamp is { } dt ? FormatTimestamp(dt) : "—";
    }

    private static TimeZoneInfo ResolveKyivTimeZone()
    {
        if (TimeZoneInfo.TryFindSystemTimeZoneById("Europe/Kyiv", out var kyiv))
        {
            return kyiv;
        }

        if (TimeZoneInfo.TryFindSystemTimeZoneById("FLE Standard Time", out var windowsKyiv))
        {
            return windowsKyiv;
        }

        return TimeZoneInfo.Utc;
    }
}
