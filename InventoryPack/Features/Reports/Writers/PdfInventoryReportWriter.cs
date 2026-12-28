using System.Reflection;
using QuestPDF.Drawing;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace InventoryPack.Features.Reports.Writers;

public sealed class PdfInventoryReportWriter
{
    public const string ContentType = "application/pdf";

    private const string FontFamilyName = "Roboto";
    private const string RegularFontResource = "InventoryPack.Resources.Fonts.Roboto-Regular.ttf";
    private const string BoldFontResource = "InventoryPack.Resources.Fonts.Roboto-Bold.ttf";

    private const string InkBlack = "#111827";
    private const string InkDark = "#1F2937";
    private const string InkBody = "#374151";
    private const string InkMuted = "#6B7280";

    private const string BorderLine = "#B8C0CC";
    private const float BorderWidth = 0.5f;

    private const string BgHeader = "#E5E7EB";
    private const string BgDiscrepancy = "#F1F3F5";
    private const string BgTotals = "#F8F9FA";

    private const int MaxMissingTagsForKeepEntire = 15;

    private static readonly Lock InitLock = new();
    private static bool _initialized;

    public static void EnsureInitialized()
    {
        if (_initialized)
        {
            return;
        }

        lock (InitLock)
        {
            if (_initialized)
            {
                return;
            }

            QuestPDF.Settings.License = LicenseType.Community;

            var assembly = typeof(PdfInventoryReportWriter).Assembly;
            RegisterEmbeddedFont(assembly, RegularFontResource);
            RegisterEmbeddedFont(assembly, BoldFontResource);

            _initialized = true;
        }
    }

