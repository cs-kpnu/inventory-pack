using System.Data.Common;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Inventory;
using InventoryPack.Features.Inventory.Handlers;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace InventoryPack.Tests;

public sealed class GetInventorySessionsBatchingTests
{
    [Fact]
    public async Task BatchedCounts_MatchPerScopeQueriesAcrossAllScopeVariantsAndEdgeCases()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var cgSharedTwoSubs = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var cgMvoMismatch = new CodeGroup { Id = Guid.NewGuid(), Code = "10140002" };
        var cgNullMvo = new CodeGroup { Id = Guid.NewGuid(), Code = "10160003" };
        var cgWhitespaceMvo = new CodeGroup { Id = Guid.NewGuid(), Code = "11130004" };
        var cgEmptySub = new CodeGroup { Id = Guid.NewGuid(), Code = "10140005" };
        var cgWhitespaceSub = new CodeGroup { Id = Guid.NewGuid(), Code = "10140008" };
        var cgOrphaned = new CodeGroup { Id = Guid.NewGuid(), Code = "99990006" };
        var cgSecondMvo = new CodeGroup { Id = Guid.NewGuid(), Code = "10160007" };
        var cgSharedTwoMvosDiffSubs = new CodeGroup { Id = Guid.NewGuid(), Code = "10140009" };
        var cgAsymmetricNullLedger = new CodeGroup { Id = Guid.NewGuid(), Code = "10140010" };
        var cgAsymmetricNullAsset = new CodeGroup { Id = Guid.NewGuid(), Code = "10140011" };
        var cgCyrillicSub = new CodeGroup { Id = Guid.NewGuid(), Code = "10140012" };

        db.CodeGroups.AddRange(
            cgSharedTwoSubs,
            cgMvoMismatch,
            cgNullMvo,
            cgWhitespaceMvo,
            cgEmptySub,
            cgWhitespaceSub,
            cgOrphaned,
            cgSecondMvo,
            cgSharedTwoMvosDiffSubs,
            cgAsymmetricNullLedger,
            cgAsymmetricNullAsset,
            cgCyrillicSub);

        // Same CodeGroupId + same MVO (varying case/whitespace) linked to TWO subaccounts (1014 and 1016)
        // Plus a duplicate ledger entry on (cgSharedTwoSubs, Іванчук, 1014) to verify DISTINCT does not double-count
        var entryIvanchuk1014 = CreateEntry(1, "Іванчук М.І.", "1014", "Ноутбук");
        var entryIvanchuk1014Dup = CreateEntry(101, "Іванчук М.І.", "1014", "Ноутбук (дубль рядка)");
        var entryIvanchuk1016 = CreateEntry(2, " іванчук м.і. ", " 1016 ", "Ноутбук");
        // MVO mismatch: ledger is Петренко, asset will be registered for Іванчук
        var entryPetrenko1014 = CreateEntry(3, "Петренко О.В.", "1014", "Монітор");
        // Null & whitespace MVOs
        var entryNullMvo1016 = CreateEntry(4, null, "1016", "Стіл");
        var entryBlankMvo1113 = CreateEntry(5, "   ", "1113/1", "Стілець");
        // Empty & whitespace-only subaccount ledger entries (match MVO-only scope, not subaccount scopes)
        var entryEmptySub = CreateEntry(6, "Косінов С.В.", "", "Принтер");
        var entryWhitespaceSub = CreateEntry(8, "Косінов С.В.", "   ", "Сканер");
        // Second MVO on 1016
        var entryPetrenko1016 = CreateEntry(7, "Петренко О.В.", "1016", "Проєктор");
        // Same CodeGroupId shared by TWO DIFFERENT MVOs on DIFFERENT subaccounts (cross-MVO subaccount isolation)
        var entrySharedMvoA1014 = CreateEntry(9, "Іванчук М.І.", "1014", "Шафа металева");
        var entrySharedMvoB1016 = CreateEntry(10, "Петренко О.В.", "1016", "Шафа металева");
        // Asymmetric null vs non-null MVO on the same CodeGroupId
        var entryAsymNullLedger = CreateEntry(11, null, "1014", "ДБЖ");
        var entryAsymNamedLedger = CreateEntry(12, "Іванчук М.І.", "1014", "Маршрутизатор");
        // Non-ASCII Cyrillic subaccount casing ("1014/а" vs "1014/А")
        var entryCyrillicSub = CreateEntry(13, "Петренко О.В.", "1014/а", "Осцилограф");

