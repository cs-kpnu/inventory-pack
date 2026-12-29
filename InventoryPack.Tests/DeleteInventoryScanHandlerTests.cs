using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Inventory;
using InventoryPack.Features.Inventory.Handlers;
using InventoryPack.Features.Printing;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InventoryPack.Tests;

public sealed class DeleteInventoryScanHandlerTests
{
    private static readonly DateTimeOffset BaseTime = new(2026, 12, 29, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task Admin_CanDeleteOtherUsersOldScan_RecalculatesCounters_AndAllowsRescanAsMatched()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var data = await SeedScenarioAsync(fixture.Db);
        var timeProvider = new FakeTimeProvider(BaseTime);

        var oldScan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.InScopeAsset1.Id,
            ScannedByUserId = data.Operator1.Id,
            ScannedAt = BaseTime.AddMinutes(-10).UtcDateTime
        };
        var secondScan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.OutOfScopeAsset.Id,
            ScannedByUserId = data.Operator2.Id,
            ScannedAt = BaseTime.AddMinutes(-5).UtcDateTime
        };
        fixture.Db.InventoryScans.AddRange(oldScan, secondScan);
        await fixture.Db.SaveChangesAsync();

        var handler = new DeleteInventoryScanHandler(fixture.Db, timeProvider);
        var result = await handler.HandleAsync(data.OpenSession.Id, oldScan.Id, data.Admin.Id, isAdmin: true);

        var deleted = Assert.IsType<DeleteInventoryScanResult.Deleted>(result);
        Assert.Equal(1, deleted.Session.TotalScans);
        Assert.Equal(0, deleted.Session.MatchedScans);
        Assert.Equal(1, deleted.Session.OutOfScopeScans);
        Assert.False(await fixture.Db.InventoryScans.AnyAsync(s => s.Id == oldScan.Id));

        var rescan = await new RecordInventoryScanHandler(fixture.Db).HandleAsync(
            data.OpenSession.Id,
            new RecordInventoryScanRequest(TagPayloadFormatter.Format(data.InScopeAsset1.Id)),
            data.Operator1.Id);
        var created = Assert.IsType<RecordInventoryScanResult.Created>(rescan);
        Assert.Equal(nameof(ScanOutcome.Matched), created.Response.Outcome);
        Assert.Equal(data.Operator1.Id, created.Response.Scan.ScannedByUserId);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(29)]
    [InlineData(30)]
    public async Task Operator_CanDeleteOwnScan_WithinOrAtThirtySeconds(int elapsedSeconds)
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var data = await SeedScenarioAsync(fixture.Db);
        var timeProvider = new FakeTimeProvider(BaseTime.AddSeconds(elapsedSeconds));

        var scan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.InScopeAsset1.Id,
            ScannedByUserId = data.Operator1.Id,
            ScannedAt = BaseTime.UtcDateTime
        };
        fixture.Db.InventoryScans.Add(scan);
        await fixture.Db.SaveChangesAsync();

        var handler = new DeleteInventoryScanHandler(fixture.Db, timeProvider);
        var result = await handler.HandleAsync(data.OpenSession.Id, scan.Id, data.Operator1.Id, isAdmin: false);

        var deleted = Assert.IsType<DeleteInventoryScanResult.Deleted>(result);
        Assert.Equal(0, deleted.Session.TotalScans);
        Assert.Equal(0, deleted.Session.MatchedScans);
        Assert.False(await fixture.Db.InventoryScans.AnyAsync(s => s.Id == scan.Id));
    }

    [Fact]
    public async Task Operator_CannotDeleteOwnScan_AfterThirtySeconds()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var data = await SeedScenarioAsync(fixture.Db);
        var timeProvider = new FakeTimeProvider(BaseTime.AddSeconds(31));

        var scan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.InScopeAsset1.Id,
            ScannedByUserId = data.Operator1.Id,
            ScannedAt = BaseTime.UtcDateTime
        };
        fixture.Db.InventoryScans.Add(scan);
        await fixture.Db.SaveChangesAsync();

        var handler = new DeleteInventoryScanHandler(fixture.Db, timeProvider);
        var result = await handler.HandleAsync(data.OpenSession.Id, scan.Id, data.Operator1.Id, isAdmin: false);

        var forbidden = Assert.IsType<DeleteInventoryScanResult.Forbidden>(result);
        Assert.Equal(
            "Час для самостійного скасування скану (30 с) вичерпано. Зверніться до адміністратора.",
            forbidden.Message);
        Assert.True(await fixture.Db.InventoryScans.AnyAsync(s => s.Id == scan.Id));
    }

    [Fact]
    public async Task Operator_CannotDeleteOtherUsersScan_EvenWithinWindow()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var data = await SeedScenarioAsync(fixture.Db);
        var timeProvider = new FakeTimeProvider(BaseTime.AddSeconds(5));

        var scan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.InScopeAsset1.Id,
            ScannedByUserId = data.Operator2.Id,
            ScannedAt = BaseTime.UtcDateTime
        };
        fixture.Db.InventoryScans.Add(scan);
        await fixture.Db.SaveChangesAsync();

        var handler = new DeleteInventoryScanHandler(fixture.Db, timeProvider);
        var result = await handler.HandleAsync(data.OpenSession.Id, scan.Id, data.Operator1.Id, isAdmin: false);

        var forbidden = Assert.IsType<DeleteInventoryScanResult.Forbidden>(result);
        Assert.Equal("Скасувати чужий скан може лише адміністратор.", forbidden.Message);
        Assert.True(await fixture.Db.InventoryScans.AnyAsync(s => s.Id == scan.Id));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task DeleteScan_InCompletedSession_ReturnsConflict(bool isAdmin)
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var data = await SeedScenarioAsync(fixture.Db);
        var timeProvider = new FakeTimeProvider(BaseTime.AddSeconds(2));

        var scan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.CompletedSession.Id,
            AssetId = data.InScopeAsset1.Id,
            ScannedByUserId = data.Operator1.Id,
            ScannedAt = BaseTime.UtcDateTime
        };
        fixture.Db.InventoryScans.Add(scan);
        await fixture.Db.SaveChangesAsync();

        var actorId = isAdmin ? data.Admin.Id : data.Operator1.Id;
        var handler = new DeleteInventoryScanHandler(fixture.Db, timeProvider);
        var result = await handler.HandleAsync(data.CompletedSession.Id, scan.Id, actorId, isAdmin);

        var conflict = Assert.IsType<DeleteInventoryScanResult.Conflict>(result);
        Assert.Equal(
            "Інвентаризацію вже завершено. Скасувати скан можна лише у відкритій сесії.",
            conflict.Message);
        Assert.True(await fixture.Db.InventoryScans.AnyAsync(s => s.Id == scan.Id));
    }

    [Fact]
    public async Task DeleteScan_WhenSessionOrScanMissing_OrFromAnotherSession_ReturnsNotFound()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var data = await SeedScenarioAsync(fixture.Db);
        var timeProvider = new FakeTimeProvider(BaseTime);

        var otherSessionScan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.CompletedSession.Id,
            AssetId = data.InScopeAsset1.Id,
            ScannedByUserId = data.Operator1.Id,
            ScannedAt = BaseTime.UtcDateTime
        };
        fixture.Db.InventoryScans.Add(otherSessionScan);
        await fixture.Db.SaveChangesAsync();

        var handler = new DeleteInventoryScanHandler(fixture.Db, timeProvider);

        var missingSession = await handler.HandleAsync(Guid.NewGuid(), Guid.NewGuid(), data.Admin.Id, isAdmin: true);
        Assert.IsType<DeleteInventoryScanResult.NotFound>(missingSession);

        var missingScan = await handler.HandleAsync(data.OpenSession.Id, Guid.NewGuid(), data.Admin.Id, isAdmin: true);
        Assert.IsType<DeleteInventoryScanResult.NotFound>(missingScan);

        var wrongSession = await handler.HandleAsync(data.OpenSession.Id, otherSessionScan.Id, data.Admin.Id, isAdmin: true);
        Assert.IsType<DeleteInventoryScanResult.NotFound>(wrongSession);
        Assert.True(await fixture.Db.InventoryScans.AnyAsync(s => s.Id == otherSessionScan.Id));
    }

    [Fact]
    public async Task DeleteOutOfScopeScan_DecrementsOutOfScopeAndTotalScans()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var data = await SeedScenarioAsync(fixture.Db);
        var timeProvider = new FakeTimeProvider(BaseTime.AddSeconds(10));

        var matchedScan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.InScopeAsset1.Id,
            ScannedByUserId = data.Operator1.Id,
            ScannedAt = BaseTime.UtcDateTime
        };
        var outOfScopeScan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.OutOfScopeAsset.Id,
            ScannedByUserId = data.Operator1.Id,
            ScannedAt = BaseTime.UtcDateTime
        };
        fixture.Db.InventoryScans.AddRange(matchedScan, outOfScopeScan);
        await fixture.Db.SaveChangesAsync();

        var handler = new DeleteInventoryScanHandler(fixture.Db, timeProvider);
        var result = await handler.HandleAsync(data.OpenSession.Id, outOfScopeScan.Id, data.Operator1.Id, isAdmin: false);

        var deleted = Assert.IsType<DeleteInventoryScanResult.Deleted>(result);
        Assert.Equal(1, deleted.Session.TotalScans);
        Assert.Equal(1, deleted.Session.MatchedScans);
        Assert.Equal(0, deleted.Session.OutOfScopeScans);
    }

    [Fact]
    public async Task GetInventoryItemTags_AndScansEndpoints_ReturnScanIdAndScannedByUserId()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var data = await SeedScenarioAsync(fixture.Db);

        var scan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.InScopeAsset1.Id,
            ScannedByUserId = data.Operator1.Id,
            ScannedAt = BaseTime.UtcDateTime
        };
        fixture.Db.InventoryScans.Add(scan);
        await fixture.Db.SaveChangesAsync();

        var tagsResult = await new GetInventoryItemTagsHandler(fixture.Db)
            .HandleAsync(data.OpenSession.Id, data.InScopeEntry.Id);
        var success = Assert.IsType<GetInventoryItemTagsResult.Success>(tagsResult);
        var assets = success.Response.Codes.SelectMany(c => c.Assets).ToList();

        var scannedTag = Assert.Single(assets, a => a.AssetId == data.InScopeAsset1.Id);
        Assert.True(scannedTag.IsScanned);
        Assert.Equal(scan.Id, scannedTag.ScanId);
        Assert.Equal(data.Operator1.Id, scannedTag.ScannedByUserId);

        var unscannedTag = Assert.Single(assets, a => a.AssetId == data.InScopeAsset2.Id);
        Assert.False(unscannedTag.IsScanned);
        Assert.Null(unscannedTag.ScanId);
        Assert.Null(unscannedTag.ScannedByUserId);

        var feed = await new GetInventorySessionScansHandler(fixture.Db)
            .HandleAsync(
                data.OpenSession.Id,
                new InventoryScanFeedQuery(
                    null,
                    null,
                    [],
                    [],
                    [],
                    InventoryScanFeedSortBy.ScannedAt,
                    InventorySortDirection.Desc,
                    1,
                    25));
        Assert.NotNull(feed);
        var feedItem = Assert.Single(feed.Items);
        Assert.Equal(scan.Id, feedItem.ScanId);
        Assert.Equal(data.Operator1.Id, feedItem.ScannedByUserId);

        var sessionDetail = await new GetInventorySessionHandler(fixture.Db).HandleAsync(data.OpenSession.Id);
        Assert.NotNull(sessionDetail);
        var detailScan = Assert.Single(sessionDetail.Scans);
        Assert.Equal(scan.Id, detailScan.ScanId);
        Assert.Equal(data.Operator1.Id, detailScan.ScannedByUserId);
    }

    [Fact]
    public async Task DeleteEndpoint_ReturnsExpectedHttpStatusCodesAndPayloads()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var data = await SeedScenarioAsync(fixture.Db);
        var timeProvider = new FakeTimeProvider(BaseTime.AddSeconds(10));

        var ownScan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.InScopeAsset1.Id,
            ScannedByUserId = data.Operator1.Id,
            ScannedAt = BaseTime.UtcDateTime
        };
        var otherScan = new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = data.OpenSession.Id,
            AssetId = data.InScopeAsset2.Id,
            ScannedByUserId = data.Operator2.Id,
            ScannedAt = BaseTime.AddMinutes(-5).UtcDateTime
        };
        fixture.Db.InventoryScans.AddRange(ownScan, otherScan);
        await fixture.Db.SaveChangesAsync();

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton<TimeProvider>(timeProvider);
        builder.Services.AddDbContext<AppDbContext>(options => options.UseSqlite(fixture.Connection));
        builder.Services.AddInventoryFeature();
        builder.Services
            .AddAuthentication(HeaderTestAuthHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, HeaderTestAuthHandler>(
                HeaderTestAuthHandler.SchemeName,
                _ => { });
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapInventoryEndpoints();
        await app.StartAsync();

        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };

            using (var anonResp = await client.DeleteAsync($"/api/inventory-sessions/{data.OpenSession.Id}/scans/{ownScan.Id}"))
            {
                Assert.Equal(HttpStatusCode.Unauthorized, anonResp.StatusCode);
            }

            using (var forbiddenReq = BuildRequest(
                HttpMethod.Delete,
                $"/api/inventory-sessions/{data.OpenSession.Id}/scans/{otherScan.Id}",
                data.Operator1.Id,
                UserRole.Operator))
            using (var forbiddenResp = await client.SendAsync(forbiddenReq))
            {
                Assert.Equal(HttpStatusCode.Forbidden, forbiddenResp.StatusCode);
                using var doc = JsonDocument.Parse(await forbiddenResp.Content.ReadAsStringAsync());
                Assert.Equal("Скасувати чужий скан може лише адміністратор.", doc.RootElement.GetProperty("error").GetString());
            }

            using (var okOperatorReq = BuildRequest(
                HttpMethod.Delete,
                $"/api/inventory-sessions/{data.OpenSession.Id}/scans/{ownScan.Id}",
                data.Operator1.Id,
                UserRole.Operator))
            using (var okOperatorResp = await client.SendAsync(okOperatorReq))
            {
                Assert.Equal(HttpStatusCode.OK, okOperatorResp.StatusCode);
                var summary = await okOperatorResp.Content.ReadFromJsonAsync<InventorySessionSummaryDto>();
                Assert.NotNull(summary);
                Assert.Equal(1, summary.TotalScans);
            }

            using (var adminReq = BuildRequest(
                HttpMethod.Delete,
                $"/api/inventory-sessions/{data.OpenSession.Id}/scans/{otherScan.Id}",
                data.Admin.Id,
                UserRole.Admin))
            using (var adminResp = await client.SendAsync(adminReq))
            {
                Assert.Equal(HttpStatusCode.OK, adminResp.StatusCode);
                var summary = await adminResp.Content.ReadFromJsonAsync<InventorySessionSummaryDto>();
                Assert.NotNull(summary);
                Assert.Equal(0, summary.TotalScans);
            }

            using (var missingReq = BuildRequest(
                HttpMethod.Delete,
                $"/api/inventory-sessions/{data.OpenSession.Id}/scans/{otherScan.Id}",
                data.Admin.Id,
                UserRole.Admin))
            using (var missingResp = await client.SendAsync(missingReq))
            {
                Assert.Equal(HttpStatusCode.NotFound, missingResp.StatusCode);
            }
        }
        finally
        {
            await app.StopAsync();
        }
    }

    private static HttpRequestMessage BuildRequest(HttpMethod method, string uri, Guid userId, UserRole role)
    {
        var req = new HttpRequestMessage(method, uri);
        req.Headers.Add(HeaderTestAuthHandler.UserIdHeaderName, userId.ToString());
        req.Headers.Add(HeaderTestAuthHandler.RoleHeaderName, role.ToString());
        return req;
    }

    private static async Task<SeedData> SeedScenarioAsync(AppDbContext db)
    {
        var admin = CreateUser("admin@kpnu.edu.ua", "Адміністратор", UserRole.Admin);
        var operator1 = CreateUser("op1@kpnu.edu.ua", "Оператор 1", UserRole.Operator);
        var operator2 = CreateUser("op2@kpnu.edu.ua", "Оператор 2", UserRole.Operator);

        var codeInScope = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var codeOutOfScope = new CodeGroup { Id = Guid.NewGuid(), Code = "11130001" };

        var inScopeEntry = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            Name = "Ноутбук",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 2m
        };
        var outOfScopeEntry = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            Name = "Шафа",
            Subaccount = "1113",
            Mvo = "Петренко О.В.",
            Quantity = 1m
        };

        var inScopeAsset1 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = codeInScope.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = inScopeEntry.Id,
            AllocatedAt = BaseTime.AddDays(-1).UtcDateTime
        };
        var inScopeAsset2 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = codeInScope.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = inScopeEntry.Id,
            AllocatedAt = BaseTime.AddHours(-12).UtcDateTime
        };
        var outOfScopeAsset = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = codeOutOfScope.Id,
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = outOfScopeEntry.Id,
            AllocatedAt = BaseTime.AddDays(-1).UtcDateTime
        };

        var openSession = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Активна інвентаризація",
            ScopeMvo = "Іванчук М.І.",
            ScopeSubaccount = "1014",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = admin.Id,
            StartedAt = BaseTime.AddHours(-1).UtcDateTime
        };
        var completedSession = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Завершена інвентаризація",
            ScopeMvo = "Іванчук М.І.",
            ScopeSubaccount = "1014",
            Status = InventorySessionStatus.Completed,
            CreatedByUserId = admin.Id,
            StartedAt = BaseTime.AddHours(-3).UtcDateTime,
            CompletedAt = BaseTime.AddHours(-2).UtcDateTime
        };

        db.Users.AddRange(admin, operator1, operator2);
        db.CodeGroups.AddRange(codeInScope, codeOutOfScope);
        db.LedgerEntries.AddRange(inScopeEntry, outOfScopeEntry);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = inScopeEntry.Id, CodeGroupId = codeInScope.Id },
            new LedgerEntryCode { LedgerEntryId = outOfScopeEntry.Id, CodeGroupId = codeOutOfScope.Id });
        db.Assets.AddRange(inScopeAsset1, inScopeAsset2, outOfScopeAsset);
        db.InventorySessions.AddRange(openSession, completedSession);
        await db.SaveChangesAsync();

        return new SeedData(
            admin,
            operator1,
            operator2,
            inScopeEntry,
            inScopeAsset1,
            inScopeAsset2,
            outOfScopeAsset,
            openSession,
            completedSession);
    }

    private static AppUser CreateUser(string email, string displayName, UserRole role) => new()
    {
        Id = Guid.NewGuid(),
        Email = email,
        DisplayName = displayName,
        Role = role,
        IsActive = true,
        CreatedAt = BaseTime.AddDays(-10).UtcDateTime
    };

    private sealed record SeedData(
        AppUser Admin,
        AppUser Operator1,
        AppUser Operator2,
        LedgerEntry InScopeEntry,
        Asset InScopeAsset1,
        Asset InScopeAsset2,
        Asset OutOfScopeAsset,
        InventorySession OpenSession,
        InventorySession CompletedSession);

    private sealed class FakeTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        private DateTimeOffset _utcNow = utcNow;

        public override DateTimeOffset GetUtcNow() => _utcNow;

        public void Advance(TimeSpan delta) => _utcNow = _utcNow.Add(delta);
    }

    private sealed class HeaderTestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public const string SchemeName = "TestHeaderAuth";
        public const string UserIdHeaderName = "X-Test-User-Id";
        public const string RoleHeaderName = "X-Test-Role";

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var userId = Request.Headers[UserIdHeaderName].FirstOrDefault();
            var role = Request.Headers[RoleHeaderName].FirstOrDefault();
            if (string.IsNullOrWhiteSpace(userId) || string.IsNullOrWhiteSpace(role))
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            Claim[] claims =
            [
                new(ClaimTypes.NameIdentifier, userId),
                new(ClaimTypes.Role, role)
            ];
            var identity = new ClaimsIdentity(claims, SchemeName);
            var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName);
            return Task.FromResult(AuthenticateResult.Success(ticket));
        }
    }

    private sealed class SqliteTestFixture : IAsyncDisposable
    {
        public SqliteConnection Connection { get; }

        public AppDbContext Db { get; }

        private SqliteTestFixture(SqliteConnection connection, AppDbContext db)
        {
            Connection = connection;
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
            await Connection.DisposeAsync();
        }
    }
}
