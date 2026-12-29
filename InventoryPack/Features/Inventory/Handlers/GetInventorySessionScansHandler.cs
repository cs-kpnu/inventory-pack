using InventoryPack.Data;
using InventoryPack.Features.Printing;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public sealed class GetInventorySessionScansHandler(AppDbContext db)
{
    public async Task<InventoryScanFeedResponse?> HandleAsync(
        Guid sessionId,
        InventoryScanFeedQuery request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentOutOfRangeException.ThrowIfLessThan(request.Page, 1);
        ArgumentOutOfRangeException.ThrowIfLessThan(request.PageSize, 1);

        var session = await GetInventorySessionItemsHandler
            .BuildSessionHeaderQuery(db, sessionId)
            .FirstOrDefaultAsync(ct);

        if (session is null)
        {
            return null;
        }

        var scope = InventoryScope.FromStorage(
            session.ScopeMvo,
            session.ScopeMvosJson,
            session.ScopeSubaccount,
            session.ScopeSubaccountsJson);

        var expectedLedgerRows = await InventoryScopeEvaluator.CountExpectedLedgerRowsAsync(db, scope, ct);
        var registeredInScopeAssets = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(db, scope, ct);

        var rawScans = await BuildSessionScansQuery(db, sessionId).ToListAsync(ct);
        var scannedCodeGroupIds = rawScans
            .Select(scan => scan.CodeGroupId)
            .Distinct()
            .ToList();

        var entriesByCodeGroup = await InventoryScopeEvaluator.LoadLedgerEntriesByCodeGroupsAsync(
            db,
            scannedCodeGroupIds,
            ct);

        var totalMatchedScans = 0;
        var totalOutOfScopeScans = 0;
        List<EvaluatedScan> allScans = new(rawScans.Count);

        foreach (var scan in rawScans)
        {
            var linkedEntries = entriesByCodeGroup.TryGetValue(scan.CodeGroupId, out var entries)
                ? entries
                : [];

            var outcome = InventoryScopeEvaluator.EvaluateScanOutcome(
                scan.RegisteredForMvo,
                linkedEntries,
                scope);

            if (outcome == ScanOutcome.Matched)
            {
                totalMatchedScans++;
            }
            else
            {
                totalOutOfScopeScans++;
            }

            var preferredEntry = InventoryScopeEvaluator.ResolvePreferredEntry(
                linkedEntries,
                scope,
                scan.RegisteredFromLedgerEntryId,
                scan.RegisteredForMvo);

            var name = preferredEntry?.Name ?? InventoryScopeEvaluator.FallbackItemName;
            var actualMvo = MvoNormalizer.Normalize(scan.RegisteredForMvo);
            var subaccount = MvoNormalizer.Normalize(preferredEntry?.Subaccount);
            var scannedByName = InventoryScopeEvaluator.FormatUserName(
                scan.ScannedByDisplayName,
                scan.ScannedByEmail);
            Guid? ledgerEntryId = outcome == ScanOutcome.Matched &&
                preferredEntry is not null &&
                InventoryScopeEvaluator.IsLedgerEntryInScope(preferredEntry.Mvo, preferredEntry.Subaccount, scope) &&
                MvoNormalizer.Equals(preferredEntry.Mvo, scan.RegisteredForMvo)
                    ? preferredEntry.LedgerEntryId
                    : null;

            allScans.Add(new EvaluatedScan(
                scan.ScanId,
                scan.AssetId,
                ledgerEntryId,
                TagPayloadFormatter.Format(scan.AssetId),
                scan.Code,
                name,
                actualMvo,
                subaccount,
                outcome,
                scannedByName,
                InventoryScopeEvaluator.SpecifyUtc(scan.ScannedAt),
                scan.ScannedByUserId));
        }

        var sessionSummary = new InventorySessionProgressSummaryDto(
            session.Id,
            session.Title,
            scope.SingleMvo,
            scope.SingleSubaccount,
            scope.Mvos,
            scope.Subaccounts,
            session.Status.ToString(),
            InventoryScopeEvaluator.FormatUserName(session.CreatedByDisplayName, session.CreatedByEmail),
            InventoryScopeEvaluator.SpecifyUtc(session.StartedAt),
            InventoryScopeEvaluator.SpecifyUtc(session.CompletedAt),
            ExpectedLedgerRows: expectedLedgerRows,
            RegisteredInScopeAssets: registeredInScopeAssets,
            MatchedScans: totalMatchedScans,
            OutOfScopeScans: totalOutOfScopeScans,
            TotalScans: allScans.Count);

        var searchTerm = string.IsNullOrWhiteSpace(request.Search) ? null : request.Search.Trim();
        var scannerFilters = InventoryScope.NormalizeList(request.Scanners);
        var mvoFilters = InventoryScope.NormalizeList(request.Mvos);
        var subaccountFilters = InventoryScope.NormalizeList(request.Subaccounts);

        var scannerFilterSet = scannerFilters.Count > 0
            ? new HashSet<string>(scannerFilters, StringComparer.OrdinalIgnoreCase)
            : null;
        var mvoFilterSet = mvoFilters.Count > 0
            ? new HashSet<string>(mvoFilters, StringComparer.OrdinalIgnoreCase)
            : null;
        var subaccountFilterSet = subaccountFilters.Count > 0
            ? new HashSet<string>(subaccountFilters, StringComparer.OrdinalIgnoreCase)
            : null;

        List<EvaluatedScan> baseFiltered = [];
        List<string?> scannerFacetValues = [];
        List<string?> mvoFacetValues = [];
        List<string?> subaccountFacetValues = [];
        var filteredMatched = 0;
        var filteredOutOfScope = 0;

        foreach (var scan in allScans)
        {
            if (searchTerm is not null && !MatchesSearch(scan, searchTerm))
            {
                continue;
            }

            var matchesScanner = scannerFilterSet is null || scannerFilterSet.Contains(scan.ScannedByName);
            var matchesMvo = mvoFilterSet is null ||
                (scan.ActualMvo is not null && mvoFilterSet.Contains(scan.ActualMvo));
            var matchesSubaccount = subaccountFilterSet is null ||
                (scan.Subaccount is not null && subaccountFilterSet.Contains(scan.Subaccount));
            var matchesOutcome = request.Outcome switch
            {
                InventoryScanFeedOutcomeFilter.Matched => scan.Outcome == ScanOutcome.Matched,
                InventoryScanFeedOutcomeFilter.OutOfScope =>
                    scan.Outcome is ScanOutcome.OutOfScopeMvo or ScanOutcome.OutOfScopeSubaccount,
                null => true,
                _ => throw new ArgumentOutOfRangeException(nameof(request), request.Outcome, null)
            };

            // Disjunctive faceting: each facet reflects all other active filters while excluding its own dimension.
            if (matchesOutcome && matchesMvo && matchesSubaccount)
            {
                scannerFacetValues.Add(scan.ScannedByName);
            }

            if (matchesOutcome && matchesScanner && matchesSubaccount)
            {
                mvoFacetValues.Add(scan.ActualMvo);
            }

            if (matchesOutcome && matchesScanner && matchesMvo)
            {
                subaccountFacetValues.Add(scan.Subaccount);
            }

            if (!matchesScanner || !matchesMvo || !matchesSubaccount)
            {
                continue;
            }

            if (scan.Outcome == ScanOutcome.Matched)
            {
                filteredMatched++;
            }
            else if (scan.Outcome is ScanOutcome.OutOfScopeMvo or ScanOutcome.OutOfScopeSubaccount)
            {
                filteredOutOfScope++;
            }

            baseFiltered.Add(scan);
        }

        var facets = new InventoryScanFeedFacetsDto(
            Scanners: InventoryScopeEvaluator.BuildFacetOptions(
                scannerFacetValues,
                InventoryScopeEvaluator.UkrainianComparer),
            Mvos: InventoryScopeEvaluator.BuildFacetOptions(
                mvoFacetValues,
                InventoryScopeEvaluator.UkrainianComparer),
            Subaccounts: InventoryScopeEvaluator.BuildFacetOptions(
                subaccountFacetValues,
                StringComparer.OrdinalIgnoreCase));

        var outcomeCounts = new InventoryScanOutcomeCountsDto(
            All: baseFiltered.Count,
            Matched: filteredMatched,
            OutOfScope: filteredOutOfScope);

        var outcomeFiltered = request.Outcome switch
        {
            InventoryScanFeedOutcomeFilter.Matched => baseFiltered
                .Where(s => s.Outcome == ScanOutcome.Matched)
                .ToList(),
            InventoryScanFeedOutcomeFilter.OutOfScope => baseFiltered
                .Where(s => s.Outcome is ScanOutcome.OutOfScopeMvo or ScanOutcome.OutOfScopeSubaccount)
                .ToList(),
            null => baseFiltered,
            _ => throw new ArgumentOutOfRangeException(nameof(request), request.Outcome, null)
        };

        var totalCount = outcomeFiltered.Count;
        var offset = (long)(request.Page - 1) * request.PageSize;
        if (offset >= totalCount)
        {
            return new InventoryScanFeedResponse(
                sessionSummary,
                [],
                request.Page,
                request.PageSize,
                totalCount,
                outcomeCounts,
                facets);
        }

        var items = ApplySorting(outcomeFiltered, request.SortBy, request.SortDir)
            .Skip((int)offset)
            .Take(request.PageSize)
            .Select(s => new InventoryScanFeedItemDto(
                s.ScanId,
                s.AssetId,
                s.LedgerEntryId,
                s.Payload,
                s.Code,
                s.Name,
                s.ActualMvo,
                s.Subaccount,
                s.Outcome.ToString(),
                s.ScannedByName,
                s.ScannedAt,
                s.ScannedByUserId))
            .ToList();

        return new InventoryScanFeedResponse(
            sessionSummary,
            items,
            request.Page,
            request.PageSize,
            totalCount,
            outcomeCounts,
            facets);
    }

    internal static IQueryable<RawScanFeedProjection> BuildSessionScansQuery(
        AppDbContext db,
        Guid sessionId) =>
        db.InventoryScans
            .AsNoTracking()
            .Where(scan => scan.SessionId == sessionId)
            .Select(scan => new RawScanFeedProjection(
                scan.Id,
                scan.AssetId,
                scan.Asset.CodeGroupId,
                scan.Asset.CodeGroup.Code,
                scan.Asset.RegisteredForMvo,
                scan.Asset.RegisteredFromLedgerEntryId,
                scan.ScannedByUserId,
                scan.ScannedByUser.DisplayName,
                scan.ScannedByUser.Email,
                scan.ScannedAt));

    private static bool MatchesSearch(EvaluatedScan scan, string term)
    {
        return scan.Name.Contains(term, StringComparison.OrdinalIgnoreCase)
            || scan.Code.Contains(term, StringComparison.OrdinalIgnoreCase)
            || scan.Payload.Contains(term, StringComparison.OrdinalIgnoreCase)
            || (scan.ActualMvo is not null && scan.ActualMvo.Contains(term, StringComparison.OrdinalIgnoreCase))
            || (scan.Subaccount is not null && scan.Subaccount.Contains(term, StringComparison.OrdinalIgnoreCase))
            || scan.ScannedByName.Contains(term, StringComparison.OrdinalIgnoreCase);
    }

    private static IOrderedEnumerable<EvaluatedScan> ApplySorting(
        IEnumerable<EvaluatedScan> scans,
        InventoryScanFeedSortBy sortBy,
        InventorySortDirection sortDir)
    {
        return (sortBy, sortDir) switch
        {
            (InventoryScanFeedSortBy.ScannedAt, InventorySortDirection.Asc) => scans
                .OrderBy(s => s.ScannedAt)
                .ThenBy(s => s.ScanId),
            (InventoryScanFeedSortBy.ScannedAt, InventorySortDirection.Desc) => scans
                .OrderByDescending(s => s.ScannedAt)
                .ThenByDescending(s => s.ScanId),
            _ => throw new ArgumentOutOfRangeException(nameof(sortBy), sortBy, null)
        };
    }

    internal sealed record RawScanFeedProjection(
        Guid ScanId,
        Guid AssetId,
        Guid CodeGroupId,
        string Code,
        string? RegisteredForMvo,
        Guid? RegisteredFromLedgerEntryId,
        Guid ScannedByUserId,
        string? ScannedByDisplayName,
        string? ScannedByEmail,
        DateTime ScannedAt
    );

    private sealed record EvaluatedScan(
        Guid ScanId,
        Guid AssetId,
        Guid? LedgerEntryId,
        string Payload,
        string Code,
        string Name,
        string? ActualMvo,
        string? Subaccount,
        ScanOutcome Outcome,
        string ScannedByName,
        DateTime ScannedAt,
        Guid ScannedByUserId
    );
}
