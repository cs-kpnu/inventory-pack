namespace InventoryPack.Features.LedgerEntries;

public enum LedgerEntrySortBy
{
    RowNumber,
    Subaccount,
    Name,
    Mvo,
    Quantity
}

public enum SortDirection
{
    Asc,
    Desc
}

public record LedgerEntryListQuery(
    string? Search = null,
    LedgerEntryStatus? Status = null,
    IReadOnlyList<string>? Mvos = null,
    IReadOnlyList<string>? Subaccounts = null,
    LedgerEntrySortBy SortBy = LedgerEntrySortBy.RowNumber,
    SortDirection SortDir = SortDirection.Asc,
    int Page = 1,
    int PageSize = 25,
    LedgerEntryPrintStatus? PrintStatus = null
);
