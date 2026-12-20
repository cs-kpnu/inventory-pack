using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.LedgerEntries.Handlers;

public class GetLedgerEntriesHandler(AppDbContext db)
{
    public async Task<LedgerEntryListResponse> HandleAsync(
        LedgerEntryListQuery request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentOutOfRangeException.ThrowIfLessThan(request.Page, 1);
        ArgumentOutOfRangeException.ThrowIfLessThan(request.PageSize, 1);

        var baseQuery = BuildBaseQuery(request.Search, request.Mvos, request.Subaccounts);
        var statusCounts = await LoadStatusCountsAsync(baseQuery, ct);

        var totalCount = request.Status switch
        {
            LedgerEntryStatus.Registered => statusCounts.Registered,
            LedgerEntryStatus.Partial => statusCounts.Partial,
            LedgerEntryStatus.Unregistered => statusCounts.Unregistered,
            null => statusCounts.All,
            _ => throw new ArgumentOutOfRangeException(nameof(request), request.Status, null)
        };

        var hasRejectedRows = await db.RejectedRows.AnyAsync(ct);
        var offset = (long)(request.Page - 1) * request.PageSize;
        if (offset >= totalCount)
        {
            return new LedgerEntryListResponse([], request.Page, request.PageSize, totalCount, hasRejectedRows, statusCounts);
        }

        var rows = await ApplySorting(FilterByStatus(baseQuery, request.Status), request.SortBy, request.SortDir)
            .Skip((int)offset)
            .Take(request.PageSize)
            .Select(e => new LedgerEntrySummaryDto(
                e.Id, e.SourceRowNumber, e.Name, e.Quantity, e.Unit, e.Mvo, e.Subaccount,
                new List<LedgerEntryCodeDto>()))
            .ToListAsync(ct);

        var codesByRow = await LoadCodeSummariesAsync(rows.Select(r => r.Id).ToList(), ct);
        var items = rows.Select(row => row with { Codes = codesByRow[row.Id].ToList() }).ToList();

        return new LedgerEntryListResponse(items, request.Page, request.PageSize, totalCount, hasRejectedRows, statusCounts);
    }

    internal IQueryable<LedgerEntry> BuildOrderedQuery(LedgerEntryListQuery request)
    {
        var baseQuery = BuildBaseQuery(request.Search, request.Mvos, request.Subaccounts);
        return ApplySorting(FilterByStatus(baseQuery, request.Status), request.SortBy, request.SortDir);
    }

    internal IQueryable<LedgerEntryStatusCounts> BuildStatusCountsQuery(LedgerEntryListQuery request)
    {
        var baseQuery = BuildBaseQuery(request.Search, request.Mvos, request.Subaccounts);
        return BuildStatusCountsQuery(baseQuery);
    }

    private IQueryable<LedgerEntry> BuildBaseQuery(
        string? search,
        IReadOnlyList<string>? mvos,
        IReadOnlyList<string>? subaccounts)
    {
        var normalizedMvos = LedgerEntryFilterExtensions.NormalizeValues(mvos);
        var normalizedSubaccounts = LedgerEntryFilterExtensions.NormalizeValues(subaccounts);

        var query = FilterBySearch(db.LedgerEntries.AsNoTracking(), search);
        query = query.WhereEqualsAnyIgnoreCase(e => e.Mvo, normalizedMvos, checkNotNull: true);
        query = query.WhereEqualsAnyIgnoreCase(e => e.Subaccount, normalizedSubaccounts);
        return query;
    }

