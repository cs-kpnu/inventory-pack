using System.Globalization;
using System.Text;

namespace InventoryPack.Features.Reports.Writers;

internal static class ReportFormatting
{
    public const string UnconfirmedPrintLabel = "Друк не підтверджено";

    private const int MaxFileNameSlugLength = 60;
    private const int MaxMvoSlugSegmentLength = 40;
    private const int MaxSubaccountSlugSegmentLength = 16;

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
        var local = ConvertToKyivTime(utcTimestamp);
        return local.ToString("dd.MM.yyyy HH:mm", CultureInfo.InvariantCulture);
    }

    public static string FormatTimeShort(DateTime utcTimestamp)
    {
        var local = ConvertToKyivTime(utcTimestamp);
        return local.ToString("HH:mm", CultureInfo.InvariantCulture);
    }

    public static string FormatTimestamp(DateTime? utcTimestamp)
    {
        return utcTimestamp is { } dt ? FormatTimestamp(dt) : "—";
    }

    public static string FormatDateIso(DateTime utcTimestamp)
    {
        var local = ConvertToKyivTime(utcTimestamp);
        return local.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    public static string FormatSessionPeriod(DateTime startedAt, DateTime? completedAt)
    {
        return completedAt is { } completed
            ? $"{FormatTimestamp(startedAt)} — {FormatTimestamp(completed)}"
            : $"з {FormatTimestamp(startedAt)}";
    }

    public static string FormatScopeSummary(
        IReadOnlyList<string> values,
        string emptyLabel,
        int? maxVisible = null)
    {
        if (values.Count == 0)
        {
            return emptyLabel;
        }

        if (maxVisible is null || values.Count <= maxVisible.Value)
        {
            return string.Join(", ", values);
        }

        var remaining = values.Count - maxVisible.Value;
        return $"{string.Join(", ", values.Take(maxVisible.Value))} та ще {remaining}";
    }

    public static string FormatMissingTagDetail(MissingRegisteredTagItem missing)
    {
        var baseDetail = $"Субрахунок {missing.Subaccount}";
        return missing.PrintConfirmedAt is null
            ? $"{baseDetail} · {UnconfirmedPrintLabel}"
            : baseDetail;
    }

    public static string FormatMissingTagForCsv(MissingRegisteredTagItem missing)
    {
        return missing.PrintConfirmedAt is null
            ? $"{missing.Payload} (друк не підтверджено)"
            : missing.Payload;
    }

    public static string FormatOptionsSummary(InventoryReportOptions options)
    {
        var parts = new List<string>();
        if (options.ExcludeUnlabeled)
        {
            parts.Add("приховано без міток");
        }

        if (options.OnlyDiscrepancies)
        {
            parts.Add("лише розбіжності");
        }

        parts.Add(options.SortBy.ToUkrainian());
        return string.Join(" · ", parts);
    }

    public static string BuildExportFileName(InventoryReportSessionInfo session, string format)
    {
        var datePart = FormatDateIso(session.GeneratedAt);
        var extension = SanitizeExtension(format);
        var shortId = session.Id.ToString("N")[..8];

        var slug = BuildScopeSlug(session);
        if (string.IsNullOrEmpty(slug))
        {
            slug = SlugifyAscii(session.Title, MaxFileNameSlugLength);
        }

        if (string.IsNullOrEmpty(slug))
        {
            slug = shortId;
        }

        return $"inventory-{datePart}-{slug}.{extension}";
    }

    internal static string SlugifyAscii(string? value, int maxLength = MaxFileNameSlugLength)
    {
        if (string.IsNullOrWhiteSpace(value) || maxLength <= 0)
        {
            return string.Empty;
        }

        var normalized = value.Normalize(NormalizationForm.FormC);
        var sb = new StringBuilder(normalized.Length);
        var pendingHyphen = false;

        foreach (var rawChar in normalized)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(rawChar) == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            var ch = char.ToLowerInvariant(rawChar);

            if (ch is '\'' or '’' or 'ʼ' or '`' or 'ь' or 'ъ')
            {
                continue;
            }

            if (TryTransliterateCyrillic(ch, out var transliterated))
            {
                AppendToken(sb, transliterated, ref pendingHyphen);
                continue;
            }

            if (ch is >= 'a' and <= 'z' or >= '0' and <= '9')
            {
                AppendChar(sb, ch, ref pendingHyphen);
                continue;
            }

            if (char.IsLetter(ch))
            {
                var decomposed = ch.ToString().Normalize(NormalizationForm.FormD);
                var emittedAny = false;
                foreach (var d in decomposed)
                {
                    if (CharUnicodeInfo.GetUnicodeCategory(d) == UnicodeCategory.NonSpacingMark)
                    {
                        continue;
                    }

                    var lower = char.ToLowerInvariant(d);
                    if (lower is >= 'a' and <= 'z' or >= '0' and <= '9')
                    {
                        AppendChar(sb, lower, ref pendingHyphen);
                        emittedAny = true;
                    }
                }

                if (!emittedAny && sb.Length > 0)
                {
                    pendingHyphen = true;
                }

                continue;
            }

            if (sb.Length > 0)
            {
                pendingHyphen = true;
            }
        }

        if (sb.Length <= maxLength)
        {
            return sb.ToString();
        }

        var truncated = sb.ToString(0, maxLength).TrimEnd('-');
        return truncated;
    }

    private static string SanitizeExtension(string format)
    {
        var trimmed = format.Trim().TrimStart('.').ToLowerInvariant();
        if (trimmed.Length == 0 || !trimmed.All(c => c is >= 'a' and <= 'z' or >= '0' and <= '9'))
        {
            throw new ArgumentException("Unsupported report file extension.", nameof(format));
        }

        return trimmed;
    }

    private static string BuildScopeSlug(InventoryReportSessionInfo session)
    {
        var parts = new List<string>(2);

        if (session.ScopeMvos.Count > 0)
        {
            string? firstValidMvoSlug = null;
            foreach (var mvo in session.ScopeMvos)
            {
                var candidate = SlugifyAscii(mvo, MaxMvoSlugSegmentLength);
                if (!string.IsNullOrEmpty(candidate))
                {
                    firstValidMvoSlug = candidate;
                    break;
                }
            }

            if (firstValidMvoSlug is not null)
            {
                parts.Add(session.ScopeMvos.Count > 1
                    ? $"{firstValidMvoSlug}-plus-{session.ScopeMvos.Count - 1}"
                    : firstValidMvoSlug);
            }
            else if (session.ScopeMvos.Count > 1)
            {
                parts.Add($"{session.ScopeMvos.Count}-mvo");
            }
        }

        if (session.ScopeSubaccounts.Count > 0)
        {
            var subPart = BuildSubaccountsSlug(session.ScopeSubaccounts);
            if (!string.IsNullOrEmpty(subPart))
            {
                parts.Add(subPart);
            }
        }

        if (parts.Count == 0)
        {
            return string.Empty;
        }

        var combined = string.Join('-', parts);
        return combined.Length <= MaxFileNameSlugLength
            ? combined
            : combined[..MaxFileNameSlugLength].TrimEnd('-');
    }

    private static string BuildSubaccountsSlug(IReadOnlyList<string> subaccounts)
    {
        var validSlugs = new List<string>(2);
        foreach (var subaccount in subaccounts)
        {
            var candidate = SlugifyAscii(subaccount, MaxSubaccountSlugSegmentLength);
            if (!string.IsNullOrEmpty(candidate))
            {
                validSlugs.Add(candidate);
                if (validSlugs.Count == 2)
                {
                    break;
                }
            }
        }

        if (validSlugs.Count == 0)
        {
            return string.Empty;
        }

        if (subaccounts.Count == 1)
        {
            return validSlugs[0];
        }

        if (subaccounts.Count == 2)
        {
            return validSlugs.Count == 2
                ? $"{validSlugs[0]}-{validSlugs[1]}"
                : $"{validSlugs[0]}-plus-1";
        }

        return $"{validSlugs[0]}-plus-{subaccounts.Count - 1}";
    }

    private static void AppendToken(StringBuilder sb, string token, ref bool pendingHyphen)
    {
        if (string.IsNullOrEmpty(token))
        {
            return;
        }

        if (pendingHyphen && sb.Length > 0)
        {
            sb.Append('-');
        }

        pendingHyphen = false;
        sb.Append(token);
    }

    private static void AppendChar(StringBuilder sb, char ch, ref bool pendingHyphen)
    {
        if (pendingHyphen && sb.Length > 0)
        {
            sb.Append('-');
        }

        pendingHyphen = false;
        sb.Append(ch);
    }

    private static bool TryTransliterateCyrillic(char ch, out string transliterated)
    {
        transliterated = ch switch
        {
            'а' => "a",
            'б' => "b",
            'в' => "v",
            'г' => "h",
            'ґ' => "g",
            'д' => "d",
            'е' => "e",
            'є' => "ye",
            'ж' => "zh",
            'з' => "z",
            'и' => "y",
            'і' => "i",
            'ї' => "yi",
            'й' => "y",
            'к' => "k",
            'л' => "l",
            'м' => "m",
            'н' => "n",
            'о' => "o",
            'п' => "p",
            'р' => "r",
            'с' => "s",
            'т' => "t",
            'у' => "u",
            'ф' => "f",
            'х' => "kh",
            'ц' => "ts",
            'ч' => "ch",
            'ш' => "sh",
            'щ' => "shch",
            'ю' => "yu",
            'я' => "ya",
            'ы' => "y",
            'э' => "e",
            'ё' => "yo",
            _ => string.Empty
        };

        return transliterated.Length > 0;
    }

    private static DateTime ConvertToKyivTime(DateTime utcTimestamp)
    {
        var utc = DateTime.SpecifyKind(utcTimestamp, DateTimeKind.Utc);
        return TimeZoneInfo.ConvertTimeFromUtc(utc, KyivTimeZone);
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
