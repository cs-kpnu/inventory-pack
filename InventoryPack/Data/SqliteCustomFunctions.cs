using System.Data.Common;
using System.Globalization;
using Microsoft.Data.Sqlite;

namespace InventoryPack.Data;

public static class SqliteCustomFunctions
{
    public const string UkrainianNoCaseCollation = "UK_UA_NOCASE";

    private static readonly StringComparer UkrainianComparer =
        CultureInfo.GetCultureInfo("uk-UA").CompareInfo.GetStringComparer(CompareOptions.IgnoreCase);

    public static bool ContainsIgnoreCase(string? source, string? pattern)
    {
        throw new InvalidOperationException("This method is only intended for use with EF Core database queries.");
    }

    public static bool EqualsIgnoreCase(string? a, string? b)
    {
        throw new InvalidOperationException("This method is only intended for use with EF Core database queries.");
    }

    public static void Register(DbConnection connection)
    {
        if (connection is not SqliteConnection sqlite)
        {
            return;
        }

        sqlite.CreateFunction(
            "contains_ignore_case",
            (string? source, string? pattern) =>
            {
                if (source is null || pattern is null)
                {
                    return false;
                }

                return source.Contains(pattern, StringComparison.OrdinalIgnoreCase);
            },
            isDeterministic: true);

        sqlite.CreateFunction(
            "equals_ignore_case",
            (string? a, string? b) =>
            {
                if (string.IsNullOrWhiteSpace(a) || string.IsNullOrWhiteSpace(b))
                {
                    return false;
                }

                return string.Equals(a.Trim(), b.Trim(), StringComparison.OrdinalIgnoreCase);
            },
            isDeterministic: true);

        sqlite.CreateCollation(
            UkrainianNoCaseCollation,
            (a, b) => UkrainianComparer.Compare(a, b));
    }
}
