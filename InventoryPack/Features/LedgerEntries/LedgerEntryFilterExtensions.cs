using System.Linq.Expressions;
using System.Reflection;
using InventoryPack.Data;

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
        Expression? combined = null;

        foreach (var value in values)
        {
            // Capture per iteration so EF Core emits parameterized SQL for every value.
            var captured = value;
            Expression<Func<string>> valueAccessor = () => captured;
            var call = Expression.Call(EqualsIgnoreCaseMethod, member, valueAccessor.Body);
            combined = combined is null ? call : Expression.OrElse(combined, call);
        }

        if (checkNotNull)
        {
            combined = Expression.AndAlso(
                Expression.NotEqual(member, Expression.Constant(null, typeof(string))),
                combined!);
        }

        return query.Where(Expression.Lambda<Func<T, bool>>(combined!, parameter));
    }
}
