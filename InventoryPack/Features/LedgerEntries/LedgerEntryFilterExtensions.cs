using System.Linq.Expressions;
using System.Reflection;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Printing;

namespace InventoryPack.Features.LedgerEntries;

internal static class LedgerEntryFilterExtensions
{
    private static readonly MethodInfo EqualsIgnoreCaseMethod =
        typeof(SqliteCustomFunctions).GetMethod(
            nameof(SqliteCustomFunctions.EqualsIgnoreCase),
            [typeof(string), typeof(string)])
        ?? throw new InvalidOperationException("SqliteCustomFunctions.EqualsIgnoreCase method was not found.");

    public static IReadOnlyList<string> NormalizeValues(IEnumerable<string?>? values)
    {
        if (values is null)
        {
            return [];
        }

        List<string>? normalized = null;
        HashSet<string>? seen = null;

        foreach (var raw in values)
        {
            var item = MvoNormalizer.Normalize(raw);
            if (item is null)
            {
                continue;
            }

            seen ??= new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (seen.Add(item))
            {
                normalized ??= [];
                normalized.Add(item);
            }
        }

        return normalized is not null ? normalized : [];
    }

    public static IQueryable<T> WhereEqualsAnyIgnoreCase<T>(
        this IQueryable<T> query,
        Expression<Func<T, string?>> selector,
        IReadOnlyList<string> values,
        bool checkNotNull = false)
    {
        if (values.Count == 0)
        {
            return query;
        }

        var parameter = selector.Parameters[0];
        var member = selector.Body;
        var predicates = new Expression[values.Count];

        for (var i = 0; i < values.Count; i++)
        {
            // Capture per iteration so EF Core emits parameterized SQL for every value.
            var captured = values[i];
            Expression<Func<string>> valueAccessor = () => captured;
            predicates[i] = Expression.Call(EqualsIgnoreCaseMethod, member, valueAccessor.Body);
        }

        var combined = BuildBalancedOr(predicates, 0, predicates.Length - 1);

        if (checkNotNull)
        {
            combined = Expression.AndAlso(
                Expression.NotEqual(member, Expression.Constant(null, typeof(string))),
                combined);
        }

        return query.Where(Expression.Lambda<Func<T, bool>>(combined, parameter));
    }

    public static IQueryable<LedgerEntry> FilterBySearch(this IQueryable<LedgerEntry> query, string? search)
    {
        if (string.IsNullOrWhiteSpace(search))
        {
            return query;
        }

        var term = search.Trim();

        if (TagPayloadFormatter.TryParse(term, out var exactAssetId))
        {
            return query.Where(e =>
                SqliteCustomFunctions.ContainsIgnoreCase(e.Name, term) ||
                (e.Mvo != null && SqliteCustomFunctions.ContainsIgnoreCase(e.Mvo, term)) ||
                SqliteCustomFunctions.ContainsIgnoreCase(e.Subaccount, term) ||
                e.Codes.Any(c =>
                    SqliteCustomFunctions.ContainsIgnoreCase(c.CodeGroup.Code, term) ||
                    c.CodeGroup.Assets.Any(a =>
                        a.Id == exactAssetId &&
                        (a.RegisteredForMvo == null ||
                         (e.Mvo != null && SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo))))));
        }

