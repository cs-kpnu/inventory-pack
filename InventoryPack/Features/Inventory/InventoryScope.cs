using System.Linq.Expressions;
using System.Reflection;
using System.Text.Encodings.Web;
using System.Text.Json;
using InventoryPack.Data;

namespace InventoryPack.Features.Inventory;

internal sealed class InventoryScope
{
    public const int MaxItemsPerDimension = 100;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly MethodInfo EqualsIgnoreCaseMethod =
        typeof(SqliteCustomFunctions).GetMethod(
            nameof(SqliteCustomFunctions.EqualsIgnoreCase),
            [typeof(string), typeof(string)])
        ?? throw new InvalidOperationException("SqliteCustomFunctions.EqualsIgnoreCase method was not found.");

    public static readonly InventoryScope Global = new([], []);

    private readonly HashSet<string> _mvoLookup;
    private readonly HashSet<string> _subaccountLookup;

    private InventoryScope(IReadOnlyList<string> mvos, IReadOnlyList<string> subaccounts)
    {
        Mvos = mvos;
        Subaccounts = subaccounts;
        _mvoLookup = new HashSet<string>(mvos, StringComparer.OrdinalIgnoreCase);
        _subaccountLookup = new HashSet<string>(subaccounts, StringComparer.OrdinalIgnoreCase);
    }

    public IReadOnlyList<string> Mvos { get; }

    public IReadOnlyList<string> Subaccounts { get; }

    public bool HasMvos => Mvos.Count > 0;

    public bool HasSubaccounts => Subaccounts.Count > 0;

    public bool IsGlobal => !HasMvos && !HasSubaccounts;

    public string? SingleMvo => Mvos.Count == 1 ? Mvos[0] : null;

    public string? SingleSubaccount => Subaccounts.Count == 1 ? Subaccounts[0] : null;

    public bool ContainsMvo(string? value)
    {
        var normalized = MvoNormalizer.Normalize(value);
        return normalized is not null && _mvoLookup.Contains(normalized);
    }

    public bool ContainsSubaccount(string? value)
    {
        var normalized = NormalizeValue(value);
        return normalized is not null && _subaccountLookup.Contains(normalized);
    }

    public string? SerializeMvos() => SerializeList(Mvos);

    public string? SerializeSubaccounts() => SerializeList(Subaccounts);

    public string GetCacheKey()
    {
        var mvoKey = string.Join(
            '\u001f',
            Mvos.Select(m => m.ToUpperInvariant()).OrderBy(m => m, StringComparer.Ordinal));
        var subaccountKey = string.Join(
            '\u001f',
            Subaccounts.Select(s => s.ToUpperInvariant()).OrderBy(s => s, StringComparer.Ordinal));

        return $"{mvoKey}\u001e{subaccountKey}";
    }

    public static InventoryScope Create(
        IEnumerable<string?>? mvos,
        IEnumerable<string?>? subaccounts,
        string? singleMvoFallback = null,
        string? singleSubaccountFallback = null)
    {
        var normalizedMvos = NormalizeList(mvos, singleMvoFallback);
        var normalizedSubaccounts = NormalizeList(subaccounts, singleSubaccountFallback);

        return normalizedMvos.Count == 0 && normalizedSubaccounts.Count == 0
            ? Global
            : new InventoryScope(normalizedMvos, normalizedSubaccounts);
    }

    public static InventoryScope FromSingle(string? scopeMvo, string? scopeSubaccount)
    {
        return Create(null, null, scopeMvo, scopeSubaccount);
    }

    public static InventoryScope FromStorage(
        string? scopeMvo,
        string? scopeMvosJson,
        string? scopeSubaccount,
        string? scopeSubaccountsJson)
    {
        var mvos = DeserializeStoredList(scopeMvosJson, scopeMvo, nameof(scopeMvosJson));
        var subaccounts = DeserializeStoredList(scopeSubaccountsJson, scopeSubaccount, nameof(scopeSubaccountsJson));

        return Create(mvos, subaccounts, scopeMvo, scopeSubaccount);
    }

    public static IReadOnlyList<string> NormalizeList(
        IEnumerable<string?>? values,
        string? singleFallback = null)
    {
        var list = NormalizeCollection(values);
        if (list.Count > 0)
        {
            return list;
        }

        var fallback = NormalizeValue(singleFallback);
        return fallback is not null ? [fallback] : [];
    }

    public static string? SerializeList(IReadOnlyList<string> values)
    {
        return values.Count == 0 ? null : JsonSerializer.Serialize(values, JsonOptions);
    }

    public static IQueryable<T> WhereEqualsAnyIgnoreCase<T>(
        IQueryable<T> query,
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

    private static List<string> NormalizeCollection(IEnumerable<string?>? values)
    {
        if (values is null)
        {
            return [];
        }

        List<string> normalized = [];
        HashSet<string>? seen = null;

        foreach (var raw in values)
        {
            var item = NormalizeValue(raw);
            if (item is null)
            {
                continue;
            }

            seen ??= new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (seen.Add(item))
            {
                normalized.Add(item);
            }
        }

        return normalized;
    }

    private static string? NormalizeValue(string? value)
    {
        return MvoNormalizer.Normalize(value);
    }

    private static string[]? DeserializeStoredList(string? json, string? legacyFallback, string fieldName)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            var parsed = JsonSerializer.Deserialize<string[]>(json, JsonOptions);
            if (parsed is not null)
            {
                return parsed;
            }
        }
        catch (JsonException ex)
        {
            if (NormalizeValue(legacyFallback) is not null)
            {
                return null;
            }

            throw new InvalidOperationException(
                $"Некоректні збережені межі інвентаризації у полі {fieldName}.",
                ex);
        }

        if (NormalizeValue(legacyFallback) is not null)
        {
            return null;
        }

        throw new InvalidOperationException(
            $"Некоректні збережені межі інвентаризації у полі {fieldName}.");
    }
}