        db.LedgerEntries.AddRange(
            entryIvanchuk1014,
            entryIvanchuk1014Dup,
            entryIvanchuk1016,
            entryPetrenko1014,
            entryNullMvo1016,
            entryBlankMvo1113,
            entryEmptySub,
            entryWhitespaceSub,
            entryPetrenko1016,
            entrySharedMvoA1014,
            entrySharedMvoB1016,
            entryAsymNullLedger,
            entryAsymNamedLedger,
            entryCyrillicSub);

        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entryIvanchuk1014.Id, CodeGroupId = cgSharedTwoSubs.Id },
            new LedgerEntryCode { LedgerEntryId = entryIvanchuk1014Dup.Id, CodeGroupId = cgSharedTwoSubs.Id },
            new LedgerEntryCode { LedgerEntryId = entryIvanchuk1016.Id, CodeGroupId = cgSharedTwoSubs.Id },
            new LedgerEntryCode { LedgerEntryId = entryPetrenko1014.Id, CodeGroupId = cgMvoMismatch.Id },
            new LedgerEntryCode { LedgerEntryId = entryNullMvo1016.Id, CodeGroupId = cgNullMvo.Id },
            new LedgerEntryCode { LedgerEntryId = entryBlankMvo1113.Id, CodeGroupId = cgWhitespaceMvo.Id },
            new LedgerEntryCode { LedgerEntryId = entryEmptySub.Id, CodeGroupId = cgEmptySub.Id },
            new LedgerEntryCode { LedgerEntryId = entryWhitespaceSub.Id, CodeGroupId = cgWhitespaceSub.Id },
            new LedgerEntryCode { LedgerEntryId = entryPetrenko1016.Id, CodeGroupId = cgSecondMvo.Id },
            new LedgerEntryCode { LedgerEntryId = entrySharedMvoA1014.Id, CodeGroupId = cgSharedTwoMvosDiffSubs.Id },
            new LedgerEntryCode { LedgerEntryId = entrySharedMvoB1016.Id, CodeGroupId = cgSharedTwoMvosDiffSubs.Id },
            new LedgerEntryCode { LedgerEntryId = entryAsymNullLedger.Id, CodeGroupId = cgAsymmetricNullLedger.Id },
            new LedgerEntryCode { LedgerEntryId = entryAsymNamedLedger.Id, CodeGroupId = cgAsymmetricNullAsset.Id },
            new LedgerEntryCode { LedgerEntryId = entryCyrillicSub.Id, CodeGroupId = cgCyrillicSub.Id });

        db.Assets.AddRange(
            // 2 assets for cgSharedTwoSubs with different casing/whitespace -> must merge and never double-count across 1014+1016
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgSharedTwoSubs.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow },
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgSharedTwoSubs.Id, RegisteredForMvo = "  ІВАНЧУК м.і. ", AllocatedAt = DateTime.UtcNow },
            // Asset whose CodeGroupId exists in ledger under Петренко, NOT Іванчук:
            // counts in Global scope, must NOT count in Іванчук, Петренко, or subaccount-only 1014!
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgMvoMismatch.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow },
            // Null & whitespace assets matching null/whitespace ledger entries in subaccount-only scopes
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgNullMvo.Id, RegisteredForMvo = "   ", AllocatedAt = DateTime.UtcNow },
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgWhitespaceMvo.Id, RegisteredForMvo = null, AllocatedAt = DateTime.UtcNow },
            // Assets for empty & whitespace-only subaccount ledger entries (count in Косінов MVO-only & Global, not in any subaccount scope)
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgEmptySub.Id, RegisteredForMvo = "Косінов С.В.", AllocatedAt = DateTime.UtcNow },
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgWhitespaceSub.Id, RegisteredForMvo = "Косінов С.В.", AllocatedAt = DateTime.UtcNow },
            // Orphaned asset (CodeGroupId has NO LedgerEntryCodes): must NOT count anywhere, not even Global
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgOrphaned.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow },
            // Standard asset for Петренко on 1016
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgSecondMvo.Id, RegisteredForMvo = "Петренко О.В.", AllocatedAt = DateTime.UtcNow },
            // Shared CodeGroupId with two different MVOs on different subaccounts:
            // Іванчук's asset belongs ONLY to 1014 (not 1016), Петренко's asset belongs ONLY to 1016 (not 1014)
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgSharedTwoMvosDiffSubs.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow },
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgSharedTwoMvosDiffSubs.Id, RegisteredForMvo = "Петренко О.В.", AllocatedAt = DateTime.UtcNow },
            // Asymmetric null/non-null MVO mismatches: count ONLY in Global
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgAsymmetricNullLedger.Id, RegisteredForMvo = "Іванчук М.І.", AllocatedAt = DateTime.UtcNow },
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgAsymmetricNullAsset.Id, RegisteredForMvo = null, AllocatedAt = DateTime.UtcNow },
            // Non-ASCII Cyrillic subaccount asset
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cgCyrillicSub.Id, RegisteredForMvo = "Петренко О.В.", AllocatedAt = DateTime.UtcNow });

        await db.SaveChangesAsync();

        InventoryScope[] scopes =
        [
            InventoryScope.Global,
            InventoryScope.Create(["Іванчук М.І."], null),
            InventoryScope.Create(["іванчук м.і.", "Іванчук М.І."], null), // duplicate MVO case-insensitively
            InventoryScope.Create(["Петренко О.В."], null),
            InventoryScope.Create(["Косінов С.В."], null),
            InventoryScope.Create(["Неіснуючий МВО"], null),
            InventoryScope.Create(["Іванчук М.І.", "Петренко О.В.", "Косінов С.В."], null),
            InventoryScope.Create(null, ["1014"]),
            InventoryScope.Create(null, ["1016"]),
            InventoryScope.Create(null, ["1113/1"]),
            InventoryScope.Create(null, ["1014/А"]), // uppercase Cyrillic matches "1014/а"
            InventoryScope.Create(null, ["1014", "1014", "1016"]), // duplicate subaccount
            InventoryScope.Create(null, ["1014", "1016", "1113/1", "1014/А"]),
            InventoryScope.Create(null, ["9999"]),
            InventoryScope.Create(["Іванчук М.І."], ["1014"]),
            InventoryScope.Create(["Іванчук М.І."], ["1016"]), // must NOT pick up cgSharedTwoMvosDiffSubs (Петренко's 1016)
            InventoryScope.Create(["Петренко О.В."], ["1014"]), // must NOT pick up cgSharedTwoMvosDiffSubs (Іванчук's 1014)
            InventoryScope.Create(["Петренко О.В."], ["1016"]),
            InventoryScope.Create(["Петренко О.В."], ["1014/А"]),
            InventoryScope.Create(["Іванчук М.І."], ["1014", "1016"]),
            InventoryScope.Create(["Косінов С.В."], ["1014"]),
            InventoryScope.Create(["Іванчук М.І.", "Петренко О.В."], ["1014", "1016"]),
            InventoryScope.Create(["Іванчук М.І.", "Петренко О.В."], ["1016"])
        ];

        var distinctScopes = new Dictionary<string, InventoryScope>(StringComparer.Ordinal);
        foreach (var scope in scopes)
        {
            distinctScopes.TryAdd(scope.GetCacheKey(), scope);
        }

        var batched = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsBatchedAsync(
            db,
            distinctScopes,
            CancellationToken.None);

        foreach (var (key, scope) in distinctScopes)
        {
            var expected = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
                db,
                scope,
                CancellationToken.None);
            Assert.True(batched.TryGetValue(key, out var actual), $"Missing batched count for scope key '{key}'.");
            Assert.Equal(expected, actual);
        }

        // Spot-check key invariants explicitly
        Assert.Equal(13, batched[InventoryScope.Global.GetCacheKey()]); // 14 total assets - 1 orphaned
        Assert.Equal(3, batched[InventoryScope.Create(["Іванчук М.І."], null).GetCacheKey()]); // 2 cgSharedTwoSubs + 1 cgSharedTwoMvosDiffSubs
        Assert.Equal(3, batched[InventoryScope.Create(["Іванчук М.І."], ["1014"]).GetCacheKey()]);
        Assert.Equal(2, batched[InventoryScope.Create(["Іванчук М.І."], ["1016"]).GetCacheKey()]); // excludes cgSharedTwoMvosDiffSubs (1014 only for Іванчук)
        Assert.Equal(0, batched[InventoryScope.Create(["Петренко О.В."], ["1014"]).GetCacheKey()]); // excludes cgSharedTwoMvosDiffSubs (1016 only for Петренко)
        Assert.Equal(3, batched[InventoryScope.Create(["Іванчук М.І."], ["1014", "1016"]).GetCacheKey()]); // no double counting
        Assert.Equal(2, batched[InventoryScope.Create(["Косінов С.В."], null).GetCacheKey()]); // empty + whitespace subaccount
        Assert.Equal(0, batched[InventoryScope.Create(["Косінов С.В."], ["1014"]).GetCacheKey()]);
        Assert.Equal(1, batched[InventoryScope.Create(null, ["1014/А"]).GetCacheKey()]);
        Assert.Equal(6, batched[InventoryScope.Create(null, ["1014", "1016"]).GetCacheKey()]); // 2 cgSharedTwoSubs + 1 null-MVO + 1 cgSecondMvo + 2 cgSharedTwoMvosDiffSubs
        Assert.Equal(8, batched[InventoryScope.Create(null, ["1014", "1016", "1113/1", "1014/А"]).GetCacheKey()]);
    }

    [Fact]
    public async Task GetInventorySessionsHandler_ExecutesConstantSqlQueriesRegardlessOfDistinctScopeCount()
    {
        var commandCounter = new SqlCommandCounterInterceptor();
        await using var fixture = await SqliteTestFixture.CreateAsync(commandCounter);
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
        db.Users.Add(user);

        const int mvoCount = 25;
        string[] subaccounts = ["1014", "1016", "1113"];
        List<Asset> seededAssets = [];
        List<(InventorySession Session, InventoryScope Scope)> seededSessions = [];

        for (var i = 0; i < mvoCount; i++)
        {
            var mvo = $"МВО-{i:D2}";
            var subaccount = subaccounts[i % subaccounts.Length];
            var cg = new CodeGroup { Id = Guid.NewGuid(), Code = $"{subaccount}{i:D4}" };
            var entry = CreateEntry(i + 1, mvo, subaccount, $"Обладнання {i}");
            var asset = new Asset
            {
                Id = Guid.NewGuid(),
                CodeGroupId = cg.Id,
                RegisteredForMvo = mvo,
                AllocatedAt = DateTime.UtcNow
            };

            db.CodeGroups.Add(cg);
            db.LedgerEntries.Add(entry);
            db.LedgerEntryCodes.Add(new LedgerEntryCode { LedgerEntryId = entry.Id, CodeGroupId = cg.Id });
            db.Assets.Add(asset);
            seededAssets.Add(asset);

            // Create a unique MVO-only session for each MVO (25 distinct scopes)
            var mvoScope = InventoryScope.Create([mvo], null);
            var session = new InventorySession
            {
                Id = Guid.NewGuid(),
                Title = $"Сесія {mvo}",
                ScopeMvo = mvo,
                ScopeMvosJson = mvoScope.SerializeMvos(),
                Status = InventorySessionStatus.Open,
                CreatedByUserId = user.Id,
                StartedAt = DateTime.UtcNow.AddMinutes(-i)
            };
            db.InventorySessions.Add(session);
            seededSessions.Add((session, mvoScope));
        }

        // Add global, subaccount-only, multi-MVO, and combined multi-scope sessions (+4 more distinct scopes = 29 total)
        var extraScopes = new (string Title, InventoryScope Scope)[]
        {
            ("Загальна", InventoryScope.Global),
            ("Субрахунок 1014", InventoryScope.Create(null, ["1014"])),
            ("Два субрахунки", InventoryScope.Create(null, ["1014", "1016"])),
            ("Кілька МВО та субрахунків", InventoryScope.Create(["МВО-00", "МВО-01", "МВО-02"], ["1014", "1016"]))
        };

        foreach (var (title, scope) in extraScopes)
        {
            var session = new InventorySession
            {
                Id = Guid.NewGuid(),
                Title = title,
                ScopeMvo = scope.SingleMvo,
                ScopeMvosJson = scope.SerializeMvos(),
                ScopeSubaccount = scope.SingleSubaccount,
                ScopeSubaccountsJson = scope.SerializeSubaccounts(),
                Status = InventorySessionStatus.Open,
                CreatedByUserId = user.Id,
                StartedAt = DateTime.UtcNow
            };
            db.InventorySessions.Add(session);
            seededSessions.Add((session, scope));
        }

        // Add one scan to verify scan-path query count too (total <= 4 queries)
        db.InventoryScans.Add(new InventoryScan
        {
            Id = Guid.NewGuid(),
            SessionId = seededSessions[0].Session.Id,
            AssetId = seededAssets[0].Id,
            ScannedByUserId = user.Id,
            ScannedAt = DateTime.UtcNow
        });

        await db.SaveChangesAsync();

        // Act: run GetInventorySessionsHandler with 29 distinct scopes and count exact SQL round-trips
        commandCounter.Reset();
        var summaries = await new GetInventorySessionsHandler(db).HandleAsync();
        var executedSqlCount = commandCounter.ExecutedCommandCount;

        // 1 (sessions + scans) + 1 (ledger links for scanned code groups) + 2 (grouped assets + distinct ledger links) + 1 (grouped expected ledger rows) = 5
        Assert.Equal(5, executedSqlCount);
        Assert.Equal(seededSessions.Count, summaries.Count);

        var summaryById = summaries.ToDictionary(s => s.Id);
        foreach (var (session, scope) in seededSessions)
        {
            var expected = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
                db,
                scope,
                CancellationToken.None);
            Assert.Equal(expected, summaryById[session.Id].RegisteredInScopeAssets);

            var expectedRows = await InventoryScopeEvaluator.CountExpectedLedgerRowsAsync(
                db,
                scope,
                CancellationToken.None);
            Assert.Equal(expectedRows, summaryById[session.Id].ExpectedLedgerRows);
        }
    }

    [Fact]
    public async Task GetInventorySessionsHandler_HandlesEmptySessionsNoAssetsNoLedgerLinksAndSingleDistinctScope()
    {
        var commandCounter = new SqlCommandCounterInterceptor();
        await using var fixture = await SqliteTestFixture.CreateAsync(commandCounter);
        var db = fixture.Db;

        // 1. 0 sessions -> 1 SQL query, empty list
        commandCounter.Reset();
        var emptyResult = await new GetInventorySessionsHandler(db).HandleAsync();
        Assert.Empty(emptyResult);
        Assert.Equal(1, commandCounter.ExecutedCommandCount);

        var user = new AppUser
        {
            Id = Guid.NewGuid(),
            Email = "auditor@kpnu.edu.ua",
            DisplayName = "Аудитор",
            Role = UserRole.Admin,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        };
        db.Users.Add(user);

        // 2. Single distinct scope across 3 sessions (case/order-equivalent multi-MVO scopes collapse to 1 cache key)
        var cg1 = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001" };
        var cg2 = new CodeGroup { Id = Guid.NewGuid(), Code = "10160002" };
        var entry1 = CreateEntry(1, "МВО-1", "1014", "Пристрій 1");
        var entry2 = CreateEntry(2, "МВО-2", "1016", "Пристрій 2");
        db.CodeGroups.AddRange(cg1, cg2);
        db.LedgerEntries.AddRange(entry1, entry2);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entry1.Id, CodeGroupId = cg1.Id },
            new LedgerEntryCode { LedgerEntryId = entry2.Id, CodeGroupId = cg2.Id });
        db.Assets.AddRange(
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cg1.Id, RegisteredForMvo = "МВО-1", AllocatedAt = DateTime.UtcNow },
            new Asset { Id = Guid.NewGuid(), CodeGroupId = cg2.Id, RegisteredForMvo = "МВО-2", AllocatedAt = DateTime.UtcNow });

        db.InventorySessions.AddRange(
            new InventorySession
            {
                Id = Guid.NewGuid(),
                Title = "Еквівалентна 1",
                ScopeMvosJson = "[\"МВО-1\",\"МВО-2\"]",
                Status = InventorySessionStatus.Open,
                CreatedByUserId = user.Id,
                StartedAt = DateTime.UtcNow
            },
            new InventorySession
            {
                Id = Guid.NewGuid(),
                Title = "Еквівалентна 2",
                ScopeMvosJson = "[\"мво-2\",\"мво-1\"]",
                Status = InventorySessionStatus.Open,
                CreatedByUserId = user.Id,
                StartedAt = DateTime.UtcNow.AddMinutes(-1)
            },
            new InventorySession
            {
                Id = Guid.NewGuid(),
                Title = "Еквівалентна 3",
                ScopeMvosJson = "[\" МВО-1 \",\"МВО-2\"]",
                Status = InventorySessionStatus.Completed,
                CreatedByUserId = user.Id,
                StartedAt = DateTime.UtcNow.AddMinutes(-2),
                CompletedAt = DateTime.UtcNow.AddMinutes(-1)
            });

        await db.SaveChangesAsync();

        commandCounter.Reset();
        var singleScopeSummaries = await new GetInventorySessionsHandler(db).HandleAsync();
        // 1 (sessions) + 1 (single-scope CountRegisteredInScopeAssetsAsync) + 1 (single-scope CountExpectedLedgerRowsAsync) = 3
        Assert.Equal(3, commandCounter.ExecutedCommandCount);
        Assert.Equal(3, singleScopeSummaries.Count);
        Assert.All(singleScopeSummaries, s =>
        {
            Assert.Equal(2, s.RegisteredInScopeAssets);
            Assert.Equal(2, s.ExpectedLedgerRows);
        });

        // 3. Add a global session (now 2 distinct scopes) and remove all LedgerEntryCodes while keeping Assets ->
        // hits rawLedgerLinks.Count == 0 early return in batched path and returns 0 for all scopes including Global
        db.InventorySessions.Add(new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Загальна",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow.AddMinutes(1)
        });
        db.LedgerEntryCodes.RemoveRange(db.LedgerEntryCodes);
        await db.SaveChangesAsync();

        commandCounter.Reset();
        var noLinksSummaries = await new GetInventorySessionsHandler(db).HandleAsync();
        // 1 (sessions) + 1 (non-empty grouped assets) + 1 (empty distinct ledger links) + 1 (grouped expected rows) = 4
        Assert.Equal(4, commandCounter.ExecutedCommandCount);
        Assert.Equal(4, noLinksSummaries.Count);
        Assert.All(noLinksSummaries, s => Assert.Equal(0, s.RegisteredInScopeAssets));

        // 4. Remove all Assets with 2 distinct scopes -> skips LedgerEntryCodes query completely (3 SQL queries)
        db.Assets.RemoveRange(db.Assets);
        await db.SaveChangesAsync();

        commandCounter.Reset();
        var noAssetsSummaries = await new GetInventorySessionsHandler(db).HandleAsync();
        Assert.Equal(3, commandCounter.ExecutedCommandCount);
        Assert.Equal(4, noAssetsSummaries.Count);
        Assert.All(noAssetsSummaries, s => Assert.Equal(0, s.RegisteredInScopeAssets));
    }

    [Fact]
    public void BatchedPreAggregationQueries_TranslateCleanlyForPostgreSql()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql("Host=localhost;Database=inventory_pack_test;Username=postgres;Password=postgres")
            .Options;

        using var db = new AppDbContext(options);

        var assetsSql = InventoryScopeEvaluator.BuildGroupedAssetCountsQuery(db).ToQueryString();
        Assert.Contains("GROUP BY", assetsSql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("COUNT(*)", assetsSql, StringComparison.OrdinalIgnoreCase);

        var linksSql = InventoryScopeEvaluator.BuildDistinctLedgerScopeLinksQuery(db).ToQueryString();
        Assert.Contains("DISTINCT", linksSql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("LedgerEntryCodes", linksSql, StringComparison.Ordinal);
        Assert.Contains("LedgerEntries", linksSql, StringComparison.Ordinal);

        var expectedRowsSql = InventoryScopeEvaluator.BuildGroupedExpectedLedgerRowCountsQuery(db).ToQueryString();
        Assert.Contains("GROUP BY", expectedRowsSql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("COUNT(*)", expectedRowsSql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("LedgerEntries", expectedRowsSql, StringComparison.Ordinal);
    }

    private static LedgerEntry CreateEntry(int rowNumber, string? mvo, string subaccount, string name)
    {
        return new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = rowNumber,
            SourceTitle = name,
            Name = name,
            Unit = "шт",
            Subaccount = subaccount,
            Mvo = mvo,
            Quantity = 1m
        };
    }

    private sealed class SqlCommandCounterInterceptor : DbCommandInterceptor
    {
        public int ExecutedCommandCount { get; private set; }

        public void Reset() => ExecutedCommandCount = 0;

        public override InterceptionResult<DbDataReader> ReaderExecuting(
            DbCommand command,
            CommandEventData eventData,
            InterceptionResult<DbDataReader> result)
        {
            ExecutedCommandCount++;
            return base.ReaderExecuting(command, eventData, result);
        }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command,
            CommandEventData eventData,
            InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            ExecutedCommandCount++;
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }

        public override InterceptionResult<object> ScalarExecuting(
            DbCommand command,
            CommandEventData eventData,
            InterceptionResult<object> result)
        {
            ExecutedCommandCount++;
            return base.ScalarExecuting(command, eventData, result);
        }

        public override ValueTask<InterceptionResult<object>> ScalarExecutingAsync(
            DbCommand command,
            CommandEventData eventData,
            InterceptionResult<object> result,
            CancellationToken cancellationToken = default)
        {
            ExecutedCommandCount++;
            return base.ScalarExecutingAsync(command, eventData, result, cancellationToken);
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

        public static async Task<SqliteTestFixture> CreateAsync(DbCommandInterceptor? interceptor = null)
        {
            var connection = new SqliteConnection("Data Source=:memory:");
            await connection.OpenAsync();

            var builder = new DbContextOptionsBuilder<AppDbContext>()
                .UseSqlite(connection);

            if (interceptor is not null)
            {
                builder.AddInterceptors(interceptor);
            }

            var db = new AppDbContext(builder.Options);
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
