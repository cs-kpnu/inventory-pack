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
    string? Subaccount = null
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
