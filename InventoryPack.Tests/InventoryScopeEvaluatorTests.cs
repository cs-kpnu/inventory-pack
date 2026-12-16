using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Inventory;
using InventoryPack.Features.Inventory.Handlers;
using InventoryPack.Features.Printing;
using InventoryPack.Features.Reports;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Tests;

public sealed class InventoryScopeEvaluatorTests
{
    [Fact]
    public void EvaluateScanOutcome_SubaccountOnly_RejectsAssetRegisteredForDifferentMvoOnOtherSubaccount()
    {
        var codeGroupId = Guid.NewGuid();
        var linkedEntries = new List<LedgerEntryScopeInfo>
        {
            new(Guid.NewGuid(), codeGroupId, "Іванчук М.І.", "1014", "Ноутбук", 1),
            new(Guid.NewGuid(), codeGroupId, "Петренко О.В.", "1113/1", "Ноутбук", 2)
        };

        var mvoAOutcome = InventoryScopeEvaluator.EvaluateScanOutcome(
            "Іванчук М.І.",
            linkedEntries,
            scopeMvo: null,
            scopeSubaccount: "1014");

        var mvoBOutcome = InventoryScopeEvaluator.EvaluateScanOutcome(
            "Петренко О.В.",
            linkedEntries,
            scopeMvo: null,
            scopeSubaccount: "1014");

        Assert.Equal(ScanOutcome.Matched, mvoAOutcome);
        Assert.Equal(ScanOutcome.OutOfScopeSubaccount, mvoBOutcome);
    }

    [Fact]
    public void EvaluateScanOutcome_SubaccountOnly_MatchesMvoCaseAndWhitespaceInsensitively()
    {
        var codeGroupId = Guid.NewGuid();
        var linkedEntries = new List<LedgerEntryScopeInfo>
        {
            new(Guid.NewGuid(), codeGroupId, "  Іванчук М.І. ", " 1014 ", "Стіл", 1),
            new(Guid.NewGuid(), codeGroupId, "Петренко О.В.", "1113/1", "Стіл", 2)
        };

        var outcome = InventoryScopeEvaluator.EvaluateScanOutcome(
            "іванчук м.і.",
            linkedEntries,
            scopeMvo: null,
            scopeSubaccount: "1014");

        Assert.Equal(ScanOutcome.Matched, outcome);
    }

    [Fact]
    public void EvaluateScanOutcome_SubaccountOnly_HandlesNullMvoEntriesAndAssets()
    {
        var codeGroupId = Guid.NewGuid();
        var entriesWithNullOn1014 = new List<LedgerEntryScopeInfo>
        {
            new(Guid.NewGuid(), codeGroupId, null, "1014", "Шафа", 1),
            new(Guid.NewGuid(), codeGroupId, "Петренко О.В.", "1113/1", "Шафа", 2)
        };

        Assert.Equal(
            ScanOutcome.Matched,
            InventoryScopeEvaluator.EvaluateScanOutcome(null, entriesWithNullOn1014, null, "1014"));
        Assert.Equal(
            ScanOutcome.OutOfScopeSubaccount,
            InventoryScopeEvaluator.EvaluateScanOutcome("Петренко О.В.", entriesWithNullOn1014, null, "1014"));

        var entriesWithoutNullOn1014 = new List<LedgerEntryScopeInfo>
        {
            new(Guid.NewGuid(), codeGroupId, "Іванчук М.І.", "1014", "Шафа", 1),
            new(Guid.NewGuid(), codeGroupId, null, "1113/1", "Шафа", 2)
        };

        Assert.Equal(
            ScanOutcome.OutOfScopeSubaccount,
            InventoryScopeEvaluator.EvaluateScanOutcome(null, entriesWithoutNullOn1014, null, "1014"));
    }

    [Fact]
    public void EvaluateScanOutcome_MvoAndSubaccount_AndGlobalScopes_RemainConsistent()
    {
        var codeGroupId = Guid.NewGuid();
        var linkedEntries = new List<LedgerEntryScopeInfo>
        {
            new(Guid.NewGuid(), codeGroupId, "МВО А", "1014", "Проєктор", 1),
            new(Guid.NewGuid(), codeGroupId, "МВО Б", "1113/1", "Проєктор", 2)
        };

        Assert.Equal(
            ScanOutcome.Matched,
            InventoryScopeEvaluator.EvaluateScanOutcome("МВО Б", linkedEntries, scopeMvo: null, scopeSubaccount: null));
        Assert.Equal(
            ScanOutcome.Matched,
            InventoryScopeEvaluator.EvaluateScanOutcome("МВО А", linkedEntries, scopeMvo: "МВО А", scopeSubaccount: "1014"));
        Assert.Equal(
            ScanOutcome.OutOfScopeSubaccount,
            InventoryScopeEvaluator.EvaluateScanOutcome("МВО А", linkedEntries, scopeMvo: "МВО А", scopeSubaccount: "1113/1"));
        Assert.Equal(
            ScanOutcome.OutOfScopeMvo,
            InventoryScopeEvaluator.EvaluateScanOutcome("МВО Б", linkedEntries, scopeMvo: "МВО А", scopeSubaccount: "1014"));
        Assert.Equal(
            ScanOutcome.OutOfScopeSubaccount,
            InventoryScopeEvaluator.EvaluateScanOutcome("МВО А", [], scopeMvo: null, scopeSubaccount: "1014"));
    }

