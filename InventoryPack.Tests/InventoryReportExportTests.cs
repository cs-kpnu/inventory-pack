using System.IO.Compression;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Inventory;
using InventoryPack.Features.Reports;
using InventoryPack.Features.Reports.Handlers;
using InventoryPack.Features.Reports.Writers;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using MiniExcelLibs;

namespace InventoryPack.Tests;

public sealed partial class InventoryReportExportTests
{
    private static readonly Guid SampleSessionId = Guid.Parse("a1b2c3d4-1111-2222-3333-444455556666");

    [Fact]
    public void BuildExportFileName_SingleUkrainianMvo_UsesKyivDateAndTransliteratedSlug()
    {
        // 22:30 UTC on Dec 15 is 00:30 EET (UTC+2) on Dec 16 in Kyiv
        var session = CreateSessionInfo(
            title: "Інвентаризація — Абросімова І.П.",
            scopeMvos: ["Абросімова І.П."],
            scopeSubaccounts: [],
            generatedAtUtc: new DateTime(2026, 12, 15, 22, 30, 0, DateTimeKind.Utc));

        var xlsxName = ReportFormatting.BuildExportFileName(session, "xlsx");
        var pdfName = ReportFormatting.BuildExportFileName(session, "pdf");
        var csvName = ReportFormatting.BuildExportFileName(session, "csv");

        Assert.Equal("inventory-2026-12-16-abrosimova-i-p.xlsx", xlsxName);
        Assert.Equal("inventory-2026-12-16-abrosimova-i-p.pdf", pdfName);
        Assert.Equal("inventory-2026-12-16-abrosimova-i-p.csv", csvName);
        AssertSafeAsciiFileName(xlsxName);
    }

