using System.Globalization;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.RejectedRows.Handlers;

public class GetRejectedRowsHandler(AppDbContext db)
{
    public async Task<RejectedRowListResponse> HandleAsync(
        RejectedRowListQuery request,
        CancellationToken ct = default)
    {
        var normalizedMvos = RejectedRowFilterExtensions.NormalizeValues(request.Mvos);
        var normalizedSubaccounts = RejectedRowFilterExtensions.NormalizeValues(request.Subaccounts);
        var hasBaseFilters =
            !string.IsNullOrWhiteSpace(request.Search) ||
            normalizedMvos.Count > 0 ||
            normalizedSubaccounts.Count > 0;

        var baseQuery = BuildBaseQuery(request.Search, normalizedMvos, normalizedSubaccounts);
        var matchingWithoutReasonCount = await baseQuery.CountAsync(ct);
        var reasonCounts = matchingWithoutReasonCount == 0
            ? new Dictionary<string, int>()
            : await LoadReasonCountsAsync(baseQuery, ct);

        var totalCount = request.Reason is null
            ? matchingWithoutReasonCount
            : reasonCounts.GetValueOrDefault(request.Reason.Value.ToString(), 0);

        var totalRejectedCount = hasBaseFilters
            ? await db.RejectedRows.AsNoTracking().CountAsync(ct)
            : matchingWithoutReasonCount;
        var totalReasonCounts = hasBaseFilters
            ? await LoadReasonCountsAsync(db.RejectedRows.AsNoTracking(), ct)
            : reasonCounts;

        var offset = (long)(request.Page - 1) * request.PageSize;
        if (offset >= totalCount)
        {
            return new RejectedRowListResponse(
                [],
                request.Page,
                request.PageSize,
                totalCount,
                totalRejectedCount,
                totalReasonCounts,
                matchingWithoutReasonCount,
                reasonCounts);
        }

        var rows = await ApplySorting(FilterByReason(baseQuery, request.Reason), request.SortBy, request.SortDir)
            .Skip((int)offset)
            .Take(request.PageSize)
            .ToListAsync(ct);

        var items = await RejectedRowMapping.MapAsync(db, rows, ct);

        return new RejectedRowListResponse(
            items,
            request.Page,
            request.PageSize,
            totalCount,
            totalRejectedCount,
            totalReasonCounts,
            matchingWithoutReasonCount,
            reasonCounts);
    }

    internal IQueryable<RejectedRow> BuildOrderedQuery(RejectedRowListQuery request)
    {
        var normalizedMvos = RejectedRowFilterExtensions.NormalizeValues(request.Mvos);
        var normalizedSubaccounts = RejectedRowFilterExtensions.NormalizeValues(request.Subaccounts);
        var baseQuery = BuildBaseQuery(request.Search, normalizedMvos, normalizedSubaccounts);
        return ApplySorting(FilterByReason(baseQuery, request.Reason), request.SortBy, request.SortDir);
    }

    private IQueryable<RejectedRow> BuildBaseQuery(
        string? search,
        IReadOnlyList<string> normalizedMvos,
        IReadOnlyList<string> normalizedSubaccounts)
    {
        var query = FilterBySearch(db.RejectedRows.AsNoTracking(), search);
        query = query.WhereEqualsAnyIgnoreCase(r => r.Mvo, normalizedMvos, checkNotNull: true);
        query = query.WhereEqualsAnyIgnoreCase(r => r.Subaccount, normalizedSubaccounts, checkNotNull: true);
        return query;
    }