    public byte[] Write(InventoryReconciliationReport report)
    {
        EnsureInitialized();

        var document = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(PageSizes.A4);
                page.Margin(14f, Unit.Millimetre);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(s => s
                    .FontFamily(FontFamilyName)
                    .FontSize(8.2f)
                    .FontColor(InkBlack));

                page.Header().SkipOnce().Element(header => ComposeRunningHeader(header, report));
                page.Content().Element(content => ComposeContent(content, report));
                page.Footer().Element(footer => ComposeFooter(footer, report));
            });
        });

        return document.GeneratePdf();
    }

    private static void RegisterEmbeddedFont(Assembly assembly, string resourceName)
    {
        using var stream = assembly.GetManifestResourceStream(resourceName)
            ?? throw new InvalidOperationException($"Embedded font resource '{resourceName}' was not found.");

        FontManager.RegisterFontFromStream(stream);
    }

    private static void ComposeRunningHeader(IContainer container, InventoryReconciliationReport report)
    {
        container
            .PaddingBottom(10)
            .BorderBottom(BorderWidth)
            .BorderColor(BorderLine)
            .PaddingBottom(5)
            .Row(row =>
            {
                row.RelativeItem().Text(t =>
                {
                    t.Span("InventoryPack").Bold().FontSize(7.3f).FontColor(InkBody);
                    t.Span("  ·  " + report.Session.Title).FontSize(7.3f).FontColor(InkMuted);
                });

                row.AutoItem().Text(report.Session.Status.ToUkrainian())
                    .FontSize(7.3f)
                    .FontColor(InkMuted);
            });
    }

    private static void ComposeContent(IContainer container, InventoryReconciliationReport report)
    {
        var mvoGroups = report.Rows
            .GroupBy(r => r.Mvo ?? "Не вказано", StringComparer.OrdinalIgnoreCase)
            .ToList();

        container.Column(col =>
        {
            col.Item().Element(c => ComposeHeader(c, report));

            if (mvoGroups.Count == 0)
            {
                col.Item()
                    .PaddingTop(18)
                    .Border(BorderWidth)
                    .BorderColor(BorderLine)
                    .Padding(10)
                    .Text("За обраними фільтрами позиції відсутні.")
                    .FontColor(InkBody);
            }
            else
            {
                for (var gIdx = 0; gIdx < mvoGroups.Count; gIdx++)
                {
                    var group = mvoGroups[gIdx];
                    var mvoLabel = group.First().Mvo ?? "Не вказано";
                    var mvoRows = group.ToList();

                    col.Item()
                        .PaddingTop(gIdx == 0 ? 18 : 24)
                        .EnsureSpace(95)
                        .Element(c => ComposeMvoGroup(c, mvoLabel, mvoRows, report.Options.IncludeMissingTags));
                }
            }

            if (report.Options.IncludeOutOfScope && report.OutOfScopeScans.Count > 0)
            {
                col.Item()
                    .PaddingTop(24)
                    .EnsureSpace(80)
                    .Element(c => ComposeOutOfScope(c, report));
            }
        });
    }

    private static void ComposeHeader(IContainer container, InventoryReconciliationReport report)
    {
        var s = report.Session;
        var period = ReportFormatting.FormatSessionPeriod(s.StartedAt, s.CompletedAt);
        var optionsSummary = ReportFormatting.FormatOptionsSummary(report.Options);

        container
            .BorderBottom(BorderWidth)
            .BorderColor(BorderLine)
            .PaddingBottom(12)
            .Column(col =>
            {
                col.Spacing(7);

                col.Item().Text(s.Title)
                    .FontSize(14.5f)
                    .Bold()
                    .FontColor(InkBlack);

                col.Item().Row(row =>
                {
                    row.Spacing(20);
                    row.RelativeItem().Column(left =>
                    {
                        left.Spacing(2.5f);
                        MetaLine(
                            left,
                            "МВО:",
                            ReportFormatting.FormatScopeSummary(s.ScopeMvos, "Усі МВО", maxVisible: 6));
                        MetaLine(
                            left,
                            s.ScopeSubaccounts.Count > 1 ? "Субрахунки:" : "Субрахунок:",
                            ReportFormatting.FormatScopeSummary(s.ScopeSubaccounts, "Усі субрахунки", maxVisible: 8));
                        MetaLine(left, "Параметри:", optionsSummary);
                    });
                    row.RelativeItem().Column(right =>
                    {
                        right.Spacing(2.5f);
                        MetaLine(right, "Відповідальний:", s.CreatedByName);
                        MetaLine(right, "Період:", period);
                        MetaLine(right, "Статус:", s.Status.ToUkrainian());
                    });
                });
            });
    }

    private static void MetaLine(ColumnDescriptor col, string label, string value)
    {
        col.Item().Text(t =>
        {
            t.Span(label + " ").FontSize(8f).FontColor(InkMuted);
            t.Span(value).FontSize(8f).Bold().FontColor(InkBlack);
        });
    }

    private static void ComposeMvoGroup(
        IContainer container,
        string mvoLabel,
        List<InventoryReportRow> rows,
        bool includeMissingTags)
    {
        var totalTags = rows.Sum(r => r.RegisteredCount);
        var totalScanned = rows.Sum(r => r.ScannedCount);
        var matched = rows.Count(r => r.Status == ReconciliationStatus.Matched);
        var discrepancies = rows.Count(r => r.Status == ReconciliationStatus.Discrepancy);
        var unlabeled = rows.Count(r => r.Status == ReconciliationStatus.Unlabeled);
        var unconfirmedMissing = includeMissingTags
            ? rows.SelectMany(r => r.MissingAssets).Count(m => m.PrintConfirmedAt is null)
            : 0;

        container.Table(table =>
        {
            table.ColumnsDefinition(c =>
            {
                c.ConstantColumn(54);  // Субр.
                c.ConstantColumn(60);  // Код
                c.RelativeColumn(1f);  // Найменування (+ inline відсутні мітки)
                c.ConstantColumn(54);  // Облік
                c.ConstantColumn(52);  // Скан/Міток
                c.ConstantColumn(38);  // Δ Облік
                c.ConstantColumn(76);  // Статус (+ підпричина розбіжності)
            });

            table.Header(h =>
            {
                h.Cell()
                    .ColumnSpan(7)
                    .PaddingBottom(6)
                    .Row(row =>
                    {
                        row.RelativeItem().Text(t =>
                        {
                            t.Span("МВО  ").FontSize(9f).FontColor(InkMuted);
                            t.Span(mvoLabel).FontSize(11.5f).Bold().FontColor(InkBlack);
                        });
                        row.AutoItem().AlignBottom().Text($"{rows.Count} поз.")
                            .FontSize(8f)
                            .FontColor(InkMuted);
                    });

                GridHeaderCell(h.Cell(), "Субр.", BgHeader);
                GridHeaderCell(h.Cell(), "Код", BgHeader);
                GridHeaderCell(h.Cell(), "Найменування", BgHeader);
                GridHeaderCell(h.Cell(), "Облік", BgHeader, alignRight: true);
                GridHeaderCell(h.Cell(), "Скан/Міток", BgHeader, alignRight: true);
                GridHeaderCell(h.Cell(), "Δ Облік", BgHeader, alignRight: true);
                GridHeaderCell(h.Cell(), "Статус", BgHeader);
            });

            foreach (var row in rows)
            {
                var isDisc = row.Status == ReconciliationStatus.Discrepancy;
                var isUnlabeled = row.Status == ReconciliationStatus.Unlabeled;
                var bg = isDisc ? BgDiscrepancy : "#FFFFFF";
                var rowInk = isDisc ? InkBlack : (isUnlabeled ? InkMuted : InkBody);

                var missingForRow = includeMissingTags && row.MissingAssets.Count > 0
                    ? row.MissingAssets
                        .OrderBy(m => m.AllocatedAt)
                        .ThenBy(m => m.AssetId)
                        .ToList()
                    : [];

                var keepEntire = missingForRow.Count <= MaxMissingTagsForKeepEntire;

                GridBodyCell(table.Cell(), bg, keepEntire)
                    .Text(row.Subaccount)
                    .FontSize(7.7f)
                    .FontColor(isDisc ? InkDark : InkMuted);

                GridBodyCell(table.Cell(), bg, keepEntire)
                    .Text(row.Code)
                    .FontSize(7.8f)
                    .FontColor(rowInk);

                GridBodyCell(table.Cell(), bg, keepEntire)
                    .Element(cell => ComposeNameCell(cell, row.Name, isDisc, rowInk, missingForRow));

                GridBodyCell(table.Cell(), bg, keepEntire)
                    .AlignRight()
                    .Text(ReportFormatting.FormatQuantityWithUnit(row.ExpectedQuantity, row.Unit))
                    .FontSize(7.8f)
                    .FontColor(rowInk);

                var scan = GridBodyCell(table.Cell(), bg, keepEntire)
                    .AlignRight()
                    .Text($"{row.ScannedCount}/{row.RegisteredCount}")
                    .FontSize(7.8f);
                if (row.ScannedCount != row.RegisteredCount)
                {
                    scan.Bold().FontColor(InkBlack);
                }
                else
                {
                    scan.FontColor(rowInk);
                }

                var diff = GridBodyCell(table.Cell(), bg, keepEntire)
                    .AlignRight()
                    .Text(ReportFormatting.FormatDifference(row.Difference))
                    .FontSize(7.8f);
                if (row.Difference is not null and not 0m)
                {
                    diff.Bold().FontColor(InkBlack);
                }
                else
                {
                    diff.FontColor(InkMuted);
                }

                GridBodyCell(table.Cell(), bg, keepEntire)
                    .Element(cell => ComposeStatusCell(cell, row));
            }

            var summaryParts = new List<string>
            {
                $"Разом: {rows.Count} поз.",
                $"міток {totalScanned}/{totalTags}",
                $"збігається {matched}",
                $"розбіжностей {discrepancies}"
            };

            if (unlabeled > 0)
            {
                summaryParts.Add($"без міток {unlabeled}");
            }

            if (unconfirmedMissing > 0)
            {
                summaryParts.Add($"без підтв. друку {unconfirmedMissing} міт.");
            }

            table.Cell()
                .ColumnSpan(7)
                .ShowEntire()
                .Background(BgTotals)
                .Border(BorderWidth)
                .BorderColor(BorderLine)
                .PaddingVertical(4.5f)
                .PaddingHorizontal(5)
                .Text(string.Join("  ·  ", summaryParts))
                .FontSize(7.5f)
                .Bold()
                .FontColor(InkDark);
        });
    }

    private static void ComposeStatusCell(IContainer container, InventoryReportRow row)
    {
        if (row.Status != ReconciliationStatus.Discrepancy)
        {
            container
                .Text(row.Status.ToUkrainian())
                .FontSize(7.8f)
                .FontColor(InkMuted);
            return;
        }

        if (row.DiscrepancyReason is not { } reason)
        {
            container
                .Text(row.Status.ToUkrainian())
                .FontSize(7.8f)
                .Bold()
                .FontColor(InkBlack);
            return;
        }

        container.Column(col =>
        {
            col.Item()
                .Text(row.Status.ToUkrainian())
                .FontSize(7.7f)
                .Bold()
                .FontColor(InkBlack);

            col.Item()
                .PaddingTop(1f)
                .Text(reason.ToUkrainian())
                .FontSize(6.5f)
                .FontColor(InkBody);
        });
    }

    private static void ComposeNameCell(
        IContainer container,
        string name,
        bool isDiscrepancy,
        string rowInk,
        List<MissingRegisteredTagItem> missingTags)
    {
        if (missingTags.Count == 0)
        {
            var text = container
                .Text(name)
                .FontSize(8f)
                .FontColor(rowInk);
            if (isDiscrepancy)
            {
                text.SemiBold();
            }

            return;
        }

        container.Column(col =>
        {
            var nameText = col.Item()
                .Text(name)
                .FontSize(8f)
                .FontColor(rowInk);
            if (isDiscrepancy)
            {
                nameText.SemiBold();
            }

            if (missingTags.Count == 1)
            {
                col.Item()
                    .PaddingTop(2.5f)
                    .Text(t =>
                    {
                        t.Span("Відсутня: ").FontSize(6.6f).FontColor(InkMuted);
                        t.Span(missingTags[0].Payload).FontSize(6.6f).FontColor(InkBody);
                        if (missingTags[0].PrintConfirmedAt is null)
                        {
                            t.Span(" · " + ReportFormatting.UnconfirmedPrintLabel)
                                .FontSize(6.4f)
                                .SemiBold()
                                .FontColor(InkDark);
                        }
                    });
            }
            else
            {
                col.Item()
                    .PaddingTop(2.5f)
                    .Text($"Відсутні мітки ({missingTags.Count}):")
                    .FontSize(6.6f)
                    .FontColor(InkMuted);

                foreach (var missing in missingTags)
                {
                    col.Item()
                        .PaddingTop(1f)
                        .Text(t =>
                        {
                            t.Span("• ").FontSize(6.6f).FontColor(InkMuted);
                            t.Span(missing.Payload).FontSize(6.6f).FontColor(InkBody);
                            if (missing.PrintConfirmedAt is null)
                            {
                                t.Span(" · " + ReportFormatting.UnconfirmedPrintLabel)
                                    .FontSize(6.4f)
                                    .SemiBold()
                                    .FontColor(InkDark);
                            }
                        });
                }
            }
        });
    }

    private static void ComposeOutOfScope(IContainer container, InventoryReconciliationReport report)
    {
        var showReason = report.Session.ScopeSubaccounts.Count > 0;
        var columnCount = (uint)(showReason ? 6 : 5);

        container.Table(table =>
        {
            table.ColumnsDefinition(c =>
            {
                c.ConstantColumn(166);
                c.ConstantColumn(60);
                c.RelativeColumn(1.6f);
                c.RelativeColumn(0.95f);
                if (showReason)
                {
                    c.ConstantColumn(58);
                }

                c.ConstantColumn(98);
            });

            table.Header(h =>
            {
                h.Cell()
                    .ColumnSpan(columnCount)
                    .PaddingBottom(6)
                    .Row(row =>
                    {
                        row.RelativeItem().Text("Сканування поза межами сесії")
                            .FontSize(11f)
                            .Bold()
                            .FontColor(InkBlack);
                        row.AutoItem().AlignBottom().Text($"{report.OutOfScopeScans.Count} шт.")
                            .FontSize(8f)
                            .FontColor(InkMuted);
                    });

                GridHeaderCell(h.Cell(), "Мітка (UA1)", BgHeader);
                GridHeaderCell(h.Cell(), "Код", BgHeader);
                GridHeaderCell(h.Cell(), "Найменування", BgHeader);
                GridHeaderCell(h.Cell(), "МВО мітки", BgHeader);
                if (showReason)
                {
                    GridHeaderCell(h.Cell(), "Причина", BgHeader);
                }

                GridHeaderCell(h.Cell(), "Сканував", BgHeader);
            });

            foreach (var scan in report.OutOfScopeScans)
            {
                GridBodyCell(table.Cell(), "#FFFFFF")
                    .Text(scan.Payload)
                    .FontSize(6.8f)
                    .Bold()
                    .FontColor(InkBlack);

                GridBodyCell(table.Cell(), "#FFFFFF")
                    .Text(scan.Code)
                    .FontSize(7.8f)
                    .FontColor(InkBody);

                GridBodyCell(table.Cell(), "#FFFFFF")
                    .Text(scan.Name)
                    .FontSize(7.9f)
                    .FontColor(InkBlack);

                GridBodyCell(table.Cell(), "#FFFFFF")
                    .Text(scan.RegisteredForMvo ?? "Не вказано")
                    .FontSize(7.8f)
                    .Bold()
                    .FontColor(InkBlack);

                if (showReason)
                {
                    GridBodyCell(table.Cell(), "#FFFFFF")
                        .Text(scan.Outcome.ToUkrainian())
                        .FontSize(7.6f)
                        .FontColor(InkBody);
                }

                GridBodyCell(table.Cell(), "#FFFFFF")
                    .Text($"{FormatShortAuditor(scan.ScannedByName)}, {ReportFormatting.FormatTimeShort(scan.ScannedAt)}")
                    .FontSize(7.4f)
                    .FontColor(InkBody);
            }
        });
    }

    private static void GridHeaderCell(IContainer cell, string label, string bg, bool alignRight = false)
    {
        var styled = cell
            .Background(bg)
            .Border(BorderWidth)
            .BorderColor(BorderLine)
            .PaddingVertical(4.5f)
            .PaddingHorizontal(4.5f);

        if (alignRight)
        {
            styled = styled.AlignRight();
        }

        styled.Text(label).FontSize(7.6f).Bold().FontColor(InkBlack);
    }

    private static IContainer GridBodyCell(IContainer cell, string bg, bool keepEntire = true)
    {
        var styled = keepEntire ? cell.ShowEntire() : cell;
        return styled
            .Background(bg)
            .Border(BorderWidth)
            .BorderColor(BorderLine)
            .PaddingVertical(4.2f)
            .PaddingHorizontal(4.5f);
    }

    private static void ComposeFooter(IContainer container, InventoryReconciliationReport report)
    {
        container
            .BorderTop(BorderWidth)
            .BorderColor(BorderLine)
            .PaddingTop(4)
            .Row(row =>
            {
                row.RelativeItem()
                    .Text($"Сформовано: {ReportFormatting.FormatTimestamp(report.Session.GeneratedAt)}  ·  Δ Облік = Скан − Облік («—» для нештучних/дробових)")
                    .FontSize(7.1f)
                    .FontColor(InkMuted);

                row.AutoItem().Text(t =>
                {
                    t.DefaultTextStyle(s => s.FontSize(7.2f).FontColor(InkMuted));
                    t.Span("Сторінка ");
                    t.CurrentPageNumber().Bold().FontColor(InkBlack);
                    t.Span(" з ");
                    t.TotalPages().Bold().FontColor(InkBlack);
                });
            });
    }

    private static string FormatShortAuditor(string name)
    {
        var trimmed = name.Trim();
        var atIndex = trimmed.IndexOf('@', StringComparison.Ordinal);
        return atIndex > 0 ? trimmed[..atIndex] : trimmed;
    }
}