    [Fact]
    public void BuildExportFileName_SingleMvoAndSubaccountWithSlash_SanitizesSlashAndCombinesScope()
    {
        var session = CreateSessionInfo(
            title: "Інвентаризація — Іванчук М.І.",
            scopeMvos: ["Іванчук М.І."],
            scopeSubaccounts: ["1113/1"],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var fileName = ReportFormatting.BuildExportFileName(session, "xlsx");

        Assert.Equal("inventory-2026-12-16-ivanchuk-m-i-1113-1.xlsx", fileName);
        AssertSafeAsciiFileName(fileName);
    }

    [Fact]
    public void BuildExportFileName_MultiMvoAndMultiSubaccount_CompactsWithCounts()
    {
        var twoSubs = CreateSessionInfo(
            title: "Комплексна перевірка",
            scopeMvos: ["Косінов С.В.", "Шафранський А.М."],
            scopeSubaccounts: ["1014", "1016"],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var threeSubs = CreateSessionInfo(
            title: "Комплексна перевірка",
            scopeMvos: ["Косінов С.В.", "Шафранський А.М.", "Петренко О.В."],
            scopeSubaccounts: ["1014", "1016", "1113"],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var nameTwoSubs = ReportFormatting.BuildExportFileName(twoSubs, "pdf");
        var nameThreeSubs = ReportFormatting.BuildExportFileName(threeSubs, "xlsx");

        Assert.Equal("inventory-2026-12-16-kosinov-s-v-plus-1-1014-1016.pdf", nameTwoSubs);
        Assert.Equal("inventory-2026-12-16-kosinov-s-v-plus-2-1014-plus-2.xlsx", nameThreeSubs);
        AssertSafeAsciiFileName(nameTwoSubs);
        AssertSafeAsciiFileName(nameThreeSubs);
    }

    [Fact]
    public void BuildExportFileName_SubaccountOnlySession_UsesSubaccounts()
    {
        var session = CreateSessionInfo(
            title: "Рахунок 1014",
            scopeMvos: [],
            scopeSubaccounts: ["1014"],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var fileName = ReportFormatting.BuildExportFileName(session, "csv");

        Assert.Equal("inventory-2026-12-16-1014.csv", fileName);
        AssertSafeAsciiFileName(fileName);
    }

    [Fact]
    public void BuildExportFileName_GlobalSession_UsesTitleAndHandlesApostrophesDiacriticsAndSoftSign()
    {
        var session = CreateSessionInfo(
            title: "Дем’яненко Васильєв — Щирий Café #304!",
            scopeMvos: [],
            scopeSubaccounts: [],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var fileName = ReportFormatting.BuildExportFileName(session, "xlsx");

        Assert.Equal("inventory-2026-12-16-demyanenko-vasylyev-shchyryy-cafe-304.xlsx", fileName);
        AssertSafeAsciiFileName(fileName);
    }

    [Fact]
    public void BuildExportFileName_SymbolOnlyTitleAndNoScope_FallsBackToShortSessionId()
    {
        var session = CreateSessionInfo(
            title: "!!! / *** — ???",
            scopeMvos: [],
            scopeSubaccounts: [],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var fileName = ReportFormatting.BuildExportFileName(session, "xlsx");

        Assert.Equal("inventory-2026-12-16-a1b2c3d4.xlsx", fileName);
        AssertSafeAsciiFileName(fileName);
    }

    [Fact]
    public void BuildExportFileName_VeryLongMvoAndSubaccount_TruncatesCleanlyWithoutTrailingHyphen()
    {
        var longMvo = "Надзвичайно-Довге-Прізвище-Матеріально-Відповідальної-Особи-Університету-Імені-Огієнка";
        var session = CreateSessionInfo(
            title: "Довга назва",
            scopeMvos: [longMvo],
            scopeSubaccounts: ["1014"],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var fileName = ReportFormatting.BuildExportFileName(session, "xlsx");

        AssertSafeAsciiFileName(fileName);
        Assert.EndsWith("-1014.xlsx", fileName, StringComparison.Ordinal);
        // "inventory-YYYY-MM-DD-" (21) + max slug (60) + ".xlsx" (5) <= 86
        Assert.True(fileName.Length <= 86, $"Filename unexpectedly long ({fileName.Length}): {fileName}");
    }

    [Fact]
    public void BuildExportFileName_SymbolOnlyLeadingScopeEntries_ScansForValidSlugAndFallsBackCleanly()
    {
        var leadingBadMvo = CreateSessionInfo(
            title: "Сесія",
            scopeMvos: ["!!!", "Іванчук М.І."],
            scopeSubaccounts: ["!!!", "1014"],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var singleBadMvoFallsBackToTitle = CreateSessionInfo(
            title: "Аудиторія 304",
            scopeMvos: ["!!!"],
            scopeSubaccounts: [],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var headerInjectionTitle = CreateSessionInfo(
            title: "Звіт\"; filename=\"evil.exe\"\r\n\\..\\test",
            scopeMvos: [],
            scopeSubaccounts: [],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var whitespaceOnlyTitle = CreateSessionInfo(
            title: "   \t\r\n  ",
            scopeMvos: [],
            scopeSubaccounts: [],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var badLeadingName = ReportFormatting.BuildExportFileName(leadingBadMvo, "xlsx");
        var fallbackTitleName = ReportFormatting.BuildExportFileName(singleBadMvoFallsBackToTitle, "pdf");
        var injectionName = ReportFormatting.BuildExportFileName(headerInjectionTitle, "csv");
        var whitespaceName = ReportFormatting.BuildExportFileName(whitespaceOnlyTitle, "xlsx");

        Assert.Equal("inventory-2026-12-16-ivanchuk-m-i-plus-1-1014-plus-1.xlsx", badLeadingName);
        Assert.Equal("inventory-2026-12-16-audytoriya-304.pdf", fallbackTitleName);
        Assert.Equal("inventory-2026-12-16-zvit-filename-evil-exe-test.csv", injectionName);
        Assert.Equal("inventory-2026-12-16-a1b2c3d4.xlsx", whitespaceName);

        AssertSafeAsciiFileName(badLeadingName);
        AssertSafeAsciiFileName(fallbackTitleName);
        AssertSafeAsciiFileName(injectionName);
        AssertSafeAsciiFileName(whitespaceName);
    }

    [Fact]
    public void BuildExportFileName_NfdDecomposedUnicodeAndCombiningMarks_DoNotSplitWords()
    {
        // NFD: e + combining acute, Cyrillic і + combining diaeresis (ї), Cyrillic и + combining breve (й), combining stress mark
        var session = CreateSessionInfo(
            title: "Cafe\u0301s Киі\u0308в Кии\u0306в Сті\u0301л",
            scopeMvos: [],
            scopeSubaccounts: [],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var fileName = ReportFormatting.BuildExportFileName(session, "xlsx");

        Assert.Equal("inventory-2026-12-16-cafes-kyyiv-kyyv-stil.xlsx", fileName);
        AssertSafeAsciiFileName(fileName);
    }

    [Fact]
    public void XlsxWriter_IncludesSummarySheetFirst_AndKeepsComparisonSheetFilterableFromRowOne()
    {
        var session = CreateSessionInfo(
            title: "=SUM(A1:A2) Інвентаризація ауд. 304",
            scopeMvos: ["Іванчук М.І.", "Косінов С.В."],
            scopeSubaccounts: ["1014", "1016"],
            status: InventorySessionStatus.Completed,
            createdByName: "+Аудитор Іван",
            startedAtUtc: new DateTime(2026, 12, 16, 8, 0, 0, DateTimeKind.Utc),
            completedAtUtc: new DateTime(2026, 12, 16, 11, 30, 0, DateTimeKind.Utc),
            generatedAtUtc: new DateTime(2026, 12, 16, 12, 0, 0, DateTimeKind.Utc));

        var options = new InventoryReportOptions(
            ExcludeUnlabeled: true,
            OnlyDiscrepancies: true,
            IncludeMissingTags: true,
            IncludeOutOfScope: false,
            SortBy: InventoryReportSortBy.Code);

        var summary = new InventoryReportSummary(
            TotalInScopeItems: 10,
            LabeledItems: 7,
            UnlabeledItems: 3,
            MatchedItems: 5,
            DiscrepancyItems: 2,
            TotalRegisteredTags: 12,
            TotalMatchedScans: 10,
            MissingTagsCount: 2,
            OutOfScopeScansCount: 1);

        var missingTag = new MissingRegisteredTagItem(
            Guid.NewGuid(),
            "UA1:00000000000000000000000000000001",
            "10140001",
            "Ноутбук",
            "1014",
            "Іванчук М.І.",
            new DateTime(2026, 12, 10, 9, 0, 0, DateTimeKind.Utc),
            null);

        var rows = new List<InventoryReportRow>
        {
            new(
                Mvo: "Іванчук М.І.",
                Subaccount: "1014",
                Code: "10140001",
                Name: "Ноутбук",
                Unit: "шт",
                ExpectedQuantity: 2m,
                IsCountableUnit: true,
                RegisteredCount: 2,
                ScannedCount: 1,
                Difference: -1m,
                Status: ReconciliationStatus.Discrepancy,
                MissingAssets: [missingTag])
        };

        var report = new InventoryReconciliationReport(
            session,
            options,
            summary,
            rows,
            [missingTag],
            []);

        var xlsxBytes = new XlsxInventoryReportWriter().Write(report);

        using var stream = new MemoryStream(xlsxBytes);
        var sheetNames = MiniExcel.GetSheetNames(stream);
        Assert.Equal(
            [
                XlsxInventoryReportWriter.SummarySheetName,
                XlsxInventoryReportWriter.ComparisonSheetName,
                XlsxInventoryReportWriter.DiscrepanciesSheetName
            ],
            sheetNames);

        stream.Position = 0;
        var summaryRows = MiniExcel.Query(stream, useHeaderRow: true, sheetName: XlsxInventoryReportWriter.SummarySheetName)
            .Cast<IDictionary<string, object>>()
            .ToList();

        Assert.NotEmpty(summaryRows);
        var metricsByKey = summaryRows.ToDictionary(
            r => Convert.ToString(r["Показник"]) ?? string.Empty,
            r => Convert.ToString(r["Значення"]) ?? string.Empty);

        // Formula-injection values in metadata are sanitized
        Assert.Equal("'=SUM(A1:A2) Інвентаризація ауд. 304", metricsByKey["Назва сесії"]);
        Assert.Equal("'+Аудитор Іван", metricsByKey["Відповідальний"]);
        Assert.Equal("Завершено", metricsByKey["Статус"]);
        Assert.Equal("Іванчук М.І., Косінов С.В.", metricsByKey["МВО"]);
        Assert.Equal("1014, 1016", metricsByKey["Субрахунки"]);
        Assert.Equal("16.12.2026 10:00 — 16.12.2026 13:30", metricsByKey["Період"]);
        Assert.Equal("16.12.2026 14:00", metricsByKey["Сформовано"]);
        Assert.Equal("приховано без міток · лише розбіжності · за субрахунком і кодом", metricsByKey["Фільтри та сортування"]);
        Assert.Equal("1", metricsByKey["Показано рядків у відомості"]);

        // Summary KPI counts are stored as real numeric cells (not text-as-number)
        Assert.Equal("10", metricsByKey["Усього позицій в області"]);
        Assert.Equal("7", metricsByKey["Промаркованих позицій"]);
        Assert.Equal("3", metricsByKey["Позицій без міток"]);
        Assert.Equal("5", metricsByKey["Збігається"]);
        Assert.Equal("2", metricsByKey["Розбіжностей"]);
        Assert.Equal("12", metricsByKey["Зареєстровано міток"]);
        Assert.Equal("10", metricsByKey["Відскановано міток (в області)"]);
        Assert.Equal("2", metricsByKey["Відсутніх міток"]);
        Assert.Equal("1", metricsByKey["Сканувань поза межами"]);

        // Verify OpenXML worksheet 1 (Зведення) writes KPI values with numeric cell type (t="n" or untyped numeric), not t="str"
        stream.Position = 0;
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Read, leaveOpen: true))
        {
            var sheet1Entry = archive.GetEntry("xl/worksheets/sheet1.xml");
            Assert.NotNull(sheet1Entry);
            using var xmlStream = sheet1Entry.Open();
            var doc = XDocument.Load(xmlStream);
            XNamespace ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
            // Row 10 = "Показано рядків у відомості" (value in column C = C10); Row 11 = "Усього позицій в області" (C11)
            var c10 = doc.Descendants(ns + "c").FirstOrDefault(c => (string?)c.Attribute("r") == "C10");
            var c11 = doc.Descendants(ns + "c").FirstOrDefault(c => (string?)c.Attribute("r") == "C11");
            Assert.NotNull(c10);
            Assert.NotNull(c11);
            Assert.NotEqual("str", (string?)c10.Attribute("t"));
            Assert.NotEqual("str", (string?)c11.Attribute("t"));
            Assert.Equal("1", c10.Element(ns + "v")?.Value);
            Assert.Equal("10", c11.Element(ns + "v")?.Value);
        }

        // Comparison sheet still starts at row 1 with table headers directly usable for filtering
        stream.Position = 0;
        var comparisonRows = MiniExcel.Query(stream, useHeaderRow: true, sheetName: XlsxInventoryReportWriter.ComparisonSheetName)
            .Cast<IDictionary<string, object>>()
            .ToList();

        var firstRow = Assert.Single(comparisonRows);
        Assert.Equal(
            ["МВО", "Субрахунок", "Код", "Найменування", "Од.", "За обліком", "Зареєстровано", "Відскановано", "Δ Облік", "Статус"],
            firstRow.Keys.ToList());
        Assert.Equal("10140001", Convert.ToString(firstRow["Код"]));
        Assert.Equal("Розбіжність", Convert.ToString(firstRow["Статус"]));
    }

    [Fact]
    public void XlsxWriter_GlobalOpenSessionWithoutDetailSheets_OmitsThirdSheetAndUsesDefaultScopeLabels()
    {
        var session = CreateSessionInfo(
            title: "Загальна інвентаризація",
            scopeMvos: [],
            scopeSubaccounts: [],
            status: InventorySessionStatus.Open,
            startedAtUtc: new DateTime(2026, 12, 16, 8, 0, 0, DateTimeKind.Utc),
            completedAtUtc: null,
            generatedAtUtc: new DateTime(2026, 12, 16, 9, 0, 0, DateTimeKind.Utc));

        var options = new InventoryReportOptions(
            ExcludeUnlabeled: false,
            OnlyDiscrepancies: false,
            IncludeMissingTags: false,
            IncludeOutOfScope: false,
            SortBy: InventoryReportSortBy.Status);

        var summary = new InventoryReportSummary(0, 0, 0, 0, 0, 0, 0, 0, 0);
        var report = new InventoryReconciliationReport(session, options, summary, [], [], []);

        var xlsxBytes = new XlsxInventoryReportWriter().Write(report);

        using var stream = new MemoryStream(xlsxBytes);
        var sheetNames = MiniExcel.GetSheetNames(stream);
        Assert.Equal(
            [
                XlsxInventoryReportWriter.SummarySheetName,
                XlsxInventoryReportWriter.ComparisonSheetName
            ],
            sheetNames);

        stream.Position = 0;
        var summaryRows = MiniExcel.Query(stream, useHeaderRow: true, sheetName: XlsxInventoryReportWriter.SummarySheetName)
            .Cast<IDictionary<string, object>>()
            .ToDictionary(
                r => Convert.ToString(r["Показник"]) ?? string.Empty,
                r => Convert.ToString(r["Значення"]) ?? string.Empty);

        Assert.Equal("Триває", summaryRows["Статус"]);
        Assert.Equal("Усі МВО", summaryRows["МВО"]);
        Assert.Equal("Усі субрахунки", summaryRows["Субрахунок"]);
        Assert.Equal("з 16.12.2026 10:00", summaryRows["Період"]);
        Assert.Equal("за статусом", summaryRows["Фільтри та сортування"]);
    }

    [Fact]
    public void XlsxWriter_SanitizesScopeFormulaInjection_AndClampsOversizedCellsToExcelLimit()
    {
        var oversizedMvos = Enumerable.Range(1, 500)
            .Select(i => $"{(i == 1 ? "=" : string.Empty)}Дуже Довге Прізвище Матеріально Відповідальної Особи Номер {i:D3} Факультету Інформатики КПНУ")
            .ToList();

        var session = CreateSessionInfo(
            title: "Масштабна сесія",
            scopeMvos: oversizedMvos,
            scopeSubaccounts: ["@1014", "1016"],
            generatedAtUtc: new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));

        var report = new InventoryReconciliationReport(
            session,
            new InventoryReportOptions(),
            new InventoryReportSummary(0, 0, 0, 0, 0, 0, 0, 0, 0),
            [],
            [],
            []);

        var xlsxBytes = new XlsxInventoryReportWriter().Write(report);

        using var stream = new MemoryStream(xlsxBytes);
        var summaryRows = MiniExcel.Query(stream, useHeaderRow: true, sheetName: XlsxInventoryReportWriter.SummarySheetName)
            .Cast<IDictionary<string, object>>()
            .ToDictionary(
                r => Convert.ToString(r["Показник"]) ?? string.Empty,
                r => Convert.ToString(r["Значення"]) ?? string.Empty);

        var mvoCell = summaryRows["МВО"];
        Assert.StartsWith("'=", mvoCell, StringComparison.Ordinal);
        Assert.Equal(XlsxInventoryReportWriter.MaxExcelCellLength, mvoCell.Length);
        Assert.EndsWith("…", mvoCell, StringComparison.Ordinal);

        Assert.Equal("'@1014, 1016", summaryRows["Субрахунки"]);
    }

    [Fact]
    public async Task ExportInventoryReportHandler_ReturnsDescriptiveFilenamesAcrossAllFormats()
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

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Інвентаризація — Абросімова І.П.",
            ScopeMvo = "Абросімова І.П.",
            ScopeMvosJson = "[\"Абросімова І.П.\"]",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = DateTime.UtcNow
        };

        db.Users.Add(user);
        db.InventorySessions.Add(session);
        await db.SaveChangesAsync();

        var handler = new ExportInventoryReportHandler(
            new InventoryReportBuilder(db),
            new XlsxInventoryReportWriter(),
            new CsvInventoryReportWriter(),
            new PdfInventoryReportWriter());

        var beforeDate = ReportFormatting.FormatDateIso(DateTime.UtcNow);
        var xlsxResult = Assert.IsType<ExportInventoryReportResult.File>(
            await handler.HandleAsync(session.Id, "xlsx", excludeUnlabeled: true, onlyDiscrepancies: false));
        var pdfResult = Assert.IsType<ExportInventoryReportResult.File>(
            await handler.HandleAsync(session.Id, "pdf", excludeUnlabeled: true, onlyDiscrepancies: false));
        var csvResult = Assert.IsType<ExportInventoryReportResult.File>(
            await handler.HandleAsync(session.Id, "csv", excludeUnlabeled: true, onlyDiscrepancies: false));
        var afterDate = ReportFormatting.FormatDateIso(DateTime.UtcNow);

        string[] validDates = [beforeDate, afterDate];
        Assert.Contains(xlsxResult.FileName, validDates.Select(d => $"inventory-{d}-abrosimova-i-p.xlsx"));
        Assert.Contains(pdfResult.FileName, validDates.Select(d => $"inventory-{d}-abrosimova-i-p.pdf"));
        Assert.Contains(csvResult.FileName, validDates.Select(d => $"inventory-{d}-abrosimova-i-p.csv"));

        using var xlsxStream = new MemoryStream(xlsxResult.Content);
        var sheets = MiniExcel.GetSheetNames(xlsxStream);
        Assert.Contains(XlsxInventoryReportWriter.SummarySheetName, sheets);
        Assert.Contains(XlsxInventoryReportWriter.ComparisonSheetName, sheets);
    }

    private static InventoryReportSessionInfo CreateSessionInfo(
        string title,
        IReadOnlyList<string> scopeMvos,
        IReadOnlyList<string> scopeSubaccounts,
        InventorySessionStatus status = InventorySessionStatus.Open,
        string createdByName = "Аудитор",
        DateTime? startedAtUtc = null,
        DateTime? completedAtUtc = null,
        DateTime? generatedAtUtc = null)
    {
        return new InventoryReportSessionInfo(
            Id: SampleSessionId,
            Title: title,
            ScopeMvo: scopeMvos.Count == 1 ? scopeMvos[0] : null,
            ScopeSubaccount: scopeSubaccounts.Count == 1 ? scopeSubaccounts[0] : null,
            ScopeMvos: scopeMvos,
            ScopeSubaccounts: scopeSubaccounts,
            Status: status,
            CreatedByName: createdByName,
            StartedAt: startedAtUtc ?? new DateTime(2026, 12, 16, 8, 0, 0, DateTimeKind.Utc),
            CompletedAt: completedAtUtc,
            GeneratedAt: generatedAtUtc ?? new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc));
    }

    private static void AssertSafeAsciiFileName(string fileName)
    {
        Assert.Matches(SafeExportFileNameRegex(), fileName);
    }

    [GeneratedRegex(@"^inventory-\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*\.(xlsx|pdf|csv)$")]
    private static partial Regex SafeExportFileNameRegex();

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
