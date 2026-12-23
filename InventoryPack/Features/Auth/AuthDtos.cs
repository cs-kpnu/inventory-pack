namespace InventoryPack.Features.Auth;

public sealed record AuthUserDto(
    Guid Id,
    string Email,
    string? DisplayName,
    string Role,
    string? AvatarUrl = null);

public sealed record AuthMeResponse(
    bool Authenticated,
    AuthUserDto? User);

public sealed record AuthConfigResponse(
    string? GoogleClientId,
    bool DevBypassActive);

public sealed record GoogleLoginRequest(string Credential);
