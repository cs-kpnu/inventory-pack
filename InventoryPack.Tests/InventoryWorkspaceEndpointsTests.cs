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

    [Fact]
    public async Task GetInventorySessionItemsHandler_ClassifiesStrictlyTagBasedStatuses_IndependentOfAccountingQuantity()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("auditor@kpnu.edu.ua", "Аудитор");
        var codeUnlabeled = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var codeMissing = new CodeGroup { Id = Guid.NewGuid(), Code = "10140002" };
        var codePartialA = new CodeGroup { Id = Guid.NewGuid(), Code = "10140004" };
        var codePartialB = new CodeGroup { Id = Guid.NewGuid(), Code = "10140003" };
        var codeFound = new CodeGroup { Id = Guid.NewGuid(), Code = "10140005" };

        var rowUnlabeledWithCode = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 1, Name = "Без міток (з кодом)", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 3m, Unit = "шт" };
        var rowUnlabeledNoCode = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 2, Name = "Без коду", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m, Unit = "шт" };
        var rowMissing = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 3, Name = "Незнайдено", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m, Unit = "шт" };
        var rowPartial = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 4, Name = "Частково", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m, Unit = "шт" };
        // Accounting quantity is 10, but all 2 registered tags are scanned => strictly tag-based => Found!
        var rowFound = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 5, Name = "Знайдено (кількість 10)", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 10m, Unit = "шт" };

        var missingAsset1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeMissing.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };
        var missingAsset2 = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeMissing.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };

        var partialAssetA1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = codePartialA.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };
        var partialAssetA2 = new Asset { Id = Guid.NewGuid(), CodeGroupId = codePartialA.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };
        var partialAssetB1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = codePartialB.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };

        var foundAsset1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeFound.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };
        var foundAsset2 = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeFound.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Перевірка статусів",
            ScopeMvo = "Іванчук М.І.",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = new DateTime(2026, 4, 1, 9, 0, 0, DateTimeKind.Utc)
        };

        db.Users.Add(user);
        db.CodeGroups.AddRange(codeUnlabeled, codeMissing, codePartialA, codePartialB, codeFound);
        db.LedgerEntries.AddRange(rowUnlabeledWithCode, rowUnlabeledNoCode, rowMissing, rowPartial, rowFound);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = rowUnlabeledWithCode.Id, CodeGroupId = codeUnlabeled.Id },
            new LedgerEntryCode { LedgerEntryId = rowMissing.Id, CodeGroupId = codeMissing.Id },
            new LedgerEntryCode { LedgerEntryId = rowPartial.Id, CodeGroupId = codePartialA.Id },
            new LedgerEntryCode { LedgerEntryId = rowPartial.Id, CodeGroupId = codePartialB.Id },
            new LedgerEntryCode { LedgerEntryId = rowFound.Id, CodeGroupId = codeFound.Id });
        db.Assets.AddRange(missingAsset1, missingAsset2, partialAssetA1, partialAssetA2, partialAssetB1, foundAsset1, foundAsset2);
        db.InventorySessions.Add(session);
        db.InventoryScans.AddRange(
            new InventoryScan { SessionId = session.Id, AssetId = partialAssetA1.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow },
            new InventoryScan { SessionId = session.Id, AssetId = foundAsset1.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow },
            new InventoryScan { SessionId = session.Id, AssetId = foundAsset2.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();

        var response = await new GetInventorySessionItemsHandler(db).HandleAsync(
            session.Id,
            new InventoryReconciliationListQuery());

        Assert.NotNull(response);
        Assert.Equal(5, response.Session.ExpectedLedgerRows);
        Assert.Equal(7, response.Session.RegisteredInScopeAssets);
        Assert.Equal(3, response.Session.MatchedScans);
        Assert.Equal(0, response.Session.OutOfScopeScans);
        Assert.Equal(3, response.Session.TotalScans);
        Assert.Equal(DateTimeKind.Utc, response.Session.StartedAt.Kind);

        Assert.Equal(new InventoryReconciliationStatusCountsDto(All: 5, Missing: 1, Partial: 1, Found: 1, Unlabeled: 2), response.StatusCounts);

        // Default sort is status asc: Missing -> Partial -> Found -> Unlabeled (tie-broken by Ukrainian Name).
        Assert.Equal(
            [rowMissing.Id, rowPartial.Id, rowFound.Id, rowUnlabeledNoCode.Id, rowUnlabeledWithCode.Id],
            response.Items.Select(i => i.LedgerEntryId).ToArray());

        var missingItem = response.Items[0];
        Assert.Equal("Missing", missingItem.Status);
        Assert.Equal(2, missingItem.RegisteredTagCount);
        Assert.Equal(0, missingItem.ScannedTagCount);

        var partialItem = response.Items[1];
        Assert.Equal("Partial", partialItem.Status);
        Assert.Equal(3, partialItem.RegisteredTagCount);
        Assert.Equal(1, partialItem.ScannedTagCount);
        // Codes ordered by Code asc: 10140003 before 10140004.
        Assert.Equal(["10140003", "10140004"], partialItem.Codes.Select(c => c.Code).ToArray());
        Assert.Equal(1, partialItem.Codes[0].RegisteredTagCount);
        Assert.Equal(0, partialItem.Codes[0].ScannedTagCount);
        Assert.Equal(2, partialItem.Codes[1].RegisteredTagCount);
        Assert.Equal(1, partialItem.Codes[1].ScannedTagCount);

        var foundItem = response.Items[2];
        Assert.Equal("Found", foundItem.Status);
        Assert.Equal(10m, foundItem.Quantity);
        Assert.Equal(2, foundItem.RegisteredTagCount);
        Assert.Equal(2, foundItem.ScannedTagCount);

        Assert.Equal("Unlabeled", response.Items[3].Status);
        Assert.Empty(response.Items[3].Codes);
        Assert.Equal("Unlabeled", response.Items[4].Status);
        Assert.Single(response.Items[4].Codes);
    }

    [Fact]
    public async Task GetInventorySessionItemsHandler_EnforcesMvoIsolationOnSharedCodeGroups_IncludingNullAndWhitespaceMvo()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("auditor@kpnu.edu.ua", "Аудитор");
        var sharedCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };

        var rowMvoA = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 1, Name = "Проєктор А", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m };
        var rowMvoB = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 2, Name = "Проєктор Б", Subaccount = "1014", Mvo = "Петренко О.В.", Quantity = 1m };
        var rowNullMvo = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 3, Name = "Проєктор БезМВО-1", Subaccount = "1014", Mvo = null, Quantity = 1m };
        var rowBlankMvo = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 4, Name = "Проєктор БезМВО-2", Subaccount = "1014", Mvo = "   ", Quantity = 1m };
        var rowOutOfScope = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 5, Name = "Проєктор 1113", Subaccount = "1113", Mvo = "Сидоренко І.П.", Quantity = 1m };

        var assetA = new Asset { Id = Guid.NewGuid(), CodeGroupId = sharedCode.Id, RegisteredForMvo = "  іванчук м.і. ", AllocatedAt = DateTime.UtcNow };
        var assetB = new Asset { Id = Guid.NewGuid(), CodeGroupId = sharedCode.Id, RegisteredForMvo = "Петренко О.В.", AllocatedAt = DateTime.UtcNow };
        var assetNull = new Asset { Id = Guid.NewGuid(), CodeGroupId = sharedCode.Id, RegisteredForMvo = null, AllocatedAt = DateTime.UtcNow };
        var assetBlank = new Asset { Id = Guid.NewGuid(), CodeGroupId = sharedCode.Id, RegisteredForMvo = "  ", AllocatedAt = DateTime.UtcNow };
        var assetOutOfScope = new Asset { Id = Guid.NewGuid(), CodeGroupId = sharedCode.Id, RegisteredForMvo = "Сидоренко І.П.", AllocatedAt = DateTime.UtcNow };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Субрахунок 1014",
            ScopeSubaccount = "1014",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };

        db.Users.Add(user);
        db.CodeGroups.Add(sharedCode);
        db.LedgerEntries.AddRange(rowMvoA, rowMvoB, rowNullMvo, rowBlankMvo, rowOutOfScope);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = rowMvoA.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = rowMvoB.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = rowNullMvo.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = rowBlankMvo.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = rowOutOfScope.Id, CodeGroupId = sharedCode.Id });
        db.Assets.AddRange(assetA, assetB, assetNull, assetBlank, assetOutOfScope);
        db.InventorySessions.Add(session);
        db.InventoryScans.AddRange(
            new InventoryScan { SessionId = session.Id, AssetId = assetA.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow },
            new InventoryScan { SessionId = session.Id, AssetId = assetNull.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow },
            new InventoryScan { SessionId = session.Id, AssetId = assetOutOfScope.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();

        var handler = new GetInventorySessionItemsHandler(db);
        var response = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery());
        Assert.NotNull(response);

        Assert.Equal(4, response.Session.ExpectedLedgerRows);
        Assert.Equal(4, response.Session.RegisteredInScopeAssets);
        Assert.Equal(2, response.Session.MatchedScans);
        Assert.Equal(1, response.Session.OutOfScopeScans);
        Assert.Equal(3, response.Session.TotalScans);

        var itemA = response.Items.Single(i => i.LedgerEntryId == rowMvoA.Id);
        Assert.Equal("Found", itemA.Status);
        Assert.Equal(1, itemA.RegisteredTagCount);
        Assert.Equal(1, itemA.ScannedTagCount);
        Assert.Equal(5, Assert.Single(itemA.Codes).SourceRowCount);

        var itemB = response.Items.Single(i => i.LedgerEntryId == rowMvoB.Id);
        Assert.Equal("Missing", itemB.Status);
        Assert.Equal(1, itemB.RegisteredTagCount);
        Assert.Equal(0, itemB.ScannedTagCount);

        // Null and whitespace-only MVO entries share the null/whitespace MVO assets (assetNull scanned, assetBlank unscanned => 1/2 Partial).
        var itemNull = response.Items.Single(i => i.LedgerEntryId == rowNullMvo.Id);
        Assert.Null(itemNull.Mvo);
        Assert.Equal("Partial", itemNull.Status);
        Assert.Equal(2, itemNull.RegisteredTagCount);
        Assert.Equal(1, itemNull.ScannedTagCount);

        var itemBlank = response.Items.Single(i => i.LedgerEntryId == rowBlankMvo.Id);
        Assert.Null(itemBlank.Mvo);
        Assert.Equal("Partial", itemBlank.Status);
        Assert.Equal(2, itemBlank.RegisteredTagCount);
        Assert.Equal(1, itemBlank.ScannedTagCount);

        // Searching by assetA's payload matches ONLY rowMvoA (no leakage to rowMvoB or null-MVO rows on the shared CodeGroup).
        var searchA = await handler.HandleAsync(
            session.Id,
            new InventoryReconciliationListQuery(Search: TagPayloadFormatter.Format(assetA.Id).ToLowerInvariant()));
        Assert.NotNull(searchA);
        Assert.Equal([rowMvoA.Id], searchA.Items.Select(i => i.LedgerEntryId).ToArray());

        // Searching by assetNull's raw hex substring matches ONLY null/whitespace MVO rows.
        var rawHex = assetNull.Id.ToString("N")[6..18];
        var searchNull = await handler.HandleAsync(
            session.Id,
            new InventoryReconciliationListQuery(Search: rawHex));
        Assert.NotNull(searchNull);
        Assert.Equal(
            [rowNullMvo.Id, rowBlankMvo.Id],
            searchNull.Items.OrderBy(i => i.SourceRowNumber).Select(i => i.LedgerEntryId).ToArray());
    }

    [Fact]
    public async Task GetInventorySessionItemsHandler_SearchFiltersStatusCountsFacetsAndPagination_WorkTogether()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("auditor@kpnu.edu.ua", "Аудитор");
        var code1 = new CodeGroup { Id = Guid.NewGuid(), Code = "10140011" };
        var code2 = new CodeGroup { Id = Guid.NewGuid(), Code = "10140022" };
        var code3 = new CodeGroup { Id = Guid.NewGuid(), Code = "11130033" };

        var row1 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 1, Name = "Ноутбук Lenovo", Subaccount = "1014", Mvo = "Косінов С.В.", Quantity = 1m };
        var row2 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 2, Name = "Монітор Dell", Subaccount = "1014/1", Mvo = " косінов с.в. ", Quantity = 2m };
        var row3 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 3, Name = "Принтер HP", Subaccount = "1014", Mvo = "Косінов С.В.", Quantity = 1m };
        var row4 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 4, Name = "Шафа офісна", Subaccount = "1113", Mvo = "Іванчук М.І.", Quantity = 1m };
        var row5 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 5, Name = "Крісло", Subaccount = "1014", Mvo = null, Quantity = 1m };

        var asset1 = new Asset { Id = Guid.Parse("a1b2c3d4-1111-2222-3333-444455556666"), CodeGroupId = code1.Id, RegisteredForMvo = "Косінов С.В.", AllocatedAt = DateTime.UtcNow };
        var asset2 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code2.Id, RegisteredForMvo = "Косінов С.В.", AllocatedAt = DateTime.UtcNow };
        var asset3 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code3.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Глобальна",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };

        db.Users.Add(user);
        db.CodeGroups.AddRange(code1, code2, code3);
        db.LedgerEntries.AddRange(row1, row2, row3, row4, row5);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = row1.Id, CodeGroupId = code1.Id },
            new LedgerEntryCode { LedgerEntryId = row2.Id, CodeGroupId = code2.Id },
            new LedgerEntryCode { LedgerEntryId = row4.Id, CodeGroupId = code3.Id });
        db.Assets.AddRange(asset1, asset2, asset3);
        db.InventorySessions.Add(session);
        db.InventoryScans.Add(new InventoryScan
        {
            SessionId = session.Id,
            AssetId = asset1.Id,
            ScannedByUserId = user.Id,
            ScannedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var handler = new GetInventorySessionItemsHandler(db);

        // Missing session returns null.
        Assert.Null(await handler.HandleAsync(Guid.NewGuid(), new InventoryReconciliationListQuery()));

        // Search across UA1:<partial>, full UA1:, raw hex, Cyrillic name, MVO, subaccount, code.
        var byFullPayload = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(Search: "  ua1:a1b2c3d4111122223333444455556666  "));
        Assert.NotNull(byFullPayload);
        Assert.Equal([row1.Id], byFullPayload.Items.Select(i => i.LedgerEntryId).ToArray());

        var byPartialPayload = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(Search: "UA1:A1B2C3"));
        Assert.NotNull(byPartialPayload);
        Assert.Equal([row1.Id], byPartialPayload.Items.Select(i => i.LedgerEntryId).ToArray());

        var byRawHex = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(Search: "444455556666"));
        Assert.NotNull(byRawHex);
        Assert.Equal([row1.Id], byRawHex.Items.Select(i => i.LedgerEntryId).ToArray());

        var byCyrillicName = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(Search: "шафа"));
        Assert.NotNull(byCyrillicName);
        Assert.Equal([row4.Id], byCyrillicName.Items.Select(i => i.LedgerEntryId).ToArray());

        var byCode = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(Search: "10140022"));
        Assert.NotNull(byCode);
        Assert.Equal([row2.Id], byCode.Items.Select(i => i.LedgerEntryId).ToArray());

        // Exact subaccount filter: "1014" must NOT match "1014/1".
        // Base filters (mvo = Косінов, subaccount = 1014) -> row1 (Found) + row3 (Unlabeled).
        // StatusCounts reflect base filters BEFORE status=Missing filter.
        // Facets reflect ALL 5 in-scope rows of the session.
        var filtered = await handler.HandleAsync(
            session.Id,
            new InventoryReconciliationListQuery(
                Status: InventoryReconciliationStatus.Missing,
                Mvos: ["косінов с.в."],
                Subaccounts: [" 1014 "]));

        Assert.NotNull(filtered);
        Assert.Empty(filtered.Items);
        Assert.Equal(0, filtered.TotalCount);
        Assert.Equal(new InventoryReconciliationStatusCountsDto(All: 2, Missing: 0, Partial: 0, Found: 1, Unlabeled: 1), filtered.StatusCounts);

        // Combining Search + Status: StatusCounts reflect the Search-filtered base set BEFORE applying Status.
        // Search "косінов" matches row1 (Found), row2 (Missing), row3 (Unlabeled) => All=3, Missing=1, Found=1, Unlabeled=1.
        var searchWithStatus = await handler.HandleAsync(
            session.Id,
            new InventoryReconciliationListQuery(
                Search: "косінов",
                Status: InventoryReconciliationStatus.Found));
        Assert.NotNull(searchWithStatus);
        Assert.Equal([row1.Id], searchWithStatus.Items.Select(i => i.LedgerEntryId).ToArray());
        Assert.Equal(1, searchWithStatus.TotalCount);
        Assert.Equal(new InventoryReconciliationStatusCountsDto(All: 3, Missing: 1, Partial: 0, Found: 1, Unlabeled: 1), searchWithStatus.StatusCounts);
        Assert.Equal(2, searchWithStatus.Facets.Mvos.Count);
        Assert.Equal(3, searchWithStatus.Facets.Subaccounts.Count);

        // Facets: MVOs sorted uk-UA (Іванчук before Косінов, canonical casing "Косінов С.В." with count 3, null excluded).
        Assert.Equal(
            [
                new InventoryFacetOptionDto("Іванчук М.І.", 1),
                new InventoryFacetOptionDto("Косінов С.В.", 3)
            ],
            filtered.Facets.Mvos);
        Assert.Equal(
            [
                new InventoryFacetOptionDto("1014", 3),
                new InventoryFacetOptionDto("1014/1", 1),
                new InventoryFacetOptionDto("1113", 1)
            ],
            filtered.Facets.Subaccounts);

        // Pagination: page 1, page 2, and out-of-range page 5.
        var page1 = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(SortBy: InventoryReconciliationSortBy.Name, Page: 1, PageSize: 2));
        var page2 = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(SortBy: InventoryReconciliationSortBy.Name, Page: 2, PageSize: 2));
        var page3 = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(SortBy: InventoryReconciliationSortBy.Name, Page: 3, PageSize: 2));
        var pageOut = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(SortBy: InventoryReconciliationSortBy.Name, Page: 5, PageSize: 2));

        Assert.NotNull(page1);
        Assert.NotNull(page2);
        Assert.NotNull(page3);
        Assert.NotNull(pageOut);
        Assert.Equal(5, page1.TotalCount);
        Assert.Equal(2, page1.Items.Count);
        Assert.Equal(2, page2.Items.Count);
        Assert.Single(page3.Items);
        Assert.Empty(pageOut.Items);
        Assert.Equal(5, pageOut.TotalCount);
        Assert.Equal(5, page1.Items.Concat(page2.Items).Concat(page3.Items).Select(i => i.LedgerEntryId).Distinct().Count());
    }

    [Fact]
    public async Task GetInventorySessionItemsHandler_SortsByAllSevenColumns_AscAndDesc_WithUkrainianCollationAndNullsLast()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("auditor@kpnu.edu.ua", "Аудитор");

        var code10 = new CodeGroup { Id = Guid.NewGuid(), Code = "1010" };
        var code20 = new CodeGroup { Id = Guid.NewGuid(), Code = "1020" };
        var code30 = new CodeGroup { Id = Guid.NewGuid(), Code = "1030" };
        var code40 = new CodeGroup { Id = Guid.NewGuid(), Code = "1040" };
        var code50 = new CodeGroup { Id = Guid.NewGuid(), Code = "1050" };
        var code60 = new CodeGroup { Id = Guid.NewGuid(), Code = "1060" };

        // 6 rows covering all 4 statuses, progress ties, multi-code first-code sorting, codeless row,
        // Ukrainian alphabet (А/Ґ/Є/І/Ї/Я), null & whitespace MVOs, numeric quantities (1, 2, 2.5, 10, 100).
        var row1 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 1, Name = "Ящик", Subaccount = "1014/Я", Mvo = "Яремчук Д.І.", Quantity = 10m }; // Missing: 0/2 (0.0), firstCode=1020 (has 1050 & 1020)
        var row2 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 2, Name = "Ігровий ПК", Subaccount = "1014/І", Mvo = "Іванчук М.І.", Quantity = 2m }; // Partial: 1/2 (0.5), firstCode=1030
        var row3 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 3, Name = "адаптер", Subaccount = "1014/а", Mvo = "авраменко о.в.", Quantity = 2.5m }; // Partial: 2/4 (0.5, scanned=2), firstCode=1010
        var row4 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 4, Name = "Ґудзик", Subaccount = "1014/Ґ", Mvo = null, Quantity = 100m }; // Found: 1/1 (1.0), firstCode=1040
        var row5 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 5, Name = "Ємності", Subaccount = "1014/Є", Mvo = "   ", Quantity = 1m }; // Found: 2/2 (1.0, scanned=2), firstCode=1060
        var row6 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 6, Name = "Їдальня", Subaccount = "1014/Ї", Mvo = "Євтушенко В.П.", Quantity = 5m }; // Unlabeled: 0/0 (-1.0), no codes

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Сортування",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };

        // Assets per row:
        var r1a1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code20.Id, RegisteredForMvo = "Яремчук Д.І.", AllocatedAt = DateTime.UtcNow };
        var r1a2 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code20.Id, RegisteredForMvo = "Яремчук Д.І.", AllocatedAt = DateTime.UtcNow };

        var r2a1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code30.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };
        var r2a2 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code30.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow };

        var r3a1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code10.Id, RegisteredForMvo = "авраменко о.в.", AllocatedAt = DateTime.UtcNow };
        var r3a2 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code10.Id, RegisteredForMvo = "авраменко о.в.", AllocatedAt = DateTime.UtcNow };
        var r3a3 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code10.Id, RegisteredForMvo = "авраменко о.в.", AllocatedAt = DateTime.UtcNow };
        var r3a4 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code10.Id, RegisteredForMvo = "авраменко о.в.", AllocatedAt = DateTime.UtcNow };

        var r4a1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code40.Id, RegisteredForMvo = null, AllocatedAt = DateTime.UtcNow };

        var r5a1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code60.Id, RegisteredForMvo = null, AllocatedAt = DateTime.UtcNow };
        var r5a2 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code60.Id, RegisteredForMvo = "  ", AllocatedAt = DateTime.UtcNow };

        db.Users.Add(user);
        db.CodeGroups.AddRange(code10, code20, code30, code40, code50, code60);
        db.LedgerEntries.AddRange(row1, row2, row3, row4, row5, row6);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = row1.Id, CodeGroupId = code50.Id },
            new LedgerEntryCode { LedgerEntryId = row1.Id, CodeGroupId = code20.Id },
            new LedgerEntryCode { LedgerEntryId = row2.Id, CodeGroupId = code30.Id },
            new LedgerEntryCode { LedgerEntryId = row3.Id, CodeGroupId = code10.Id },
            new LedgerEntryCode { LedgerEntryId = row4.Id, CodeGroupId = code40.Id },
            new LedgerEntryCode { LedgerEntryId = row5.Id, CodeGroupId = code60.Id });
        db.Assets.AddRange(r1a1, r1a2, r2a1, r2a2, r3a1, r3a2, r3a3, r3a4, r4a1, r5a1, r5a2);
        db.InventorySessions.Add(session);
        db.InventoryScans.AddRange(
            new InventoryScan { SessionId = session.Id, AssetId = r2a1.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow },
            new InventoryScan { SessionId = session.Id, AssetId = r3a1.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow },
            new InventoryScan { SessionId = session.Id, AssetId = r3a2.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow },
            new InventoryScan { SessionId = session.Id, AssetId = r4a1.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow },
            new InventoryScan { SessionId = session.Id, AssetId = r5a1.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow },
            new InventoryScan { SessionId = session.Id, AssetId = r5a2.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();

        var handler = new GetInventorySessionItemsHandler(db);

        async Task AssertOrderAsync(int[] expected, InventoryReconciliationSortBy sortBy, InventorySortDirection dir)
        {
            var res = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery(SortBy: sortBy, SortDir: dir));
            Assert.NotNull(res);
            Assert.Equal(expected, res.Items.Select(i => i.SourceRowNumber).ToArray());
        }

        // 1. status: Missing(1) -> Partial(3 'адаптер', 2 'Ігровий ПК') -> Found(4 'Ґудзик', 5 'Ємності') -> Unlabeled(6)
        await AssertOrderAsync([1, 3, 2, 4, 5, 6], InventoryReconciliationSortBy.Status, InventorySortDirection.Asc);
        await AssertOrderAsync([6, 4, 5, 3, 2, 1], InventoryReconciliationSortBy.Status, InventorySortDirection.Desc);

        // 2. code: 1010(3), 1020(1, has 1050 & 1020), 1030(2), 1040(4), 1060(5), no code(6) ALWAYS LAST
        await AssertOrderAsync([3, 1, 2, 4, 5, 6], InventoryReconciliationSortBy.Code, InventorySortDirection.Asc);
        await AssertOrderAsync([5, 4, 2, 1, 3, 6], InventoryReconciliationSortBy.Code, InventorySortDirection.Desc);

        // 3. progress: -1.0(6), 0.0(1), 0.5 scanned=1(2), 0.5 scanned=2(3), 1.0 scanned=1(4), 1.0 scanned=2(5)
        await AssertOrderAsync([6, 1, 2, 3, 4, 5], InventoryReconciliationSortBy.Progress, InventorySortDirection.Asc);
        await AssertOrderAsync([5, 4, 3, 2, 1, 6], InventoryReconciliationSortBy.Progress, InventorySortDirection.Desc);

        // 4. name (Ukrainian uk-UA): адаптер(3) -> Ґудзик(4) -> Ємності(5) -> Ігровий ПК(2) -> Їдальня(6) -> Ящик(1)
        await AssertOrderAsync([3, 4, 5, 2, 6, 1], InventoryReconciliationSortBy.Name, InventorySortDirection.Asc);
        await AssertOrderAsync([1, 6, 2, 5, 4, 3], InventoryReconciliationSortBy.Name, InventorySortDirection.Desc);

        // 5. mvo (Ukrainian uk-UA, null/blank ALWAYS LAST): авраменко(3), Євтушенко(6), Іванчук(2), Яремчук(1), then null(4 'Ґудзик', 5 'Ємності')
        await AssertOrderAsync([3, 6, 2, 1, 4, 5], InventoryReconciliationSortBy.Mvo, InventorySortDirection.Asc);
        await AssertOrderAsync([1, 2, 6, 3, 4, 5], InventoryReconciliationSortBy.Mvo, InventorySortDirection.Desc);

        // 6. subaccount (case-insensitive): 1014/а(3), 1014/Ґ(4), 1014/Є(5), 1014/І(2), 1014/Ї(6), 1014/Я(1)
        await AssertOrderAsync([3, 4, 5, 2, 6, 1], InventoryReconciliationSortBy.Subaccount, InventorySortDirection.Asc);
        await AssertOrderAsync([1, 6, 2, 5, 4, 3], InventoryReconciliationSortBy.Subaccount, InventorySortDirection.Desc);

        // 7. quantity (numeric): 1(5), 2(2), 2.5(3), 5(6), 10(1), 100(4)
        await AssertOrderAsync([5, 2, 3, 6, 1, 4], InventoryReconciliationSortBy.Quantity, InventorySortDirection.Asc);
        await AssertOrderAsync([4, 1, 6, 3, 2, 5], InventoryReconciliationSortBy.Quantity, InventorySortDirection.Desc);
    }

    [Fact]
    public async Task GetInventoryItemTagsHandler_ReturnsMvoScopedTagsWithScanMetadata_And404ForMissingOrOutOfScope()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var scanner = CreateUser("scanner@kpnu.edu.ua", "Петро Сканер");
        var codeB = new CodeGroup { Id = Guid.NewGuid(), Code = "10140002" };
        var codeA = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };

        var inScopeEntry = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 1, Name = "Ноутбук", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 2m };
        var codelessEntry = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 2, Name = "Без коду", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m };
        var nullMvoEntry = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 3, Name = "Без МВО", Subaccount = "1014", Mvo = "   ", Quantity = 1m };
        var outOfScopeEntry = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 4, Name = "Інший субрахунок", Subaccount = "1113", Mvo = "Іванчук М.І.", Quantity = 1m };

        var t1 = new DateTime(2026, 3, 1, 10, 0, 0, DateTimeKind.Utc);
        var t2 = new DateTime(2026, 3, 1, 10, 5, 0, DateTimeKind.Utc);
        var scanTime = new DateTime(2026, 4, 10, 12, 30, 0, DateTimeKind.Utc);

        var assetEarly = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeA.Id, RegisteredForMvo = "іванчук м.і.", AllocatedAt = t1 };
        var assetLate = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeA.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = t2 };
        var assetOtherMvo = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeA.Id, RegisteredForMvo = "Петренко О.В.", AllocatedAt = t1 };
        var assetOnCodeBOtherMvo = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeB.Id, RegisteredForMvo = "Петренко О.В.", AllocatedAt = t1 };
        var assetNullMvo = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeA.Id, RegisteredForMvo = null, AllocatedAt = t1 };
        var assetBlankMvo = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeA.Id, RegisteredForMvo = "  ", AllocatedAt = t2 };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Перевірка 1014",
            ScopeSubaccount = "1014",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = scanner.Id,
            StartedAt = DateTime.UtcNow
        };

        db.Users.Add(scanner);
        db.CodeGroups.AddRange(codeA, codeB);
        db.LedgerEntries.AddRange(inScopeEntry, codelessEntry, nullMvoEntry, outOfScopeEntry);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = inScopeEntry.Id, CodeGroupId = codeB.Id },
            new LedgerEntryCode { LedgerEntryId = inScopeEntry.Id, CodeGroupId = codeA.Id },
            new LedgerEntryCode { LedgerEntryId = nullMvoEntry.Id, CodeGroupId = codeA.Id },
            new LedgerEntryCode { LedgerEntryId = outOfScopeEntry.Id, CodeGroupId = codeA.Id });
        db.Assets.AddRange(assetEarly, assetLate, assetOtherMvo, assetOnCodeBOtherMvo, assetNullMvo, assetBlankMvo);
        db.InventorySessions.Add(session);
        db.InventoryScans.AddRange(
            new InventoryScan { SessionId = session.Id, AssetId = assetLate.Id, ScannedByUserId = scanner.Id, ScannedAt = scanTime },
            new InventoryScan { SessionId = session.Id, AssetId = assetOtherMvo.Id, ScannedByUserId = scanner.Id, ScannedAt = scanTime },
            new InventoryScan { SessionId = session.Id, AssetId = assetNullMvo.Id, ScannedByUserId = scanner.Id, ScannedAt = scanTime });
        await db.SaveChangesAsync();

        var handler = new GetInventoryItemTagsHandler(db);

        // 404 cases: missing session, missing entry, out-of-scope entry.
        Assert.IsType<GetInventoryItemTagsResult.NotFound>(await handler.HandleAsync(Guid.NewGuid(), inScopeEntry.Id));
        Assert.IsType<GetInventoryItemTagsResult.NotFound>(await handler.HandleAsync(session.Id, Guid.NewGuid()));
        Assert.IsType<GetInventoryItemTagsResult.NotFound>(await handler.HandleAsync(session.Id, outOfScopeEntry.Id));

        // Codeless entry returns empty Codes.
        var codeless = Assert.IsType<GetInventoryItemTagsResult.Success>(
            await handler.HandleAsync(session.Id, codelessEntry.Id)).Response;
        Assert.Equal(codelessEntry.Id, codeless.LedgerEntryId);
        Assert.Empty(codeless.Codes);

        // In-scope entry with 2 codes: ordered by Code (10140001 then 10140002), strictly MVO-filtered.
        var result = Assert.IsType<GetInventoryItemTagsResult.Success>(
            await handler.HandleAsync(session.Id, inScopeEntry.Id)).Response;
        Assert.Equal(inScopeEntry.Id, result.LedgerEntryId);
        Assert.Equal(["10140001", "10140002"], result.Codes.Select(c => c.Code).ToArray());

        var firstCode = result.Codes[0];
        Assert.Equal(3, firstCode.SourceRowCount); // linked to inScopeEntry, nullMvoEntry, outOfScopeEntry
        Assert.Equal(2, firstCode.RegisteredTagCount);
        Assert.Equal(1, firstCode.ScannedTagCount);
        Assert.Equal([assetEarly.Id, assetLate.Id], firstCode.Assets.Select(a => a.AssetId).ToArray());

        Assert.Equal(TagPayloadFormatter.Format(assetEarly.Id), firstCode.Assets[0].Payload);
        Assert.False(firstCode.Assets[0].IsScanned);
        Assert.Null(firstCode.Assets[0].ScannedByName);
        Assert.Null(firstCode.Assets[0].ScannedAt);

        Assert.Equal(TagPayloadFormatter.Format(assetLate.Id), firstCode.Assets[1].Payload);
        Assert.True(firstCode.Assets[1].IsScanned);
        Assert.Equal("Петро Сканер", firstCode.Assets[1].ScannedByName);
        Assert.Equal(scanTime, firstCode.Assets[1].ScannedAt);
        Assert.Equal(DateTimeKind.Utc, firstCode.Assets[1].ScannedAt!.Value.Kind);

        // Second code has 0 tags for Іванчук (Петренко's tag is excluded).
        var secondCode = result.Codes[1];
        Assert.Equal(1, secondCode.SourceRowCount);
        Assert.Equal(0, secondCode.RegisteredTagCount);
        Assert.Equal(0, secondCode.ScannedTagCount);
        Assert.Empty(secondCode.Assets);

        // Whitespace-only MVO entry matches null + whitespace RegisteredForMvo assets only.
        var nullMvoResult = Assert.IsType<GetInventoryItemTagsResult.Success>(
            await handler.HandleAsync(session.Id, nullMvoEntry.Id)).Response;
        var nullCode = Assert.Single(nullMvoResult.Codes);
        Assert.Equal(2, nullCode.RegisteredTagCount);
        Assert.Equal(1, nullCode.ScannedTagCount);
        Assert.Equal([assetNullMvo.Id, assetBlankMvo.Id], nullCode.Assets.Select(a => a.AssetId).ToArray());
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