        if (CanMatchTagPayload(term))
        {
            return query.Where(e =>
                SqliteCustomFunctions.ContainsIgnoreCase(e.Name, term) ||
                (e.Mvo != null && SqliteCustomFunctions.ContainsIgnoreCase(e.Mvo, term)) ||
                SqliteCustomFunctions.ContainsIgnoreCase(e.Subaccount, term) ||
                e.Codes.Any(c =>
                    SqliteCustomFunctions.ContainsIgnoreCase(c.CodeGroup.Code, term) ||
                    c.CodeGroup.Assets.Any(a =>
                        SqliteCustomFunctions.ContainsIgnoreCase("UA1:" + a.Id.ToString().Replace("-", ""), term) &&
                        (a.RegisteredForMvo == null ||
                         (e.Mvo != null && SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo))))));
        }

        return query.Where(e =>
            SqliteCustomFunctions.ContainsIgnoreCase(e.Name, term) ||
            (e.Mvo != null && SqliteCustomFunctions.ContainsIgnoreCase(e.Mvo, term)) ||
            SqliteCustomFunctions.ContainsIgnoreCase(e.Subaccount, term) ||
            e.Codes.Any(c => SqliteCustomFunctions.ContainsIgnoreCase(c.CodeGroup.Code, term)));
    }

    internal static bool CanMatchTagPayload(string term)
    {
        if (term.Length is 0 or > 36)
        {
            return false;
        }

        foreach (var ch in term)
        {
            var isHex = ch is (>= '0' and <= '9') or (>= 'a' and <= 'f') or (>= 'A' and <= 'F');
            if (!isHex && ch is not ('u' or 'U' or ':'))
            {
                return false;
            }
        }

        return true;
    }

    public static IQueryable<LedgerEntry> FilterByStatus(
        this IQueryable<LedgerEntry> query,
        LedgerEntryStatus? status) =>
        status switch
        {
            LedgerEntryStatus.Registered => FilterRegistered(query),
            LedgerEntryStatus.Partial => FilterPartial(query),
            LedgerEntryStatus.Unregistered => FilterUnregistered(query),
            null => query,
            _ => throw new ArgumentOutOfRangeException(nameof(status), status, null)
        };

    public static IQueryable<LedgerEntry> FilterByPrintStatus(
        this IQueryable<LedgerEntry> query,
        LedgerEntryPrintStatus? printStatus) =>
        printStatus switch
        {
            LedgerEntryPrintStatus.Unprinted => FilterPrintUnprinted(query),
            LedgerEntryPrintStatus.Partial => FilterPrintPartial(query),
            LedgerEntryPrintStatus.Printed => FilterPrintPrinted(query),
            null => query,
            _ => throw new ArgumentOutOfRangeException(nameof(printStatus), printStatus, null)
        };

    private static IQueryable<LedgerEntry> FilterRegistered(IQueryable<LedgerEntry> query) =>
        query.Where(e =>
            e.Mvo != null && e.Mvo.Trim() != "" &&
            e.Codes.Any() &&
            e.Codes.All(c => c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo))));

    private static IQueryable<LedgerEntry> FilterPartial(IQueryable<LedgerEntry> query) =>
        query.Where(e =>
            e.Mvo != null && e.Mvo.Trim() != "" &&
            e.Codes.Any(c => c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo))) &&
            e.Codes.Any(c => !c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo))));

    private static IQueryable<LedgerEntry> FilterUnregistered(IQueryable<LedgerEntry> query) =>
        query.Where(e =>
            e.Mvo == null || e.Mvo.Trim() == "" ||
            !e.Codes.Any(c => c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo))));

    private static IQueryable<LedgerEntry> FilterPrintUnprinted(IQueryable<LedgerEntry> query) =>
        query.Where(e =>
            e.Mvo != null && e.Mvo.Trim() != "" &&
            e.Codes.Any(c => c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo) &&
                a.PrintConfirmedAt == null)) &&
            !e.Codes.Any(c => c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo) &&
                a.PrintConfirmedAt != null)));

    private static IQueryable<LedgerEntry> FilterPrintPartial(IQueryable<LedgerEntry> query) =>
        query.Where(e =>
            e.Mvo != null && e.Mvo.Trim() != "" &&
            e.Codes.Any(c => c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo) &&
                a.PrintConfirmedAt != null)) &&
            e.Codes.Any(c => c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo) &&
                a.PrintConfirmedAt == null)));

    private static IQueryable<LedgerEntry> FilterPrintPrinted(IQueryable<LedgerEntry> query) =>
        query.Where(e =>
            e.Mvo != null && e.Mvo.Trim() != "" &&
            e.Codes.Any(c => c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo) &&
                a.PrintConfirmedAt != null)) &&
            !e.Codes.Any(c => c.CodeGroup.Assets.Any(a =>
                SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo) &&
                a.PrintConfirmedAt == null)));

    private static Expression BuildBalancedOr(Expression[] predicates, int start, int end)
    {
        if (start == end)
        {
            return predicates[start];
        }

        var mid = start + ((end - start) / 2);
        return Expression.OrElse(
            BuildBalancedOr(predicates, start, mid),
            BuildBalancedOr(predicates, mid + 1, end));
    }
}
