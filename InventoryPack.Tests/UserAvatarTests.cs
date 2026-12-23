using InventoryPack.Features.Auth;

namespace InventoryPack.Tests;

public sealed class UserAvatarTests
{
    [Theory]
    [InlineData("  https://lh3.googleusercontent.com/a/photo=s96-c  ", "https://lh3.googleusercontent.com/a/photo=s96-c")]
    [InlineData("HTTPS://Example.COM/a/photo.png", "https://example.com/a/photo.png")]
    public void NormalizeAvatarUrlAcceptsValidHttpsAndNormalizes(string input, string expected)
    {
        Assert.Equal(expected, AuthEndpoints.NormalizeAvatarUrl(input));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("http://example.com/avatar.png")]
    [InlineData("javascript:alert(1)")]
    [InlineData("data:image/png;base64,AAAA")]
    [InlineData("/relative/path.png")]
    [InlineData("//example.com/protocol-relative.png")]
    [InlineData("https://")]
    public void NormalizeAvatarUrlRejectsInvalidSchemesAndEmptyValues(string? input)
    {
        Assert.Null(AuthEndpoints.NormalizeAvatarUrl(input));
    }

    [Fact]
    public void NormalizeAvatarUrlEnforcesExactMaxLengthBoundary()
    {
        const string prefix = "https://example.com/";
        var exactMax = prefix + new string('a', AuthEndpoints.MaxAvatarUrlLength - prefix.Length);
        var oneOverMax = exactMax + 'a';

        Assert.Equal(AuthEndpoints.MaxAvatarUrlLength, exactMax.Length);
        Assert.Equal(exactMax, AuthEndpoints.NormalizeAvatarUrl(exactMax));
        Assert.Null(AuthEndpoints.NormalizeAvatarUrl(oneOverMax));
    }
}
