namespace InventoryPack.Features.Inventory;

public enum ScanOutcome
{
    Matched,
    Duplicate,
    OutOfScopeMvo,
    OutOfScopeSubaccount
}

public record CreateInventorySessionRequest(
    string Title,
    string? ScopeMvo = null,
    string? ScopeSubaccount = null,
    IReadOnlyList<string>? ScopeMvos = null,
    IReadOnlyList<string>? ScopeSubaccounts = null
);

public record InventorySessionSummaryDto(
    Guid Id,
    string Title,
    string? ScopeMvo,
    string? ScopeSubaccount,
    IReadOnlyList<string> ScopeMvos,
    IReadOnlyList<string> ScopeSubaccounts,
    string Status,
    string CreatedByName,
    DateTime StartedAt,
    DateTime? CompletedAt,
    int TotalScans,
    int MatchedScans,
    int OutOfScopeScans,
    int RegisteredInScopeAssets = 0,
    int ExpectedLedgerRows = 0
);

public record InventoryScanItemDto(
    Guid ScanId,
    Guid AssetId,
    string Payload,
    string Code,
    string Name,
    string? RegisteredForMvo,
    string Outcome,
    string ScannedByName,
    DateTime ScannedAt,
    string? Subaccount = null,
    Guid ScannedByUserId = default
);

public record InventorySessionDetailDto(
    Guid Id,
    string Title,
    string? ScopeMvo,
    string? ScopeSubaccount,
    IReadOnlyList<string> ScopeMvos,
    IReadOnlyList<string> ScopeSubaccounts,
    string Status,
    string CreatedByName,
    DateTime StartedAt,
    DateTime? CompletedAt,
    int ExpectedLedgerRows,
    int RegisteredInScopeAssets,
    int MatchedScans,
    int OutOfScopeScans,
    IReadOnlyList<InventoryScanItemDto> Scans
);

public record RecordInventoryScanRequest(string Payload);

public record RecordInventoryScanResponse(
    string Outcome,
    InventoryScanItemDto Scan
);

public record InventorySessionProgressSummaryDto(
    Guid Id,
    string Title,
    string? ScopeMvo,
    string? ScopeSubaccount,
    IReadOnlyList<string> ScopeMvos,
    IReadOnlyList<string> ScopeSubaccounts,
    string Status,
    string CreatedByName,
    DateTime StartedAt,
    DateTime? CompletedAt,
    int ExpectedLedgerRows,
    int RegisteredInScopeAssets,
    int MatchedScans,
    int OutOfScopeScans,
    int TotalScans
);

public record InventoryFacetOptionDto(
    string Value,
    int Count
);

public record InventoryReconciliationCodeDto(
    Guid CodeGroupId,
    string Code,
    int RegisteredTagCount,
    int ScannedTagCount,
    int SourceRowCount
);

public record InventoryReconciliationItemDto(
    Guid LedgerEntryId,
    int SourceRowNumber,
    string Name,
    string? Mvo,
    string Subaccount,
    decimal Quantity,
    string? Unit,
    string Status,
    int RegisteredTagCount,
    int ScannedTagCount,
    IReadOnlyList<InventoryReconciliationCodeDto> Codes
);

public record InventoryReconciliationStatusCountsDto(
    int All,
    int Missing,
    int Partial,
    int Found,
    int Unlabeled
);

public record InventoryReconciliationFacetsDto(
    IReadOnlyList<InventoryFacetOptionDto> Mvos,
    IReadOnlyList<InventoryFacetOptionDto> Subaccounts
);

public record InventoryReconciliationListResponse(
    InventorySessionProgressSummaryDto Session,
    IReadOnlyList<InventoryReconciliationItemDto> Items,
    int Page,
    int PageSize,
    int TotalCount,
    InventoryReconciliationStatusCountsDto StatusCounts,
    InventoryReconciliationFacetsDto Facets
);

public record InventoryItemTagDto(
    Guid AssetId,
    string Payload,
    bool IsScanned,
    string? ScannedByName,
    DateTime? ScannedAt,
    Guid? ScanId = null,
    Guid? ScannedByUserId = null
);

public record InventoryItemCodeTagsDto(
    Guid CodeGroupId,
    string Code,
    int SourceRowCount,
    int RegisteredTagCount,
    int ScannedTagCount,
    IReadOnlyList<InventoryItemTagDto> Assets
);

public record InventoryItemTagsResponse(
    Guid LedgerEntryId,
    IReadOnlyList<InventoryItemCodeTagsDto> Codes
);

public record InventoryScanFeedItemDto(
    Guid ScanId,
    Guid AssetId,
    Guid? LedgerEntryId,
    string Payload,
    string Code,
    string Name,
    string? ActualMvo,
    string? Subaccount,
    string Outcome,
    string ScannedByName,
    DateTime ScannedAt,
    Guid ScannedByUserId = default
);

public record InventoryScanOutcomeCountsDto(
    int All,
    int Matched,
    int OutOfScope
);

public record InventoryScanFeedFacetsDto(
    IReadOnlyList<InventoryFacetOptionDto> Scanners,
    IReadOnlyList<InventoryFacetOptionDto> Mvos,
    IReadOnlyList<InventoryFacetOptionDto> Subaccounts
);

public record InventoryScanFeedResponse(
    InventorySessionProgressSummaryDto Session,
    IReadOnlyList<InventoryScanFeedItemDto> Items,
    int Page,
    int PageSize,
    int TotalCount,
    InventoryScanOutcomeCountsDto OutcomeCounts,
    InventoryScanFeedFacetsDto Facets
);
