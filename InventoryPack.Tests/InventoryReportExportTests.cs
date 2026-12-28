using System.IO.Compression;
using System.Text;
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
            OutOfScopeScansCount: 1,
            MissingTagsDiscrepancyItems: 1,
            PartiallyLabeledDiscrepancyItems: 1,
            SurplusDiscrepancyItems: 0,
            UnconfirmedPrintMissingTagsCount: 1);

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
                MissingAssets: [missingTag],
                DiscrepancyReason: DiscrepancyReason.MissingTags)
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
        Assert.Equal("1", metricsByKey["Розбіжності: не знайдено мітки"]);
        Assert.Equal("1", metricsByKey["Розбіжності: неповне маркування"]);
        Assert.Equal("0", metricsByKey["Розбіжності: надлишок"]);
        Assert.Equal("12", metricsByKey["Зареєстровано міток"]);
        Assert.Equal("10", metricsByKey["Відскановано міток (в області)"]);
        Assert.Equal("2", metricsByKey["Відсутніх міток"]);
        Assert.Equal("1", metricsByKey["Відсутніх міток (друк не підтверджено)"]);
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
            ["МВО", "Субрахунок", "Код", "Найменування", "Од.", "За обліком", "Зареєстровано", "Відскановано", "Δ Облік", "Статус", "Причина розбіжності"],
            firstRow.Keys.ToList());
        Assert.Equal("10140001", Convert.ToString(firstRow["Код"]));
        Assert.Equal("Розбіжність", Convert.ToString(firstRow["Статус"]));
        Assert.Equal("Не знайдено мітки", Convert.ToString(firstRow["Причина розбіжності"]));

        stream.Position = 0;
        var discrepancyRows = MiniExcel.Query(stream, useHeaderRow: true, sheetName: XlsxInventoryReportWriter.DiscrepanciesSheetName)
            .Cast<IDictionary<string, object>>()
            .ToList();
        var missingRow = Assert.Single(discrepancyRows);
        Assert.Equal("Субрахунок 1014 · Друк не підтверджено", Convert.ToString(missingRow["Причина / деталі"]));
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

    [Theory]
    [InlineData(true, 2, 0, 0, ReconciliationStatus.Unlabeled, null)]
    [InlineData(true, 2, 2, 2, ReconciliationStatus.Matched, null)]
    [InlineData(false, 5.5, 1, 1, ReconciliationStatus.Matched, null)]
    [InlineData(false, 5, 1, 1, ReconciliationStatus.Matched, null)]
    [InlineData(true, 2, 2, 1, ReconciliationStatus.Discrepancy, DiscrepancyReason.MissingTags)]
    [InlineData(false, 5.5, 2, 1, ReconciliationStatus.Discrepancy, DiscrepancyReason.MissingTags)]
    [InlineData(true, 10, 4, 2, ReconciliationStatus.Discrepancy, DiscrepancyReason.MissingTags)]
    [InlineData(true, 1, 3, 2, ReconciliationStatus.Discrepancy, DiscrepancyReason.MissingTags)]
    [InlineData(true, 2, 1, 2, ReconciliationStatus.Discrepancy, DiscrepancyReason.Surplus)]
    [InlineData(true, 65, 4, 4, ReconciliationStatus.Discrepancy, DiscrepancyReason.PartiallyLabeled)]
    [InlineData(true, 1, 2, 2, ReconciliationStatus.Discrepancy, DiscrepancyReason.Surplus)]
    public void ClassifyDiscrepancyReason_MatchesStatusAcrossAllScenarios(
        bool isCountable,
        double expectedQuantity,
        int registeredCount,
        int scannedCount,
        ReconciliationStatus expectedStatus,
        DiscrepancyReason? expectedReason)
    {
        var expectedDecimal = Convert.ToDecimal(expectedQuantity);
        var actualStatus = InventoryReportBuilder.ClassifyStatus(isCountable, expectedDecimal, registeredCount, scannedCount);
        var actualReason = InventoryReportBuilder.ClassifyDiscrepancyReason(isCountable, expectedDecimal, registeredCount, scannedCount);

        Assert.Equal(expectedStatus, actualStatus);
        Assert.Equal(expectedReason, actualReason);
        Assert.Equal(expectedStatus == ReconciliationStatus.Discrepancy, actualReason is not null);
    }

    [Fact]
    public async Task ReportBuilderAndWriters_DistinguishDiscrepancySubReasonsAndSurfaceUnconfirmedPrints()
    {
        await using var fixture = await SqliteTestFixture.CreateAsync();
        var db = fixture.Db;

        var now = new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc);
        var user = new AppUser
        {
            Id = Guid.NewGuid(),
            Email = "auditor@kpnu.edu.ua",
            DisplayName = "Аудитор",
            Role = UserRole.Admin,
            IsActive = true,
            CreatedAt = now
        };

        var session = new InventorySession
        {
            Id = Guid.NewGuid(),
            Title = "Інвентаризація — Іванчук М.І.",
            ScopeMvo = "Іванчук М.І.",
            ScopeMvosJson = "[\"Іванчук М.І.\"]",
            Status = InventorySessionStatus.Open,
            CreatedByUserId = user.Id,
            StartedAt = now
        };

        var codeMissing = new CodeGroup { Id = Guid.NewGuid(), Code = "10140001", CreatedAt = now };
        var codePartial = new CodeGroup { Id = Guid.NewGuid(), Code = "10140002", CreatedAt = now };
        var codeSurplus = new CodeGroup { Id = Guid.NewGuid(), Code = "10140003", CreatedAt = now };
        var codeMatched = new CodeGroup { Id = Guid.NewGuid(), Code = "10140004", CreatedAt = now };
        var codeUnlabeled = new CodeGroup { Id = Guid.NewGuid(), Code = "10140005", CreatedAt = now };

        var entryMissing = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 1,
            Subaccount = "1014",
            Name = "Ноутбук Dell",
            Unit = "шт",
            Quantity = 3m,
            Mvo = "Іванчук М.І."
        };
        var entryPartial = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 2,
            Subaccount = "1014",
            Name = "Стілець аудиторний",
            Unit = "шт",
            Quantity = 65m,
            Mvo = "Іванчук М.І."
        };
        var entrySurplus = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 3,
            Subaccount = "1014",
            Name = "Проєктор Epson",
            Unit = "шт",
            Quantity = 1m,
            Mvo = "Іванчук М.І."
        };
        var entryMatched = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 4,
            Subaccount = "1014",
            Name = "Монітор LG",
            Unit = "шт",
            Quantity = 1m,
            Mvo = "Іванчук М.І."
        };
        var entryUnlabeled = new LedgerEntry
        {
            Id = Guid.NewGuid(),
            SourceRowNumber = 5,
            Subaccount = "1014",
            Name = "Шафа архівна",
            Unit = "шт",
            Quantity = 2m,
            Mvo = "Іванчук М.І."
        };

        // Missing tags scenario: 3 registered, 1 scanned, 1 missing with PrintConfirmedAt, 1 missing without PrintConfirmedAt
        var assetMissingScanned = new Asset
        {
            Id = Guid.Parse("11111111-1111-1111-1111-111111111111"),
            CodeGroupId = codeMissing.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entryMissing.Id,
            AllocatedAt = now.AddMinutes(-30),
            PrintConfirmedAt = now.AddMinutes(-20)
        };
        var assetMissingConfirmed = new Asset
        {
            Id = Guid.Parse("22222222-2222-2222-2222-222222222222"),
            CodeGroupId = codeMissing.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entryMissing.Id,
            AllocatedAt = now.AddMinutes(-25),
            PrintConfirmedAt = now.AddMinutes(-15)
        };
        var assetMissingUnconfirmed = new Asset
        {
            Id = Guid.Parse("33333333-3333-3333-3333-333333333333"),
            CodeGroupId = codeMissing.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entryMissing.Id,
            AllocatedAt = now.AddMinutes(-20),
            PrintConfirmedAt = null
        };

        // Partially labeled scenario: 2 registered out of 65 expected, both scanned
        var assetPartial1 = new Asset
        {
            Id = Guid.Parse("44444444-4444-4444-4444-444444444444"),
            CodeGroupId = codePartial.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entryPartial.Id,
            AllocatedAt = now.AddMinutes(-10),
            PrintConfirmedAt = now.AddMinutes(-5)
        };
        var assetPartial2 = new Asset
        {
            Id = Guid.Parse("55555555-5555-5555-5555-555555555555"),
            CodeGroupId = codePartial.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entryPartial.Id,
            AllocatedAt = now.AddMinutes(-9),
            PrintConfirmedAt = now.AddMinutes(-5)
        };

        // Surplus scenario: 2 registered vs 1 expected, both scanned
        var assetSurplus1 = new Asset
        {
            Id = Guid.Parse("66666666-6666-6666-6666-666666666666"),
            CodeGroupId = codeSurplus.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entrySurplus.Id,
            AllocatedAt = now.AddMinutes(-8),
            PrintConfirmedAt = now.AddMinutes(-5)
        };
        var assetSurplus2 = new Asset
        {
            Id = Guid.Parse("77777777-7777-7777-7777-777777777777"),
            CodeGroupId = codeSurplus.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entrySurplus.Id,
            AllocatedAt = now.AddMinutes(-7),
            PrintConfirmedAt = now.AddMinutes(-5)
        };

        // Matched scenario: 1 registered vs 1 expected, scanned
        var assetMatched = new Asset
        {
            Id = Guid.Parse("88888888-8888-8888-8888-888888888888"),
            CodeGroupId = codeMatched.Id,
            RegisteredForMvo = "Іванчук М.І.",
            RegisteredFromLedgerEntryId = entryMatched.Id,
            AllocatedAt = now.AddMinutes(-6),
            PrintConfirmedAt = now.AddMinutes(-5)
        };

        db.Users.Add(user);
        db.InventorySessions.Add(session);
        db.CodeGroups.AddRange(codeMissing, codePartial, codeSurplus, codeMatched, codeUnlabeled);
        db.LedgerEntries.AddRange(entryMissing, entryPartial, entrySurplus, entryMatched, entryUnlabeled);
        db.LedgerEntryCodes.AddRange(
            new LedgerEntryCode { LedgerEntryId = entryMissing.Id, CodeGroupId = codeMissing.Id },
            new LedgerEntryCode { LedgerEntryId = entryPartial.Id, CodeGroupId = codePartial.Id },
            new LedgerEntryCode { LedgerEntryId = entrySurplus.Id, CodeGroupId = codeSurplus.Id },
            new LedgerEntryCode { LedgerEntryId = entryMatched.Id, CodeGroupId = codeMatched.Id },
            new LedgerEntryCode { LedgerEntryId = entryUnlabeled.Id, CodeGroupId = codeUnlabeled.Id });
        db.Assets.AddRange(
            assetMissingScanned,
            assetMissingConfirmed,
            assetMissingUnconfirmed,
            assetPartial1,
            assetPartial2,
            assetSurplus1,
            assetSurplus2,
            assetMatched);
        db.InventoryScans.AddRange(
            new InventoryScan { Id = Guid.NewGuid(), SessionId = session.Id, AssetId = assetMissingScanned.Id, ScannedByUserId = user.Id, ScannedAt = now.AddMinutes(1) },
            new InventoryScan { Id = Guid.NewGuid(), SessionId = session.Id, AssetId = assetPartial1.Id, ScannedByUserId = user.Id, ScannedAt = now.AddMinutes(2) },
            new InventoryScan { Id = Guid.NewGuid(), SessionId = session.Id, AssetId = assetPartial2.Id, ScannedByUserId = user.Id, ScannedAt = now.AddMinutes(3) },
            new InventoryScan { Id = Guid.NewGuid(), SessionId = session.Id, AssetId = assetSurplus1.Id, ScannedByUserId = user.Id, ScannedAt = now.AddMinutes(4) },
            new InventoryScan { Id = Guid.NewGuid(), SessionId = session.Id, AssetId = assetSurplus2.Id, ScannedByUserId = user.Id, ScannedAt = now.AddMinutes(5) },
            new InventoryScan { Id = Guid.NewGuid(), SessionId = session.Id, AssetId = assetMatched.Id, ScannedByUserId = user.Id, ScannedAt = now.AddMinutes(6) });
        await db.SaveChangesAsync();

        var report = await new InventoryReportBuilder(db).BuildAsync(
            session.Id,
            new InventoryReportOptions(
                ExcludeUnlabeled: false,
                OnlyDiscrepancies: false,
                IncludeMissingTags: true,
                IncludeOutOfScope: true,
                SortBy: InventoryReportSortBy.Status));

        Assert.NotNull(report);

        // Status sort order: MissingTags -> Surplus -> PartiallyLabeled -> Unlabeled -> Matched
        Assert.Equal(
            ["10140001", "10140003", "10140002", "10140005", "10140004"],
            report.Rows.Select(r => r.Code).ToList());

        Assert.Equal(DiscrepancyReason.MissingTags, report.Rows[0].DiscrepancyReason);
        Assert.Equal(DiscrepancyReason.Surplus, report.Rows[1].DiscrepancyReason);
        Assert.Equal(DiscrepancyReason.PartiallyLabeled, report.Rows[2].DiscrepancyReason);
        Assert.Null(report.Rows[3].DiscrepancyReason);
        Assert.Null(report.Rows[4].DiscrepancyReason);

        // Summary breakdown counts
        Assert.Equal(3, report.Summary.DiscrepancyItems);
        Assert.Equal(1, report.Summary.MissingTagsDiscrepancyItems);
        Assert.Equal(1, report.Summary.PartiallyLabeledDiscrepancyItems);
        Assert.Equal(1, report.Summary.SurplusDiscrepancyItems);
        Assert.Equal(2, report.Summary.MissingTagsCount);
        Assert.Equal(1, report.Summary.UnconfirmedPrintMissingTagsCount);

        // Verify XLSX: summary breakdown, comparison sub-reasons, and discrepancy sheet print flag
        var xlsxBytes = new XlsxInventoryReportWriter().Write(report);
        using (var xlsxStream = new MemoryStream(xlsxBytes))
        {
            var summaryMap = MiniExcel.Query(xlsxStream, useHeaderRow: true, sheetName: XlsxInventoryReportWriter.SummarySheetName)
                .Cast<IDictionary<string, object>>()
                .ToDictionary(
                    r => Convert.ToString(r["Показник"]) ?? string.Empty,
                    r => Convert.ToString(r["Значення"]) ?? string.Empty);

            Assert.Equal("1", summaryMap["Розбіжності: не знайдено мітки"]);
            Assert.Equal("1", summaryMap["Розбіжності: неповне маркування"]);
            Assert.Equal("1", summaryMap["Розбіжності: надлишок"]);
            Assert.Equal("1", summaryMap["Відсутніх міток (друк не підтверджено)"]);

            xlsxStream.Position = 0;
            var comparisonByCode = MiniExcel.Query(xlsxStream, useHeaderRow: true, sheetName: XlsxInventoryReportWriter.ComparisonSheetName)
                .Cast<IDictionary<string, object>>()
                .ToDictionary(r => Convert.ToString(r["Код"]) ?? string.Empty);

            Assert.Equal("Не знайдено мітки", Convert.ToString(comparisonByCode["10140001"]["Причина розбіжності"]));
            Assert.Equal("Неповне маркування", Convert.ToString(comparisonByCode["10140002"]["Причина розбіжності"]));
            Assert.Equal("Надлишок", Convert.ToString(comparisonByCode["10140003"]["Причина розбіжності"]));
            Assert.Equal(string.Empty, Convert.ToString(comparisonByCode["10140004"]["Причина розбіжності"]) ?? string.Empty);
            Assert.Equal(string.Empty, Convert.ToString(comparisonByCode["10140005"]["Причина розбіжності"]) ?? string.Empty);

            xlsxStream.Position = 0;
            var discrepancyByPayload = MiniExcel.Query(xlsxStream, useHeaderRow: true, sheetName: XlsxInventoryReportWriter.DiscrepanciesSheetName)
                .Cast<IDictionary<string, object>>()
                .ToDictionary(r => Convert.ToString(r["Мітка (UA1)"]) ?? string.Empty);

            Assert.Equal(2, discrepancyByPayload.Count);
            Assert.Equal(
                "Субрахунок 1014",
                Convert.ToString(discrepancyByPayload["UA1:22222222222222222222222222222222"]["Причина / деталі"]));
            Assert.Equal(
                "Субрахунок 1014 · Друк не підтверджено",
                Convert.ToString(discrepancyByPayload["UA1:33333333333333333333333333333333"]["Причина / деталі"]));
        }

        // Verify CSV: semicolon delimiter, column header, discrepancy sub-reasons, and pipe-separated missing tags
        var csvBytes = new CsvInventoryReportWriter().Write(report);
        var csvText = Encoding.UTF8.GetString(csvBytes).TrimStart('\uFEFF');
        var csvLines = csvText.Split("\r\n", StringSplitOptions.RemoveEmptyEntries);

        Assert.Equal(6, csvLines.Length);
        Assert.Equal(
            "МВО;Субрахунок;Код;Найменування;Од.;За обліком;Зареєстровано;Відскановано;Δ Облік;Статус;Причина розбіжності;Відсутні мітки (UA1)",
            csvLines[0]);
        Assert.Contains(";Розбіжність;Не знайдено мітки;", csvLines[1], StringComparison.Ordinal);
        Assert.Contains("UA1:22222222222222222222222222222222 | UA1:33333333333333333333333333333333 (друк не підтверджено)", csvLines[1], StringComparison.Ordinal);
        Assert.DoesNotContain("UA1:22222222222222222222222222222222 (друк не підтверджено)", csvLines[1], StringComparison.Ordinal);
        Assert.Contains(";Розбіжність;Надлишок;", csvLines[2], StringComparison.Ordinal);
        Assert.Contains(";Розбіжність;Неповне маркування;", csvLines[3], StringComparison.Ordinal);
        Assert.Contains(";Без міток;;", csvLines[4], StringComparison.Ordinal);
        Assert.Contains(";Збігається;;", csvLines[5], StringComparison.Ordinal);

        // Verify PDF generates cleanly with all sub-reasons and mixed confirmed/unconfirmed missing tags
        var pdfBytes = new PdfInventoryReportWriter().Write(report);
        Assert.True(pdfBytes.Length > 500);
        Assert.Equal("%PDF", Encoding.ASCII.GetString(pdfBytes, 0, 4));

        // Verify OnlyDiscrepancies=true retains all 3 discrepancy sub-reasons while dropping Matched,
        // and IncludeMissingTags=false clears missing tag payloads in CSV while preserving discrepancy reasons
        var discrepancyOnlyReport = await new InventoryReportBuilder(db).BuildAsync(
            session.Id,
            new InventoryReportOptions(
                ExcludeUnlabeled: true,
                OnlyDiscrepancies: true,
                IncludeMissingTags: false,
                IncludeOutOfScope: false,
                SortBy: InventoryReportSortBy.Status));

        Assert.NotNull(discrepancyOnlyReport);
        Assert.Equal(["10140001", "10140003", "10140002"], discrepancyOnlyReport.Rows.Select(r => r.Code).ToList());
        Assert.Empty(discrepancyOnlyReport.MissingTags);

        var hiddenMissingCsv = Encoding.UTF8.GetString(new CsvInventoryReportWriter().Write(discrepancyOnlyReport));
        Assert.Contains(";Розбіжність;Не знайдено мітки;", hiddenMissingCsv, StringComparison.Ordinal);
        Assert.DoesNotContain("UA1:33333333333333333333333333333333", hiddenMissingCsv, StringComparison.Ordinal);
        Assert.DoesNotContain("друк не підтверджено", hiddenMissingCsv, StringComparison.Ordinal);

        var hiddenMissingPdf = new PdfInventoryReportWriter().Write(discrepancyOnlyReport);
        Assert.True(hiddenMissingPdf.Length > 500);
        Assert.Equal("%PDF", Encoding.ASCII.GetString(hiddenMissingPdf, 0, 4));

        // Verify PDF single-missing-tag branch (missingTags.Count == 1) with unconfirmed print
        var singleMissingRow = report.Rows[0] with { MissingAssets = [report.Rows[0].MissingAssets[1]] };
        var singleMissingReport = report with { Rows = [singleMissingRow] };
        var singleMissingPdf = new PdfInventoryReportWriter().Write(singleMissingReport);
        Assert.True(singleMissingPdf.Length > 500);
        Assert.Equal("%PDF", Encoding.ASCII.GetString(singleMissingPdf, 0, 4));
    }

    [Fact]
    public void CsvWriter_UsesSemicolonDelimiterWithBom_QuotesSpecialCharacters_AndRoundTripsCleanly()
    {
        var now = new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc);
        var missing1 = new MissingRegisteredTagItem(
            Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
            "UA1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "10140001",
            "Стіл; \"кутовий\", дуб\r\nауд. 204",
            "1014",
            "Іванчук М.І.; ауд. 1",
            now,
            now);
        var missing2 = new MissingRegisteredTagItem(
            Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"),
            "UA1:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            "10140001",
            "Стіл; \"кутовий\", дуб\r\nауд. 204",
            "1014",
            "Іванчук М.І.; ауд. 1",
            now,
            null);
        var missing3 = new MissingRegisteredTagItem(
            Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc"),
            "UA1:cccccccccccccccccccccccccccccccc",
            "10140001",
            "Стіл; \"кутовий\", дуб\r\nауд. 204",
            "1014",
            "Іванчук М.І.; ауд. 1",
            now,
            now);

        var report = new InventoryReconciliationReport(
            CreateSessionInfo("Тест CSV", ["Іванчук М.І.; ауд. 1"], ["1014"], generatedAtUtc: now),
            new InventoryReportOptions(
                ExcludeUnlabeled: false,
                OnlyDiscrepancies: false,
                IncludeMissingTags: true,
                IncludeOutOfScope: false,
                SortBy: InventoryReportSortBy.Status),
            new InventoryReportSummary(2, 1, 1, 0, 1, 3, 0, 3, 0),
            [
                new InventoryReportRow(
                    Mvo: "Іванчук М.І.; ауд. 1",
                    Subaccount: "1014",
                    Code: "=10140001",
                    Name: "Стіл; \"кутовий\", дуб\r\nауд. 204",
                    Unit: "шт",
                    ExpectedQuantity: 3m,
                    IsCountableUnit: true,
                    RegisteredCount: 3,
                    ScannedCount: 0,
                    Difference: -3m,
                    Status: ReconciliationStatus.Discrepancy,
                    MissingAssets: [missing1, missing2, missing3],
                    DiscrepancyReason: DiscrepancyReason.MissingTags),
                new InventoryReportRow(
                    Mvo: null,
                    Subaccount: "1016",
                    Code: "10160002",
                    Name: "Шина, гумова (без крапки з комою)",
                    Unit: null,
                    ExpectedQuantity: 1.5m,
                    IsCountableUnit: false,
                    RegisteredCount: 0,
                    ScannedCount: 0,
                    Difference: null,
                    Status: ReconciliationStatus.Unlabeled,
                    MissingAssets: [],
                    DiscrepancyReason: null)
            ],
            [missing1, missing2, missing3],
            []);

        var csvBytes = new CsvInventoryReportWriter().Write(report);

        // UTF-8 BOM preserved for Cyrillic Excel compatibility
        Assert.True(csvBytes.Length >= 3);
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, csvBytes[..3]);

        var csvText = Encoding.UTF8.GetString(csvBytes, 3, csvBytes.Length - 3);

        // Commas alone do not trigger quoting under ';' delimiter
        Assert.Contains(";Шина, гумова (без крапки з комою);", csvText, StringComparison.Ordinal);

        // Semicolon, quotes, and newlines inside fields are RFC 4180 quoted
        Assert.Contains("\"Іванчук М.І.; ауд. 1\"", csvText, StringComparison.Ordinal);
        Assert.Contains("\"Стіл; \"\"кутовий\"\", дуб\r\nауд. 204\"", csvText, StringComparison.Ordinal);

        var parsedRows = ParseDelimitedCsv(csvText, ';');
        Assert.Equal(3, parsedRows.Count);

        Assert.Equal(
            [
                "МВО",
                "Субрахунок",
                "Код",
                "Найменування",
                "Од.",
                "За обліком",
                "Зареєстровано",
                "Відскановано",
                "Δ Облік",
                "Статус",
                "Причина розбіжності",
                "Відсутні мітки (UA1)"
            ],
            parsedRows[0]);

        Assert.Equal(
            [
                "Іванчук М.І.; ауд. 1",
                "1014",
                "'=10140001",
                "Стіл; \"кутовий\", дуб\r\nауд. 204",
                "шт",
                "3",
                "3",
                "0",
                "-3",
                "Розбіжність",
                "Не знайдено мітки",
                "UA1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa | UA1:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb (друк не підтверджено) | UA1:cccccccccccccccccccccccccccccccc"
            ],
            parsedRows[1]);

        Assert.Equal(
            [
                "Не вказано",
                "1016",
                "10160002",
                "Шина, гумова (без крапки з комою)",
                string.Empty,
                "1.5",
                "0",
                "0",
                string.Empty,
                "Без міток",
                string.Empty,
                string.Empty
            ],
            parsedRows[2]);
    }

    [Fact]
    public void CsvWriter_WhenIncludeMissingTagsDisabled_LeavesMissingTagsColumnEmpty()
    {
        var now = new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc);
        var missing = new MissingRegisteredTagItem(
            Guid.Parse("dddddddd-dddd-dddd-dddd-dddddddddddd"),
            "UA1:dddddddddddddddddddddddddddddddd",
            "10140001",
            "Монітор; Dell",
            "1014",
            "Петренко О.В.",
            now,
            null);

        var report = new InventoryReconciliationReport(
            CreateSessionInfo("Тест", ["Петренко О.В."], ["1014"], generatedAtUtc: now),
            new InventoryReportOptions(
                ExcludeUnlabeled: false,
                OnlyDiscrepancies: false,
                IncludeMissingTags: false,
                IncludeOutOfScope: false,
                SortBy: InventoryReportSortBy.Status),
            new InventoryReportSummary(1, 1, 0, 0, 1, 1, 0, 1, 0),
            [
                new InventoryReportRow(
                    Mvo: "Петренко О.В.",
                    Subaccount: "1014",
                    Code: "10140001",
                    Name: "Монітор; Dell",
                    Unit: "шт",
                    ExpectedQuantity: 1m,
                    IsCountableUnit: true,
                    RegisteredCount: 1,
                    ScannedCount: 0,
                    Difference: -1m,
                    Status: ReconciliationStatus.Discrepancy,
                    MissingAssets: [missing],
                    DiscrepancyReason: DiscrepancyReason.MissingTags)
            ],
            [],
            []);

        var csvBytes = new CsvInventoryReportWriter().Write(report);
        var csvText = Encoding.UTF8.GetString(csvBytes).TrimStart('\uFEFF');
        var parsedRows = ParseDelimitedCsv(csvText, ';');

        Assert.Equal(2, parsedRows.Count);
        Assert.Equal(12, parsedRows[1].Count);
        Assert.Equal("Монітор; Dell", parsedRows[1][3]);
        Assert.Equal(string.Empty, parsedRows[1][11]);
    }

    private static List<List<string>> ParseDelimitedCsv(string csv, char delimiter)
    {
        var rows = new List<List<string>>();
        var currentRow = new List<string>();
        var currentField = new StringBuilder();
        var inQuotes = false;

        for (var i = 0; i < csv.Length; i++)
        {
            var ch = csv[i];

            if (inQuotes)
            {
                if (ch == '"')
                {
                    if (i + 1 < csv.Length && csv[i + 1] == '"')
                    {
                        currentField.Append('"');
                        i++;
                    }
                    else
                    {
                        inQuotes = false;
                    }
                }
                else
                {
                    currentField.Append(ch);
                }

                continue;
            }

            if (ch == '"')
            {
                inQuotes = true;
            }
            else if (ch == delimiter)
            {
                currentRow.Add(currentField.ToString());
                currentField.Clear();
            }
            else if (ch == '\r')
            {
                if (i + 1 < csv.Length && csv[i + 1] == '\n')
                {
                    i++;
                }

                currentRow.Add(currentField.ToString());
                currentField.Clear();
                rows.Add(currentRow);
                currentRow = [];
            }
            else if (ch == '\n')
            {
                currentRow.Add(currentField.ToString());
                currentField.Clear();
                rows.Add(currentRow);
                currentRow = [];
            }
            else
            {
                currentField.Append(ch);
            }
        }

        if (currentField.Length > 0 || currentRow.Count > 0)
        {
            currentRow.Add(currentField.ToString());
            rows.Add(currentRow);
        }

        return rows;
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
