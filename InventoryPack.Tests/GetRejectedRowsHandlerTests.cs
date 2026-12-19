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
        // SQLite binary order puts lowercase "косінов" (row 20) after "Косінов" (row 10) in asc and before in desc,
        // while equal MVOs ("Іванчук М.І.", rows 30 & 40) always tie-break by RowNumber ascending.
        var mvoAsc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Mvo, SortDir: RejectedRowSortDirection.Asc));
        Assert.Equal([30, 40, 10, 20, 50, 60], mvoAsc.Items.Select(i => i.RowNumber).ToArray());

        var mvoDesc = await handler.HandleAsync(new RejectedRowListQuery(
            SortBy: RejectedRowSortBy.Mvo, SortDir: RejectedRowSortDirection.Desc));
        Assert.Equal([20, 10, 30, 40, 50, 60], mvoDesc.Items.Select(i => i.RowNumber).ToArray());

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
    public async Task Endpoints_ValidateParametersAndRejectExcessFilterValues()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedRejectedRowsAsync(fixture.Db);
        var handler = new GetRejectedRowsHandler(fixture.Db);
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

        Assert.IsType<BadRequest<string>>(await RejectedRowsEndpoints.GetSubaccountsAsync(
            tooMany, subHandler, CancellationToken.None));

        // Valid case-insensitive reason/sortBy/sortDir succeeds
        var ok = await RejectedRowsEndpoints.GetPagedAsync(
            null, "invalidquantity", ["косінов с.в."], ["1014"], "Quantity", "DESC", 1, 25, handler, CancellationToken.None);
        var okResult = Assert.IsType<Ok<RejectedRowListResponse>>(ok);
        var item = Assert.Single(okResult.Value!.Items);
        Assert.Equal(10, item.RowNumber);
    }

    [Fact]
    public async Task BuildOrderedQuery_GeneratesParameterizedSqlForMultiFilters()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var handler = new GetRejectedRowsHandler(fixture.Db);

        var sql = handler.BuildOrderedQuery(new RejectedRowListQuery(
            Mvos: ["Косінов С.В.", "Іванчук М.І."],
            Subaccounts: ["1014", "1113"],
            SortBy: RejectedRowSortBy.Quantity,
            SortDir: RejectedRowSortDirection.Desc)).ToQueryString();

        var selectIndex = sql.IndexOf("SELECT ", StringComparison.Ordinal);
        Assert.True(selectIndex >= 0);
        var selectSql = sql[selectIndex..];

        Assert.Contains("equals_ignore_case", selectSql);
        Assert.DoesNotContain("'Косінов С.В.'", selectSql);
        Assert.DoesNotContain("'1014'", selectSql);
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
