using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Inventory;
using InventoryPack.Features.Inventory.Handlers;
using InventoryPack.Features.Printing;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Tests;

public sealed class InventoryWorkspaceEndpointsTests
{
    [Fact]
    public async Task SessionSummaries_PopulateExpectedLedgerRows_AcrossCreateListAndComplete_WithScopeCaching()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("auditor@kpnu.edu.ua", "Аудитор");
        var entry1 = new LedgerEntry { SourceRowNumber = 1, Name = "Ноутбук", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m };
        var entry2 = new LedgerEntry { SourceRowNumber = 2, Name = "Монітор", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 2m };
        var entry3 = new LedgerEntry { SourceRowNumber = 3, Name = "Стіл", Subaccount = "1016", Mvo = "Петренко О.В.", Quantity = 1m };
        var entry4 = new LedgerEntry { SourceRowNumber = 4, Name = "Шафа", Subaccount = "1113", Mvo = null, Quantity = 1m };

        db.Users.Add(user);
        db.LedgerEntries.AddRange(entry1, entry2, entry3, entry4);
        await db.SaveChangesAsync();

        var createHandler = new CreateInventorySessionHandler(db);

        var globalCreated = Assert.IsType<CreateInventorySessionResult.Success>(
            await createHandler.HandleAsync(new CreateInventorySessionRequest("Повна"), user.Id)).Session;
        Assert.Equal(4, globalCreated.ExpectedLedgerRows);

        var multiCreated1 = Assert.IsType<CreateInventorySessionResult.Success>(
            await createHandler.HandleAsync(
                new CreateInventorySessionRequest(
                    "Два МВО #1",
                    ScopeMvos: ["Іванчук М.І.", "Петренко О.В."],
                    ScopeSubaccounts: ["1014", "1016"]),
                user.Id)).Session;
        Assert.Equal(3, multiCreated1.ExpectedLedgerRows);

        // Same logical scope with reversed order and different casing exercises scope cache in list handler.
        var multiCreated2 = Assert.IsType<CreateInventorySessionResult.Success>(
            await createHandler.HandleAsync(
                new CreateInventorySessionRequest(
                    "Два МВО #2",
                    ScopeMvos: ["петренко о.в.", "ІВАНЧУК М.І."],
                    ScopeSubaccounts: ["1016", "1014"]),
                user.Id)).Session;
        Assert.Equal(3, multiCreated2.ExpectedLedgerRows);

        var narrowCreated = Assert.IsType<CreateInventorySessionResult.Success>(
            await createHandler.HandleAsync(
                new CreateInventorySessionRequest("Тільки Іванчук", ScopeMvo: "Іванчук М.І.", ScopeSubaccount: "1014"),
                user.Id)).Session;
        Assert.Equal(2, narrowCreated.ExpectedLedgerRows);

        var list = await new GetInventorySessionsHandler(db).HandleAsync();
        Assert.Equal(4, list.Count);
        Assert.Equal(4, list.Single(s => s.Id == globalCreated.Id).ExpectedLedgerRows);
        Assert.Equal(3, list.Single(s => s.Id == multiCreated1.Id).ExpectedLedgerRows);
        Assert.Equal(3, list.Single(s => s.Id == multiCreated2.Id).ExpectedLedgerRows);
        Assert.Equal(2, list.Single(s => s.Id == narrowCreated.Id).ExpectedLedgerRows);