    private static IQueryable<LedgerEntryStatusCounts> BuildStatusCountsQuery(IQueryable<LedgerEntry> baseQuery) =>
        baseQuery
            .Select(e => new
            {
                HasMvo = e.Mvo != null && e.Mvo.Trim() != "",
                HasAnyCode = e.Codes.Any(),
                HasMatchedCode = e.Codes.Any(c => c.CodeGroup.Assets.Any(a =>
                    SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo))),
                HasUnmatchedCode = e.Codes.Any(c => !c.CodeGroup.Assets.Any(a =>
                    SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, e.Mvo)))
            })
            .GroupBy(_ => 1)
            .Select(g => new LedgerEntryStatusCounts(
                g.Count(),
                g.Sum(x => !x.HasMvo || !x.HasMatchedCode ? 1 : 0),
                g.Sum(x => x.HasMvo && x.HasMatchedCode && x.HasUnmatchedCode ? 1 : 0),
                g.Sum(x => x.HasMvo && x.HasAnyCode && !x.HasUnmatchedCode ? 1 : 0)));

    private static async Task<LedgerEntryStatusCounts> LoadStatusCountsAsync(
        IQueryable<LedgerEntry> baseQuery,
        CancellationToken ct)
    {
        var counts = await BuildStatusCountsQuery(baseQuery).FirstOrDefaultAsync(ct);
        return counts ?? new LedgerEntryStatusCounts(0, 0, 0, 0);
    }

    private IQueryable<LedgerEntry> ApplySorting(
        IQueryable<LedgerEntry> query,
        LedgerEntrySortBy sortBy,
        SortDirection sortDir)
    {
        var desc = sortDir == SortDirection.Desc;
        var isSqlite = db.Database.IsSqlite();

#pragma warning disable CA1304, CA1311 // EF Core Npgsql translates string.ToLower() to SQL lower(), whereas ToLowerInvariant() is rejected.
        var ordered = sortBy switch
        {
            LedgerEntrySortBy.RowNumber => desc
                ? query.OrderByDescending(e => e.SourceRowNumber)
                : query.OrderBy(e => e.SourceRowNumber),
            LedgerEntrySortBy.Subaccount => (desc, isSqlite) switch
            {
                (false, true) => query.OrderBy(e =>
                    EF.Functions.Collate(e.Subaccount.Trim(), SqliteCustomFunctions.UkrainianNoCaseCollation)),
                (true, true) => query.OrderByDescending(e =>
                    EF.Functions.Collate(e.Subaccount.Trim(), SqliteCustomFunctions.UkrainianNoCaseCollation)),
                (false, false) => query.OrderBy(e => e.Subaccount.Trim().ToLower()),
                (true, false) => query.OrderByDescending(e => e.Subaccount.Trim().ToLower())
            },
            LedgerEntrySortBy.Name => (desc, isSqlite) switch
            {
                (false, true) => query.OrderBy(e =>
                    EF.Functions.Collate(e.Name.Trim(), SqliteCustomFunctions.UkrainianNoCaseCollation)),
                (true, true) => query.OrderByDescending(e =>
                    EF.Functions.Collate(e.Name.Trim(), SqliteCustomFunctions.UkrainianNoCaseCollation)),
                (false, false) => query.OrderBy(e => e.Name.Trim().ToLower()),
                (true, false) => query.OrderByDescending(e => e.Name.Trim().ToLower())
            },
            LedgerEntrySortBy.Mvo => (desc, isSqlite) switch
            {
                (false, true) => query
                    .OrderBy(e => e.Mvo == null || e.Mvo.Trim() == "")
                    .ThenBy(e => EF.Functions.Collate(
                        e.Mvo == null || e.Mvo.Trim() == "" ? null : e.Mvo.Trim(),
                        SqliteCustomFunctions.UkrainianNoCaseCollation)),
                (true, true) => query
                    .OrderBy(e => e.Mvo == null || e.Mvo.Trim() == "")
                    .ThenByDescending(e => EF.Functions.Collate(
                        e.Mvo == null || e.Mvo.Trim() == "" ? null : e.Mvo.Trim(),
                        SqliteCustomFunctions.UkrainianNoCaseCollation)),
                (false, false) => query
                    .OrderBy(e => e.Mvo == null || e.Mvo.Trim() == "")
                    .ThenBy(e => e.Mvo == null || e.Mvo.Trim() == "" ? null : e.Mvo.Trim().ToLower()),
                (true, false) => query
                    .OrderBy(e => e.Mvo == null || e.Mvo.Trim() == "")
                    .ThenByDescending(e => e.Mvo == null || e.Mvo.Trim() == "" ? null : e.Mvo.Trim().ToLower())
            },
            LedgerEntrySortBy.Quantity => (desc, isSqlite) switch
            {
                (false, true) => query.OrderBy(e => (double)e.Quantity),
                (true, true) => query.OrderByDescending(e => (double)e.Quantity),
                (false, false) => query.OrderBy(e => e.Quantity),
                (true, false) => query.OrderByDescending(e => e.Quantity)
            },
            _ => throw new ArgumentOutOfRangeException(nameof(sortBy), sortBy, null)
        };
#pragma warning restore CA1304, CA1311

        return sortBy == LedgerEntrySortBy.RowNumber
            ? ordered.ThenBy(e => e.Id)
            : ordered.ThenBy(e => e.SourceRowNumber).ThenBy(e => e.Id);
    }

    private static IQueryable<LedgerEntry> FilterBySearch(IQueryable<LedgerEntry> query, string? search)
    {
        if (string.IsNullOrWhiteSpace(search))
        {
            return query;
        }

        var term = search.Trim();

        return query.Where(e =>
            SqliteCustomFunctions.ContainsIgnoreCase(e.Name, term) ||
            (e.Mvo != null && SqliteCustomFunctions.ContainsIgnoreCase(e.Mvo, term)) ||
            SqliteCustomFunctions.ContainsIgnoreCase(e.Subaccount, term) ||
            e.Codes.Any(c => SqliteCustomFunctions.ContainsIgnoreCase(c.CodeGroup.Code, term)));
    }

    private static IQueryable<LedgerEntry> FilterByStatus(IQueryable<LedgerEntry> query, LedgerEntryStatus? status) =>
        status switch
        {
            LedgerEntryStatus.Registered => FilterRegistered(query),
            LedgerEntryStatus.Partial => FilterPartial(query),
            LedgerEntryStatus.Unregistered => FilterUnregistered(query),
            null => query,
            _ => throw new ArgumentOutOfRangeException(nameof(status), status, null)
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

    private async Task<ILookup<Guid, LedgerEntryCodeDto>> LoadCodeSummariesAsync(
        List<Guid> rowIds, CancellationToken ct)
    {
        var codes = await db.LedgerEntryCodes.AsNoTracking()
            .Where(c => rowIds.Contains(c.LedgerEntryId))
            .Select(c => new
            {
                c.LedgerEntryId,
                Id = c.CodeGroupId,
                c.CodeGroup.Code,
                GroupCount = c.CodeGroup.Assets.Count(),
                MvoCount = c.CodeGroup.Assets.Count(a =>
                    SqliteCustomFunctions.EqualsIgnoreCase(a.RegisteredForMvo, c.LedgerEntry.Mvo)),
                UnassignedCount = c.CodeGroup.Assets.Count(a => a.RegisteredForMvo == null),
                SourceRowCount = c.CodeGroup.LedgerCodes.Count()
            })
            .ToListAsync(ct);

        return codes
            .OrderBy(c => c.Code)
            .ThenBy(c => c.Id)
            .ToLookup(c => c.LedgerEntryId, c => new LedgerEntryCodeDto(
                c.Id, c.Code, c.GroupCount, c.MvoCount, c.UnassignedCount, c.SourceRowCount));
    }
}
