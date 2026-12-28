using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Auth;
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

public sealed class ReopenInventorySessionTests
{
    [Fact]
    public async Task ReopenHandler_ReopensCompletedSession_PreservesAccurateSummaryAndAllowsNewScans()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var admin = CreateUser("admin@kpnu.edu.ua", "Адміністратор", UserRole.Admin);
        var codeInScope = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var codeOutOfScope = new CodeGroup { Id = Guid.NewGuid(), Code = "11130001" };

        var entry1 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            Name = "Ноутбук",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 1m
        };
        var entry2 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            Name = "Монітор",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 1m
        };
        var entryOut = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 3,
            Name = "Шафа",
            Subaccount = "1113",
            Mvo = "Петренко О.В.",
            Quantity = 1m
        };

        var assetMatched = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = codeInScope.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entry1.Id,
            AllocatedAt = DateTime.UtcNow
        };
        var assetSecondInScope = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = codeInScope.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entry2.Id,
            AllocatedAt = DateTime.UtcNow
        };
        var assetOutOfScope = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = codeOutOfScope.Id,
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = entryOut.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Інвентаризація 1014",
            ScopeMvo = "Іванчук М.І.",
            ScopeSubaccount = "1014",
            Status = InventorySessionStatus.Completed,
            CreatedByUserId = admin.Id,
            StartedAt = DateTime.UtcNow.AddHours(-2),
            CompletedAt = DateTime.UtcNow.AddHours(-1)
        };

        db.Users.Add(admin);
        db.CodeGroups.AddRange(codeInScope, codeOutOfScope);
        db.LedgerEntries.AddRange(entry1, entry2, entryOut);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entry1.Id, CodeGroupId = codeInScope.Id },
            new LedgerEntryCode { LedgerEntryId = entry2.Id, CodeGroupId = codeInScope.Id },
            new LedgerEntryCode { LedgerEntryId = entryOut.Id, CodeGroupId = codeOutOfScope.Id });
        db.Assets.AddRange(assetMatched, assetSecondInScope, assetOutOfScope);
        db.InventorySessions.Add(session);
        db.InventoryScans.AddRange(
            new InventoryScan
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                AssetId = assetMatched.Id,
                ScannedByUserId = admin.Id,
                ScannedAt = DateTime.UtcNow.AddMinutes(-90)
            },
            new InventoryScan
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                AssetId = assetOutOfScope.Id,
                ScannedByUserId = admin.Id,
                ScannedAt = DateTime.UtcNow.AddMinutes(-80)
            });
        await db.SaveChangesAsync();

        // While completed, scanning is rejected with Conflict.
        var scanHandler = new RecordInventoryScanHandler(db);
        var blockedScan = await scanHandler.HandleAsync(
            session.Id,
            new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetSecondInScope.Id)),
            admin.Id);
        Assert.IsType<RecordInventoryScanResult.Conflict>(blockedScan);

        var reopenHandler = new ReopenInventorySessionHandler(db);
        var summary = await reopenHandler.HandleAsync(session.Id);

        Assert.NotNull(summary);
        Assert.Equal("Open", summary.Status);
        Assert.Null(summary.CompletedAt);
        Assert.Equal(2, summary.TotalScans);
        Assert.Equal(1, summary.MatchedScans);
        Assert.Equal(1, summary.OutOfScopeScans);
        Assert.Equal(2, summary.RegisteredInScopeAssets);
        Assert.Equal(2, summary.ExpectedLedgerRows);

        var persisted = await db.InventorySessions.AsNoTracking().SingleAsync(s => s.Id == session.Id);
        Assert.Equal(InventorySessionStatus.Open, persisted.Status);
        Assert.Null(persisted.CompletedAt);

        // After reopening, scanning succeeds again.
        var allowedScan = await scanHandler.HandleAsync(
            session.Id,
            new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetSecondInScope.Id)),
            admin.Id);
        Assert.IsType<RecordInventoryScanResult.Created>(allowedScan);
    }

    [Fact]
    public async Task ReopenHandler_OnAlreadyOpenSession_IsIdempotent()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var admin = CreateUser("admin@kpnu.edu.ua", "Адміністратор", UserRole.Admin);
        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Відкрита сесія",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = admin.Id,
            StartedAt = DateTime.UtcNow.AddMinutes(-30),
            CompletedAt = null
        };

        db.Users.Add(admin);
        db.InventorySessions.Add(session);
        await db.SaveChangesAsync();

        var summary = await new ReopenInventorySessionHandler(db).HandleAsync(session.Id);

        Assert.NotNull(summary);
        Assert.Equal("Open", summary.Status);
        Assert.Null(summary.CompletedAt);
        Assert.Equal(0, summary.TotalScans);

        var persisted = await db.InventorySessions.AsNoTracking().SingleAsync(s => s.Id == session.Id);
        Assert.Equal(InventorySessionStatus.Open, persisted.Status);
        Assert.Null(persisted.CompletedAt);
    }

    [Fact]
    public async Task ReopenHandler_WhenSessionDoesNotExist_ReturnsNull()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();

        var summary = await new ReopenInventorySessionHandler(fixture.Db).HandleAsync(Guid.NewGuid());

        Assert.Null(summary);
    }

    [Fact]
    public async Task ReopenEndpoint_EnforcesAdminOnlyPolicy_AndReturnsExpectedResponses()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var admin = CreateUser("admin@kpnu.edu.ua", "Адміністратор", UserRole.Admin);
        var completedAt = DateTime.UtcNow.AddMinutes(-15);
        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Завершена сесія",
            Status = InventorySessionStatus.Completed,
            CreatedByUserId = admin.Id,
            StartedAt = DateTime.UtcNow.AddHours(-1),
            CompletedAt = completedAt
        };

        db.Users.Add(admin);
        db.InventorySessions.Add(session);
        await db.SaveChangesAsync();

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Services.AddDbContext<AppDbContext>(options => options.UseSqlite(fixture.Connection));
        builder.Services.AddInventoryFeature();
        builder.Services
            .AddAuthentication(RoleHeaderTestAuthHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, RoleHeaderTestAuthHandler>(
                RoleHeaderTestAuthHandler.SchemeName,
                _ => { });
        builder.Services
            .AddAuthorizationBuilder()
            .AddPolicy(AuthServiceExtensions.AdminOnlyPolicy, policy =>
                policy.RequireAuthenticatedUser().RequireRole(nameof(UserRole.Admin)));

        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapInventoryEndpoints();
        await app.StartAsync();

        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };

            // 0. Anonymous request gets 401 Unauthorized and session remains Completed in DB.
            using (var anonymousResponse = await client.PostAsync(
                $"/api/inventory-sessions/{session.Id}/reopen",
                content: null))
            {
                Assert.Equal(HttpStatusCode.Unauthorized, anonymousResponse.StatusCode);
            }

            var stillCompletedAfterAnonymous = await db.InventorySessions.AsNoTracking().SingleAsync(s => s.Id == session.Id);
            Assert.Equal(InventorySessionStatus.Completed, stillCompletedAfterAnonymous.Status);
            Assert.NotNull(stillCompletedAfterAnonymous.CompletedAt);

            // 1. Operator gets 403 Forbidden and session remains Completed in DB.
            using (var operatorRequest = new HttpRequestMessage(
                HttpMethod.Post,
                $"/api/inventory-sessions/{session.Id}/reopen"))
            {
                operatorRequest.Headers.Add(RoleHeaderTestAuthHandler.RoleHeaderName, nameof(UserRole.Operator));
                using var operatorResponse = await client.SendAsync(operatorRequest);
                Assert.Equal(HttpStatusCode.Forbidden, operatorResponse.StatusCode);
            }

            var stillCompleted = await db.InventorySessions.AsNoTracking().SingleAsync(s => s.Id == session.Id);
            Assert.Equal(InventorySessionStatus.Completed, stillCompleted.Status);
            Assert.NotNull(stillCompleted.CompletedAt);

            // 2. Admin reopening non-existent session gets 404 Not Found with localized error.
            using (var missingRequest = new HttpRequestMessage(
                HttpMethod.Post,
                $"/api/inventory-sessions/{Guid.NewGuid()}/reopen"))
            {
                missingRequest.Headers.Add(RoleHeaderTestAuthHandler.RoleHeaderName, nameof(UserRole.Admin));
                using var missingResponse = await client.SendAsync(missingRequest);
                Assert.Equal(HttpStatusCode.NotFound, missingResponse.StatusCode);
                using var doc = JsonDocument.Parse(await missingResponse.Content.ReadAsStringAsync());
                Assert.Equal("Сесію інвентаризації не знайдено.", doc.RootElement.GetProperty("error").GetString());
            }

            // 3. Admin gets 200 OK with status == "Open" and completedAt == null, persisted to DB.
            using (var adminRequest = new HttpRequestMessage(
                HttpMethod.Post,
                $"/api/inventory-sessions/{session.Id}/reopen"))
            {
                adminRequest.Headers.Add(RoleHeaderTestAuthHandler.RoleHeaderName, nameof(UserRole.Admin));
                using var adminResponse = await client.SendAsync(adminRequest);
                Assert.Equal(HttpStatusCode.OK, adminResponse.StatusCode);

                var summary = await adminResponse.Content.ReadFromJsonAsync<InventorySessionSummaryDto>();
                Assert.NotNull(summary);
                Assert.Equal(session.Id, summary.Id);
                Assert.Equal("Open", summary.Status);
                Assert.Null(summary.CompletedAt);
            }

            var reopened = await db.InventorySessions.AsNoTracking().SingleAsync(s => s.Id == session.Id);
            Assert.Equal(InventorySessionStatus.Open, reopened.Status);
            Assert.Null(reopened.CompletedAt);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    private static AppUser CreateUser(string email, string? displayName, UserRole role) => new()
    {
        Id = Guid.NewGuid(),
        Email = email,
        DisplayName = displayName,
        Role = role,
        IsActive = true,
        CreatedAt = DateTime.UtcNow
    };

    private sealed class RoleHeaderTestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public const string SchemeName = "TestRole";
        public const string RoleHeaderName = "X-Test-Role";

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var role = Request.Headers[RoleHeaderName].FirstOrDefault();
            if (string.IsNullOrWhiteSpace(role))
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            Claim[] claims =
            [
                new(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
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