        var completed = await new CompleteInventorySessionHandler(db).HandleAsync(narrowCreated.Id);
        Assert.NotNull(completed);
        Assert.Equal(2, completed.ExpectedLedgerRows);
    }

    [Fact]
    public async Task InventoryScanItemDto_PopulatesSubaccount_ConsistentlyWithName_AcrossRecordDuplicateAndDetail()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("scanner@kpnu.edu.ua", "Сканувальник");
        var sharedCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var orphanCode = new CodeGroup { Id = Guid.NewGuid(), Code = "99990001" };

        var entryInScope = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            Name = "Ноутбук (Іванчук)",
            Subaccount = " 1014 ",
            Mvo = "Іванчук М.І.",
            Quantity = 1m
        };
        var entryOtherSub = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            Name = "Ноутбук (Петренко)",
            Subaccount = "1113/1",
            Mvo = "Петренко О.В.",
            Quantity = 1m
        };

        var assetInScope = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedCode.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entryInScope.Id,
            AllocatedAt = DateTime.UtcNow
        };
        var assetOutOfScope = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedCode.Id,
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = null, // Verify ResolvePreferredEntry still picks Петренко's row via MVO!
            AllocatedAt = DateTime.UtcNow
        };
        var assetOrphan = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = orphanCode.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = null,
            AllocatedAt = DateTime.UtcNow
        };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Перевірка 1014",
            ScopeSubaccount = "1014",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };
        var globalSession = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Глобальна",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };

        db.Users.Add(user);
        db.CodeGroups.AddRange(sharedCode, orphanCode);
        db.LedgerEntries.AddRange(entryInScope, entryOtherSub);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entryInScope.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = entryOtherSub.Id, CodeGroupId = sharedCode.Id });
        db.Assets.AddRange(assetInScope, assetOutOfScope, assetOrphan);
        db.InventorySessions.AddRange(session, globalSession);
        await db.SaveChangesAsync();

        // Direct unit check on ResolvePreferredEntry & ResolveDisplayName consistency.
        var linked = new List<LedgerEntryScopeInfo>
        {
            new(entryInScope.Id, sharedCode.Id, entryInScope.Mvo, entryInScope.Subaccount, entryInScope.Name, 1),
            new(entryOtherSub.Id, sharedCode.Id, entryOtherSub.Mvo, entryOtherSub.Subaccount, entryOtherSub.Name, 2)
        };
        Assert.Null(InventoryScopeEvaluator.ResolvePreferredEntry([], null, "1014", null, "Іванчук М.І."));
        var preferredOut = InventoryScopeEvaluator.ResolvePreferredEntry(linked, null, "1014", null, "Петренко О.В.");
        Assert.NotNull(preferredOut);
        Assert.Equal(entryOtherSub.Id, preferredOut.LedgerEntryId);
        Assert.Equal("1113/1", preferredOut.Subaccount);
        Assert.Equal(preferredOut.Name, InventoryScopeEvaluator.ResolveDisplayName(linked, null, "1014", null, "Петренко О.В."));

        var recordHandler = new RecordInventoryScanHandler(db);

        var matchedCreated = Assert.IsType<RecordInventoryScanResult.Created>(
            await recordHandler.HandleAsync(session.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetInScope.Id)), user.Id));
        Assert.Equal("1014", matchedCreated.Response.Scan.Subaccount);
        Assert.Equal("Ноутбук (Іванчук)", matchedCreated.Response.Scan.Name);

        var matchedDuplicate = Assert.IsType<RecordInventoryScanResult.Duplicate>(
            await recordHandler.HandleAsync(session.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetInScope.Id)), user.Id));
        Assert.Equal("1014", matchedDuplicate.Response.Scan.Subaccount);
        Assert.Equal("Ноутбук (Іванчук)", matchedDuplicate.Response.Scan.Name);

        var outOfScopeCreated = Assert.IsType<RecordInventoryScanResult.Created>(
            await recordHandler.HandleAsync(session.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetOutOfScope.Id)), user.Id));
        Assert.Equal(nameof(ScanOutcome.OutOfScopeSubaccount), outOfScopeCreated.Response.Outcome);
        Assert.Equal("1113/1", outOfScopeCreated.Response.Scan.Subaccount);
        Assert.Equal("Ноутбук (Петренко)", outOfScopeCreated.Response.Scan.Name);

        var orphanCreated = Assert.IsType<RecordInventoryScanResult.Created>(
            await recordHandler.HandleAsync(globalSession.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetOrphan.Id)), user.Id));
        Assert.Null(orphanCreated.Response.Scan.Subaccount);
        Assert.Equal(InventoryScopeEvaluator.FallbackItemName, orphanCreated.Response.Scan.Name);

        var detail = await new GetInventorySessionHandler(db).HandleAsync(session.Id);
        Assert.NotNull(detail);
        Assert.Equal(2, detail.Scans.Count);
        Assert.Equal("1014", detail.Scans.Single(s => s.AssetId == assetInScope.Id).Subaccount);
        Assert.Equal("1113/1", detail.Scans.Single(s => s.AssetId == assetOutOfScope.Id).Subaccount);
    }

    private static AppUser CreateUser(string email, string? displayName) => new()
    {
        Id = Guid.NewGuid(),
        Email = email,
        DisplayName = displayName,
        Role = UserRole.Admin,
        IsActive = true,
        CreatedAt = DateTime.UtcNow
    };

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
