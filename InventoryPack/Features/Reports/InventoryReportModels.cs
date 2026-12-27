using InventoryPack.Data.Entities;
using InventoryPack.Features.Inventory;

namespace InventoryPack.Features.Reports;

public enum ReconciliationStatus
{
    Unlabeled,
    Matched,
    Discrepancy
}

public enum DiscrepancyReason
{
    MissingTags,
    PartiallyLabeled,
    Surplus
}

public enum InventoryReportSortBy
{
    Status,
    Code,
    Name
}

public static class ReconciliationStatusLabels
{
    public static string ToUkrainian(this ReconciliationStatus status)
    {
        return status switch
        {
            ReconciliationStatus.Unlabeled => "Без міток",
            ReconciliationStatus.Matched => "Збігається",
            ReconciliationStatus.Discrepancy => "Розбіжність",
            _ => status.ToString()
        };
    }

    public static string ToUkrainian(this DiscrepancyReason reason)
    {
        return reason switch
        {
            DiscrepancyReason.MissingTags => "Не знайдено мітки",
            DiscrepancyReason.PartiallyLabeled => "Неповне маркування",
            DiscrepancyReason.Surplus => "Надлишок",
            _ => reason.ToString()
        };
    }

    public static string ToUkrainian(this InventorySessionStatus status)
    {
        return status switch
        {
            InventorySessionStatus.Open => "Триває",
            InventorySessionStatus.Completed => "Завершено",
            _ => status.ToString()
        };
    }

    public static string ToUkrainian(this ScanOutcome outcome)
    {
        return outcome switch
        {
            ScanOutcome.Matched => "Знайдено",
            ScanOutcome.Duplicate => "Повторне сканування",
            ScanOutcome.OutOfScopeMvo => "Чужа МВО",
            ScanOutcome.OutOfScopeSubaccount => "Інший субрахунок",
            _ => outcome.ToString()
        };
    }

    public static string ToUkrainian(this InventoryReportSortBy sortBy)
    {
        return sortBy switch
        {
            InventoryReportSortBy.Status => "за статусом",
            InventoryReportSortBy.Code => "за субрахунком і кодом",
            InventoryReportSortBy.Name => "за назвою",
            _ => sortBy.ToString()
        };
    }
}

public sealed record InventoryReportOptions(
    bool ExcludeUnlabeled = true,
    bool OnlyDiscrepancies = false,
    bool IncludeMissingTags = true,
    bool IncludeOutOfScope = true,
    InventoryReportSortBy SortBy = InventoryReportSortBy.Status
);

public sealed record InventoryReportSessionInfo(
    Guid Id,
    string Title,
    string? ScopeMvo,
    string? ScopeSubaccount,
    IReadOnlyList<string> ScopeMvos,
    IReadOnlyList<string> ScopeSubaccounts,
    InventorySessionStatus Status,
    string CreatedByName,
    DateTime StartedAt,
    DateTime? CompletedAt,
    DateTime GeneratedAt
);

public sealed record InventoryReportSummary(
    int TotalInScopeItems,
    int LabeledItems,
    int UnlabeledItems,
    int MatchedItems,
    int DiscrepancyItems,
    int TotalRegisteredTags,
    int TotalMatchedScans,
    int MissingTagsCount,
    int OutOfScopeScansCount,
    int MissingTagsDiscrepancyItems = 0,
    int PartiallyLabeledDiscrepancyItems = 0,
    int SurplusDiscrepancyItems = 0,
    int UnconfirmedPrintMissingTagsCount = 0
);

public sealed record MissingRegisteredTagItem(
    Guid AssetId,
    string Payload,
    string Code,
    string Name,
    string Subaccount,
    string? RegisteredForMvo,
    DateTime AllocatedAt,
    DateTime? PrintConfirmedAt
);

public sealed record OutOfScopeScanReportItem(
    Guid ScanId,
    Guid AssetId,
    string Payload,
    string Code,
    string Name,
    string? RegisteredForMvo,
    ScanOutcome Outcome,
    string ScannedByName,
    DateTime ScannedAt
);

public sealed record InventoryReportRow(
    string? Mvo,
    string Subaccount,
    string Code,
    string Name,
    string? Unit,
    decimal ExpectedQuantity,
    bool IsCountableUnit,
    int RegisteredCount,
    int ScannedCount,
    decimal? Difference,
    ReconciliationStatus Status,
    IReadOnlyList<MissingRegisteredTagItem> MissingAssets,
    DiscrepancyReason? DiscrepancyReason = null
);

public sealed record InventoryReconciliationReport(
    InventoryReportSessionInfo Session,
    InventoryReportOptions Options,
    InventoryReportSummary Summary,
    IReadOnlyList<InventoryReportRow> Rows,
    IReadOnlyList<MissingRegisteredTagItem> MissingTags,
    IReadOnlyList<OutOfScopeScanReportItem> OutOfScopeScans
);
