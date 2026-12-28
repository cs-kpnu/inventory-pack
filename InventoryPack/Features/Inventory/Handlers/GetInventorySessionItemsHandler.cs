using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Printing;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public sealed class GetInventorySessionItemsHandler(AppDbContext db)
{
    public async Task<InventoryReconciliationListResponse?> HandleAsync(
        Guid sessionId,
        InventoryReconciliationListQuery request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentOutOfRangeException.ThrowIfLessThan(request.Page, 1);
        ArgumentOutOfRangeException.ThrowIfLessThan(request.PageSize, 1);

        var session = await BuildSessionHeaderQuery(db, sessionId).FirstOrDefaultAsync(ct);
        if (session is null)
        {
            return null;
        }

        var scope = InventoryScope.FromStorage(
            session.ScopeMvo,
            session.ScopeMvosJson,
            session.ScopeSubaccount,
            session.ScopeSubaccountsJson);

        var inScopeEntries = await BuildInScopeEntriesQuery(db, scope).ToListAsync(ct);
        var inScopeCodes = inScopeEntries.Count == 0
            ? []
            : await BuildInScopeEntryCodesQuery(db, scope).ToListAsync(ct);
        var registeredAssets = inScopeEntries.Count == 0
            ? []
            : await BuildRegisteredInScopeAssetsProjectionQuery(db, scope).ToListAsync(ct);

        var rawScans = await BuildSessionScansQuery(db, sessionId).ToListAsync(ct);
        var scannedAssetIds = rawScans.Select(scan => scan.AssetId).ToHashSet();
        var scannedCodeGroupIds = rawScans
            .Select(scan => scan.CodeGroupId)
            .Distinct()
            .ToList();

        var entriesByScannedCodeGroup = await InventoryScopeEvaluator.LoadLedgerEntriesByCodeGroupsAsync(
            db,
            scannedCodeGroupIds,
            ct);

        var matchedScans = 0;
        var outOfScopeScans = 0;

        foreach (var scan in rawScans)
        {
            var linkedEntries = entriesByScannedCodeGroup.TryGetValue(scan.CodeGroupId, out var entries)
                ? entries
                : [];

            var outcome = InventoryScopeEvaluator.EvaluateScanOutcome(
                scan.RegisteredForMvo,
                linkedEntries,
                scope);

            if (outcome == ScanOutcome.Matched)
            {
                matchedScans++;
            }
            else
            {
                outOfScopeScans++;
            }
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
            ExpectedLedgerRows: inScopeEntries.Count,
            RegisteredInScopeAssets: registeredAssets.Count,
            MatchedScans: matchedScans,
            OutOfScopeScans: outOfScopeScans,
            TotalScans: rawScans.Count);

        var codesByEntryId = inScopeCodes.ToLookup(c => c.LedgerEntryId);
        var assetsByCodeGroupId = registeredAssets.ToLookup(a => a.CodeGroupId);

        var searchTerm = string.IsNullOrWhiteSpace(request.Search) ? null : request.Search.Trim();
        var canMatchPayload = searchTerm is not null && CanMatchTagPayload(searchTerm);

        var mvoFilters = InventoryScope.NormalizeList(request.Mvos);
        var subaccountFilters = InventoryScope.NormalizeList(request.Subaccounts);
        var mvoFilterSet = mvoFilters.Count > 0
            ? new HashSet<string>(mvoFilters, StringComparer.OrdinalIgnoreCase)
            : null;
        var subaccountFilterSet = subaccountFilters.Count > 0
            ? new HashSet<string>(subaccountFilters, StringComparer.OrdinalIgnoreCase)
            : null;

        List<ReconciliationRow> baseFiltered = [];
        List<string?> mvoFacetValues = [];
        List<string?> subaccountFacetValues = [];
        var missingCount = 0;
        var partialCount = 0;
        var foundCount = 0;
        var unlabeledCount = 0;

        foreach (var entry in inScopeEntries)
        {
            var normalizedMvo = MvoNormalizer.Normalize(entry.Mvo);
            var normalizedSubaccount = entry.Subaccount.Trim();

            var matchesMvo = mvoFilterSet is null ||
                (normalizedMvo is not null && mvoFilterSet.Contains(normalizedMvo));
            var matchesSubaccount = subaccountFilterSet is null ||
                (normalizedSubaccount.Length > 0 && subaccountFilterSet.Contains(normalizedSubaccount));

            var orderedEntryCodes = codesByEntryId[entry.Id]
                .OrderBy(c => c.Code, StringComparer.OrdinalIgnoreCase)
                .ThenBy(c => c.Code, StringComparer.Ordinal)
                .ThenBy(c => c.CodeGroupId)
                .ToList();

            List<InventoryReconciliationCodeDto> codeDtos = new(orderedEntryCodes.Count);
            var registeredTagCount = 0;
            var scannedTagCount = 0;

            foreach (var code in orderedEntryCodes)
            {
                var codeRegisteredCount = 0;
                var codeScannedCount = 0;

                foreach (var asset in assetsByCodeGroupId[code.CodeGroupId])
                {
                    if (!MvoNormalizer.Equals(asset.RegisteredForMvo, normalizedMvo))
                    {
                        continue;
                    }

                    codeRegisteredCount++;
                    if (scannedAssetIds.Contains(asset.Id))
                    {
                        codeScannedCount++;
                    }
                }

                registeredTagCount += codeRegisteredCount;
                scannedTagCount += codeScannedCount;

                codeDtos.Add(new InventoryReconciliationCodeDto(
                    code.CodeGroupId,
                    code.Code,
                    codeRegisteredCount,
                    codeScannedCount,
                    code.SourceRowCount));
            }

            if (searchTerm is not null &&
                !MatchesTextOrCodeSearch(entry.Name, normalizedMvo, normalizedSubaccount, codeDtos, searchTerm) &&
                (!canMatchPayload || registeredTagCount == 0 ||
                 !MatchesInRowAssetPayload(orderedEntryCodes, assetsByCodeGroupId, normalizedMvo, searchTerm)))
            {
                continue;
            }

            var status = ClassifyStatus(registeredTagCount, scannedTagCount);
            var matchesStatus = request.Status is not { } reqStatus || status == reqStatus;

            // Disjunctive faceting: each facet reflects all other active filters while excluding its own dimension.
            if (matchesStatus && matchesSubaccount)
            {
                mvoFacetValues.Add(entry.Mvo);
            }

            if (matchesStatus && matchesMvo)
            {
                subaccountFacetValues.Add(entry.Subaccount);
            }

            if (!matchesMvo || !matchesSubaccount)
            {
                continue;
            }

            switch (status)
            {
                case InventoryReconciliationStatus.Missing:
                    missingCount++;
                    break;
                case InventoryReconciliationStatus.Partial:
                    partialCount++;
                    break;
                case InventoryReconciliationStatus.Found:
                    foundCount++;
                    break;
                case InventoryReconciliationStatus.Unlabeled:
                    unlabeledCount++;
                    break;
            }

            baseFiltered.Add(new ReconciliationRow(
                entry.Id,
                entry.SourceRowNumber,
                entry.Name,
                normalizedMvo,
                normalizedSubaccount,
                entry.Quantity,
                entry.Unit,
                status,
                registeredTagCount,
                scannedTagCount,
                codeDtos.Count > 0 ? codeDtos[0].Code : null,
                registeredTagCount > 0 ? (double)scannedTagCount / registeredTagCount : -1.0,
                codeDtos));
        }

        var facets = new InventoryReconciliationFacetsDto(
            Mvos: InventoryScopeEvaluator.BuildFacetOptions(
                mvoFacetValues,
                InventoryScopeEvaluator.UkrainianComparer),
            Subaccounts: InventoryScopeEvaluator.BuildFacetOptions(
                subaccountFacetValues,
                StringComparer.OrdinalIgnoreCase));

        var statusCounts = new InventoryReconciliationStatusCountsDto(
            All: baseFiltered.Count,
            Missing: missingCount,
            Partial: partialCount,
            Found: foundCount,
            Unlabeled: unlabeledCount);

        var statusFiltered = request.Status is { } filterStatus
            ? baseFiltered.Where(row => row.Status == filterStatus).ToList()
            : baseFiltered;

        var totalCount = statusFiltered.Count;
        var offset = (long)(request.Page - 1) * request.PageSize;
        if (offset >= totalCount)
        {
            return new InventoryReconciliationListResponse(
                sessionSummary,
                [],
                request.Page,
                request.PageSize,
                totalCount,
                statusCounts,
                facets);
        }

        var items = ApplySorting(statusFiltered, request.SortBy, request.SortDir)
            .Skip((int)offset)
            .Take(request.PageSize)
            .Select(row => new InventoryReconciliationItemDto(
                row.LedgerEntryId,
                row.SourceRowNumber,
                row.Name,
                row.Mvo,
                row.Subaccount,
                row.Quantity,
                row.Unit,
                row.Status.ToString(),
                row.RegisteredTagCount,
                row.ScannedTagCount,
                row.Codes))
            .ToList();

        return new InventoryReconciliationListResponse(
            sessionSummary,
            items,
            request.Page,
            request.PageSize,
            totalCount,
            statusCounts,
            facets);
    }

    internal static InventoryReconciliationStatus ClassifyStatus(int registeredTagCount, int scannedTagCount)
    {
        if (registeredTagCount == 0)
        {
            return InventoryReconciliationStatus.Unlabeled;
        }

        if (scannedTagCount == 0)
        {
            return InventoryReconciliationStatus.Missing;
        }

        return scannedTagCount < registeredTagCount
            ? InventoryReconciliationStatus.Partial
            : InventoryReconciliationStatus.Found;
    }

    internal static int GetStatusSortRank(InventoryReconciliationStatus status) => status switch
    {
        InventoryReconciliationStatus.Missing => 0,
        InventoryReconciliationStatus.Partial => 1,
        InventoryReconciliationStatus.Found => 2,
        InventoryReconciliationStatus.Unlabeled => 3,
        _ => throw new ArgumentOutOfRangeException(nameof(status), status, null)
    };

    internal static IQueryable<SessionHeaderProjection> BuildSessionHeaderQuery(
        AppDbContext db,
        Guid sessionId) =>
        db.InventorySessions
            .AsNoTracking()
            .Where(s => s.Id == sessionId)
            .Select(s => new SessionHeaderProjection(
                s.Id,
                s.Title,
                s.ScopeMvo,
                s.ScopeMvosJson,
                s.ScopeSubaccount,
                s.ScopeSubaccountsJson,
                s.Status,
                s.CreatedByUser.DisplayName,
                s.CreatedByUser.Email,
                s.StartedAt,
                s.CompletedAt));

    internal static IQueryable<InScopeEntryProjection> BuildInScopeEntriesQuery(
        AppDbContext db,
        InventoryScope scope) =>
        InventoryScopeEvaluator
            .ApplyLedgerEntryScope(db.LedgerEntries.AsNoTracking(), scope)
            .Select(e => new InScopeEntryProjection(
                e.Id,
                e.SourceRowNumber,
                e.Name,
                e.Mvo,
                e.Subaccount,
                e.Quantity,
                e.Unit));

    internal static IQueryable<InScopeEntryCodeProjection> BuildInScopeEntryCodesQuery(
        AppDbContext db,
        InventoryScope scope)
    {
        var inScopeEntryIds = InventoryScopeEvaluator
            .ApplyLedgerEntryScope(db.LedgerEntries.AsNoTracking(), scope)
            .Select(e => e.Id);

        return db.LedgerEntryCodes
            .AsNoTracking()
            .Where(c => inScopeEntryIds.Contains(c.LedgerEntryId))
            .Select(c => new InScopeEntryCodeProjection(
                c.LedgerEntryId,
                c.CodeGroupId,
                c.CodeGroup.Code,
                c.CodeGroup.LedgerCodes.Count()));
    }

    internal static IQueryable<RegisteredAssetProjection> BuildRegisteredInScopeAssetsProjectionQuery(
        AppDbContext db,
        InventoryScope scope) =>
        InventoryScopeEvaluator
            .BuildRegisteredInScopeAssetsQuery(db, scope)
            .Select(a => new RegisteredAssetProjection(
                a.Id,
                a.CodeGroupId,
                a.RegisteredForMvo));

    internal static IQueryable<SessionScanSummaryProjection> BuildSessionScansQuery(
        AppDbContext db,
        Guid sessionId) =>
        db.InventoryScans
            .AsNoTracking()
            .Where(scan => scan.SessionId == sessionId)
            .Select(scan => new SessionScanSummaryProjection(
                scan.AssetId,
                scan.Asset.CodeGroupId,
                scan.Asset.RegisteredForMvo));

    private static bool CanMatchTagPayload(string term)
    {
        if (term.Length > 36)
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

    private static bool MatchesTextOrCodeSearch(
        string name,
        string? normalizedMvo,
        string subaccount,
        IReadOnlyList<InventoryReconciliationCodeDto> codes,
        string term)
    {
        if (name.Contains(term, StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (normalizedMvo is not null && normalizedMvo.Contains(term, StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (subaccount.Contains(term, StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return codes.Any(c => c.Code.Contains(term, StringComparison.OrdinalIgnoreCase));
    }

    private static bool MatchesInRowAssetPayload(
        IReadOnlyList<InScopeEntryCodeProjection> orderedEntryCodes,
        ILookup<Guid, RegisteredAssetProjection> assetsByCodeGroupId,
        string? normalizedMvo,
        string term)
    {
        foreach (var code in orderedEntryCodes)
        {
            foreach (var asset in assetsByCodeGroupId[code.CodeGroupId])
            {
                if (!MvoNormalizer.Equals(asset.RegisteredForMvo, normalizedMvo))
                {
                    continue;
                }

                if (TagPayloadFormatter.Format(asset.Id).Contains(term, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static IOrderedEnumerable<ReconciliationRow> ApplySorting(
        IEnumerable<ReconciliationRow> rows,
        InventoryReconciliationSortBy sortBy,
        InventorySortDirection sortDir)
    {
        var desc = sortDir == InventorySortDirection.Desc;
        var uk = InventoryScopeEvaluator.UkrainianComparer;

        return sortBy switch
        {
            InventoryReconciliationSortBy.Status => (desc
                    ? rows.OrderBy(r => r.Status == InventoryReconciliationStatus.Unlabeled)
                        .ThenByDescending(r => GetStatusSortRank(r.Status))
                    : rows.OrderBy(r => r.Status == InventoryReconciliationStatus.Unlabeled)
                        .ThenBy(r => GetStatusSortRank(r.Status)))
                .ThenBy(r => r.Name.Trim(), uk)
                .ThenBy(r => r.SourceRowNumber)
                .ThenBy(r => r.LedgerEntryId),

            InventoryReconciliationSortBy.Code => (desc
                    ? rows.OrderBy(r => r.FirstCode is null)
                        .ThenByDescending(r => r.FirstCode, StringComparer.OrdinalIgnoreCase)
                        .ThenByDescending(r => r.FirstCode, StringComparer.Ordinal)
                    : rows.OrderBy(r => r.FirstCode is null)
                        .ThenBy(r => r.FirstCode, StringComparer.OrdinalIgnoreCase)
                        .ThenBy(r => r.FirstCode, StringComparer.Ordinal))
                .ThenBy(r => r.Name.Trim(), uk)
                .ThenBy(r => r.SourceRowNumber)
                .ThenBy(r => r.LedgerEntryId),

            InventoryReconciliationSortBy.Progress => (desc
                    ? rows.OrderByDescending(r => r.ProgressRatio)
                        .ThenByDescending(r => r.ScannedTagCount)
                    : rows.OrderBy(r => r.ProgressRatio)
                        .ThenBy(r => r.ScannedTagCount))
                .ThenBy(r => r.Name.Trim(), uk)
                .ThenBy(r => r.SourceRowNumber)
                .ThenBy(r => r.LedgerEntryId),

            InventoryReconciliationSortBy.Name => (desc
                    ? rows.OrderByDescending(r => r.Name.Trim(), uk)
                    : rows.OrderBy(r => r.Name.Trim(), uk))
                .ThenBy(r => r.SourceRowNumber)
                .ThenBy(r => r.LedgerEntryId),

            InventoryReconciliationSortBy.Mvo => (desc
                    ? rows.OrderBy(r => r.Mvo is null)
                        .ThenByDescending(r => r.Mvo, uk)
                    : rows.OrderBy(r => r.Mvo is null)
                        .ThenBy(r => r.Mvo, uk))
                .ThenBy(r => r.Name.Trim(), uk)
                .ThenBy(r => r.SourceRowNumber)
                .ThenBy(r => r.LedgerEntryId),

            InventoryReconciliationSortBy.Subaccount => (desc
                    ? rows.OrderByDescending(r => r.Subaccount, uk)
                    : rows.OrderBy(r => r.Subaccount, uk))
                .ThenBy(r => r.SourceRowNumber)
                .ThenBy(r => r.LedgerEntryId),

            InventoryReconciliationSortBy.Quantity => (desc
                    ? rows.OrderByDescending(r => r.Quantity)
                    : rows.OrderBy(r => r.Quantity))
                .ThenBy(r => r.SourceRowNumber)
                .ThenBy(r => r.LedgerEntryId),

            _ => throw new ArgumentOutOfRangeException(nameof(sortBy), sortBy, null)
        };
    }

    internal sealed record SessionHeaderProjection(
        Guid Id,
        string Title,
        string? ScopeMvo,
        string? ScopeMvosJson,
        string? ScopeSubaccount,
        string? ScopeSubaccountsJson,
        InventorySessionStatus Status,
        string? CreatedByDisplayName,
        string? CreatedByEmail,
        DateTime StartedAt,
        DateTime? CompletedAt
    );

    internal sealed record InScopeEntryProjection(
        Guid Id,
        int SourceRowNumber,
        string Name,
        string? Mvo,
        string Subaccount,
        decimal Quantity,
        string? Unit
    );

    internal sealed record InScopeEntryCodeProjection(
        Guid LedgerEntryId,
        Guid CodeGroupId,
        string Code,
        int SourceRowCount
    );

    internal sealed record RegisteredAssetProjection(
        Guid Id,
        Guid CodeGroupId,
        string? RegisteredForMvo
    );

    internal sealed record SessionScanSummaryProjection(
        Guid AssetId,
        Guid CodeGroupId,
        string? RegisteredForMvo
    );

    private sealed record ReconciliationRow(
        Guid LedgerEntryId,
        int SourceRowNumber,
        string Name,
        string? Mvo,
        string Subaccount,
        decimal Quantity,
        string? Unit,
        InventoryReconciliationStatus Status,
        int RegisteredTagCount,
        int ScannedTagCount,
        string? FirstCode,
        double ProgressRatio,
        IReadOnlyList<InventoryReconciliationCodeDto> Codes
    );
}
