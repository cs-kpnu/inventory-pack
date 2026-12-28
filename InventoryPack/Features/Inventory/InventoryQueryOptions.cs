namespace InventoryPack.Features.Inventory;

public enum InventoryReconciliationStatus
{
    Missing,
    Partial,
    Found,
    Unlabeled
}

public enum InventoryReconciliationSortBy
{
    Status,
    Code,
    Progress,
    Name,
    Mvo,
    Subaccount,
    Quantity
}

public enum InventoryScanFeedOutcomeFilter
{
    Matched,
    OutOfScope
}

public enum InventoryScanFeedSortBy
{
    ScannedAt
}

public enum InventorySortDirection
{
    Asc,
    Desc
}

public record InventoryReconciliationListQuery(
    string? Search = null,
    InventoryReconciliationStatus? Status = null,
    IReadOnlyList<string>? Mvos = null,
    IReadOnlyList<string>? Subaccounts = null,
    InventoryReconciliationSortBy SortBy = InventoryReconciliationSortBy.Status,
    InventorySortDirection SortDir = InventorySortDirection.Desc,
    int Page = 1,
    int PageSize = 25
);

public record InventoryScanFeedQuery(
    string? Search = null,
    InventoryScanFeedOutcomeFilter? Outcome = null,
    IReadOnlyList<string>? Scanners = null,
    IReadOnlyList<string>? Mvos = null,
    IReadOnlyList<string>? Subaccounts = null,
    InventoryScanFeedSortBy SortBy = InventoryScanFeedSortBy.ScannedAt,
    InventorySortDirection SortDir = InventorySortDirection.Desc,
    int Page = 1,
    int PageSize = 25
);
