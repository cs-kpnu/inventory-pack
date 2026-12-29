using System.Security.Claims;
using InventoryPack.Data.Entities;

namespace InventoryPack.Features.Auth;

public static class ClaimsPrincipalExtensions
{
    public static Guid? GetUserId(this ClaimsPrincipal principal)
    {
        var rawId = principal.FindFirstValue(ClaimTypes.NameIdentifier);
        if (Guid.TryParse(rawId, out var userId) && userId != Guid.Empty)
        {
            return userId;
        }

        return null;
    }

    public static Guid GetRequiredUserId(this ClaimsPrincipal principal)
    {
        return principal.GetUserId()
            ?? throw new InvalidOperationException("Authenticated user ID claim is missing or invalid.");
    }

    public static bool IsAdmin(this ClaimsPrincipal user) =>
        user.IsInRole(nameof(UserRole.Admin));
}
