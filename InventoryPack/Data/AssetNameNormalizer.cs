using System.Text;
using System.Text.RegularExpressions;

namespace InventoryPack.Data;

public static partial class AssetNameNormalizer
{
    [GeneratedRegex(@"\s+")]
    private static partial Regex WhitespaceRegex();

    public static string NormalizeForComparison(string? name)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return string.Empty;
        }

        return NormalizeWhitespaceAndCase(name).TrimEnd('.', ',', ';', ':', '-', ' ');
    }

    public static string NormalizeWhitespaceAndCase(string value)
    {
        ArgumentNullException.ThrowIfNull(value);

        var normalized = value.Normalize(NormalizationForm.FormC);
        var collapsed = WhitespaceRegex().Replace(normalized, " ");
        return collapsed.Trim().ToLowerInvariant();
    }
}
