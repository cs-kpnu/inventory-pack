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
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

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

        // Default sort is status desc: Found -> Partial -> Missing -> Unlabeled (tie-broken by Ukrainian Name).
        Assert.Equal(
            [rowFound.Id, rowPartial.Id, rowMissing.Id, rowUnlabeledNoCode.Id, rowUnlabeledWithCode.Id],
            response.Items.Select(i => i.LedgerEntryId).ToArray());

        var foundItem = response.Items[0];
        Assert.Equal("Found", foundItem.Status);
        Assert.Equal(10m, foundItem.Quantity);
        Assert.Equal(2, foundItem.RegisteredTagCount);
        Assert.Equal(2, foundItem.ScannedTagCount);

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

        var missingItem = response.Items[2];
        Assert.Equal("Missing", missingItem.Status);
        Assert.Equal(2, missingItem.RegisteredTagCount);
        Assert.Equal(0, missingItem.ScannedTagCount);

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
        // Disjunctive facets:
        // - Mvos reflect status=Missing + subaccount=1014 (excluding mvo) -> none (row2 is 1014/1, row4 is 1113).
        // - Subaccounts reflect status=Missing + mvo=Косінов (excluding subaccount) -> row2 ("1014/1": 1).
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
        Assert.Empty(filtered.Facets.Mvos);
        Assert.Equal([new InventoryFacetOptionDto("1014/1", 1)], filtered.Facets.Subaccounts);

        // Combining Search + Status: StatusCounts reflect the Search-filtered base set BEFORE applying Status.
        // Search "косінов" matches row1 (Found), row2 (Missing), row3 (Unlabeled) => All=3, Missing=1, Found=1, Unlabeled=1.
        // Disjunctive facets with search="косінов" + status=Found -> only row1 (Косінов С.В., 1014).
        var searchWithStatus = await handler.HandleAsync(
            session.Id,
            new InventoryReconciliationListQuery(
                Search: "косінов",
                Status: InventoryReconciliationStatus.Found));
        Assert.NotNull(searchWithStatus);
        Assert.Equal([row1.Id], searchWithStatus.Items.Select(i => i.LedgerEntryId).ToArray());
        Assert.Equal(1, searchWithStatus.TotalCount);
        Assert.Equal(new InventoryReconciliationStatusCountsDto(All: 3, Missing: 1, Partial: 0, Found: 1, Unlabeled: 1), searchWithStatus.StatusCounts);
        Assert.Equal([new InventoryFacetOptionDto("Косінов С.В.", 1)], searchWithStatus.Facets.Mvos);
        Assert.Equal([new InventoryFacetOptionDto("1014", 1)], searchWithStatus.Facets.Subaccounts);

        // Unfiltered facets: MVOs sorted uk-UA (Іванчук before Косінов, canonical casing "Косінов С.В." with count 3, null excluded).
        var unfiltered = await handler.HandleAsync(session.Id, new InventoryReconciliationListQuery());
        Assert.NotNull(unfiltered);
        Assert.Equal(
            [
                new InventoryFacetOptionDto("Іванчук М.І.", 1),
                new InventoryFacetOptionDto("Косінов С.В.", 3)
            ],
            unfiltered.Facets.Mvos);
        Assert.Equal(
            [
                new InventoryFacetOptionDto("1014", 3),
                new InventoryFacetOptionDto("1014/1", 1),
                new InventoryFacetOptionDto("1113", 1)
            ],
            unfiltered.Facets.Subaccounts);

        // Disjunctive cross-filter with Status only (Missing -> row2 [косінов с.в., 1014/1] and row4 [Іванчук, 1113]).
        var missingOnly = await handler.HandleAsync(
            session.Id,
            new InventoryReconciliationListQuery(Status: InventoryReconciliationStatus.Missing));
        Assert.NotNull(missingOnly);
        Assert.Equal(
            [
                new InventoryFacetOptionDto("Іванчук М.І.", 1),
                new InventoryFacetOptionDto("косінов с.в.", 1)
            ],
            missingOnly.Facets.Mvos);
        Assert.Equal(
            [
                new InventoryFacetOptionDto("1014/1", 1),
                new InventoryFacetOptionDto("1113", 1)
            ],
            missingOnly.Facets.Subaccounts);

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

        // 1. status: Unlabeled(6) ALWAYS LAST; asc: Missing(1) -> Partial(3, 2) -> Found(4, 5); desc: Found(4, 5) -> Partial(3, 2) -> Missing(1)
        await AssertOrderAsync([1, 3, 2, 4, 5, 6], InventoryReconciliationSortBy.Status, InventorySortDirection.Asc);
        await AssertOrderAsync([4, 5, 3, 2, 1, 6], InventoryReconciliationSortBy.Status, InventorySortDirection.Desc);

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

    [Fact]
    public async Task GetInventorySessionScansHandler_FiltersSearchesSortsPaginatesAndComputesCountsFacetsAndLedgerEntryLinks()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var scannerAlpha = CreateUser("alpha@kpnu.edu.ua", "Андрій Коваль");
        var scannerBeta = CreateUser("beta@kpnu.edu.ua", null); // Falls back to email

        var codeMatched = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var codeWrongSub = new CodeGroup { Id = Guid.NewGuid(), Code = "11130002" };
        var codeWrongMvo = new CodeGroup { Id = Guid.NewGuid(), Code = "10140003" };

        var entryMatched = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 1, Name = "Ноутбук Asus", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m };
        var entryWrongSub = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 2, Name = "Стілець офісний", Subaccount = "1113", Mvo = "Іванчук М.І.", Quantity = 1m };
        var entryWrongMvo = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 3, Name = "Принтер Canon", Subaccount = "1014", Mvo = "Петренко О.В.", Quantity = 1m };

        var assetMatched1 = new Asset { Id = Guid.Parse("deadbeef-0000-0000-0000-000000000001"), CodeGroupId = codeMatched.Id, RegisteredForMvo = "  Іванчук М.І. ", RegisteredFromLedgerEntryId = entryMatched.Id, AllocatedAt = DateTime.UtcNow };
        var assetWrongSub = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeWrongSub.Id, RegisteredForMvo = "Іванчук М.І.", RegisteredFromLedgerEntryId = entryWrongSub.Id, AllocatedAt = DateTime.UtcNow };
        var assetWrongMvo = new Asset { Id = Guid.NewGuid(), CodeGroupId = codeWrongMvo.Id, RegisteredForMvo = "Петренко О.В.", RegisteredFromLedgerEntryId = entryWrongMvo.Id, AllocatedAt = DateTime.UtcNow };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Сесія Іванчук 1014",
            ScopeMvo = "Іванчук М.І.",
            ScopeSubaccount = "1014",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = scannerAlpha.Id,
            StartedAt = DateTime.UtcNow
        };

        var t1 = new DateTime(2026, 4, 1, 10, 0, 0, DateTimeKind.Utc);
        var t2 = new DateTime(2026, 4, 1, 10, 5, 0, DateTimeKind.Utc);
        var scanIdLow = Guid.Parse("00000000-0000-0000-0000-000000000001");
        var scanIdHigh = Guid.Parse("00000000-0000-0000-0000-000000000002");

        var scanMatched = new InventoryScan { Id = scanIdLow, SessionId = session.Id, AssetId = assetMatched1.Id, ScannedByUserId = scannerAlpha.Id, ScannedAt = t1 };
        var scanWrongSub = new InventoryScan { Id = scanIdHigh, SessionId = session.Id, AssetId = assetWrongSub.Id, ScannedByUserId = scannerAlpha.Id, ScannedAt = t1 }; // Same timestamp as scanMatched!
        var scanWrongMvo = new InventoryScan { Id = Guid.NewGuid(), SessionId = session.Id, AssetId = assetWrongMvo.Id, ScannedByUserId = scannerBeta.Id, ScannedAt = t2 };

        db.Users.AddRange(scannerAlpha, scannerBeta);
        db.CodeGroups.AddRange(codeMatched, codeWrongSub, codeWrongMvo);
        db.LedgerEntries.AddRange(entryMatched, entryWrongSub, entryWrongMvo);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entryMatched.Id, CodeGroupId = codeMatched.Id },
            new LedgerEntryCode { LedgerEntryId = entryWrongSub.Id, CodeGroupId = codeWrongSub.Id },
            new LedgerEntryCode { LedgerEntryId = entryWrongMvo.Id, CodeGroupId = codeWrongMvo.Id });
        db.Assets.AddRange(assetMatched1, assetWrongSub, assetWrongMvo);
        db.InventorySessions.Add(session);
        db.InventoryScans.AddRange(scanMatched, scanWrongSub, scanWrongMvo);
        await db.SaveChangesAsync();

        var handler = new GetInventorySessionScansHandler(db);

        Assert.Null(await handler.HandleAsync(Guid.NewGuid(), new InventoryScanFeedQuery()));

        // Default sort: scannedAt desc (tie-break ScanId desc): scanWrongMvo(t2), scanWrongSub(t1, high), scanMatched(t1, low).
        var allDesc = await handler.HandleAsync(session.Id, new InventoryScanFeedQuery());
        Assert.NotNull(allDesc);
        Assert.Equal([scanWrongMvo.Id, scanWrongSub.Id, scanMatched.Id], allDesc.Items.Select(i => i.ScanId).ToArray());
        Assert.Equal(1, allDesc.Session.ExpectedLedgerRows);
        Assert.Equal(1, allDesc.Session.RegisteredInScopeAssets);
        Assert.Equal(1, allDesc.Session.MatchedScans);
        Assert.Equal(2, allDesc.Session.OutOfScopeScans);
        Assert.Equal(3, allDesc.Session.TotalScans);
        Assert.Equal(new InventoryScanOutcomeCountsDto(All: 3, Matched: 1, OutOfScope: 2), allDesc.OutcomeCounts);

        // Verify LedgerEntryId is set ONLY for Matched scans, and ActualMvo/Subaccount/Outcome/UTC are accurate.
        var matchedDto = allDesc.Items.Single(i => i.ScanId == scanMatched.Id);
        Assert.Equal(entryMatched.Id, matchedDto.LedgerEntryId);
        Assert.Equal("Іванчук М.І.", matchedDto.ActualMvo);
        Assert.Equal("1014", matchedDto.Subaccount);
        Assert.Equal(nameof(ScanOutcome.Matched), matchedDto.Outcome);
        Assert.Equal(DateTimeKind.Utc, matchedDto.ScannedAt.Kind);

        var wrongSubDto = allDesc.Items.Single(i => i.ScanId == scanWrongSub.Id);
        Assert.Null(wrongSubDto.LedgerEntryId);
        Assert.Equal("Іванчук М.І.", wrongSubDto.ActualMvo);
        Assert.Equal("1113", wrongSubDto.Subaccount);
        Assert.Equal(nameof(ScanOutcome.OutOfScopeSubaccount), wrongSubDto.Outcome);

        var wrongMvoDto = allDesc.Items.Single(i => i.ScanId == scanWrongMvo.Id);
        Assert.Null(wrongMvoDto.LedgerEntryId);
        Assert.Equal("Петренко О.В.", wrongMvoDto.ActualMvo);
        Assert.Equal("1014", wrongMvoDto.Subaccount);
        Assert.Equal(nameof(ScanOutcome.OutOfScopeMvo), wrongMvoDto.Outcome);
        Assert.Equal("beta@kpnu.edu.ua", wrongMvoDto.ScannedByName);

        // Sort asc: scanMatched(t1, low), scanWrongSub(t1, high), scanWrongMvo(t2).
        var allAsc = await handler.HandleAsync(session.Id, new InventoryScanFeedQuery(SortDir: InventorySortDirection.Asc));
        Assert.NotNull(allAsc);
        Assert.Equal([scanMatched.Id, scanWrongSub.Id, scanWrongMvo.Id], allAsc.Items.Select(i => i.ScanId).ToArray());

        // Outcome filter: OutOfScope matches BOTH OutOfScopeMvo and OutOfScopeSubaccount.
        var outOfScopeOnly = await handler.HandleAsync(session.Id, new InventoryScanFeedQuery(Outcome: InventoryScanFeedOutcomeFilter.OutOfScope));
        Assert.NotNull(outOfScopeOnly);
        Assert.Equal(2, outOfScopeOnly.TotalCount);
        Assert.Equal([scanWrongMvo.Id, scanWrongSub.Id], outOfScopeOnly.Items.Select(i => i.ScanId).ToArray());
        Assert.Equal(new InventoryScanOutcomeCountsDto(All: 3, Matched: 1, OutOfScope: 2), outOfScopeOnly.OutcomeCounts);

        // Base filters (scanner = Андрій Коваль) update OutcomeCounts (1 Matched + 1 OutOfScope).
        // Disjunctive facets with Outcome=Matched + Scanners=[Андрій Коваль]:
        // - Scanners: Outcome=Matched only -> [Андрій Коваль: 1]
        // - Mvos: Outcome=Matched + Scanners=[Андрій Коваль] -> [Іванчук М.І.: 1]
        // - Subaccounts: Outcome=Matched + Scanners=[Андрій Коваль] -> [1014: 1]
        var byScanner = await handler.HandleAsync(
            session.Id,
            new InventoryScanFeedQuery(
                Outcome: InventoryScanFeedOutcomeFilter.Matched,
                Scanners: ["андрій коваль"]));
        Assert.NotNull(byScanner);
        Assert.Equal([scanMatched.Id], byScanner.Items.Select(i => i.ScanId).ToArray());
        Assert.Equal(1, byScanner.TotalCount);
        Assert.Equal(new InventoryScanOutcomeCountsDto(All: 2, Matched: 1, OutOfScope: 1), byScanner.OutcomeCounts);
        Assert.Equal([new InventoryFacetOptionDto("Андрій Коваль", 1)], byScanner.Facets.Scanners);
        Assert.Equal([new InventoryFacetOptionDto("Іванчук М.І.", 1)], byScanner.Facets.Mvos);
        Assert.Equal([new InventoryFacetOptionDto("1014", 1)], byScanner.Facets.Subaccounts);

        // Disjunctive cross-filtering: MVO filter narrows Scanners & Subaccounts while keeping sibling MVOs selectable.
        var byMvo = await handler.HandleAsync(
            session.Id,
            new InventoryScanFeedQuery(Mvos: ["петренко о.в."]));
        Assert.NotNull(byMvo);
        Assert.Equal([scanWrongMvo.Id], byMvo.Items.Select(i => i.ScanId).ToArray());
        Assert.Equal(1, byMvo.TotalCount);
        Assert.Equal(new InventoryScanOutcomeCountsDto(All: 1, Matched: 0, OutOfScope: 1), byMvo.OutcomeCounts);
        Assert.Equal([new InventoryFacetOptionDto("beta@kpnu.edu.ua", 1)], byMvo.Facets.Scanners);
        Assert.Equal(2, byMvo.Facets.Mvos.Count);
        Assert.Equal([new InventoryFacetOptionDto("1014", 1)], byMvo.Facets.Subaccounts);

        var bySubaccount = await handler.HandleAsync(
            session.Id,
            new InventoryScanFeedQuery(Subaccounts: ["1014"]));
        Assert.NotNull(bySubaccount);
        Assert.Equal([scanWrongMvo.Id, scanMatched.Id], bySubaccount.Items.Select(i => i.ScanId).ToArray());
        Assert.Equal(2, bySubaccount.TotalCount);
        Assert.Equal(new InventoryScanOutcomeCountsDto(All: 2, Matched: 1, OutOfScope: 1), bySubaccount.OutcomeCounts);
        Assert.Equal(2, bySubaccount.Facets.Scanners.Count);
        Assert.Equal(
            [
                new InventoryFacetOptionDto("Іванчук М.І.", 1),
                new InventoryFacetOptionDto("Петренко О.В.", 1)
            ],
            bySubaccount.Facets.Mvos);
        Assert.Equal(2, bySubaccount.Facets.Subaccounts.Count);

        var byMvoAndSubaccount = await handler.HandleAsync(
            session.Id,
            new InventoryScanFeedQuery(Mvos: ["Іванчук М.І."], Subaccounts: ["1014"]));
        Assert.NotNull(byMvoAndSubaccount);
        Assert.Equal([scanMatched.Id], byMvoAndSubaccount.Items.Select(i => i.ScanId).ToArray());
        Assert.Equal(new InventoryScanOutcomeCountsDto(All: 1, Matched: 1, OutOfScope: 0), byMvoAndSubaccount.OutcomeCounts);

        // Search across all 6 fields: Name, Code, Payload, ActualMvo, Subaccount, ScannedByName.
        async Task AssertSearchMatchAsync(Guid expectedScanId, string term)
        {
            var res = await handler.HandleAsync(session.Id, new InventoryScanFeedQuery(Search: term));
            Assert.NotNull(res);
            Assert.Equal([expectedScanId], res.Items.Select(i => i.ScanId).ToArray());
        }

        await AssertSearchMatchAsync(scanMatched.Id, "asus");
        await AssertSearchMatchAsync(scanWrongSub.Id, "11130002");
        await AssertSearchMatchAsync(scanMatched.Id, "UA1:DEADBEEF");
        await AssertSearchMatchAsync(scanWrongMvo.Id, "петренко");
        await AssertSearchMatchAsync(scanWrongSub.Id, "1113");
        await AssertSearchMatchAsync(scanWrongMvo.Id, "beta@kpnu");

        // Pagination: page 2 of size 2 returns 1 item; page 3 returns empty.
        var page2 = await handler.HandleAsync(session.Id, new InventoryScanFeedQuery(Page: 2, PageSize: 2));
        var page3 = await handler.HandleAsync(session.Id, new InventoryScanFeedQuery(Page: 3, PageSize: 2));
        Assert.NotNull(page2);
        Assert.NotNull(page3);
        Assert.Equal(3, page2.TotalCount);
        Assert.Equal([scanMatched.Id], page2.Items.Select(i => i.ScanId).ToArray());
        Assert.Empty(page3.Items);
        Assert.Equal(3, page3.TotalCount);
    }

    [Fact]
    public async Task EmptySessionAndDirectHandlerGuardrails_ReturnEmptyResponsesAndThrowOnInvalidBounds()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("auditor@kpnu.edu.ua", "Аудитор");
        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Порожня сесія",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };
        db.Users.Add(user);
        db.InventorySessions.Add(session);
        await db.SaveChangesAsync();

        var itemsHandler = new GetInventorySessionItemsHandler(db);
        var emptyItems = await itemsHandler.HandleAsync(session.Id, new InventoryReconciliationListQuery());
        Assert.NotNull(emptyItems);
        Assert.Empty(emptyItems.Items);
        Assert.Equal(0, emptyItems.TotalCount);
        Assert.Equal(new InventoryReconciliationStatusCountsDto(0, 0, 0, 0, 0), emptyItems.StatusCounts);
        Assert.Empty(emptyItems.Facets.Mvos);
        Assert.Empty(emptyItems.Facets.Subaccounts);
        Assert.Equal(0, emptyItems.Session.ExpectedLedgerRows);
        Assert.Equal(0, emptyItems.Session.RegisteredInScopeAssets);
        Assert.Equal(0, emptyItems.Session.TotalScans);

        var scansHandler = new GetInventorySessionScansHandler(db);
        var emptyScans = await scansHandler.HandleAsync(session.Id, new InventoryScanFeedQuery());
        Assert.NotNull(emptyScans);
        Assert.Empty(emptyScans.Items);
        Assert.Equal(0, emptyScans.TotalCount);
        Assert.Equal(new InventoryScanOutcomeCountsDto(0, 0, 0), emptyScans.OutcomeCounts);
        Assert.Empty(emptyScans.Facets.Scanners);
        Assert.Empty(emptyScans.Facets.Mvos);
        Assert.Empty(emptyScans.Facets.Subaccounts);

        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() =>
            itemsHandler.HandleAsync(session.Id, new InventoryReconciliationListQuery(Page: 0)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() =>
            itemsHandler.HandleAsync(session.Id, new InventoryReconciliationListQuery(PageSize: 0)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() =>
            scansHandler.HandleAsync(session.Id, new InventoryScanFeedQuery(Page: 0)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() =>
            scansHandler.HandleAsync(session.Id, new InventoryScanFeedQuery(PageSize: 0)));
    }

    [Fact]
    public async Task GlobalSessionScanFeed_ClearsLedgerEntryIdForMismatchedMvoAndOrphanedAssets_AndExcludesNullsFromFacets()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("auditor@kpnu.edu.ua", "Аудитор");
        var linkedCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var orphanCode = new CodeGroup { Id = Guid.NewGuid(), Code = "99990001" };

        var entry = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            Name = "Ноутбук Іванчука",
            Subaccount = "1014",
            Mvo = "Іванчук М.І.",
            Quantity = 1m
        };

        var matchedAsset = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = linkedCode.Id,
            RegisteredForMvo = "іванчук м.і.",
            RegisteredFromLedgerEntryId = entry.Id,
            AllocatedAt = DateTime.UtcNow
        };
        var mismatchedMvoAsset = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = linkedCode.Id,
            RegisteredForMvo = "Петренко О.В.",
            RegisteredFromLedgerEntryId = null,
            AllocatedAt = DateTime.UtcNow
        };
        var orphanNullMvoAsset = new Asset
        {
            Id = Guid.NewGuid(),
            CodeGroupId = orphanCode.Id,
            RegisteredForMvo = "   ",
            RegisteredFromLedgerEntryId = null,
            AllocatedAt = DateTime.UtcNow
        };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Глобальна перевірка",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };

        var t1 = new DateTime(2026, 4, 1, 10, 0, 0, DateTimeKind.Utc);
        var t2 = new DateTime(2026, 4, 1, 10, 1, 0, DateTimeKind.Utc);
        var t3 = new DateTime(2026, 4, 1, 10, 2, 0, DateTimeKind.Utc);

        db.Users.Add(user);
        db.CodeGroups.AddRange(linkedCode, orphanCode);
        db.LedgerEntries.Add(entry);
        db.LedgerEntryCodes.Add(new LedgerEntryCode { LedgerEntryId = entry.Id, CodeGroupId = linkedCode.Id });
        db.Assets.AddRange(matchedAsset, mismatchedMvoAsset, orphanNullMvoAsset);
        db.InventorySessions.Add(session);
        db.InventoryScans.AddRange(
            new InventoryScan { SessionId = session.Id, AssetId = matchedAsset.Id, ScannedByUserId = user.Id, ScannedAt = t1 },
            new InventoryScan { SessionId = session.Id, AssetId = mismatchedMvoAsset.Id, ScannedByUserId = user.Id, ScannedAt = t2 },
            new InventoryScan { SessionId = session.Id, AssetId = orphanNullMvoAsset.Id, ScannedByUserId = user.Id, ScannedAt = t3 });
        await db.SaveChangesAsync();

        var feed = await new GetInventorySessionScansHandler(db).HandleAsync(session.Id, new InventoryScanFeedQuery());
        Assert.NotNull(feed);

        // Global legacy counters stay unchanged: 2 linked assets registered in scope, 3 global matched scans.
        Assert.Equal(1, feed.Session.ExpectedLedgerRows);
        Assert.Equal(2, feed.Session.RegisteredInScopeAssets);
        Assert.Equal(3, feed.Session.MatchedScans);
        Assert.Equal(0, feed.Session.OutOfScopeScans);
        Assert.Equal(3, feed.Session.TotalScans);

        // Matched asset whose MVO matches E1 gets LedgerEntryId = E1.Id.
        var matchedItem = feed.Items.Single(i => i.AssetId == matchedAsset.Id);
        Assert.Equal(nameof(ScanOutcome.Matched), matchedItem.Outcome);
        Assert.Equal(entry.Id, matchedItem.LedgerEntryId);

        // Mismatched-MVO asset on linked CodeGroup stays Outcome=Matched with fallback Name/Subaccount,
        // but LedgerEntryId MUST be null because /items/{entry.Id}/tags excludes Петренко's asset.
        var mismatchedItem = feed.Items.Single(i => i.AssetId == mismatchedMvoAsset.Id);
        Assert.Equal(nameof(ScanOutcome.Matched), mismatchedItem.Outcome);
        Assert.Null(mismatchedItem.LedgerEntryId);
        Assert.Equal("Ноутбук Іванчука", mismatchedItem.Name);
        Assert.Equal("1014", mismatchedItem.Subaccount);
        Assert.Equal("Петренко О.В.", mismatchedItem.ActualMvo);

        // Orphaned asset with 0 linked entries and blank MVO: LedgerEntryId=null, Subaccount=null, ActualMvo=null.
        var orphanItem = feed.Items.Single(i => i.AssetId == orphanNullMvoAsset.Id);
        Assert.Equal(nameof(ScanOutcome.Matched), orphanItem.Outcome);
        Assert.Null(orphanItem.LedgerEntryId);
        Assert.Equal(InventoryScopeEvaluator.FallbackItemName, orphanItem.Name);
        Assert.Null(orphanItem.Subaccount);
        Assert.Null(orphanItem.ActualMvo);

        // Null/blank ActualMvo and null Subaccount are excluded from Facets.
        Assert.Equal(
            [
                new InventoryFacetOptionDto("іванчук м.і.", 1),
                new InventoryFacetOptionDto("Петренко О.В.", 1)
            ],
            feed.Facets.Mvos);
        Assert.Equal([new InventoryFacetOptionDto("1014", 2)], feed.Facets.Subaccounts);

        // Verify /items/{entry.Id}/tags confirms only matchedAsset belongs to entry.
        var tags = Assert.IsType<GetInventoryItemTagsResult.Success>(
            await new GetInventoryItemTagsHandler(db).HandleAsync(session.Id, entry.Id)).Response;
        var tagAsset = Assert.Single(Assert.Single(tags.Codes).Assets);
        Assert.Equal(matchedAsset.Id, tagAsset.AssetId);
    }

    [Fact]
    public async Task SharedCodeGroup_SameNamedMvoAcrossRowsAndSubaccounts_SharesTagCountsAndResolvesPreferredInScopeEntry()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("auditor@kpnu.edu.ua", "Аудитор");
        var sharedCode = new CodeGroup { Id = Guid.NewGuid(), Code = "10140077" };

        var row1 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 1, Name = "Стілець (ряд 1)", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m };
        var row2 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 2, Name = "Стілець (ряд 2)", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m };
        var rowOtherSub = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 3, Name = "Стілець (1113)", Subaccount = "1113", Mvo = "Іванчук М.І.", Quantity = 1m };

        // Asset 1 was registered specifically from row2 (higher SourceRowNumber); Asset 2 was registered from rowOtherSub (out of 1014 scope).
        var assetFromRow2 = new Asset { Id = Guid.NewGuid(), CodeGroupId = sharedCode.Id, RegisteredForMvo = "Іванчук М.І.", RegisteredFromLedgerEntryId = row2.Id, AllocatedAt = DateTime.UtcNow };
        var assetFromOtherSub = new Asset { Id = Guid.NewGuid(), CodeGroupId = sharedCode.Id, RegisteredForMvo = "Іванчук М.І.", RegisteredFromLedgerEntryId = rowOtherSub.Id, AllocatedAt = DateTime.UtcNow };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Спільний код (1014)",
            ScopeSubaccount = "1014",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };

        db.Users.Add(user);
        db.CodeGroups.Add(sharedCode);
        db.LedgerEntries.AddRange(row1, row2, rowOtherSub);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = row1.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = row2.Id, CodeGroupId = sharedCode.Id },
            new LedgerEntryCode { LedgerEntryId = rowOtherSub.Id, CodeGroupId = sharedCode.Id });
        db.Assets.AddRange(assetFromRow2, assetFromOtherSub);
        db.InventorySessions.Add(session);
        db.InventoryScans.AddRange(
            new InventoryScan { SessionId = session.Id, AssetId = assetFromRow2.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow.AddMinutes(-1) },
            new InventoryScan { SessionId = session.Id, AssetId = assetFromOtherSub.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();

        // /items includes only the two 1014 rows (rowOtherSub is excluded), both sharing the 2 tags and SourceRowCount=3.
        var itemsResp = await new GetInventorySessionItemsHandler(db).HandleAsync(session.Id, new InventoryReconciliationListQuery());
        Assert.NotNull(itemsResp);
        Assert.Equal(2, itemsResp.Session.ExpectedLedgerRows);
        Assert.Equal(2, itemsResp.Session.RegisteredInScopeAssets);
        Assert.Equal([row1.Id, row2.Id], itemsResp.Items.OrderBy(i => i.SourceRowNumber).Select(i => i.LedgerEntryId).ToArray());
        Assert.All(itemsResp.Items, item =>
        {
            Assert.Equal("Found", item.Status);
            Assert.Equal(2, item.RegisteredTagCount);
            Assert.Equal(2, item.ScannedTagCount);
            Assert.Equal(3, Assert.Single(item.Codes).SourceRowCount);
        });

        // /tags rejects out-of-scope rowOtherSub with 404.
        Assert.IsType<GetInventoryItemTagsResult.NotFound>(
            await new GetInventoryItemTagsHandler(db).HandleAsync(session.Id, rowOtherSub.Id));

        // /scans:
        // - assetFromRow2 prefers row2 via RegisteredFromLedgerEntryId tie-break (over row1's lower SourceRowNumber).
        // - assetFromOtherSub is Matched on the shared code, and its LedgerEntryId resolves to an IN-SCOPE row (row1), NOT rowOtherSub!
        var scansResp = await new GetInventorySessionScansHandler(db).HandleAsync(session.Id, new InventoryScanFeedQuery());
        Assert.NotNull(scansResp);

        var scanRow2 = scansResp.Items.Single(i => i.AssetId == assetFromRow2.Id);
        Assert.Equal(nameof(ScanOutcome.Matched), scanRow2.Outcome);
        Assert.Equal(row2.Id, scanRow2.LedgerEntryId);
        Assert.Equal("Стілець (ряд 2)", scanRow2.Name);
        Assert.Equal("1014", scanRow2.Subaccount);

        var scanOtherSub = scansResp.Items.Single(i => i.AssetId == assetFromOtherSub.Id);
        Assert.Equal(nameof(ScanOutcome.Matched), scanOtherSub.Outcome);
        Assert.Equal(row1.Id, scanOtherSub.LedgerEntryId);
        Assert.Equal("1014", scanOtherSub.Subaccount);
    }

    [Fact]
    public async Task Endpoints_ValidateQueryParameters_AndBindRepeatedParamsOverHttp()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var user = CreateUser("auditor@kpnu.edu.ua", "Аудитор");
        var code = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var entry1 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 1, Name = "Ноутбук", Subaccount = "1014", Mvo = "Іванчук М.І.", Quantity = 1m };
        var entry2 = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 2, Name = "Стіл", Subaccount = "1016", Mvo = "Петренко О.В.", Quantity = 2m };
        var entryOut = new LedgerEntry { Id = Guid.NewGuid(), SourceRowNumber = 3, Name = "Поза межами", Subaccount = "9999", Mvo = "Сидоренко І.П.", Quantity = 1m };

        var asset1 = new Asset { Id = Guid.NewGuid(), CodeGroupId = code.Id, RegisteredForMvo = "Іванчук М.І.", RegisteredFromLedgerEntryId = entry1.Id, AllocatedAt = DateTime.UtcNow };
        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "HTTP Тест",
            ScopeMvosJson = "[\"Іванчук М.І.\",\"Петренко О.В.\"]",
            ScopeSubaccountsJson = "[\"1014\",\"1016\"]",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };
        var scan1 = new InventoryScan { SessionId = session.Id, AssetId = asset1.Id, ScannedByUserId = user.Id, ScannedAt = DateTime.UtcNow };

        db.Users.Add(user);
        db.CodeGroups.Add(code);
        db.LedgerEntries.AddRange(entry1, entry2, entryOut);
        db.LedgerEntryCodes.Add(new LedgerEntryCode { LedgerEntryId = entry1.Id, CodeGroupId = code.Id });
        db.Assets.Add(asset1);
        db.InventorySessions.Add(session);
        db.InventoryScans.Add(scan1);
        await db.SaveChangesAsync();

        var itemsHandler = new GetInventorySessionItemsHandler(db);
        var tagsHandler = new GetInventoryItemTagsHandler(db);
        var scansHandler = new GetInventorySessionScansHandler(db);

        // Direct endpoint validation tests (400 / 404).
        static int? StatusCodeOf(IResult result) => (result as IStatusCodeHttpResult)?.StatusCode;

        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, null, null, null, null, null, 0, 25, itemsHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, null, null, null, null, null, 1, 101, itemsHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, "0", null, null, null, null, 1, 25, itemsHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, "invalid", null, null, null, null, 1, 25, itemsHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, null, null, null, "0", null, 1, 25, itemsHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, null, null, null, "unknown", null, 1, 25, itemsHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, null, null, null, "name", "sideways", 1, 25, itemsHandler, CancellationToken.None)));

        var tooMany = Enumerable.Range(1, InventoryEndpoints.MaxFilterValues + 1).Select(i => $"V{i}").ToArray();
        var exactLimit = Enumerable.Range(1, InventoryEndpoints.MaxFilterValues).Select(i => $"V{i}").ToArray();
        var duplicates = Enumerable.Repeat("Іванчук М.І.", InventoryEndpoints.MaxFilterValues + 25).ToArray();

        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, null, tooMany, null, null, null, 1, 25, itemsHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, null, null, tooMany, null, null, 1, 25, itemsHandler, CancellationToken.None)));
        Assert.Equal(200, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, "ALL", exactLimit, null, "PROGRESS", "DESC", 1, 25, itemsHandler, CancellationToken.None)));
        Assert.Equal(200, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(session.Id, null, "FOUND", duplicates, null, "CODE", "ASC", 1, 25, itemsHandler, CancellationToken.None)));
        Assert.Equal(404, StatusCodeOf(await InventoryEndpoints.GetSessionItemsAsync(Guid.NewGuid(), null, null, null, null, null, null, 1, 25, itemsHandler, CancellationToken.None)));

        Assert.Equal(404, StatusCodeOf(await InventoryEndpoints.GetItemTagsAsync(Guid.NewGuid(), entry1.Id, tagsHandler, CancellationToken.None)));
        Assert.Equal(404, StatusCodeOf(await InventoryEndpoints.GetItemTagsAsync(session.Id, entryOut.Id, tagsHandler, CancellationToken.None)));
        Assert.Equal(200, StatusCodeOf(await InventoryEndpoints.GetItemTagsAsync(session.Id, entry1.Id, tagsHandler, CancellationToken.None)));

        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, null, null, null, null, null, null, 0, 25, scansHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, null, null, null, null, null, null, 1, 101, scansHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, "0", null, null, null, null, null, 1, 25, scansHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, "unknown", null, null, null, null, null, 1, 25, scansHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, null, null, null, null, "name", null, 1, 25, scansHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, null, null, null, null, "scannedAt", "sideways", 1, 25, scansHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, null, tooMany, null, null, null, null, 1, 25, scansHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, null, null, tooMany, null, null, null, 1, 25, scansHandler, CancellationToken.None)));
        Assert.Equal(400, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, null, null, null, tooMany, null, null, 1, 25, scansHandler, CancellationToken.None)));
        Assert.Equal(200, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(session.Id, null, "OutOfScope", exactLimit, null, null, "SCANNEDAT", "ASC", 1, 25, scansHandler, CancellationToken.None)));
        Assert.Equal(404, StatusCodeOf(await InventoryEndpoints.GetSessionScansAsync(Guid.NewGuid(), null, null, null, null, null, null, null, 1, 25, scansHandler, CancellationToken.None)));

        // Full HTTP integration test verifying DI (AddInventoryFeature), routing, Cyrillic query binding, and error payloads.
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Services.AddDbContext<AppDbContext>(options => options.UseSqlite(fixture.Connection));
        builder.Services.AddInventoryFeature();
        builder.Services
            .AddAuthentication(TestAuthHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>(TestAuthHandler.SchemeName, _ => { });
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapInventoryEndpoints();
        await app.StartAsync();

        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };

            var mvo1 = Uri.EscapeDataString("Іванчук М.І.");
            var mvo2 = Uri.EscapeDataString("Петренко О.В.");
            var scannerParam = Uri.EscapeDataString("Аудитор");

            // 1. GET /api/inventory-sessions/{id}/items
            var itemsResp = await client.GetFromJsonAsync<InventoryReconciliationListResponse>(
                $"/api/inventory-sessions/{session.Id}/items?mvo={mvo1}&mvo={mvo2}&subaccount=1014&subaccount=1016&sortBy=quantity&sortDir=desc");
            Assert.NotNull(itemsResp);
            Assert.Equal([entry2.Id, entry1.Id], itemsResp.Items.Select(i => i.LedgerEntryId).ToArray());
            Assert.Equal("Unlabeled", itemsResp.Items[0].Status);
            Assert.Equal("Found", itemsResp.Items[1].Status);

            // 2. GET /api/inventory-sessions/{id}/items/{ledgerEntryId}/tags
            var tagsResp = await client.GetFromJsonAsync<InventoryItemTagsResponse>(
                $"/api/inventory-sessions/{session.Id}/items/{entry1.Id}/tags");
            Assert.NotNull(tagsResp);
            var tagAsset = Assert.Single(Assert.Single(tagsResp.Codes).Assets);
            Assert.Equal(asset1.Id, tagAsset.AssetId);
            Assert.True(tagAsset.IsScanned);

            // 3. GET /api/inventory-sessions/{id}/scans
            var scansResp = await client.GetFromJsonAsync<InventoryScanFeedResponse>(
                $"/api/inventory-sessions/{session.Id}/scans?scanner={scannerParam}&mvo={mvo1}&outcome=matched&sortBy=scannedAt&sortDir=asc");
            Assert.NotNull(scansResp);
            var feedItem = Assert.Single(scansResp.Items);
            Assert.Equal(entry1.Id, feedItem.LedgerEntryId);
            Assert.Equal("1014", feedItem.Subaccount);

            // 4. Backwards-compatible GET /api/inventory-sessions & GET /api/inventory-sessions/{id}
            var summaries = await client.GetFromJsonAsync<List<InventorySessionSummaryDto>>("/api/inventory-sessions");
            Assert.NotNull(summaries);
            Assert.Equal(2, Assert.Single(summaries).ExpectedLedgerRows);

            var detail = await client.GetFromJsonAsync<InventorySessionDetailDto>($"/api/inventory-sessions/{session.Id}");
            Assert.NotNull(detail);
            Assert.Equal("1014", Assert.Single(detail.Scans).Subaccount);

            // 5. 400 and 404 return JSON { error: "..." }
            var badResp = await client.GetAsync($"/api/inventory-sessions/{session.Id}/items?status=bogus");
            Assert.Equal(HttpStatusCode.BadRequest, badResp.StatusCode);
            using (var doc = JsonDocument.Parse(await badResp.Content.ReadAsStringAsync()))
            {
                Assert.False(string.IsNullOrWhiteSpace(doc.RootElement.GetProperty("error").GetString()));
            }

            var notFoundResp = await client.GetAsync($"/api/inventory-sessions/{Guid.NewGuid()}/items");
            Assert.Equal(HttpStatusCode.NotFound, notFoundResp.StatusCode);
            using (var doc = JsonDocument.Parse(await notFoundResp.Content.ReadAsStringAsync()))
            {
                Assert.Equal("Сесію інвентаризації не знайдено.", doc.RootElement.GetProperty("error").GetString());
            }

            var outOfScopeTagsResp = await client.GetAsync($"/api/inventory-sessions/{session.Id}/items/{entryOut.Id}/tags");
            Assert.Equal(HttpStatusCode.NotFound, outOfScopeTagsResp.StatusCode);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    [Fact]
    public void NewInventoryQueries_TranslateCleanlyAndParameterize_ForPostgreSqlAndSqlite()
    {
        var npgsqlOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql("Host=localhost;Database=inventory_pack_test;Username=postgres;Password=postgres")
            .Options;

        using var pgDb = new AppDbContext(npgsqlOptions);

        var sessionId = Guid.NewGuid();
        var entryId = Guid.NewGuid();
        Guid[] codeGroupIds = [Guid.NewGuid(), Guid.NewGuid()];
        Guid[] assetIds = [Guid.NewGuid(), Guid.NewGuid()];
        InventoryScope[] scopes =
        [
            InventoryScope.Global,
            InventoryScope.Create(null, ["1014", "1016"]),
            InventoryScope.Create(["O'Brien", "Іванчук М.І."], null),
            InventoryScope.Create(["O'Brien", "Іванчук М.І."], ["1014", "1016"])
        ];

        // 1. PostgreSQL query translation & parameterization checks.
        Assert.Contains("InventorySessions", GetInventorySessionItemsHandler.BuildSessionHeaderQuery(pgDb, sessionId).ToQueryString(), StringComparison.Ordinal);
        Assert.Contains("InventoryScans", GetInventorySessionItemsHandler.BuildSessionScansQuery(pgDb, sessionId).ToQueryString(), StringComparison.Ordinal);
        Assert.Contains("InventoryScans", GetInventorySessionScansHandler.BuildSessionScansQuery(pgDb, sessionId).ToQueryString(), StringComparison.Ordinal);
        Assert.Contains("LedgerEntryCodes", GetInventoryItemTagsHandler.BuildEntryCodesQuery(pgDb, entryId).ToQueryString(), StringComparison.Ordinal);
        Assert.Contains("InventoryScans", GetInventoryItemTagsHandler.BuildAssetScansQuery(pgDb, sessionId, assetIds).ToQueryString(), StringComparison.Ordinal);

        foreach (var scope in scopes)
        {
            var entriesSql = GetInventorySessionItemsHandler.BuildInScopeEntriesQuery(pgDb, scope).ToQueryString();
            var codesSql = GetInventorySessionItemsHandler.BuildInScopeEntryCodesQuery(pgDb, scope).ToQueryString();
            var assetsSql = GetInventorySessionItemsHandler.BuildRegisteredInScopeAssetsProjectionQuery(pgDb, scope).ToQueryString();

            Assert.Contains("LedgerEntries", entriesSql, StringComparison.Ordinal);
            Assert.Contains("LedgerEntryCodes", codesSql, StringComparison.Ordinal);
            Assert.Contains("Assets", assetsSql, StringComparison.Ordinal);

            if (scope.HasMvos)
            {
                AssertDoesNotInlineLiteral(entriesSql, "O'Brien");
                AssertDoesNotInlineLiteral(codesSql, "O'Brien");
                AssertDoesNotInlineLiteral(assetsSql, "O'Brien");
            }
        }

        // GetInventoryItemTagsHandler MVO-matching queries (null, whitespace, and named with apostrophe).
        var pgNullMvoTagsSql = GetInventoryItemTagsHandler.BuildMatchingAssetsForEntryQuery(pgDb, codeGroupIds, null).ToQueryString();
        Assert.Contains("Assets", pgNullMvoTagsSql, StringComparison.Ordinal);
        Assert.Contains("IS NULL", pgNullMvoTagsSql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("btrim", pgNullMvoTagsSql, StringComparison.OrdinalIgnoreCase);

        var pgBlankMvoTagsSql = GetInventoryItemTagsHandler.BuildMatchingAssetsForEntryQuery(pgDb, codeGroupIds, "   ").ToQueryString();
        Assert.Contains("Assets", pgBlankMvoTagsSql, StringComparison.Ordinal);
        Assert.Contains("IS NULL", pgBlankMvoTagsSql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("btrim", pgBlankMvoTagsSql, StringComparison.OrdinalIgnoreCase);

        var pgNamedMvoTagsSql = GetInventoryItemTagsHandler.BuildMatchingAssetsForEntryQuery(pgDb, codeGroupIds, "O'Brien").ToQueryString();
        Assert.Contains("equals_ignore_case", pgNamedMvoTagsSql, StringComparison.OrdinalIgnoreCase);
        AssertDoesNotInlineLiteral(pgNamedMvoTagsSql, "O'Brien");

        // 2. SQLite query translation verification across the same query builders.
        using var sqliteConn = new SqliteConnection("Data Source=:memory:");
        sqliteConn.Open();
        var sqliteOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite(sqliteConn)
            .Options;
        using var sqliteDb = new AppDbContext(sqliteOptions);

        Assert.Contains("InventorySessions", GetInventorySessionItemsHandler.BuildSessionHeaderQuery(sqliteDb, sessionId).ToQueryString(), StringComparison.Ordinal);
        Assert.Contains("LedgerEntryCodes", GetInventorySessionItemsHandler.BuildInScopeEntryCodesQuery(sqliteDb, scopes[3]).ToQueryString(), StringComparison.Ordinal);
        Assert.Contains("equals_ignore_case", GetInventoryItemTagsHandler.BuildMatchingAssetsForEntryQuery(sqliteDb, codeGroupIds, "O'Brien").ToQueryString(), StringComparison.OrdinalIgnoreCase);
        Assert.Contains("InventoryScans", GetInventorySessionScansHandler.BuildSessionScansQuery(sqliteDb, sessionId).ToQueryString(), StringComparison.Ordinal);
    }

    private static void AssertDoesNotInlineLiteral(string queryString, string literal)
    {
        var lines = queryString.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n');
        var body = string.Join('\n', lines.SkipWhile(l => l.StartsWith("--", StringComparison.Ordinal) || string.IsNullOrWhiteSpace(l)));
        Assert.DoesNotContain(literal, body, StringComparison.Ordinal);
        Assert.DoesNotContain(literal.Replace("'", "''", StringComparison.Ordinal), body, StringComparison.Ordinal);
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

    private sealed class TestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public const string SchemeName = "Test";

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString())], SchemeName);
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
