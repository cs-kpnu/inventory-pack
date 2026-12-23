using System.Text;
using System.Text.RegularExpressions;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Inventory;
using InventoryPack.Features.Inventory.Handlers;
using InventoryPack.Features.Printing;
using InventoryPack.Features.Reports;
using InventoryPack.Features.Reports.Writers;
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

    [Fact]
    public void InventoryScope_NormalizesDeduplicatesSerializesAndFallsBackToLegacySingleColumns()
    {
        var scope = InventoryScope.Create(
            ["  Іванчук М.І. ", "іванчук м.і.", "", "Петренко О.В."],
            [" 1014 ", "1016", "1014"],
            singleMvoFallback: "Ігнорований МВО",
            singleSubaccountFallback: "9999");

        Assert.Equal(["Іванчук М.І.", "Петренко О.В."], scope.Mvos);
        Assert.Equal(["1014", "1016"], scope.Subaccounts);
        Assert.Null(scope.SingleMvo);
        Assert.Null(scope.SingleSubaccount);

        var reordered = InventoryScope.Create(
            ["петренко о.в.", "ІВАНЧУК М.І."],
            ["1016", "1014"]);
        Assert.Equal(scope.GetCacheKey(), reordered.GetCacheKey());

        var restored = InventoryScope.FromStorage(
            scopeMvo: null,
            scopeMvosJson: scope.SerializeMvos(),
            scopeSubaccount: null,
            scopeSubaccountsJson: scope.SerializeSubaccounts());
        Assert.Equal(scope.Mvos, restored.Mvos);
        Assert.Equal(scope.Subaccounts, restored.Subaccounts);

        var legacy = InventoryScope.FromStorage(
            scopeMvo: "  Сидоренко І.П. ",
            scopeMvosJson: null,
            scopeSubaccount: " 1014 ",
            scopeSubaccountsJson: "not-valid-json");
        Assert.Equal(["Сидоренко І.П."], legacy.Mvos);
        Assert.Equal(["1014"], legacy.Subaccounts);
        Assert.Equal("Сидоренко І.П.", legacy.SingleMvo);
        Assert.Equal("1014", legacy.SingleSubaccount);

        Assert.Throws<InvalidOperationException>(() => InventoryScope.FromStorage(
            scopeMvo: null,
            scopeMvosJson: "not-valid-json",
            scopeSubaccount: null,
            scopeSubaccountsJson: null));

        Assert.Throws<InvalidOperationException>(() => InventoryScope.FromStorage(
            scopeMvo: null,
            scopeMvosJson: null,
            scopeSubaccount: null,
            scopeSubaccountsJson: "null"));
    }

    [Fact]
    public void EvaluateScanOutcome_MultiMvoAndMultiSubaccount_EnforcesPairedScopeRules()
    {
        var codeGroupId = Guid.NewGuid();
        var linkedEntries = new List<LedgerEntryScopeInfo>
        {
            new(Guid.NewGuid(), codeGroupId, "Іванчук М.І.", "1014", "Ноутбук", 1),
            new(Guid.NewGuid(), codeGroupId, "Петренко О.В.", "1113/1", "Ноутбук", 2),
            new(Guid.NewGuid(), codeGroupId, "Сидоренко І.П.", "1016", "Ноутбук", 3)
        };

        var multiScope = InventoryScope.Create(
            ["Іванчук М.І.", "Петренко О.В."],
            ["1014", "1016"]);

        // Іванчук has an entry on 1014 -> Matched.
        Assert.Equal(
            ScanOutcome.Matched,
            InventoryScopeEvaluator.EvaluateScanOutcome("іванчук м.і.", linkedEntries, multiScope));

        // Петренко is in scope MVOs, and code exists on 1014 for Іванчук,
        // but Петренко's own entry is on 1113/1 -> OutOfScopeSubaccount.
        Assert.Equal(
            ScanOutcome.OutOfScopeSubaccount,
            InventoryScopeEvaluator.EvaluateScanOutcome("Петренко О.В.", linkedEntries, multiScope));

        // Сидоренко is on 1016 (in scope subaccounts), but not in scope MVOs -> OutOfScopeMvo.
        Assert.Equal(
            ScanOutcome.OutOfScopeMvo,
            InventoryScopeEvaluator.EvaluateScanOutcome("Сидоренко І.П.", linkedEntries, multiScope));

        // Multi-MVO without subaccounts: asset registered for an MVO that has no ledger entry for this code -> OutOfScopeMvo.
        var multiMvoOnly = InventoryScope.Create(["Іванчук М.І.", "Мельник О.П."], null);
        Assert.Equal(
            ScanOutcome.OutOfScopeMvo,
            InventoryScopeEvaluator.EvaluateScanOutcome("Мельник О.П.", linkedEntries, multiMvoOnly));

        // Multi-subaccount-only preserves #43 invariant across multiple subaccounts.
        var multiSubaccountOnly = InventoryScope.Create(null, ["1014", "1016"]);
        Assert.Equal(
            ScanOutcome.Matched,
            InventoryScopeEvaluator.EvaluateScanOutcome("Іванчук М.І.", linkedEntries, multiSubaccountOnly));
        Assert.Equal(
            ScanOutcome.Matched,
            InventoryScopeEvaluator.EvaluateScanOutcome("Сидоренко І.П.", linkedEntries, multiSubaccountOnly));
        Assert.Equal(
            ScanOutcome.OutOfScopeSubaccount,
            InventoryScopeEvaluator.EvaluateScanOutcome("Петренко О.В.", linkedEntries, multiSubaccountOnly));
    }

    [Fact]
    public void ResolveDisplayName_MultiMvo_PrefersMatchingAssetMvoAndRegisteredEntry()
    {
        var codeGroupId = Guid.NewGuid();
        var entryAId = Guid.NewGuid();
        var entryBId = Guid.NewGuid();
        var entryCId = Guid.NewGuid();
        var linkedEntries = new List<LedgerEntryScopeInfo>
        {
            new(entryAId, codeGroupId, "Іванчук М.І.", "1014", "Ноутбук (Іванчук)", 1),
            new(entryBId, codeGroupId, "Петренко О.В.", "1113/1", "Ноутбук (Петренко)", 2),
            new(entryCId, codeGroupId, "Сидоренко І.П.", "1014", "Ноутбук (Сидоренко)", 3)
        };

        var scope = InventoryScope.Create(["Іванчук М.І.", "Петренко О.В."], ["1014"]);

        var nameForOutOfScopeSubaccount = InventoryScopeEvaluator.ResolveDisplayName(
            linkedEntries,
            scope,
            registeredFromLedgerEntryId: entryBId,
            assetRegisteredForMvo: "Петренко О.В.");
        Assert.Equal("Ноутбук (Петренко)", nameForOutOfScopeSubaccount);

        // Out-of-scope MVO tag on a shared code should prefer its own registered entry over an arbitrary in-scope MVO row.
        var nameForOutOfScopeMvo = InventoryScopeEvaluator.ResolveDisplayName(
            linkedEntries,
            scope,
            registeredFromLedgerEntryId: entryCId,
            assetRegisteredForMvo: "Сидоренко І.П.");
        Assert.Equal("Ноутбук (Сидоренко)", nameForOutOfScopeMvo);
    }

    [Fact]
    public async Task MultiScopeSession_CreateScanCompleteAndReport_WorkEndToEnd()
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

        var sharedCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var codeB1016 = new CodeGroup { Id = Guid.NewGuid(), Code = "10160002" };
        var codeC1014 = new CodeGroup { Id = Guid.NewGuid(), Code = "10140003" };

        var entryA1014 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            SourceTitle = "Ноутбук Dell",
            Name = "Ноутбук Dell",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 1m
        };

        // Same code as entryA1014, owned by Петренко, but on subaccount 1113/1 (outside {1014, 1016}).
        var entryB1113 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            SourceTitle = "Ноутбук Dell",
            Name = "Ноутбук Dell",
            Unit = "шт",
            Subaccount = "1113/1",
            Mvo = "Петренко О.В.",
            Quantity = 1m
        };

        var entryB1016 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 3,
            SourceTitle = "Стіл офісний",
            Name = "Стіл офісний",
            Unit = "шт",
            Subaccount = "1016",
            Mvo = "Петренко О.В.",
            Quantity = 1m
        };

        var entryC1014 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 4,
            SourceTitle = "Проєктор",
            Name = "Проєктор",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = "Сидоренко І.П.",
            Quantity = 1m
        };

        var assetA1014 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedCode.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entryA1014.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetB1113 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedCode.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = entryB1113.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetB1016 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = codeB1016.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = entryB1016.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetC1014 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = codeC1014.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Сидоренко І.П.",
            RegisteredFromLedgerEntryId = entryC1014.Id,
            AllocatedAt = DateTime.UtcNow
        };

        db.Users.Add(user);
        db.CodeGroups.AddRange(sharedCode, codeB1016, codeC1014);
        db.LedgerEntries.AddRange(entryA1014, entryB1113, entryB1016, entryC1014);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entryA1014.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = entryB1113.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = entryB1016.Id, CodeGroupId = codeB1016.Id },
            new LedgerEntryCode { LedgerEntryId = entryC1014.Id, CodeGroupId = codeC1014.Id });
        db.Assets.AddRange(assetA1014, assetB1113, assetB1016, assetC1014);
        await db.SaveChangesAsync();

        var createHandler = new CreateInventorySessionHandler(db);
        var createResult = await createHandler.HandleAsync(
            new CreateInventorySessionRequest(
                Title: "Мульти-сесія (2 МВО × 2 рах.)",
                ScopeMvos: ["Іванчук М.І.", "  іванчук м.і. ", "Петренко О.В."],
                ScopeSubaccounts: ["1014", "1016", " 1014 "]),
            user.Id);

        var created = Assert.IsType<CreateInventorySessionResult.Success>(createResult).Session;
        Assert.Null(created.ScopeMvo);
        Assert.Null(created.ScopeSubaccount);
        Assert.Equal(["Іванчук М.І.", "Петренко О.В."], created.ScopeMvos);
        Assert.Equal(["1014", "1016"], created.ScopeSubaccounts);
        // Only assetA1014 and assetB1016 are in scope; assetB1113 (wrong subaccount for Петренко) and assetC1014 (wrong MVO) are excluded.
        Assert.Equal(2, created.RegisteredInScopeAssets);

        var recordHandler = new RecordInventoryScanHandler(db);
        var scanA = Assert.IsType<RecordInventoryScanResult.Created>(
            await recordHandler.HandleAsync(created.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetA1014.Id)), user.Id));
        Assert.Equal(nameof(ScanOutcome.Matched), scanA.Response.Outcome);

        var scanBWrongSub = Assert.IsType<RecordInventoryScanResult.Created>(
            await recordHandler.HandleAsync(created.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetB1113.Id)), user.Id));
        Assert.Equal(nameof(ScanOutcome.OutOfScopeSubaccount), scanBWrongSub.Response.Outcome);

        var scanCWrongMvo = Assert.IsType<RecordInventoryScanResult.Created>(
            await recordHandler.HandleAsync(created.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetC1014.Id)), user.Id));
        Assert.Equal(nameof(ScanOutcome.OutOfScopeMvo), scanCWrongMvo.Response.Outcome);

        var detail = await new GetInventorySessionHandler(db).HandleAsync(created.Id);
        Assert.NotNull(detail);
        Assert.Equal(["Іванчук М.І.", "Петренко О.В."], detail.ScopeMvos);
        Assert.Equal(["1014", "1016"], detail.ScopeSubaccounts);
        Assert.Equal(2, detail.ExpectedLedgerRows);
        Assert.Equal(2, detail.RegisteredInScopeAssets);
        Assert.Equal(1, detail.MatchedScans);
        Assert.Equal(2, detail.OutOfScopeScans);

        var summaries = await new GetInventorySessionsHandler(db).HandleAsync();
        var summary = Assert.Single(summaries);
        Assert.Equal(["Іванчук М.І.", "Петренко О.В."], summary.ScopeMvos);
        Assert.Equal(["1014", "1016"], summary.ScopeSubaccounts);
        Assert.Equal(2, summary.RegisteredInScopeAssets);
        Assert.Equal(1, summary.MatchedScans);
        Assert.Equal(2, summary.OutOfScopeScans);

        var completed = await new CompleteInventorySessionHandler(db).HandleAsync(created.Id);
        Assert.NotNull(completed);
        Assert.Equal(nameof(InventorySessionStatus.Completed), completed.Status);
        Assert.Equal(["Іванчук М.І.", "Петренко О.В."], completed.ScopeMvos);
        Assert.Equal(["1014", "1016"], completed.ScopeSubaccounts);
        Assert.Equal(2, completed.RegisteredInScopeAssets);

        var report = await new InventoryReportBuilder(db).BuildAsync(created.Id, new InventoryReportOptions());
        Assert.NotNull(report);
        Assert.Equal(["Іванчук М.І.", "Петренко О.В."], report.Session.ScopeMvos);
        Assert.Equal(["1014", "1016"], report.Session.ScopeSubaccounts);
        Assert.Equal(2, report.Summary.TotalInScopeItems);
        Assert.Equal(2, report.Summary.TotalRegisteredTags);
        Assert.Equal(1, report.Summary.TotalMatchedScans);
        Assert.Equal(1, report.Summary.MissingTagsCount);
        Assert.Equal(2, report.Summary.OutOfScopeScansCount);
        Assert.Equal(assetB1016.Id, Assert.Single(report.MissingTags).AssetId);

        var pdfBytes = new PdfInventoryReportWriter().Write(report);
        Assert.True(pdfBytes.Length > 100);
        Assert.Equal("%PDF", Encoding.ASCII.GetString(pdfBytes, 0, 4));

        var xlsxBytes = new XlsxInventoryReportWriter().Write(report);
        Assert.True(xlsxBytes.Length > 100);
        Assert.Equal("PK", Encoding.ASCII.GetString(xlsxBytes, 0, 2));

        var csvBytes = new CsvInventoryReportWriter().Write(report);
        var csvText = Encoding.UTF8.GetString(csvBytes);
        Assert.Contains("10140001", csvText, StringComparison.Ordinal);
        Assert.Contains("10160002", csvText, StringComparison.Ordinal);
        Assert.Contains("Іванчук М.І.", csvText, StringComparison.Ordinal);
        Assert.Contains("Петренко О.В.", csvText, StringComparison.Ordinal);
    }

    [Fact]
    public async Task MultiSubaccountOnlySession_WithNullAndWhitespaceMvo_RemainsConsistentAcrossCountScanAndReport()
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

        var sharedGroup = new CodeGroup { Id = Guid.NewGuid(), Code = "10140010" };
        var blankMvoGroup = new CodeGroup { Id = Guid.NewGuid(), Code = "10160020" };
        var namedMvoGroup = new CodeGroup { Id = Guid.NewGuid(), Code = "10140030" };

        var entryNull1014 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            SourceTitle = "Шафа",
            Name = "Шафа",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = null,
            Quantity = 1m
        };

        var entryOther1113 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            SourceTitle = "Шафа",
            Name = "Шафа",
            Unit = "шт",
            Subaccount = "1113/1",
            Mvo = "Петренко О.В.",
            Quantity = 1m
        };

        var entryBlank1016 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 3,
            SourceTitle = "Стілець",
            Name = "Стілець",
            Unit = "шт",
            Subaccount = "1016",
            Mvo = "   ",
            Quantity = 1m
        };

        var entryNamed1014 = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 4,
            SourceTitle = "Монітор",
            Name = "Монітор",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 1m
        };

        var assetNull1014 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedGroup.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = null,
            RegisteredFromLedgerEntryId = entryNull1014.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetOther1113 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedGroup.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = entryOther1113.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetBlank1016 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = blankMvoGroup.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "  ",
            RegisteredFromLedgerEntryId = entryBlank1016.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetNamed1014 = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = namedMvoGroup.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "іванчук м.і.",
            RegisteredFromLedgerEntryId = entryNamed1014.Id,
            AllocatedAt = DateTime.UtcNow
        };

        db.Users.Add(user);
        db.CodeGroups.AddRange(sharedGroup, blankMvoGroup, namedMvoGroup);
        db.LedgerEntries.AddRange(entryNull1014, entryOther1113, entryBlank1016, entryNamed1014);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entryNull1014.Id, CodeGroupId = sharedGroup.Id },
            new LedgerEntryCode { LedgerEntryId = entryOther1113.Id, CodeGroupId = sharedGroup.Id },
            new LedgerEntryCode { LedgerEntryId = entryBlank1016.Id, CodeGroupId = blankMvoGroup.Id },
            new LedgerEntryCode { LedgerEntryId = entryNamed1014.Id, CodeGroupId = namedMvoGroup.Id });
        db.Assets.AddRange(assetNull1014, assetOther1113, assetBlank1016, assetNamed1014);
        await db.SaveChangesAsync();

        var created = Assert.IsType<CreateInventorySessionResult.Success>(
            await new CreateInventorySessionHandler(db).HandleAsync(
                new CreateInventorySessionRequest("Мульти-субрахунки", ScopeSubaccounts: ["1014", "1016"]),
                user.Id)).Session;

        Assert.Equal(3, created.RegisteredInScopeAssets);

        var recordHandler = new RecordInventoryScanHandler(db);
        Assert.Equal(
            nameof(ScanOutcome.Matched),
            Assert.IsType<RecordInventoryScanResult.Created>(
                await recordHandler.HandleAsync(created.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetNull1014.Id)), user.Id)).Response.Outcome);
        Assert.Equal(
            nameof(ScanOutcome.Matched),
            Assert.IsType<RecordInventoryScanResult.Created>(
                await recordHandler.HandleAsync(created.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetBlank1016.Id)), user.Id)).Response.Outcome);
        Assert.Equal(
            nameof(ScanOutcome.Matched),
            Assert.IsType<RecordInventoryScanResult.Created>(
                await recordHandler.HandleAsync(created.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetNamed1014.Id)), user.Id)).Response.Outcome);
        Assert.Equal(
            nameof(ScanOutcome.OutOfScopeSubaccount),
            Assert.IsType<RecordInventoryScanResult.Created>(
                await recordHandler.HandleAsync(created.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetOther1113.Id)), user.Id)).Response.Outcome);

        var report = await new InventoryReportBuilder(db).BuildAsync(created.Id, new InventoryReportOptions());
        Assert.NotNull(report);
        Assert.Equal(3, report.Summary.TotalRegisteredTags);
        Assert.Equal(3, report.Summary.TotalMatchedScans);
        Assert.Equal(0, report.Summary.MissingTagsCount);
        Assert.Equal(1, report.Summary.OutOfScopeScansCount);
        Assert.Equal(assetOther1113.Id, Assert.Single(report.OutOfScopeScans).AssetId);
    }

    [Fact]
    public async Task MultiMvoOnlySession_CountScanAndSessionListCache_WorkOnSqlite()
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

        var sharedCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140050" };
        var mvoBCode = new CodeGroup { Id = Guid.NewGuid(), Code = "11130051" };
        var mvoCCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140052" };

        var entryA = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            SourceTitle = "Принтер",
            Name = "Принтер",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 1m
        };

        var entryB = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            SourceTitle = "Сканер",
            Name = "Сканер",
            Unit = "шт",
            Subaccount = "1113/1",
            Mvo = "Петренко О.В.",
            Quantity = 1m
        };

        var entryC = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 3,
            SourceTitle = "Комутатор",
            Name = "Комутатор",
            Unit = "шт",
            Subaccount = "1014",
            Mvo = "Сидоренко І.П.",
            Quantity = 1m
        };

        var assetA = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedCode.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entryA.Id,
            AllocatedAt = DateTime.UtcNow
        };

        // Registered for Петренко (in-scope MVO), but on sharedCode which only exists on Іванчук's ledger -> out of scope.
        var assetBOrphanOnSharedCode = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = sharedCode.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = null,
            AllocatedAt = DateTime.UtcNow
        };

        var assetB = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = mvoBCode.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = entryB.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var assetC = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = mvoCCode.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Сидоренко І.П.",
            RegisteredFromLedgerEntryId = entryC.Id,
            AllocatedAt = DateTime.UtcNow
        };

        db.Users.Add(user);
        db.CodeGroups.AddRange(sharedCode, mvoBCode, mvoCCode);
        db.LedgerEntries.AddRange(entryA, entryB, entryC);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entryA.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = entryB.Id, CodeGroupId = mvoBCode.Id },
            new LedgerEntryCode { LedgerEntryId = entryC.Id, CodeGroupId = mvoCCode.Id });
        db.Assets.AddRange(assetA, assetBOrphanOnSharedCode, assetB, assetC);
        await db.SaveChangesAsync();

        var createHandler = new CreateInventorySessionHandler(db);
        var session1 = Assert.IsType<CreateInventorySessionResult.Success>(
            await createHandler.HandleAsync(
                new CreateInventorySessionRequest("Мульти-МВО 1", ScopeMvos: ["Іванчук М.І.", "Петренко О.В."]),
                user.Id)).Session;
        var session2 = Assert.IsType<CreateInventorySessionResult.Success>(
            await createHandler.HandleAsync(
                new CreateInventorySessionRequest("Мульти-МВО 2", ScopeMvos: ["петренко о.в.", "ІВАНЧУК М.І."]),
                user.Id)).Session;

        Assert.Equal(2, session1.RegisteredInScopeAssets);
        Assert.Equal(2, session2.RegisteredInScopeAssets);

        var recordHandler = new RecordInventoryScanHandler(db);
        Assert.Equal(
            nameof(ScanOutcome.Matched),
            Assert.IsType<RecordInventoryScanResult.Created>(
                await recordHandler.HandleAsync(session1.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetA.Id)), user.Id)).Response.Outcome);
        Assert.Equal(
            nameof(ScanOutcome.OutOfScopeMvo),
            Assert.IsType<RecordInventoryScanResult.Created>(
                await recordHandler.HandleAsync(session1.Id, new RecordInventoryScanRequest(TagPayloadFormatter.Format(assetBOrphanOnSharedCode.Id)), user.Id)).Response.Outcome);

        var list = await new GetInventorySessionsHandler(db).HandleAsync();
        Assert.Equal(2, list.Count);
        Assert.All(list, item => Assert.Equal(2, item.RegisteredInScopeAssets));
    }

    [Fact]
    public async Task CreateInventorySessionHandler_SupportsLegacySingleFieldsAndValidatesLimits()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = new AppUser
        {
            Id = Guid.NewGuid(),
            Email = "admin@kpnu.edu.ua",
            DisplayName = "Адмін",
            Role = UserRole.Admin,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        var handler = new CreateInventorySessionHandler(db);

        var legacyResult = await handler.HandleAsync(
            new CreateInventorySessionRequest("Legacy", ScopeMvo: "Іванчук М.І.", ScopeSubaccount: "1014"),
            user.Id);
        var legacySession = Assert.IsType<CreateInventorySessionResult.Success>(legacyResult).Session;
        Assert.Equal("Іванчук М.І.", legacySession.ScopeMvo);
        Assert.Equal("1014", legacySession.ScopeSubaccount);
        Assert.Equal(["Іванчук М.І."], legacySession.ScopeMvos);
        Assert.Equal(["1014"], legacySession.ScopeSubaccounts);

        var singleArrayResult = await handler.HandleAsync(
            new CreateInventorySessionRequest("SingleArray", ScopeMvos: ["Іванчук М.І."], ScopeSubaccounts: ["1014"]),
            user.Id);
        var singleArraySession = Assert.IsType<CreateInventorySessionResult.Success>(singleArrayResult).Session;
        Assert.Equal("Іванчук М.І.", singleArraySession.ScopeMvo);
        Assert.Equal("1014", singleArraySession.ScopeSubaccount);
        Assert.Equal(["Іванчук М.І."], singleArraySession.ScopeMvos);
        Assert.Equal(["1014"], singleArraySession.ScopeSubaccounts);

        var globalResult = await handler.HandleAsync(
            new CreateInventorySessionRequest("Global", ScopeMvos: ["", "   "], ScopeSubaccounts: []),
            user.Id);
        var globalSession = Assert.IsType<CreateInventorySessionResult.Success>(globalResult).Session;
        Assert.Null(globalSession.ScopeMvo);
        Assert.Null(globalSession.ScopeSubaccount);
        Assert.Empty(globalSession.ScopeMvos);
        Assert.Empty(globalSession.ScopeSubaccounts);

        var emptyArrayWithFallback = await handler.HandleAsync(
            new CreateInventorySessionRequest("Fallback", ScopeMvo: "Іванчук М.І.", ScopeMvos: []),
            user.Id);
        var fallbackSession = Assert.IsType<CreateInventorySessionResult.Success>(emptyArrayWithFallback).Session;
        Assert.Equal("Іванчук М.І.", fallbackSession.ScopeMvo);
        Assert.Equal(["Іванчук М.І."], fallbackSession.ScopeMvos);

        var tooLongMvo = await handler.HandleAsync(
            new CreateInventorySessionRequest("TooLongMvo", ScopeMvos: [new string('А', MvoNormalizer.MaxLength + 1)]),
            user.Id);
        Assert.IsType<CreateInventorySessionResult.BadRequest>(tooLongMvo);

        var tooLongSub = await handler.HandleAsync(
            new CreateInventorySessionRequest("TooLongSub", ScopeSubaccounts: [new string('1', 33)]),
            user.Id);
        Assert.IsType<CreateInventorySessionResult.BadRequest>(tooLongSub);

        var tooManyMvos = await handler.HandleAsync(
            new CreateInventorySessionRequest(
                "TooManyMvos",
                ScopeMvos: Enumerable.Range(1, InventoryScope.MaxItemsPerDimension + 1).Select(i => $"МВО {i}").ToList()),
            user.Id);
        Assert.IsType<CreateInventorySessionResult.BadRequest>(tooManyMvos);

        var tooManyDuplicateMvos = await handler.HandleAsync(
            new CreateInventorySessionRequest(
                "TooManyDuplicateMvos",
                ScopeMvos: Enumerable.Repeat("Іванчук М.І.", InventoryScope.MaxItemsPerDimension + 1).ToList()),
            user.Id);
        Assert.IsType<CreateInventorySessionResult.BadRequest>(tooManyDuplicateMvos);

        var tooManySubaccounts = await handler.HandleAsync(
            new CreateInventorySessionRequest(
                "TooManySubaccounts",
                ScopeSubaccounts: Enumerable.Range(1, InventoryScope.MaxItemsPerDimension + 1).Select(i => $"{1000 + i}").ToList()),
            user.Id);
        Assert.IsType<CreateInventorySessionResult.BadRequest>(tooManySubaccounts);
    }

    [Fact]
    public async Task CreateInventorySessionHandler_AllowsMatchingLegacyAndSingleArray_AndRejectsConflictsOrOversizedLegacy()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = new AppUser
        {
            Id = Guid.NewGuid(),
            Email = "admin@kpnu.edu.ua",
            DisplayName = "Адмін",
            Role = UserRole.Admin,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        var handler = new CreateInventorySessionHandler(db);

        // PR #63 single-selection payload sends matching legacy scalar + 1-element array.
        var matchingBoth = await handler.HandleAsync(
            new CreateInventorySessionRequest(
                "MatchingSingle",
                ScopeMvo: "Іванчук М.І.",
                ScopeSubaccount: "1014",
                ScopeMvos: ["Іванчук М.І."],
                ScopeSubaccounts: ["1014"]),
            user.Id);
        var matchingSession = Assert.IsType<CreateInventorySessionResult.Success>(matchingBoth).Session;
        Assert.Equal("Іванчук М.І.", matchingSession.ScopeMvo);
        Assert.Equal("1014", matchingSession.ScopeSubaccount);
        Assert.Equal(["Іванчук М.І."], matchingSession.ScopeMvos);
        Assert.Equal(["1014"], matchingSession.ScopeSubaccounts);

        // Case/whitespace-insensitive matching legacy scalar + 1-element array also succeeds.
        var matchingCaseInsensitive = await handler.HandleAsync(
            new CreateInventorySessionRequest(
                "MatchingCaseInsensitive",
                ScopeMvo: "  Іванчук М.І. ",
                ScopeSubaccount: " 1014 ",
                ScopeMvos: ["іванчук м.і."],
                ScopeSubaccounts: ["1014"]),
            user.Id);
        Assert.IsType<CreateInventorySessionResult.Success>(matchingCaseInsensitive);

        // Conflicting ScopeMvo + ScopeMvos cases -> BadRequest.
        Assert.IsType<CreateInventorySessionResult.BadRequest>(
            await handler.HandleAsync(
                new CreateInventorySessionRequest(
                    "ConflictDifferentMvo",
                    ScopeMvo: "Іванчук М.І.",
                    ScopeMvos: ["Петренко О.В."]),
                user.Id));

        Assert.IsType<CreateInventorySessionResult.BadRequest>(
            await handler.HandleAsync(
                new CreateInventorySessionRequest(
                    "ConflictMultiMvo",
                    ScopeMvo: "Іванчук М.І.",
                    ScopeMvos: ["Іванчук М.І.", "Петренко О.В."]),
                user.Id));

        Assert.IsType<CreateInventorySessionResult.BadRequest>(
            await handler.HandleAsync(
                new CreateInventorySessionRequest(
                    "ConflictBlankArrayMvo",
                    ScopeMvo: "Іванчук М.І.",
                    ScopeMvos: ["   "]),
                user.Id));

        Assert.IsType<CreateInventorySessionResult.BadRequest>(
            await handler.HandleAsync(
                new CreateInventorySessionRequest(
                    "OversizedLegacyMvoWithValidArray",
                    ScopeMvo: new string('А', MvoNormalizer.MaxLength + 1),
                    ScopeMvos: ["Іванчук М.І."]),
                user.Id));

        // Conflicting ScopeSubaccount + ScopeSubaccounts cases -> BadRequest.
        Assert.IsType<CreateInventorySessionResult.BadRequest>(
            await handler.HandleAsync(
                new CreateInventorySessionRequest(
                    "ConflictDifferentSubaccount",
                    ScopeSubaccount: "1014",
                    ScopeSubaccounts: ["1016"]),
                user.Id));

        Assert.IsType<CreateInventorySessionResult.BadRequest>(
            await handler.HandleAsync(
                new CreateInventorySessionRequest(
                    "ConflictMultiSubaccount",
                    ScopeSubaccount: "1014",
                    ScopeSubaccounts: ["1014", "1016"]),
                user.Id));

        Assert.IsType<CreateInventorySessionResult.BadRequest>(
            await handler.HandleAsync(
                new CreateInventorySessionRequest(
                    "ConflictBlankArraySubaccount",
                    ScopeSubaccount: "1014",
                    ScopeSubaccounts: ["   "]),
                user.Id));

        Assert.IsType<CreateInventorySessionResult.BadRequest>(
            await handler.HandleAsync(
                new CreateInventorySessionRequest(
                    "OversizedLegacySubaccountWithValidArray",
                    ScopeSubaccount: new string('1', 33),
                    ScopeSubaccounts: ["1014"]),
                user.Id));
    }

    [Fact]
    public async Task MaxItemsPerDimensionScope_ExecutesBalancedOrOnSqlite_AndParameterizesOnPostgreSql()
    {
        const string specialMvo = "O'Brien";
        const string specialSubaccount = "1014'OR'1'='1";

        var mvos = Enumerable.Range(1, InventoryScope.MaxItemsPerDimension - 1)
            .Select(i => $"МВО #{i:D3}")
            .Prepend(specialMvo)
            .ToList();
        var subaccounts = Enumerable.Range(1, InventoryScope.MaxItemsPerDimension - 1)
            .Select(i => $"{1000 + i}")
            .Prepend(specialSubaccount)
            .ToList();

        Assert.Equal(InventoryScope.MaxItemsPerDimension, mvos.Count);
        Assert.Equal(InventoryScope.MaxItemsPerDimension, subaccounts.Count);

        var maxScope = InventoryScope.Create(mvos, subaccounts);

        // 1. Execute 100 × 100 balanced OR queries on SQLite (verifies expression tree depth and exact scoping).
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var sqliteDb = fixture.Db;

        var user = new AppUser
        {
            Id = Guid.NewGuid(),
            Email = "auditor@kpnu.edu.ua",
            DisplayName = "Аудитор",
            Role = UserRole.Admin,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        };

        var matchedCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140901" };
        var lastBucketCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140902" };
        var excludedCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140903" };

        var matchedEntry = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            SourceTitle = "Ноутбук O'Brien",
            Name = "Ноутбук O'Brien",
            Unit = "шт",
            Subaccount = specialSubaccount,
            Mvo = specialMvo,
            Quantity = 1m
        };

        var lastBucketEntry = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            SourceTitle = "Стіл останній",
            Name = "Стіл останній",
            Unit = "шт",
            Subaccount = subaccounts[^1],
            Mvo = mvos[^1],
            Quantity = 1m
        };

        var excludedEntry = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 3,
            SourceTitle = "Поза межами",
            Name = "Поза межами",
            Unit = "шт",
            Subaccount = "9999",
            Mvo = "Інший МВО",
            Quantity = 1m
        };

        var matchedAsset = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = matchedCode.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "o'brien",
            RegisteredFromLedgerEntryId = matchedEntry.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var lastBucketAsset = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = lastBucketCode.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = mvos[^1],
            RegisteredFromLedgerEntryId = lastBucketEntry.Id,
            AllocatedAt = DateTime.UtcNow
        };

        var excludedAsset = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = excludedCode.Id,
            RequestId = Guid.NewGuid(),
            RegisteredForMvo = "Інший МВО",
            RegisteredFromLedgerEntryId = excludedEntry.Id,
            AllocatedAt = DateTime.UtcNow
        };

        sqliteDb.Users.Add(user);
        sqliteDb.CodeGroups.AddRange(matchedCode, lastBucketCode, excludedCode);
        sqliteDb.LedgerEntries.AddRange(matchedEntry, lastBucketEntry, excludedEntry);
        sqliteDb.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = matchedEntry.Id, CodeGroupId = matchedCode.Id },
            new LedgerEntryCode { LedgerEntryId = lastBucketEntry.Id, CodeGroupId = lastBucketCode.Id },
            new LedgerEntryCode { LedgerEntryId = excludedEntry.Id, CodeGroupId = excludedCode.Id });
        sqliteDb.Assets.AddRange(matchedAsset, lastBucketAsset, excludedAsset);
        await sqliteDb.SaveChangesAsync();

        var inScopeEntryIds = await InventoryScopeEvaluator
            .ApplyLedgerEntryScope(sqliteDb.LedgerEntries.AsNoTracking(), maxScope)
            .Select(e => e.Id)
            .ToListAsync();
        Assert.Equal(2, inScopeEntryIds.Count);
        Assert.Contains(matchedEntry.Id, inScopeEntryIds);
        Assert.Contains(lastBucketEntry.Id, inScopeEntryIds);

        var inScopeAssetCount = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
            sqliteDb,
            maxScope,
            CancellationToken.None);
        Assert.Equal(2, inScopeAssetCount);

        var createdSession = Assert.IsType<CreateInventorySessionResult.Success>(
            await new CreateInventorySessionHandler(sqliteDb).HandleAsync(
                new CreateInventorySessionRequest("Max 100x100", ScopeMvos: mvos, ScopeSubaccounts: subaccounts),
                user.Id)).Session;
        Assert.Equal(2, createdSession.RegisteredInScopeAssets);

        var report = await new InventoryReportBuilder(sqliteDb).BuildAsync(
            createdSession.Id,
            new InventoryReportOptions());
        Assert.NotNull(report);
        Assert.Equal(2, report.Summary.TotalInScopeItems);
        Assert.Equal(2, report.Summary.TotalRegisteredTags);

        // 2. Verify PostgreSQL translation & parameterization for 100 × 100 balanced OR queries.
        var pgOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql("Host=localhost;Database=inventory_pack_test;Username=postgres;Password=postgres")
            .Options;
        using var pgDb = new AppDbContext(pgOptions);

        var pgLedgerSql = InventoryScopeEvaluator
            .ApplyLedgerEntryScope(pgDb.LedgerEntries.AsNoTracking(), maxScope)
            .ToQueryString();
        AssertMultiParameterizedOr(
            pgLedgerSql,
            minEqualsCalls: InventoryScope.MaxItemsPerDimension * 2,
            minDistinctParameters: InventoryScope.MaxItemsPerDimension * 2);
        AssertParameterizedSpecialValues(pgLedgerSql, specialMvo, specialSubaccount);

        var pgAssetsSql = InventoryScopeEvaluator
            .BuildRegisteredInScopeAssetsQuery(pgDb, maxScope)
            .ToQueryString();
        AssertMultiParameterizedOr(
            pgAssetsSql,
            minEqualsCalls: (InventoryScope.MaxItemsPerDimension * 2) + 1,
            minDistinctParameters: InventoryScope.MaxItemsPerDimension * 2);
        AssertParameterizedSpecialValues(pgAssetsSql, specialMvo, specialSubaccount);
    }

    [Fact]
    public void MultiScopeQueries_TranslateCleanlyForPostgreSql()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql("Host=localhost;Database=inventory_pack_test;Username=postgres;Password=postgres")
            .Options;

        using var db = new AppDbContext(options);

        var multiSubaccountScope = InventoryScope.Create(null, ["1014", "1016"]);
        var multiSubSql = InventoryScopeEvaluator.BuildRegisteredInScopeAssetsQuery(db, multiSubaccountScope).ToQueryString();
        AssertMultiParameterizedOr(multiSubSql, minEqualsCalls: 3, minDistinctParameters: 2);
        Assert.Contains("LedgerEntryCodes", multiSubSql, StringComparison.Ordinal);

        var multiMvoOnlyScope = InventoryScope.Create(["Іванчук М.І.", "Петренко О.В."], null);
        var multiMvoSql = InventoryScopeEvaluator.BuildRegisteredInScopeAssetsQuery(db, multiMvoOnlyScope).ToQueryString();
        AssertMultiParameterizedOr(multiMvoSql, minEqualsCalls: 3, minDistinctParameters: 2);
        Assert.Contains("LedgerEntryCodes", multiMvoSql, StringComparison.Ordinal);

        var multiCombinedScope = InventoryScope.Create(["Іванчук М.І.", "Петренко О.В."], ["1014", "1016"]);
        var combinedSql = InventoryScopeEvaluator.BuildRegisteredInScopeAssetsQuery(db, multiCombinedScope).ToQueryString();
        AssertMultiParameterizedOr(combinedSql, minEqualsCalls: 5, minDistinctParameters: 4);
        Assert.Contains("LedgerEntryCodes", combinedSql, StringComparison.Ordinal);

        var ledgerSql = InventoryScopeEvaluator
            .ApplyLedgerEntryScope(db.LedgerEntries.AsNoTracking(), multiCombinedScope)
            .ToQueryString();
        AssertMultiParameterizedOr(ledgerSql, minEqualsCalls: 4, minDistinctParameters: 4);

        var reportAssetsSql = InventoryScope
            .WhereEqualsAnyIgnoreCase(db.Assets.AsNoTracking(), a => a.RegisteredForMvo, multiMvoOnlyScope.Mvos, checkNotNull: true)
            .ToQueryString();
        AssertMultiParameterizedOr(reportAssetsSql, minEqualsCalls: 2, minDistinctParameters: 2);
    }

    private static void AssertParameterizedSpecialValues(string queryString, string specialMvo, string specialSubaccount)
    {
        var (header, body) = SplitQueryString(queryString);
        Assert.Contains(specialMvo, header, StringComparison.Ordinal);
        Assert.Contains(specialSubaccount, header, StringComparison.Ordinal);

        Assert.DoesNotContain(specialMvo, body, StringComparison.Ordinal);
        Assert.DoesNotContain(specialMvo.Replace("'", "''", StringComparison.Ordinal), body, StringComparison.Ordinal);
        Assert.DoesNotContain(specialSubaccount, body, StringComparison.Ordinal);
        Assert.DoesNotContain(specialSubaccount.Replace("'", "''", StringComparison.Ordinal), body, StringComparison.Ordinal);
    }

    private static (string Header, string Body) SplitQueryString(string queryString)
    {
        var lines = queryString.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n');
        var headerLines = lines.TakeWhile(l => l.StartsWith("--", StringComparison.Ordinal) || string.IsNullOrWhiteSpace(l));
        var bodyLines = lines.SkipWhile(l => l.StartsWith("--", StringComparison.Ordinal) || string.IsNullOrWhiteSpace(l));
        return (string.Join('\n', headerLines), string.Join('\n', bodyLines));
    }

    private static void AssertMultiParameterizedOr(string sql, int minEqualsCalls, int minDistinctParameters)
    {
        var equalsCalls = Regex.Matches(sql, @"equals_ignore_case\(", RegexOptions.IgnoreCase).Count;
        Assert.True(equalsCalls >= minEqualsCalls, $"Expected at least {minEqualsCalls} equals_ignore_case calls, got {equalsCalls}.\n{sql}");
        Assert.Contains(" OR ", sql, StringComparison.OrdinalIgnoreCase);

        var distinctParams = Regex.Matches(sql, @"equals_ignore_case\([^,]+,\s*(@[a-zA-Z0-9_]+)\)", RegexOptions.IgnoreCase)
            .Select(m => m.Groups[1].Value)
            .Distinct(StringComparer.Ordinal)
            .Count();
        Assert.True(
            distinctParams >= minDistinctParameters,
            $"Expected at least {minDistinctParameters} distinct parameters in equals_ignore_case calls, got {distinctParams}.\n{sql}");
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
