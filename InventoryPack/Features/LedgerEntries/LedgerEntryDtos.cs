using InventoryPack.Features.Assets;

namespace InventoryPack.Features.LedgerEntries;

public record LedgerEntryCodeDto(
    Guid Id,
    string Code,
    int GroupRegisteredAssetCount,
    int MvoRegisteredAssetCount,
    int UnassignedAssetCount,
    int SourceRowCount
);

public record LedgerEntrySummaryDto(
    Guid Id,
    int SourceRowNumber,
    string Name,
    decimal Quantity,
    string? Unit,
    string? Mvo,
    string Subaccount,
    IReadOnlyList<LedgerEntryCodeDto> Codes
);

public record LedgerEntryStatusCounts(
    int All,
    int Unregistered,
    int Partial,
    int Registered
);

public record LedgerEntryPrintStatusCounts(
    int All,
    int Unprinted,
    int Partial,
    int Printed
);

public record LedgerEntryListResponse(
    IReadOnlyList<LedgerEntrySummaryDto> Items,
    int Page,
    int PageSize,
    int TotalCount,
    bool HasRejectedRows,
    LedgerEntryStatusCounts StatusCounts,
    LedgerEntryPrintStatusCounts PrintStatusCounts
);

public record LedgerEntryDetailCodeDto(
    Guid Id,
    string Code,
    int GroupRegisteredAssetCount,
    int MvoRegisteredAssetCount,
    int UnassignedAssetCount,
    int SourceRowCount,
    IReadOnlyList<RegisteredAssetDto> Assets
);

public record LedgerEntryDetailDto(
    Guid Id,
    int SourceRowNumber,
    string SourceTitle,
    string Name,
    decimal Quantity,
    string? Unit,
    string? Mvo,
    string Subaccount,
    IReadOnlyList<LedgerEntryDetailCodeDto> Codes
);

public record MvoSummaryDto(
    string Mvo,
    int LedgerEntryCount
);

public record SubaccountSummaryDto(
    string Subaccount,
    int LedgerEntryCount
);
