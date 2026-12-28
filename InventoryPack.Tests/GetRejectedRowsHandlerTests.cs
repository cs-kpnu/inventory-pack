using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.RejectedRows;
using InventoryPack.Features.RejectedRows.Handlers;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InventoryPack.Tests;

public sealed class GetRejectedRowsHandlerTests
{
    [Fact]
    public async Task FilterByMvo_SupportsSingleMultipleCaseInsensitiveCyrillicAndIgnoresWhitespaceAndDuplicates()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedRejectedRowsAsync(fixture.Db);
        var handler = new GetRejectedRowsHandler(fixture.Db);

        var single = await handler.HandleAsync(new RejectedRowListQuery(Mvos: ["косінов с.в."]));
        Assert.Equal([10, 20], single.Items.Select(i => i.RowNumber).ToArray());

        var multiple = await handler.HandleAsync(new RejectedRowListQuery(
            Mvos: ["  КОСІНОВ С.В. ", "іванчук м.і.", "Косінов С.В.", "", "   "]));
        Assert.Equal([10, 20, 30, 40], multiple.Items.Select(i => i.RowNumber).ToArray());

        var whitespaceOnly = await handler.HandleAsync(new RejectedRowListQuery(Mvos: ["", "   "]));
        Assert.Equal(6, whitespaceOnly.TotalCount);
    }

    [Fact]
    public async Task FilterBySubaccount_MatchesExactValuesCaseInsensitivelyWithoutPrefixLeakage()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedRejectedRowsAsync(fixture.Db);
        var handler = new GetRejectedRowsHandler(fixture.Db);

        // Must match "1014" strictly and NOT "1014/1" or "1014/А".
        var exact = await handler.HandleAsync(new RejectedRowListQuery(Subaccounts: [" 1014 "]));
        Assert.Equal([10, 30], exact.Items.Select(i => i.RowNumber).ToArray());

        // Must match Cyrillic case-insensitively ("1014/а" == "1014/А").
        var cyrillic = await handler.HandleAsync(new RejectedRowListQuery(Subaccounts: ["1014/а"]));
        Assert.Equal([40], cyrillic.Items.Select(i => i.RowNumber).ToArray());

        var multiple = await handler.HandleAsync(new RejectedRowListQuery(Subaccounts: ["1014/1", "1113"]));
        Assert.Equal([20, 50], multiple.Items.Select(i => i.RowNumber).ToArray());
    }

    [Fact]
    public async Task CombinedFilters_ApplySearchExactRowIssueCodeMvosSubaccountsAndReasonTogether()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedRejectedRowsAsync(fixture.Db);
        var handler = new GetRejectedRowsHandler(fixture.Db);

        var byExactRow = await handler.HandleAsync(new RejectedRowListQuery(Search: "#20"));
        Assert.Equal([20], byExactRow.Items.Select(i => i.RowNumber).ToArray());

        // Matches issue code even when not present in RawText
        var byIssueCode = await handler.HandleAsync(new RejectedRowListQuery(Search: "DUP-999"));
        Assert.Equal([20], byIssueCode.Items.Select(i => i.RowNumber).ToArray());

        var combined = await handler.HandleAsync(new RejectedRowListQuery(
            Search: "ноутбук",
            Mvos: ["Косінов С.В.", "Іванчук М.І."],
            Subaccounts: ["1014", "1014/1"],
            Reason: RejectionReason.RepeatedCodeWithinRow));

        var item = Assert.Single(combined.Items);
        Assert.Equal(20, item.RowNumber);
        Assert.Equal(1, combined.TotalCount);
    }

    [Fact]
    public async Task ReasonCounts_ReflectActiveBaseFiltersSeparatelyFromTotalsAndDeduplicateMultiIssueRows()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedRejectedRowsAsync(fixture.Db);
        var handler = new GetRejectedRowsHandler(fixture.Db);

        // Unfiltered: row 20 has TWO RepeatedCodeWithinRow issues -> must still count as 1 distinct row.
        var unfiltered = await handler.HandleAsync(new RejectedRowListQuery());
        Assert.Equal(6, unfiltered.TotalCount);
        Assert.Equal(6, unfiltered.TotalRejectedCount);
        Assert.Equal(6, unfiltered.MatchingWithoutReasonCount);
        Assert.Equal(unfiltered.TotalReasonCounts, unfiltered.ReasonCounts);
        Assert.Equal(1, unfiltered.ReasonCounts[nameof(RejectionReason.RepeatedCodeWithinRow)]);
        Assert.Equal(2, unfiltered.ReasonCounts[nameof(RejectionReason.InvalidQuantity)]);
        Assert.Equal(2, unfiltered.ReasonCounts[nameof(RejectionReason.NoValidCodes)]);

        // Filtered by MVO + Reason: ReasonCounts & MatchingWithoutReasonCount reflect MVO (without reason),
        // while TotalRejectedCount & TotalReasonCounts remain global across all rejected rows.
        var filtered = await handler.HandleAsync(new RejectedRowListQuery(
            Mvos: ["Косінов С.В."],
            Reason: RejectionReason.InvalidQuantity));

        Assert.Equal(1, filtered.TotalCount);
        Assert.Equal(2, filtered.MatchingWithoutReasonCount);
        Assert.Equal(6, filtered.TotalRejectedCount);
        Assert.Equal(1, filtered.ReasonCounts[nameof(RejectionReason.InvalidQuantity)]);
        Assert.Equal(1, filtered.ReasonCounts[nameof(RejectionReason.RepeatedCodeWithinRow)]);
        Assert.False(filtered.ReasonCounts.ContainsKey(nameof(RejectionReason.MissingContext)));
        Assert.Equal(2, filtered.TotalReasonCounts[nameof(RejectionReason.InvalidQuantity)]);
        Assert.Equal(1, filtered.TotalReasonCounts[nameof(RejectionReason.MissingContext)]);
    }

    [Fact]
    public async Task Sorting_SupportsAllColumnsAscAndDescWithNullsLastAndDeterministicTieBreaking()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedRejectedRowsAsync(fixture.Db);
        var handler = new GetRejectedRowsHandler(fixture.Db);

        var rowDesc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.RowNumber, SortDir: RejectedRowSortDirection.Desc));
        Assert.Equal([60, 50, 40, 30, 20, 10], rowDesc.Items.Select(i => i.RowNumber).ToArray());

        // Subaccount nulls/whitespace last in both asc and desc (row 60 has null subaccount).
        var subAsc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Subaccount, SortDir: RejectedRowSortDirection.Asc));
        Assert.Equal([10, 30, 20, 40, 50, 60], subAsc.Items.Select(i => i.RowNumber).ToArray());

        var subDesc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Subaccount, SortDir: RejectedRowSortDirection.Desc));
        Assert.Equal([50, 40, 20, 10, 30, 60], subDesc.Items.Select(i => i.RowNumber).ToArray());

        // MVO nulls/whitespace last in both asc and desc (rows 50 and 60 have null/whitespace MVO);
        // Under UK_UA_NOCASE collation, "Косінов С.В." (row 10) and "косінов с.в." (row 20) compare equal
        // and tie-break by RowNumber ascending (10, then 20) in both asc and desc.
        var mvoAsc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Mvo, SortDir: RejectedRowSortDirection.Asc));
        Assert.Equal([30, 40, 10, 20, 50, 60], mvoAsc.Items.Select(i => i.RowNumber).ToArray());

        var mvoDesc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Mvo, SortDir: RejectedRowSortDirection.Desc));
        Assert.Equal([10, 20, 30, 40, 50, 60], mvoDesc.Items.Select(i => i.RowNumber).ToArray());

        // Quantity nulls last in both asc and desc (row 60 has null quantity); numeric ordering (0 < 2.5 < 10).
        var qtyAsc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Quantity, SortDir: RejectedRowSortDirection.Asc));
        Assert.Equal([10, 50, 40, 20, 30, 60], qtyAsc.Items.Select(i => i.RowNumber).ToArray());

        var qtyDesc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Quantity, SortDir: RejectedRowSortDirection.Desc));
        Assert.Equal([30, 20, 40, 50, 10, 60], qtyDesc.Items.Select(i => i.RowNumber).ToArray());

        // Name (RawText) trims leading whitespace and places empty/whitespace RawText last in both asc and desc.
        // Non-empty trimmed order: 10 ("Блок..."), 40 ("Монітор..."), 20 ("Ноутбук..."), 50 ("Проєктор..."), 30 ("Стіл..."), 60 ("   " -> last).
        var nameAsc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Name, SortDir: RejectedRowSortDirection.Asc));
        Assert.Equal([10, 40, 20, 50, 30, 60], nameAsc.Items.Select(i => i.RowNumber).ToArray());

        var nameDesc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Name, SortDir: RejectedRowSortDirection.Desc));
        Assert.Equal([30, 50, 20, 40, 10, 60], nameDesc.Items.Select(i => i.RowNumber).ToArray());

        // Out-of-range page returns empty items with accurate counts
        var outOfRange = await handler.HandleAsync(new RejectedRowListQuery(Page: 5, PageSize: 25));
        Assert.Empty(outOfRange.Items);
        Assert.Equal(6, outOfRange.TotalCount);
        Assert.Equal(6, outOfRange.MatchingWithoutReasonCount);
    }

    [Fact]
    public async Task FacetHandlers_ReturnNormalizedDistinctMvosAndCascadingSubaccounts()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedRejectedRowsAsync(fixture.Db);

        var mvoHandler = new GetRejectedRowMvosHandler(fixture.Db);
        var mvos = await mvoHandler.HandleAsync();
        Assert.Equal(
            [("Іванчук М.І.", 2), ("Косінов С.В.", 2)],
            mvos.Select(m => (m.Mvo, m.RejectedRowCount)).ToArray());

        var subHandler = new GetRejectedRowSubaccountsHandler(fixture.Db);
        var allSubs = await subHandler.HandleAsync();
        Assert.Equal(
            [("1014", 2), ("1014/1", 1), ("1014/А", 1), ("1113", 1)],
            allSubs.Select(s => (s.Subaccount, s.RejectedRowCount)).ToArray());

        var filteredSubs = await subHandler.HandleAsync(["косінов с.в."]);
        Assert.Equal(
            [("1014", 1), ("1014/1", 1)],
            filteredSubs.Select(s => (s.Subaccount, s.RejectedRowCount)).ToArray());

        var multiMvoSubs = await subHandler.HandleAsync(["Косінов С.В.", "Іванчук М.І."]);
        Assert.Equal(
            [("1014", 2), ("1014/1", 1), ("1014/А", 1)],
            multiMvoSubs.Select(s => (s.Subaccount, s.RejectedRowCount)).ToArray());
    }

    [Fact]
    public async Task FacetHandlers_CrossFilterBySearchReasonAndOppositeFacet()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedRejectedRowsAsync(fixture.Db);

        var mvoHandler = new GetRejectedRowMvosHandler(fixture.Db);
        var subHandler = new GetRejectedRowSubaccountsHandler(fixture.Db);

        // MVOs filtered by reason=NoValidCodes: only Іванчук (row 30; row 50 has whitespace MVO)
        var noCodesMvos = await mvoHandler.HandleAsync(reason: RejectionReason.NoValidCodes);
        Assert.Equal(
            [("Іванчук М.І.", 1)],
            noCodesMvos.Select(m => (m.Mvo, m.RejectedRowCount)).ToArray());

        // MVOs filtered by subaccount=[1014]: Іванчук (row 30) + Косінов (row 10)
        var sub1014Mvos = await mvoHandler.HandleAsync(subaccounts: ["1014"]);
        Assert.Equal(
            [("Іванчук М.І.", 1), ("Косінов С.В.", 1)],
            sub1014Mvos.Select(m => (m.Mvo, m.RejectedRowCount)).ToArray());

        // MVOs filtered by search="10140077" (code in issue) + reason=ConflictingNamesForCode: Іванчук (row 40)
        var codeSearchMvos = await mvoHandler.HandleAsync(
            search: "10140077",
            reason: RejectionReason.ConflictingNamesForCode);
        Assert.Equal(
            [("Іванчук М.І.", 1)],
            codeSearchMvos.Select(m => (m.Mvo, m.RejectedRowCount)).ToArray());

        // MVOs filtered by exact #rowNumber search "#20": Косінов (row 20)
        var rowNumMvos = await mvoHandler.HandleAsync(search: "#20");
        Assert.Equal(
            [("косінов с.в.", 1)],
            rowNumMvos.Select(m => (m.Mvo, m.RejectedRowCount)).ToArray());

        // Subaccounts filtered by reason=NoValidCodes: 1014 (row 30) + 1113 (row 50)
        var noCodesSubs = await subHandler.HandleAsync(reason: RejectionReason.NoValidCodes);
        Assert.Equal(
            [("1014", 1), ("1113", 1)],
            noCodesSubs.Select(s => (s.Subaccount, s.RejectedRowCount)).ToArray());

        // Subaccounts filtered by mvo=[Іванчук] + reason=NoValidCodes: only 1014 (row 30)
        var mvoNoCodesSubs = await subHandler.HandleAsync(
            mvos: ["Іванчук М.І."],
            reason: RejectionReason.NoValidCodes);
        Assert.Equal(
            [("1014", 1)],
            mvoNoCodesSubs.Select(s => (s.Subaccount, s.RejectedRowCount)).ToArray());

        // Subaccounts filtered by search="монітор": only 1014/А (row 40)
        var searchSubs = await subHandler.HandleAsync(search: "монітор");
        Assert.Equal(
            [("1014/А", 1)],
            searchSubs.Select(s => (s.Subaccount, s.RejectedRowCount)).ToArray());
    }

    [Fact]
    public async Task Endpoints_ValidateParametersAndRejectExcessFilterValues()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedRejectedRowsAsync(fixture.Db);
        var handler = new GetRejectedRowsHandler(fixture.Db);
        var mvoHandler = new GetRejectedRowMvosHandler(fixture.Db);
        var subHandler = new GetRejectedRowSubaccountsHandler(fixture.Db);

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, null, null, null, "invalid", null, 1, 25, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, null, null, null, "name", "sideways", 1, 25, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, "0", null, null, null, null, 1, 25, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, "1,2", null, null, null, null, 1, 25, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, "MissingContext,RepeatedCodeWithinRow", null, null, null, null, 1, 25, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, "UnknownReason", null, null, null, null, 1, 25, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, null, null, null, null, null, 0, 25, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, null, null, null, null, null, 1, 0, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, null, null, null, null, null, 1, 101, handler, CancellationToken.None));

        var exactMax = Enumerable.Range(1, RejectedRowsEndpoints.MaxFilterValues)
            .Select(i => $"VAL-{i}")
            .ToArray();
        Assert.IsType<Ok<RejectedRowListResponse>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, null, exactMax, exactMax, null, null, 1, 25, handler, CancellationToken.None));

        var tooMany = Enumerable.Range(1, RejectedRowsEndpoints.MaxFilterValues + 1)
            .Select(i => $"MVO-{i}")
            .ToArray();

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, null, tooMany, null, null, null, 1, 25, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetPagedAsync(
            null, null, null, tooMany, null, null, 1, 25, handler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetMvosAsync(
            null, "UnknownReason", null, mvoHandler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetMvosAsync(
            null, null, tooMany, mvoHandler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetSubaccountsAsync(
            tooMany, null, null, subHandler, CancellationToken.None));

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetSubaccountsAsync(
            null, null, "UnknownReason", subHandler, CancellationToken.None));

        // Valid case-insensitive reason/sortBy/sortDir succeeds
        var ok = await RejectedRowsEndpoints.GetPagedAsync(
            null, "invalidquantity", ["косінов с.в."], ["1014"], "Quantity", "DESC", 1, 25, handler, CancellationToken.None);
        var okResult = Assert.IsType<Ok<RejectedRowListResponse>>(ok);
        var item = Assert.Single(okResult.Value!.Items);
        Assert.Equal(10, item.RowNumber);

        // > 100 raw filter values (200 case/whitespace variants) collapsing to <= 100 distinct values are accepted
        var collapsedDuplicates = Enumerable.Range(0, 200)
            .Select(i => (i % 4) switch
            {
                0 => "Косінов С.В.",
                1 => "  косінов с.в.  ",
                2 => "КОСІНОВ С.В.",
                _ => "  Іванчук М.І. "
            })
            .ToArray();
        var collapsedSubaccounts = Enumerable.Range(0, 200)
            .Select(i => i % 2 == 0 ? " 1014 " : "1014/а")
            .ToArray();

        var dupListResult = await RejectedRowsEndpoints.GetPagedAsync(
            null, "all", collapsedDuplicates, collapsedSubaccounts, "rowNumber", "asc", 1, 25, handler, CancellationToken.None);
        var dupListOk = Assert.IsType<Ok<RejectedRowListResponse>>(dupListResult);
        Assert.Equal([10, 30, 40], dupListOk.Value!.Items.Select(i => i.RowNumber).ToArray());

        var dupSubResult = await RejectedRowsEndpoints.GetSubaccountsAsync(
            collapsedDuplicates, null, null, subHandler, CancellationToken.None);
        var dupSubOk = Assert.IsType<Ok<IReadOnlyList<RejectedRowSubaccountSummaryDto>>>(dupSubResult);
        Assert.Equal(["1014", "1014/1", "1014/А"], dupSubOk.Value!.Select(s => s.Subaccount).ToArray());
    }

    [Fact]
    public async Task Sorting_UsesUkrainianCaseInsensitiveAlphabeticalOrderAcrossNameMvoSubaccountAndFacetSubaccounts()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        // Ukrainian alphabet order (uk-UA, ignoreCase):
        // А/а < Г < Ґ < Д < Є/є < Ж < І < Ї/ї < Й < Я
        // Under raw UTF-8 BINARY: Є (0404) < І (0406) < Ї (0407) < А (0410) < Я (042F) < а (0430) < Ґ (0490).
        db.RejectedRows.AddRange(
            new RejectedRow { RowNumber = 1, RawText = "Ящик", Subaccount = "1014/Я", Mvo = "Яремчук Д.І." },
            new RejectedRow { RowNumber = 2, RawText = "Індекс", Subaccount = "1014/І", Mvo = "Іванчук М.І." },
            new RejectedRow { RowNumber = 3, RawText = "адаптер", Subaccount = "1014/а", Mvo = "авраменко о.в." },
            new RejectedRow { RowNumber = 4, RawText = "Ґрунт", Subaccount = "1014/Ґ", Mvo = "Ґудзь П.М." },
            new RejectedRow { RowNumber = 5, RawText = "європа", Subaccount = "1014/є", Mvo = "Євтушенко В.П." },
            new RejectedRow { RowNumber = 6, RawText = "їдальня", Subaccount = "1014/ї", Mvo = "Їжак Т.С." },
            new RejectedRow { RowNumber = 7, RawText = "Гвинт", Subaccount = "1014/Г", Mvo = "Гнатюк І.В." },
            new RejectedRow { RowNumber = 8, RawText = "Дриль", Subaccount = "1014/Д", Mvo = "Демчук О.С." },
            new RejectedRow { RowNumber = 9, RawText = "Журнал", Subaccount = "1014/Ж", Mvo = "Жук П.О." },
            new RejectedRow { RowNumber = 10, RawText = "Йогурт", Subaccount = "1014/Й", Mvo = "Йосипенко А.А." },
            new RejectedRow { RowNumber = 11, RawText = "Адаптер", Subaccount = "1014/А", Mvo = null },
            new RejectedRow { RowNumber = 12, RawText = "   ", Subaccount = null, Mvo = "   " });
        await db.SaveChangesAsync();

        var handler = new GetRejectedRowsHandler(db);

        // Name asc: tied "адаптер" (3) & "Адаптер" (11) tie-break by RowNumber asc, whitespace (12) last.
        var nameAsc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Name, SortDir: RejectedRowSortDirection.Asc));
        Assert.Equal([3, 11, 7, 4, 8, 5, 9, 2, 6, 10, 1, 12], nameAsc.Items.Select(i => i.RowNumber).ToArray());

        // Name desc: reverse Ukrainian order, tied (3, 11) still tie-break by RowNumber asc, whitespace (12) still last.
        var nameDesc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Name, SortDir: RejectedRowSortDirection.Desc));
        Assert.Equal([1, 10, 6, 2, 9, 5, 8, 4, 7, 3, 11, 12], nameDesc.Items.Select(i => i.RowNumber).ToArray());

        // MVO asc/desc: nulls/whitespace (11, 12) stay last in both directions.
        var mvoAsc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Mvo, SortDir: RejectedRowSortDirection.Asc));
        Assert.Equal([3, 7, 4, 8, 5, 9, 2, 6, 10, 1, 11, 12], mvoAsc.Items.Select(i => i.RowNumber).ToArray());

        var mvoDesc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Mvo, SortDir: RejectedRowSortDirection.Desc));
        Assert.Equal([1, 10, 6, 2, 9, 5, 8, 4, 7, 3, 11, 12], mvoDesc.Items.Select(i => i.RowNumber).ToArray());

        // Subaccount asc/desc: tied "1014/а" (3) & "1014/А" (11) tie-break by RowNumber asc, null (12) last.
        var subAsc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Subaccount, SortDir: RejectedRowSortDirection.Asc));
        Assert.Equal([3, 11, 7, 4, 8, 5, 9, 2, 6, 10, 1, 12], subAsc.Items.Select(i => i.RowNumber).ToArray());

        var subDesc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Subaccount, SortDir: RejectedRowSortDirection.Desc));
        Assert.Equal([1, 10, 6, 2, 9, 5, 8, 4, 7, 3, 11, 12], subDesc.Items.Select(i => i.RowNumber).ToArray());

        // GetRejectedRowSubaccountsHandler matches Ukrainian ignore-case ordering ("1014/А" & "1014/а" merged).
        var subHandler = new GetRejectedRowSubaccountsHandler(db);
        var facetSubs = await subHandler.HandleAsync();
        Assert.Equal(
            ["1014/А", "1014/Г", "1014/Ґ", "1014/Д", "1014/є", "1014/Ж", "1014/І", "1014/ї", "1014/Й", "1014/Я"],
            facetSubs.Select(s => s.Subaccount).ToArray());
        Assert.Equal(2, facetSubs[0].RejectedRowCount);
    }

    [Fact]
    public async Task EmptyDatabaseGuardrailsAndAllReasonCounts_HandleEdgeCasesCleanly()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var handler = new GetRejectedRowsHandler(fixture.Db);

        var empty = await handler.HandleAsync(new RejectedRowListQuery());
        Assert.Empty(empty.Items);
        Assert.Equal(0, empty.TotalCount);
        Assert.Equal(0, empty.TotalRejectedCount);
        Assert.Equal(0, empty.MatchingWithoutReasonCount);
        Assert.Empty(empty.ReasonCounts);
        Assert.Empty(empty.TotalReasonCounts);

        await Assert.ThrowsAsync<ArgumentNullException>(() => handler.HandleAsync(null!));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() =>
            handler.HandleAsync(new RejectedRowListQuery(Page: 0)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() =>
            handler.HandleAsync(new RejectedRowListQuery(PageSize: 0)));

        // Seed one row per RejectionReason to verify all enum values are projected in the atomic GROUP BY query.
        var allReasons = Enum.GetValues<RejectionReason>();
        var issues = allReasons.Select(r => new RejectionIssue { Reason = r }).ToList();
        var rows = allReasons.Select((r, idx) => new RejectedRow
        {
            RowNumber = idx + 1,
            RawText = $"Row for {r}"
        }).ToList();

        fixture.Db.RejectionIssues.AddRange(issues);
        fixture.Db.RejectedRows.AddRange(rows);
        await fixture.Db.SaveChangesAsync();

        for (var i = 0; i < allReasons.Length; i++)
        {
            fixture.Db.RejectedRowIssues.Add(new RejectedRowIssue
            {
                RejectedRowId = rows[i].Id,
                RejectionIssueId = issues[i].Id
            });
        }

        await fixture.Db.SaveChangesAsync();

        var full = await handler.HandleAsync(new RejectedRowListQuery());
        Assert.Equal(allReasons.Length, full.TotalCount);
        Assert.Equal(allReasons.Length, full.ReasonCounts.Count);
        foreach (var reason in allReasons)
        {
            Assert.Equal(1, full.ReasonCounts[reason.ToString()]);
        }
    }

    [Fact]
    public void QueryTranslation_TranslatesCleanlyAndParameterizesForPostgreSqlAndSqlite()
    {
        var npgsqlOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql("Host=localhost;Database=inventory_test;Username=postgres;Password=postgres")
            .Options;

        using var pgDb = new AppDbContext(npgsqlOptions);
        var pgHandler = new GetRejectedRowsHandler(pgDb);

        foreach (var sortBy in Enum.GetValues<RejectedRowSortBy>())
        {
            foreach (var sortDir in Enum.GetValues<RejectedRowSortDirection>())
            {
                var sql = pgHandler.BuildOrderedQuery(new RejectedRowListQuery(
                    Search: "ноутбук",
                    Reason: RejectionReason.InvalidQuantity,
                    Mvos: ["O'Brien", "Косінов С.В."],
                    Subaccounts: ["1014", "1113"],
                    SortBy: sortBy,
                    SortDir: sortDir))
                    .ToQueryString();

                var body = ExtractSqlBody(sql);
                Assert.Contains("equals_ignore_case", body, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("O'Brien", body, StringComparison.Ordinal);
                Assert.DoesNotContain("O''Brien", body, StringComparison.Ordinal);

                if (sortBy is RejectedRowSortBy.Name or RejectedRowSortBy.Mvo or RejectedRowSortBy.Subaccount)
                {
                    Assert.Contains("lower(btrim(", body, StringComparison.OrdinalIgnoreCase);
                }

                if (sortBy == RejectedRowSortBy.Quantity)
                {
                    Assert.DoesNotContain("double precision", body, StringComparison.OrdinalIgnoreCase);
                }
            }
        }

        // Verify distinct SQL parameters are bound for multi-value filters and never inlined into SQL body.
        var pgMultiSql = pgHandler.BuildOrderedQuery(new RejectedRowListQuery(
            Mvos: ["O'Brien", "Косінов С.В."],
            Subaccounts: ["1014", "1113"]))
            .ToQueryString();
        var (pgHeader, pgBody) = SplitQueryString(pgMultiSql);
        Assert.Contains("@captured='O'Brien'", pgHeader, StringComparison.Ordinal);
        Assert.Contains("@captured1='Косінов С.В.'", pgHeader, StringComparison.Ordinal);
        Assert.Contains("@captured2='1014'", pgHeader, StringComparison.Ordinal);
        Assert.Contains("@captured3='1113'", pgHeader, StringComparison.Ordinal);
        Assert.DoesNotContain("O'Brien", pgBody, StringComparison.Ordinal);
        Assert.DoesNotContain("O''Brien", pgBody, StringComparison.Ordinal);
        Assert.DoesNotContain("Косінов С.В.", pgBody, StringComparison.Ordinal);
        Assert.DoesNotContain("1014", pgBody, StringComparison.Ordinal);
        Assert.DoesNotContain("1113", pgBody, StringComparison.Ordinal);

        // Verify single atomic GROUP BY reasonCounts query translates cleanly and parameterizes on PostgreSQL.
        var pgCountsSql = pgHandler.BuildReasonCountsQuery(new RejectedRowListQuery(
            Search: "ноутбук",
            Mvos: ["O'Brien"],
            Subaccounts: ["1014"]))
            .ToQueryString();
        var pgCountsBody = ExtractSqlBody(pgCountsSql);
        Assert.Contains("GROUP BY", pgCountsBody, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("equals_ignore_case", pgCountsBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("O'Brien", pgCountsBody, StringComparison.Ordinal);
        Assert.DoesNotContain("O''Brien", pgCountsBody, StringComparison.Ordinal);

        // Verify SQLite translates UK_UA_NOCASE collation, REAL cast for Quantity, and atomic GROUP BY reasonCounts.
        using var sqliteConn = new SqliteConnection("Data Source=:memory:");
        sqliteConn.Open();
        var sqliteOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite(sqliteConn)
            .Options;
        using var sqliteDb = new AppDbContext(sqliteOptions);
        var sqliteHandler = new GetRejectedRowsHandler(sqliteDb);

        var sqliteQtyBody = ExtractSqlBody(sqliteHandler.BuildOrderedQuery(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Quantity,
            SortDir: RejectedRowSortDirection.Desc))
            .ToQueryString());
        Assert.Contains("CAST(", sqliteQtyBody, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("REAL", sqliteQtyBody, StringComparison.OrdinalIgnoreCase);

        foreach (var textSort in new[] { RejectedRowSortBy.Name, RejectedRowSortBy.Mvo, RejectedRowSortBy.Subaccount })
        {
            var sqliteTextBody = ExtractSqlBody(sqliteHandler.BuildOrderedQuery(new RejectedRowListQuery(
                SortBy: textSort,
                SortDir: RejectedRowSortDirection.Asc))
                .ToQueryString());
            Assert.Contains($"COLLATE {SqliteCustomFunctions.UkrainianNoCaseCollation}", sqliteTextBody, StringComparison.OrdinalIgnoreCase);
        }

        var sqliteCountsBody = ExtractSqlBody(sqliteHandler.BuildReasonCountsQuery(new RejectedRowListQuery(
            Mvos: ["O'Brien"],
            Subaccounts: ["1014"]))
            .ToQueryString());
        Assert.Contains("GROUP BY", sqliteCountsBody, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("equals_ignore_case", sqliteCountsBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("O'Brien", sqliteCountsBody, StringComparison.Ordinal);
        Assert.DoesNotContain("O''Brien", sqliteCountsBody, StringComparison.Ordinal);
    }

    [Fact]
    public async Task HttpEndpoints_BindRepeatedQueryParametersAndServeFacetRoutes()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Services.AddDbContext<AppDbContext>(opt => opt.UseSqlite(connection));
        builder.Services.AddAuthentication(TestAuthHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>(TestAuthHandler.SchemeName, _ => { });
        builder.Services.AddAuthorization();
        builder.Services.AddScoped<GetRejectedRowsHandler>();
        builder.Services.AddScoped<GetRejectedRowHandler>();
        builder.Services.AddScoped<GetRejectedRowMvosHandler>();
        builder.Services.AddScoped<GetRejectedRowSubaccountsHandler>();

        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapRejectedRowsEndpoints();

        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await db.Database.EnsureCreatedAsync();
            await SeedRejectedRowsAsync(db);
        }

        await app.StartAsync();
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };

            var listUrl =
                $"/api/rejected-rows?mvo={Uri.EscapeDataString("Косінов С.В.")}" +
                $"&mvo={Uri.EscapeDataString("Іванчук М.І.")}" +
                "&subaccount=1014&subaccount=1014%2F1&sortBy=quantity&sortDir=desc";
            var listResponse = await client.GetFromJsonAsync<RejectedRowListResponse>(listUrl);
            Assert.NotNull(listResponse);
            Assert.Equal([30, 20, 10], listResponse.Items.Select(i => i.RowNumber).ToArray());
            Assert.Equal(3, listResponse.MatchingWithoutReasonCount);

            var mvos = await client.GetFromJsonAsync<List<RejectedRowMvoSummaryDto>>("/api/rejected-rows/mvos");
            Assert.NotNull(mvos);
            Assert.Equal(2, mvos.Count);

            var subsUrl = $"/api/rejected-rows/subaccounts?mvo={Uri.EscapeDataString("Косінов С.В.")}";
            var subs = await client.GetFromJsonAsync<List<RejectedRowSubaccountSummaryDto>>(subsUrl);
            Assert.NotNull(subs);
            Assert.Equal(["1014", "1014/1"], subs.Select(s => s.Subaccount).ToArray());

            var bad = await client.GetAsync("/api/rejected-rows?sortBy=bogus");
            Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    [Fact]
    public async Task HttpEndpoints_ReturnUnauthorizedWhenUnauthenticated()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Services.AddDbContext<AppDbContext>(opt => opt.UseSqlite(connection));
        builder.Services.AddAuthentication(UnauthenticatedTestAuthHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, UnauthenticatedTestAuthHandler>(UnauthenticatedTestAuthHandler.SchemeName, _ => { });
        builder.Services.AddAuthorization();
        builder.Services.AddScoped<GetRejectedRowsHandler>();
        builder.Services.AddScoped<GetRejectedRowHandler>();
        builder.Services.AddScoped<GetRejectedRowMvosHandler>();
        builder.Services.AddScoped<GetRejectedRowSubaccountsHandler>();

        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapRejectedRowsEndpoints();

        await app.StartAsync();
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };

            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/rejected-rows")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/rejected-rows/mvos")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/rejected-rows/subaccounts")).StatusCode);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    private static string ExtractSqlBody(string queryString) => SplitQueryString(queryString).Body;

    private static (string Header, string Body) SplitQueryString(string queryString)
    {
        var lines = queryString.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n');
        var headerLines = lines.TakeWhile(IsParameterHeaderLine);
        var bodyLines = lines.SkipWhile(IsParameterHeaderLine);
        return (string.Join('\n', headerLines), string.Join('\n', bodyLines));
    }

    private static bool IsParameterHeaderLine(string line) =>
        line.StartsWith("--", StringComparison.Ordinal) ||
        line.StartsWith(".param ", StringComparison.Ordinal) ||
        string.IsNullOrWhiteSpace(line);

    private static async Task SeedRejectedRowsAsync(AppDbContext db)
    {
        var issueInvalidQty1 = new RejectionIssue { Reason = RejectionReason.InvalidQuantity };
        var issueInvalidQty2 = new RejectionIssue { Reason = RejectionReason.InvalidQuantity };
        var issueRepeat1 = new RejectionIssue { Reason = RejectionReason.RepeatedCodeWithinRow, Code = "DUP-999" };
        var issueRepeat2 = new RejectionIssue { Reason = RejectionReason.RepeatedCodeWithinRow, Code = "DUP-888" };
        var issueNoCodes1 = new RejectionIssue { Reason = RejectionReason.NoValidCodes };
        var issueNoCodes2 = new RejectionIssue { Reason = RejectionReason.NoValidCodes };
        var issueConflict = new RejectionIssue { Reason = RejectionReason.ConflictingNamesForCode, Code = "10140077" };
        var issueMissing = new RejectionIssue { Reason = RejectionReason.MissingContext };

        db.RejectionIssues.AddRange(
            issueInvalidQty1, issueInvalidQty2, issueRepeat1, issueRepeat2,
            issueNoCodes1, issueNoCodes2, issueConflict, issueMissing);

        var row10 = new RejectedRow
        {
            RowNumber = 10,
            RawText = "  Блок живлення 500W",
            Subaccount = "1014",
            Mvo = "Косінов С.В.",
            Quantity = 0m,
            Unit = "шт"
        };
        var row20 = new RejectedRow
        {
            RowNumber = 20,
            RawText = "Ноутбук Lenovo",
            Subaccount = "1014/1",
            Mvo = "косінов с.в.",
            Quantity = 5m,
            Unit = "шт"
        };
        var row30 = new RejectedRow
        {
            RowNumber = 30,
            RawText = "Стіл офісний",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 10m,
            Unit = "шт"
        };
        var row40 = new RejectedRow
        {
            RowNumber = 40,
            RawText = "Монітор Dell",
            Subaccount = "1014/А",
            Mvo = "Іванчук М.І.",
            Quantity = 2.5m,
            Unit = "шт"
        };
        var row50 = new RejectedRow
        {
            RowNumber = 50,
            RawText = "Проєктор Epson",
            Subaccount = "1113",
            Mvo = "   ",
            Quantity = 1m,
            Unit = "шт"
        };
        var row60 = new RejectedRow
        {
            RowNumber = 60,
            RawText = "   ",
            Subaccount = null,
            Mvo = null,
            Quantity = null,
            Unit = null
        };

        db.RejectedRows.AddRange(row10, row20, row30, row40, row50, row60);
        await db.SaveChangesAsync();

        db.RejectedRowIssues.AddRange(
            new RejectedRowIssue { RejectedRowId = row10.Id, RejectionIssueId = issueInvalidQty1.Id },
            // Row 20 has TWO RepeatedCodeWithinRow issues to verify distinct-row counting
            new RejectedRowIssue { RejectedRowId = row20.Id, RejectionIssueId = issueRepeat1.Id },
            new RejectedRowIssue { RejectedRowId = row20.Id, RejectionIssueId = issueRepeat2.Id },
            new RejectedRowIssue { RejectedRowId = row30.Id, RejectionIssueId = issueNoCodes1.Id },
            new RejectedRowIssue { RejectedRowId = row40.Id, RejectionIssueId = issueConflict.Id },
            new RejectedRowIssue { RejectedRowId = row50.Id, RejectionIssueId = issueNoCodes2.Id },
            new RejectedRowIssue { RejectedRowId = row60.Id, RejectionIssueId = issueMissing.Id },
            new RejectedRowIssue { RejectedRowId = row60.Id, RejectionIssueId = issueInvalidQty2.Id });

        await db.SaveChangesAsync();
    }

    private sealed class TestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public const string SchemeName = "Test";

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, "test")], SchemeName);
            var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName);
            return Task.FromResult(AuthenticateResult.Success(ticket));
        }
    }

    private sealed class UnauthenticatedTestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public const string SchemeName = "UnauthenticatedTest";

        protected override Task<AuthenticateResult> HandleAuthenticateAsync() =>
            Task.FromResult(AuthenticateResult.NoResult());
    }

    private sealed class SqliteTestFixture : IAsyncDisposable
    {
        private readonly SqliteConnection _connection;

        public AppDbContext Db { get; }

        private SqliteTestFixture(SqliteConnection connection, AppDbContext db)
        {
            _connection = connection;
            Db = db;
        }

        public static async Task<SqliteTestFixture> CreateAsync()
        {
            var connection = new SqliteConnection("Data Source=:memory:");
            await connection.OpenAsync();

            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseSqlite(connection)
                .Options;

            var db = new AppDbContext(options);
            await db.Database.EnsureCreatedAsync();

            return new SqliteTestFixture(connection, db);
        }

        public async ValueTask DisposeAsync()
        {
            await Db.DisposeAsync();
            await _connection.DisposeAsync();
        }
    }
}