    [Fact]
    public void ResolveDisplayName_SubaccountOnly_PrefersRegisteredEntryWhenAssetMvoIsOutOfScope()
    {
        var codeGroupId = Guid.NewGuid();
        var entryAId = Guid.NewGuid();
        var entryBId = Guid.NewGuid();
        var linkedEntries = new List<LedgerEntryScopeInfo>
        {
            new(entryAId, codeGroupId, "МВО А", "1014", "Назва МВО А", 1),
            new(entryBId, codeGroupId, "МВО Б", "1113/1", "Назва МВО Б", 2)
        };

        var resolved = InventoryScopeEvaluator.ResolveDisplayName(
            linkedEntries,
            scopeMvo: null,
            scopeSubaccount: "1014",
            registeredFromLedgerEntryId: entryBId,
            assetRegisteredForMvo: "МВО Б");

        Assert.Equal("Назва МВО Б", resolved);
    }

    [Fact]
    public async Task SubaccountOnlySession_CountsScansAndReportsOnlyAssetsWhoseMvoMatchesSubaccountEntry()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = new AppUser
        {
            Id = Guid.NewGuid(),
            Email = "auditor@kpnu.edu.ua",
            DisplayName = "Аудитор",
            Role = UserRole.Admin,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        };

        var sharedGroup = new CodeGroup
        {
            Id = Guid.NewGuid(),
            Code = "10140001"
        };

        var nullMvoGroup = new CodeGroup
        {
            Id = Guid.NewGuid(),
            Code = "10140002"
        };

