namespace InventoryPack.Features.Printing;

public static class TagPayloadFormatter
{
    public static string Format(Guid assetId)
    {
        return $"UA1:{assetId:N}".ToUpperInvariant();
    }

    public static bool TryParse(string? rawPayload, out Guid assetId)
    {
        assetId = Guid.Empty;
        if (string.IsNullOrWhiteSpace(rawPayload))
        {
            return false;
        }

        var trimmed = rawPayload.Trim();
        if (!trimmed.StartsWith("UA1:", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var hexPart = trimmed.AsSpan(4);
        if (hexPart.Length != 32)
        {
            return false;
        }

        return Guid.TryParseExact(hexPart, "N", out assetId) && assetId != Guid.Empty;
    }
}
