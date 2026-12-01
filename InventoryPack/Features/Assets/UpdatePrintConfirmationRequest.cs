namespace InventoryPack.Features.Assets;

public record UpdatePrintConfirmationRequest(IReadOnlyList<Guid>? AssetIds, bool? Printed);

public record AssetPrintConfirmationDto(Guid Id, DateTime? PrintConfirmedAt);