    private IQueryable<RejectedRow> ApplySorting(
        IQueryable<RejectedRow> query,
        RejectedRowSortBy sortBy,
        RejectedRowSortDirection sortDir)
    {
        var desc = sortDir == RejectedRowSortDirection.Desc;
        var isSqlite = db.Database.IsSqlite();

        var ordered = sortBy switch
        {
            RejectedRowSortBy.RowNumber => desc
                ? query.OrderByDescending(r => r.RowNumber)
                : query.OrderBy(r => r.RowNumber),
            RejectedRowSortBy.Subaccount => desc
                ? query.OrderBy(r => r.Subaccount == null || r.Subaccount.Trim() == "")
                    .ThenByDescending(r => r.Subaccount == null || r.Subaccount.Trim() == "" ? null : r.Subaccount.Trim())
                : query.OrderBy(r => r.Subaccount == null || r.Subaccount.Trim() == "")
                    .ThenBy(r => r.Subaccount == null || r.Subaccount.Trim() == "" ? null : r.Subaccount.Trim()),
            RejectedRowSortBy.Name => desc
                ? query.OrderBy(r => r.RawText.Trim() == "")
                    .ThenByDescending(r => r.RawText.Trim() == "" ? null : r.RawText.Trim())
                : query.OrderBy(r => r.RawText.Trim() == "")
                    .ThenBy(r => r.RawText.Trim() == "" ? null : r.RawText.Trim()),
            RejectedRowSortBy.Mvo => desc
                ? query.OrderBy(r => r.Mvo == null || r.Mvo.Trim() == "")
                    .ThenByDescending(r => r.Mvo == null || r.Mvo.Trim() == "" ? null : r.Mvo.Trim())
                : query.OrderBy(r => r.Mvo == null || r.Mvo.Trim() == "")
                    .ThenBy(r => r.Mvo == null || r.Mvo.Trim() == "" ? null : r.Mvo.Trim()),
            RejectedRowSortBy.Quantity => (desc, isSqlite) switch
            {
                (false, true) => query.OrderBy(r => r.Quantity == null).ThenBy(r => (double?)r.Quantity),
                (true, true) => query.OrderBy(r => r.Quantity == null).ThenByDescending(r => (double?)r.Quantity),
                (false, false) => query.OrderBy(r => r.Quantity == null).ThenBy(r => r.Quantity),
                (true, false) => query.OrderBy(r => r.Quantity == null).ThenByDescending(r => r.Quantity)
            },
            _ => throw new ArgumentOutOfRangeException(nameof(sortBy), sortBy, null)
        };

        return sortBy == RejectedRowSortBy.RowNumber
            ? ordered.ThenBy(r => r.Id)
            : ordered.ThenBy(r => r.RowNumber).ThenBy(r => r.Id);
    }

    private static IQueryable<RejectedRow> FilterBySearch(IQueryable<RejectedRow> query, string? search)
    {
        if (string.IsNullOrWhiteSpace(search))
        {
            return query;
        }

        var term = search.Trim();

        if (term.Length > 1 && term[0] == '#' &&
            int.TryParse(term.AsSpan(1), NumberStyles.None, CultureInfo.InvariantCulture, out var exactRowNum))
        {
            return query.Where(r => r.RowNumber == exactRowNum);
        }

        if (int.TryParse(term, NumberStyles.Integer, CultureInfo.InvariantCulture, out var rowNum))
        {
            return query.Where(r =>
                r.RowNumber == rowNum ||
                SqliteCustomFunctions.ContainsIgnoreCase(r.RawText, term) ||
                (r.Mvo != null && SqliteCustomFunctions.ContainsIgnoreCase(r.Mvo, term)) ||
                (r.Subaccount != null && SqliteCustomFunctions.ContainsIgnoreCase(r.Subaccount, term)) ||
                (r.Unit != null && SqliteCustomFunctions.ContainsIgnoreCase(r.Unit, term)) ||
                r.Issues.Any(link =>
                    link.RejectionIssue.Code != null &&
                    SqliteCustomFunctions.ContainsIgnoreCase(link.RejectionIssue.Code, term)));
        }

        return query.Where(r =>
            SqliteCustomFunctions.ContainsIgnoreCase(r.RawText, term) ||
            (r.Mvo != null && SqliteCustomFunctions.ContainsIgnoreCase(r.Mvo, term)) ||
            (r.Subaccount != null && SqliteCustomFunctions.ContainsIgnoreCase(r.Subaccount, term)) ||
            (r.Unit != null && SqliteCustomFunctions.ContainsIgnoreCase(r.Unit, term)) ||
            r.Issues.Any(link =>
                link.RejectionIssue.Code != null &&
                SqliteCustomFunctions.ContainsIgnoreCase(link.RejectionIssue.Code, term)));
    }

    private static IQueryable<RejectedRow> FilterByReason(IQueryable<RejectedRow> query, RejectionReason? reason)
    {
        if (reason is null)
        {
            return query;
        }

        return query.Where(r => r.Issues.Any(link => link.RejectionIssue.Reason == reason.Value));
    }

    private static async Task<IReadOnlyDictionary<string, int>> LoadReasonCountsAsync(
        IQueryable<RejectedRow> query,
        CancellationToken ct)
    {
        var counts = await query
            .SelectMany(r => r.Issues)
            .GroupBy(link => link.RejectionIssue.Reason)
            .Select(g => new
            {
                Reason = g.Key,
                Count = g.Select(link => link.RejectedRowId).Distinct().Count()
            })
            .ToListAsync(ct);

        return counts.ToDictionary(x => x.Reason.ToString(), x => x.Count);
    }
}