        var entryMvoA1014First = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            SourceTitle = "Ноутбук",
            Name = "Ноутбук",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 1m
        };

        var entryMvoA1014Duplicate = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            SourceTitle = "Ноутбук",
            Name = "Ноутбук",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 1m
        };

        var entryMvoB1113 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 3,
            SourceTitle = "Ноутбук",
            Name = "Ноутбук",
            Unit = "шт",
            Subaccount = "1113/1",
            Mvo = "Петренко О.В.",
            Quantity = 1m
        };

        var entryNullMvo1014 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 4,
            SourceTitle = "Шафа",
            Name = "Шафа",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = null,
            Quantity = 1m
        };

        var entryMvoC1113NullGroup = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 5,
            SourceTitle = "Шафа",
            Name = "Шафа",
            Unit = "шт",
            Subaccount = "1113/1",
            Mvo = "Сидоренко І.П.",
            Quantity = 1m
        };

        var assetMvoA = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedGroup.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "іванчук м.і.",
            RegisteredFromLedgerEntryId = entryMvoA1014First.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetMvoB = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedGroup.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = entryMvoB1113.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetNullMvo = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = nullMvoGroup.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = null,
            RegisteredFromLedgerEntryId = entryNullMvo1014.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetMvoC = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = nullMvoGroup.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Сидоренко І.П.",
            RegisteredFromLedgerEntryId = entryMvoC1113NullGroup.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Перевірка субрахунку 1014",
            ScopeMvo = null,
            ScopeSubaccount = "1014",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };

        db.Users.Add(user);
        db.CodeGroups.AddRange(sharedGroup, nullMvoGroup);
        db.LedgerEntries.AddRange(
            entryMvoA1014First,
            entryMvoA1014Duplicate,
            entryMvoB1113,
            entryNullMvo1014,
            entryMvoC1113NullGroup);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entryMvoA1014First.Id, CodeGroupId = sharedGroup.Id },
            new LedgerEntryCode { LedgerEntryId = entryMvoA1014Duplicate.Id, CodeGroupId = sharedGroup.Id },
            new LedgerEntryCode { LedgerEntryId = entryMvoB1113.Id, CodeGroupId = sharedGroup.Id },
            new LedgerEntryCode { LedgerEntryId = entryNullMvo1014.Id, CodeGroupId = nullMvoGroup.Id },
            new LedgerEntryCode { LedgerEntryId = entryMvoC1113NullGroup.Id, CodeGroupId = nullMvoGroup.Id });
        db.Assets.AddRange(assetMvoA, assetMvoB, assetNullMvo, assetMvoC);
        db.InventorySessions.Add(session);
        await db.SaveChangesAsync();

        // Only assetMvoA (MVO matches entry on 1014) and assetNullMvo (null MVO matches null entry on 1014) are in scope.
        // assetMvoB and assetMvoC belong to MVOs whose entries are on 1113/1, not 1014.
        var inScopeCount = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
            db,
            scopeMvo: null,
            scopeSubaccount: "1014",
            CancellationToken.None);
        Assert.Equal(2, inScopeCount);

        // Verify MVO-only and MVO+subaccount counts remain accurate on the same shared CodeGroups.
        Assert.Equal(
            1,
            await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
                db,
                scopeMvo: "Іванчук М.І.",
                scopeSubaccount: null,
                CancellationToken.None));
        Assert.Equal(
            1,
            await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
                db,
                scopeMvo: "Іванчук М.І.",
                scopeSubaccount: "1014",
                CancellationToken.None));
        Assert.Equal(
            0,
            await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
                db,
                scopeMvo: "Іванчук М.І.",
                scopeSubaccount: "1113/1",
                CancellationToken.None));
        Assert.Equal(
            4,
            await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
                db,
                scopeMvo: null,
                scopeSubaccount: null,
                CancellationToken.None));

        var recordHandler = new RecordInventoryScanHandler(db);

        var scanAResult = await recordHandler.HandleAsync(
            session.Id,
            new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetMvoA.Id)),
            user.Id);
        var createdA = Assert.IsType<RecordInventoryScanResult.Created>(scanAResult);
        Assert.Equal(nameof(ScanOutcome.Matched), createdA.Response.Outcome);

        var scanBResult = await recordHandler.HandleAsync(
            session.Id,
            new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetMvoB.Id)),
            user.Id);
        var createdB = Assert.IsType<RecordInventoryScanResult.Created>(scanBResult);
        Assert.Equal(nameof(ScanOutcome.OutOfScopeSubaccount), createdB.Response.Outcome);

        var scanNullResult = await recordHandler.HandleAsync(
            session.Id,
            new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetNullMvo.Id)),
            user.Id);
        var createdNull = Assert.IsType<RecordInventoryScanResult.Created>(scanNullResult);
        Assert.Equal(nameof(ScanOutcome.Matched), createdNull.Response.Outcome);

        var detailHandler = new GetInventorySessionHandler(db);
        var detail = await detailHandler.HandleAsync(session.Id);
        Assert.NotNull(detail);
        Assert.Equal(2, detail.RegisteredInScopeAssets);
        Assert.Equal(2, detail.MatchedScans);
        Assert.Equal(1, detail.OutOfScopeScans);

        var listHandler = new GetInventorySessionsHandler(db);
        var summaries = await listHandler.HandleAsync();
        var summary = Assert.Single(summaries);
        Assert.Equal(2, summary.RegisteredInScopeAssets);
        Assert.Equal(2, summary.MatchedScans);
        Assert.Equal(1, summary.OutOfScopeScans);

        var reportBuilder = new InventoryReportBuilder(db);
        var report = await reportBuilder.BuildAsync(session.Id, new InventoryReportOptions());
        Assert.NotNull(report);
        Assert.Equal(2, report.Summary.TotalRegisteredTags);
        Assert.Equal(2, report.Summary.TotalMatchedScans);
        Assert.Equal(0, report.Summary.MissingTagsCount);
        Assert.Equal(1, report.Summary.OutOfScopeScansCount);
        var outOfScopeItem = Assert.Single(report.OutOfScopeScans);
        Assert.Equal(assetMvoB.Id, outOfScopeItem.AssetId);
        Assert.Equal(ScanOutcome.OutOfScopeSubaccount, outOfScopeItem.Outcome);
    }

    [Fact]
    public async Task CountRegisteredInScopeAssetsAsync_SubaccountOnly_TreatsWhitespaceOnlyMvoAsNull()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var group = new CodeGroup { Id = Guid.NewGuid(), Code = "10140099" };
        var entryBlank = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            SourceTitle = "Стілець",
            Name = "Стілець",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = "   ",
            Quantity = 1m
        };
        var assetNull = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = group.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = null,
            RegisteredFromLedgerEntryId = entryBlank.Id,
            AllocatedAt = DateTime.UtcNow
        };
        var assetNamed = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = group.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = entryBlank.Id,
            AllocatedAt = DateTime.UtcNow
        };

        db.CodeGroups.Add(group);
        db.LedgerEntries.Add(entryBlank);
        db.LedgerEntryCodes.Add(new LedgerEntryCode { LedgerEntryId = entryBlank.Id, CodeGroupId = group.Id });
        db.Assets.AddRange(assetNull, assetNamed);
        await db.SaveChangesAsync();

        var count = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
            db,
            scopeMvo: null,
            scopeSubaccount: "1014",
            CancellationToken.None);

        Assert.Equal(1, count);
    }

    [Fact]
    public void SubaccountOnlyRegisteredAssetsQuery_TranslatesCleanlyForPostgreSql()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql("Host=localhost;Database=inventory_pack_test;Username=postgres;Password=postgres")
            .Options;

        using var db = new AppDbContext(options);

        var query = InventoryScopeEvaluator.BuildRegisteredInScopeAssetsQuery(
            db,
            scopeMvo: null,
            scopeSubaccount: "1014");

        var sql = query.ToQueryString();
        Assert.Contains("equals_ignore_case", sql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("LedgerEntryCodes", sql, StringComparison.Ordinal);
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
