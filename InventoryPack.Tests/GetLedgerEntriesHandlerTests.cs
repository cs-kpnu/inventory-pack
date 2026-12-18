using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.LedgerEntries;
using InventoryPack.Features.LedgerEntries.Handlers;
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

public sealed class GetLedgerEntriesHandlerTests
{
    [Fact]
    public async Task FilterByMvo_SupportsSingleMultipleCaseInsensitiveCyrillicAndIgnoresWhitespaceAndDuplicates()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedCatalogAsync(fixture.Db);
        var handler = new GetLedgerEntriesHandler(fixture.Db);

        var single = await handler.HandleAsync(new LedgerEntryListQuery(Mvos: ["косінов с.в."]));
        Assert.Equal([1, 2], single.Items.Select(i => i.SourceRowNumber).ToArray());

        var multiple = await handler.HandleAsync(new LedgerEntryListQuery(
            Mvos: ["  КОСІНОВ С.В. ", "іванчук м.і.", "Косінов С.В.", "", "   "]));
        Assert.Equal([1, 2, 3, 4], multiple.Items.Select(i => i.SourceRowNumber).ToArray());

        var whitespaceOnly = await handler.HandleAsync(new LedgerEntryListQuery(Mvos: ["", "   "]));
        Assert.Equal(6, whitespaceOnly.TotalCount);
    }

    [Fact]
    public async Task FilterBySubaccount_MatchesExactValuesCaseInsensitivelyWithoutPrefixLeakage()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedCatalogAsync(fixture.Db);
        fixture.Db.LedgerEntries.Add(new LedgerEntry
        {
            SourceRowNumber = 7,
            Name = "Принтер",
            Subaccount = "1014/А",
            Mvo = "Косінов С.В.",
            Quantity = 1m
        });
        await fixture.Db.SaveChangesAsync();
        var handler = new GetLedgerEntriesHandler(fixture.Db);

        // Must match "1014" strictly and NOT "1014/1" or "1014/А".
        var exact = await handler.HandleAsync(new LedgerEntryListQuery(Subaccounts: [" 1014 "]));
        Assert.Equal([1, 3, 5], exact.Items.Select(i => i.SourceRowNumber).ToArray());

        // Must match Cyrillic letters case-insensitively ("1014/а" == "1014/А").
        var cyrillicCase = await handler.HandleAsync(new LedgerEntryListQuery(Subaccounts: ["1014/а"]));
        Assert.Equal([7], cyrillicCase.Items.Select(i => i.SourceRowNumber).ToArray());

        var multiple = await handler.HandleAsync(new LedgerEntryListQuery(Subaccounts: ["1014/1", "1113"]));
        Assert.Equal([2, 4, 6], multiple.Items.Select(i => i.SourceRowNumber).ToArray());
    }

    [Fact]
    public async Task CombinedFilters_ApplySearchMvosSubaccountsAndStatusTogether()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedCatalogAsync(fixture.Db);
        var handler = new GetLedgerEntriesHandler(fixture.Db);

        var result = await handler.HandleAsync(new LedgerEntryListQuery(
            Search: "ноутбук",
            Mvos: ["Косінов С.В.", "Іванчук М.І."],
            Subaccounts: ["1014", "1014/1"],
            Status: LedgerEntryStatus.Partial));

        var item = Assert.Single(result.Items);
        Assert.Equal(2, item.SourceRowNumber);
        Assert.Equal(1, result.TotalCount);
    }

    [Fact]
    public async Task StatusCounts_ReflectBaseFiltersAndStayStableAcrossStatusSelectionAndEmptyPages()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedCatalogAsync(fixture.Db);
        var handler = new GetLedgerEntriesHandler(fixture.Db);

        // Seed statuses:
        // row 1 (Косінов, 1014): Registered
        // row 2 (Косінов, 1014/1): Partial
        // row 3 (Іванчук, 1014): Unregistered (has code, asset belongs to different MVO)
        // row 4 (Іванчук, 1113): Registered
        // row 5 (null MVO, 1014): Unregistered (null MVO)
        // row 6 (whitespace MVO, 1113): Unregistered (whitespace MVO, no codes)
        var all = await handler.HandleAsync(new LedgerEntryListQuery());
        Assert.Equal(new LedgerEntryStatusCounts(All: 6, Unregistered: 3, Partial: 1, Registered: 2), all.StatusCounts);
        Assert.Equal(6, all.TotalCount);

        // Switching status keeps statusCounts unchanged for the same base filters.
        var onlyRegistered = await handler.HandleAsync(new LedgerEntryListQuery(Status: LedgerEntryStatus.Registered));
        Assert.Equal(2, onlyRegistered.TotalCount);
        Assert.Equal([1, 4], onlyRegistered.Items.Select(i => i.SourceRowNumber).ToArray());
        Assert.Equal(all.StatusCounts, onlyRegistered.StatusCounts);

        // Filtering by MVO updates statusCounts to that MVO's entries only.
        var kosinovAll = await handler.HandleAsync(new LedgerEntryListQuery(Mvos: ["Косінов С.В."]));
        Assert.Equal(new LedgerEntryStatusCounts(All: 2, Unregistered: 0, Partial: 1, Registered: 1), kosinovAll.StatusCounts);

        // Requesting an out-of-range page still returns accurate statusCounts and totalCount.
        var emptyPage = await handler.HandleAsync(new LedgerEntryListQuery(
            Mvos: ["Косінов С.В."],
            Status: LedgerEntryStatus.Partial,
            Page: 5,
            PageSize: 10));
        Assert.Empty(emptyPage.Items);
        Assert.Equal(1, emptyPage.TotalCount);
        Assert.Equal(kosinovAll.StatusCounts, emptyPage.StatusCounts);

        // Non-matching base filter returns all zeros.
        var noMatches = await handler.HandleAsync(new LedgerEntryListQuery(Subaccounts: ["9999"]));
        Assert.Equal(new LedgerEntryStatusCounts(0, 0, 0, 0), noMatches.StatusCounts);
        Assert.Equal(0, noMatches.TotalCount);

        // Row with a valid MVO and NO codes must be classified as Unregistered (not Registered).
        fixture.Db.LedgerEntries.Add(new LedgerEntry
        {
            SourceRowNumber = 7,
            Name = "Без коду",
            Subaccount = "1016",
            Mvo = "Косінов С.В.",
            Quantity = 1m
        });
        await fixture.Db.SaveChangesAsync();

        var withCodelessRow = await handler.HandleAsync(new LedgerEntryListQuery(Subaccounts: ["1016"]));
        Assert.Equal(new LedgerEntryStatusCounts(All: 1, Unregistered: 1, Partial: 0, Registered: 0), withCodelessRow.StatusCounts);
        var registeredCodeless = await handler.HandleAsync(new LedgerEntryListQuery(
            Subaccounts: ["1016"],
            Status: LedgerEntryStatus.Registered));
        Assert.Empty(registeredCodeless.Items);
        Assert.Equal(0, registeredCodeless.TotalCount);
    }

    [Fact]
    public async Task Sorting_SupportsAllColumnsNumericQuantityInSqliteAndNullsLastForMvo()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        db.LedgerEntries.AddRange(
            new LedgerEntry { SourceRowNumber = 1, Name = "Бета", Subaccount = "1014", Mvo = "Косінов", Quantity = 10m },
            new LedgerEntry { SourceRowNumber = 2, Name = "Альфа", Subaccount = "1113", Mvo = null, Quantity = 2m },
            new LedgerEntry { SourceRowNumber = 3, Name = "Гамма", Subaccount = "1014/1", Mvo = "Іванчук", Quantity = 2.5m },
            new LedgerEntry { SourceRowNumber = 4, Name = "Дельта", Subaccount = "1014", Mvo = "   ", Quantity = 100m },
            new LedgerEntry { SourceRowNumber = 5, Name = "Альфа", Subaccount = "1014", Mvo = "Придка", Quantity = 1m });
        await db.SaveChangesAsync();

        var handler = new GetLedgerEntriesHandler(db);

        // Quantity asc/desc must sort numerically (1, 2, 2.5, 10, 100), NOT lexicographically (1, 10, 100, 2, 2.5).
        var qtyAsc = await handler.HandleAsync(new LedgerEntryListQuery(SortBy: LedgerEntrySortBy.Quantity, SortDir: SortDirection.Asc));
        Assert.Equal([5, 2, 3, 1, 4], qtyAsc.Items.Select(i => i.SourceRowNumber).ToArray());

        var qtyDesc = await handler.HandleAsync(new LedgerEntryListQuery(SortBy: LedgerEntrySortBy.Quantity, SortDir: SortDirection.Desc));
        Assert.Equal([4, 1, 3, 2, 5], qtyDesc.Items.Select(i => i.SourceRowNumber).ToArray());

        // RowNumber desc
        var rowDesc = await handler.HandleAsync(new LedgerEntryListQuery(SortBy: LedgerEntrySortBy.RowNumber, SortDir: SortDirection.Desc));
        Assert.Equal([5, 4, 3, 2, 1], rowDesc.Items.Select(i => i.SourceRowNumber).ToArray());

        // MVO asc/desc keeps null and whitespace-only MVOs LAST in both directions, tie-broken by SourceRowNumber.
        var mvoAsc = await handler.HandleAsync(new LedgerEntryListQuery(SortBy: LedgerEntrySortBy.Mvo, SortDir: SortDirection.Asc));
        Assert.Equal([2, 4], mvoAsc.Items.Skip(3).Select(i => i.SourceRowNumber).ToArray());

        var mvoDesc = await handler.HandleAsync(new LedgerEntryListQuery(SortBy: LedgerEntrySortBy.Mvo, SortDir: SortDirection.Desc));
        Assert.Equal([2, 4], mvoDesc.Items.Skip(3).Select(i => i.SourceRowNumber).ToArray());
        // The first 3 non-empty MVOs in desc order are the exact reverse of asc order.
        Assert.Equal(
            mvoAsc.Items.Take(3).Select(i => i.SourceRowNumber).Reverse().ToArray(),
            mvoDesc.Items.Take(3).Select(i => i.SourceRowNumber).ToArray());

        // Subaccount tie-breaker uses SourceRowNumber ascending across all tied "1014" rows.
        var subAsc = await handler.HandleAsync(new LedgerEntryListQuery(SortBy: LedgerEntrySortBy.Subaccount, SortDir: SortDirection.Asc));
        Assert.Equal([1, 4, 5], subAsc.Items.Take(3).Select(i => i.SourceRowNumber).ToArray());

        // Name tie-breaker uses SourceRowNumber ascending for tied "Альфа" rows.
        var nameAsc = await handler.HandleAsync(new LedgerEntryListQuery(SortBy: LedgerEntrySortBy.Name, SortDir: SortDirection.Asc));
        Assert.Equal([2, 5], nameAsc.Items.Where(i => i.Name == "Альфа").Select(i => i.SourceRowNumber).ToArray());
    }

    [Fact]
    public async Task Sorting_DeterministicTieBreakerByIdWhenSourceRowNumbersMatchAcrossPages()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var idLow = Guid.Parse("00000000-0000-0000-0000-000000000001");
        var idMid = Guid.Parse("00000000-0000-0000-0000-000000000002");
        var idHigh = Guid.Parse("00000000-0000-0000-0000-000000000003");

        db.LedgerEntries.AddRange(
            new LedgerEntry { Id = idHigh, SourceRowNumber = 10, Name = "Стіл", Subaccount = "1014", Quantity = 1m },
            new LedgerEntry { Id = idLow, SourceRowNumber = 10, Name = "Стіл", Subaccount = "1014", Quantity = 1m },
            new LedgerEntry { Id = idMid, SourceRowNumber = 10, Name = "Стіл", Subaccount = "1014", Quantity = 1m });
        await db.SaveChangesAsync();

        var handler = new GetLedgerEntriesHandler(db);

        var page1 = await handler.HandleAsync(new LedgerEntryListQuery(SortBy: LedgerEntrySortBy.Name, Page: 1, PageSize: 2));
        var page2 = await handler.HandleAsync(new LedgerEntryListQuery(SortBy: LedgerEntrySortBy.Name, Page: 2, PageSize: 2));

        var combined = page1.Items.Concat(page2.Items).Select(i => i.Id).ToArray();
        Assert.Equal(3, combined.Distinct().Count());
        Assert.Equal([idLow, idMid, idHigh], combined);
    }

    [Fact]
    public async Task GetSubaccountsHandler_SupportsMultipleMvosCaseInsensitively()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedCatalogAsync(fixture.Db);
        var handler = new GetSubaccountsHandler(fixture.Db);

        var all = await handler.HandleAsync();
        Assert.Equal(3, all.Count);
        Assert.Equal(3, all.Single(s => s.Subaccount == "1014").LedgerEntryCount);

        var single = await handler.HandleAsync(["косінов с.в."]);
        Assert.Equal(["1014", "1014/1"], single.Select(s => s.Subaccount).ToArray());

        var multiple = await handler.HandleAsync(["КОСІНОВ С.В.", "іванчук м.і.", "косінов с.в."]);
        Assert.Equal(3, multiple.Count);
        Assert.Equal(2, multiple.Single(s => s.Subaccount == "1014").LedgerEntryCount);
        Assert.Equal(1, multiple.Single(s => s.Subaccount == "1014/1").LedgerEntryCount);
        Assert.Equal(1, multiple.Single(s => s.Subaccount == "1113").LedgerEntryCount);
    }

    [Fact]
    public async Task Endpoints_ValidateQueryParametersAndRejectInvalidValues()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedCatalogAsync(fixture.Db);
        var entriesHandler = new GetLedgerEntriesHandler(fixture.Db);
        var subaccountsHandler = new GetSubaccountsHandler(fixture.Db);

        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, null, null, null, null, null, 0, 25, entriesHandler, CancellationToken.None));
        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, null, null, null, null, null, 1, 101, entriesHandler, CancellationToken.None));
        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, "0", null, null, null, null, 1, 25, entriesHandler, CancellationToken.None));
        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, "unknown", null, null, null, null, 1, 25, entriesHandler, CancellationToken.None));
        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, null, null, null, "0", null, 1, 25, entriesHandler, CancellationToken.None));
        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, null, null, null, "invalidCol", null, 1, 25, entriesHandler, CancellationToken.None));
        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, null, null, null, "name", "sideways", 1, 25, entriesHandler, CancellationToken.None));

        var tooManyDistinct = Enumerable.Range(1, LedgerEntriesEndpoints.MaxFilterValues + 1)
            .Select(i => $"МВО {i}")
            .ToArray();
        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, null, tooManyDistinct, null, null, null, 1, 25, entriesHandler, CancellationToken.None));
        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, null, null, tooManyDistinct, null, null, 1, 25, entriesHandler, CancellationToken.None));
        Assert.IsType<BadRequest<string>>(await LedgerEntriesEndpoints.GetSubaccountsAsync(
            tooManyDistinct, subaccountsHandler, CancellationToken.None));

        // Exact boundary (MaxFilterValues distinct values) is accepted on both endpoints.
        var exactLimit = Enumerable.Range(1, LedgerEntriesEndpoints.MaxFilterValues)
            .Select(i => $"МВО {i}")
            .ToArray();
        Assert.IsType<Ok<LedgerEntryListResponse>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, null, exactLimit, null, null, null, 1, 25, entriesHandler, CancellationToken.None));
        Assert.IsType<Ok<LedgerEntryListResponse>>(await LedgerEntriesEndpoints.GetPagedAsync(
            null, null, null, exactLimit, null, null, 1, 25, entriesHandler, CancellationToken.None));
        Assert.IsType<Ok<IReadOnlyList<SubaccountSummaryDto>>>(await LedgerEntriesEndpoints.GetSubaccountsAsync(
            exactLimit, subaccountsHandler, CancellationToken.None));

        // Duplicates collapsing below the limit are accepted.
        var manyDuplicates = Enumerable.Repeat("Косінов С.В.", LedgerEntriesEndpoints.MaxFilterValues + 25).ToArray();
        var dupResult = await LedgerEntriesEndpoints.GetPagedAsync(
            null, "ALL", manyDuplicates, null, "QUANTITY", "DESC", 1, 25, entriesHandler, CancellationToken.None);
        var ok = Assert.IsType<Ok<LedgerEntryListResponse>>(dupResult);
        Assert.NotNull(ok.Value);
        Assert.Equal([2, 1], ok.Value.Items.Select(i => i.SourceRowNumber).ToArray());
    }

    [Fact]
    public async Task HttpEndpoints_BindRepeatedQueryParametersAndEncodedCyrillic()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        await SeedCatalogAsync(fixture.Db);

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton(fixture.Db);
        builder.Services.AddScoped<GetLedgerEntriesHandler>();
        builder.Services.AddScoped<GetLedgerEntryHandler>();
        builder.Services.AddScoped<GetMvosHandler>();
        builder.Services.AddScoped<GetSubaccountsHandler>();
        builder.Services
            .AddAuthentication(TestAuthHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>(TestAuthHandler.SchemeName, _ => { });
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapLedgerEntriesEndpoints();
        await app.StartAsync();

        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };

            var mvo1 = Uri.EscapeDataString("Косінов С.В.");
            var mvo2 = Uri.EscapeDataString("Іванчук М.І.");
            var sub1 = Uri.EscapeDataString("1014");
            var sub2 = Uri.EscapeDataString("1014/1");

            var filtered = await client.GetFromJsonAsync<LedgerEntryListResponse>(
                $"/api/ledger-entries?mvo={mvo1}&mvo={mvo2}&subaccount={sub1}&subaccount={sub2}&sortBy=quantity&sortDir=desc");
            Assert.NotNull(filtered);
            Assert.Equal([2, 3, 1], filtered.Items.Select(i => i.SourceRowNumber).ToArray());
            Assert.Equal(new LedgerEntryStatusCounts(All: 3, Unregistered: 1, Partial: 1, Registered: 1), filtered.StatusCounts);

            // Empty query param is ignored and returns all rows.
            var emptyParam = await client.GetFromJsonAsync<LedgerEntryListResponse>("/api/ledger-entries?mvo=");
            Assert.NotNull(emptyParam);
            Assert.Equal(6, emptyParam.TotalCount);

            // Omitted query params return all rows.
            var omitted = await client.GetFromJsonAsync<LedgerEntryListResponse>("/api/ledger-entries");
            Assert.NotNull(omitted);
            Assert.Equal(6, omitted.TotalCount);

            // Multi-MVO /api/subaccounts binding.
            var subs = await client.GetFromJsonAsync<List<SubaccountSummaryDto>>(
                $"/api/subaccounts?mvo={mvo1}&mvo={mvo2}");
            Assert.NotNull(subs);
            Assert.Equal(["1014", "1014/1", "1113"], subs.Select(s => s.Subaccount).ToArray());

            // Invalid sortBy returns 400.
            var bad = await client.GetAsync("/api/ledger-entries?sortBy=bad");
            Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    [Fact]
    public void QueryTranslation_TranslatesCleanlyAndParameterizesForPostgreSqlAndSqlite()
    {
        var npgsqlOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql("Host=localhost;Database=inventory_pack_test;Username=postgres;Password=postgres")
            .Options;

        using var pgDb = new AppDbContext(npgsqlOptions);
        var pgHandler = new GetLedgerEntriesHandler(pgDb);

        LedgerEntryStatus?[] statuses = [null, LedgerEntryStatus.Unregistered, LedgerEntryStatus.Partial, LedgerEntryStatus.Registered];
        foreach (var status in statuses)
        {
            var statusSql = pgHandler.BuildOrderedQuery(new LedgerEntryListQuery(
                Status: status,
                Mvos: ["O'Brien"]))
                .ToQueryString();
            Assert.DoesNotContain("O'Brien", ExtractSqlBody(statusSql), StringComparison.Ordinal);
            Assert.DoesNotContain("O''Brien", ExtractSqlBody(statusSql), StringComparison.Ordinal);
        }

        foreach (var sortBy in Enum.GetValues<LedgerEntrySortBy>())
        {
            foreach (var sortDir in Enum.GetValues<SortDirection>())
            {
                var query = pgHandler.BuildOrderedQuery(new LedgerEntryListQuery(
                    Search: "ноутбук",
                    Status: LedgerEntryStatus.Partial,
                    Mvos: ["O'Brien", "Косінов С.В."],
                    Subaccounts: ["1014", "1113"],
                    SortBy: sortBy,
                    SortDir: sortDir));

                var sql = query.ToQueryString();
                var body = ExtractSqlBody(sql);
                Assert.Contains("equals_ignore_case", body, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("O'Brien", body, StringComparison.Ordinal);
                Assert.DoesNotContain("O''Brien", body, StringComparison.Ordinal);

                if (sortBy == LedgerEntrySortBy.Quantity)
                {
                    Assert.DoesNotContain("double precision", body, StringComparison.OrdinalIgnoreCase);
                }
            }
        }

        // Verify distinct SQL parameters are bound for all 4 filter values and never inlined into the SQL body.
        var pgMultiSql = pgHandler.BuildOrderedQuery(new LedgerEntryListQuery(
            Mvos: ["МВО А", "МВО Б"],
            Subaccounts: ["1014", "1113"]))
            .ToQueryString();
        var (pgHeader, pgBody) = SplitQueryString(pgMultiSql);
        Assert.Contains("@captured='МВО А'", pgHeader, StringComparison.Ordinal);
        Assert.Contains("@captured1='МВО Б'", pgHeader, StringComparison.Ordinal);
        Assert.Contains("@captured2='1014'", pgHeader, StringComparison.Ordinal);
        Assert.Contains("@captured3='1113'", pgHeader, StringComparison.Ordinal);
        Assert.DoesNotContain("МВО А", pgBody, StringComparison.Ordinal);
        Assert.DoesNotContain("МВО Б", pgBody, StringComparison.Ordinal);
        Assert.DoesNotContain("1014", pgBody, StringComparison.Ordinal);
        Assert.DoesNotContain("1113", pgBody, StringComparison.Ordinal);
        Assert.Contains("@captured", pgBody, StringComparison.Ordinal);
        Assert.Contains("@captured3", pgBody, StringComparison.Ordinal);

        // Verify single aggregated statusCounts query translates cleanly and parameterizes on PostgreSQL.
        var pgCountsSql = pgHandler.BuildStatusCountsQuery(new LedgerEntryListQuery(
            Search: "ноутбук",
            Mvos: ["O'Brien"],
            Subaccounts: ["1014"]))
            .ToQueryString();
        var pgCountsBody = ExtractSqlBody(pgCountsSql);
        Assert.Contains("GROUP BY", pgCountsBody, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("equals_ignore_case", pgCountsBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("O'Brien", pgCountsBody, StringComparison.Ordinal);
        Assert.DoesNotContain("O''Brien", pgCountsBody, StringComparison.Ordinal);

        // Verify SQLite casts decimal Quantity to REAL and translates statusCounts as a single GROUP BY query.
        using var sqliteConn = new SqliteConnection("Data Source=:memory:");
        sqliteConn.Open();
        var sqliteOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite(sqliteConn)
            .Options;
        using var sqliteDb = new AppDbContext(sqliteOptions);
        var sqliteHandler = new GetLedgerEntriesHandler(sqliteDb);

        var sqliteQtyBody = ExtractSqlBody(sqliteHandler.BuildOrderedQuery(new LedgerEntryListQuery(
            SortBy: LedgerEntrySortBy.Quantity,
            SortDir: SortDirection.Asc))
            .ToQueryString());
        Assert.Contains("CAST(", sqliteQtyBody, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("REAL", sqliteQtyBody, StringComparison.OrdinalIgnoreCase);

        var sqliteCountsBody = ExtractSqlBody(sqliteHandler.BuildStatusCountsQuery(new LedgerEntryListQuery(
            Mvos: ["O'Brien"]))
            .ToQueryString());
        Assert.Contains("GROUP BY", sqliteCountsBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("O'Brien", sqliteCountsBody, StringComparison.Ordinal);
    }

    private static string ExtractSqlBody(string queryString) => SplitQueryString(queryString).Body;

    private static (string Header, string Body) SplitQueryString(string queryString)
    {
        var lines = queryString.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n');
        var headerLines = lines.TakeWhile(l => l.StartsWith("--", StringComparison.Ordinal) || string.IsNullOrWhiteSpace(l));
        var bodyLines = lines.SkipWhile(l => l.StartsWith("--", StringComparison.Ordinal) || string.IsNullOrWhiteSpace(l));
        return (string.Join('\n', headerLines), string.Join('\n', bodyLines));
    }

    private static async Task SeedCatalogAsync(AppDbContext db)
    {
        var code1 = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var code2a = new CodeGroup { Id = Guid.NewGuid(), Code = "10140002" };
        var code2b = new CodeGroup { Id = Guid.NewGuid(), Code = "10140003" };
        var code3 = new CodeGroup { Id = Guid.NewGuid(), Code = "10140004" };
        var code4 = new CodeGroup { Id = Guid.NewGuid(), Code = "11130001" };
        var code5 = new CodeGroup { Id = Guid.NewGuid(), Code = "10140005" };

        var row1 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            Name = "Ноутбук Lenovo",
            Subaccount = "1014",
            Mvo = "Косінов С.В.",
            Quantity = 1m
        };
        var row2 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            Name = "Ноутбук HP",
            Subaccount = "1014/1",
            Mvo = "Косінов С.В.",
            Quantity = 5m
        };
        var row3 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 3,
            Name = "Ноутбук Dell",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 2m
        };
        var row4 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 4,
            Name = "Стіл",
            Subaccount = "1113",
            Mvo = "Іванчук М.І.",
            Quantity = 10m
        };
        var row5 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 5,
            Name = "Монітор",
            Subaccount = "1014",
            Mvo = null,
            Quantity = 3m
        };
        var row6 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 6,
            Name = "Стілець",
            Subaccount = "1113",
            Mvo = "   ",
            Quantity = 4m
        };

        db.CodeGroups.AddRange(code1, code2a, code2b, code3, code4, code5);
        db.LedgerEntries.AddRange(row1, row2, row3, row4, row5, row6);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = row1.Id, CodeGroupId = code1.Id },
            new LedgerEntryCode { LedgerEntryId = row2.Id, CodeGroupId = code2a.Id },
            new LedgerEntryCode { LedgerEntryId = row2.Id, CodeGroupId = code2b.Id },
            new LedgerEntryCode { LedgerEntryId = row3.Id, CodeGroupId = code3.Id },
            new LedgerEntryCode { LedgerEntryId = row4.Id, CodeGroupId = code4.Id },
            new LedgerEntryCode { LedgerEntryId = row5.Id, CodeGroupId = code5.Id });

        db.Assets.AddRange(
            // row 1: registered (case-insensitive MVO)
            new Asset { CodeGroupId = code1.Id, RegisteredForMvo = "косінов с.в.", AllocatedAt = DateTime.UtcNow },
            // row 2: partial (only code2a registered)
            new Asset { CodeGroupId = code2a.Id, RegisteredForMvo = "Косінов С.В.", AllocatedAt = DateTime.UtcNow },
            // row 3: asset belongs to another MVO, so row 3 is still unregistered
            new Asset { CodeGroupId = code3.Id, RegisteredForMvo = "Інший М.В.", AllocatedAt = DateTime.UtcNow },
            // row 4: registered
            new Asset { CodeGroupId = code4.Id, RegisteredForMvo = "ІВАНЧУК М.І.", AllocatedAt = DateTime.UtcNow },
            // row 5: null MVO row stays unregistered even if code5 has an asset
            new Asset { CodeGroupId = code5.Id, RegisteredForMvo = "Косінов С.В.", AllocatedAt = DateTime.UtcNow });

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
