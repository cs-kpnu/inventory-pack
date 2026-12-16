using System.Security.Claims;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Auth;

public static class AuthServiceExtensions
{
    public const string AdminOnlyPolicy = "AdminOnly";

    public static IServiceCollection AddAppAuth(
        this IServiceCollection services,
        IHostEnvironment environment)
    {
        services
            .AddDataProtection()
            .SetApplicationName("InventoryPack")
            .PersistKeysToDbContext<AppDbContext>();

        services
            .AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
            .AddCookie(options =>
            {
                options.Cookie.Name = "ua_auth";
                options.Cookie.HttpOnly = true;
                options.Cookie.SameSite = SameSiteMode.Lax;
                options.Cookie.SecurePolicy = environment.IsDevelopment()
                    ? CookieSecurePolicy.SameAsRequest
                    : CookieSecurePolicy.Always;
                options.ExpireTimeSpan = TimeSpan.FromDays(14);
                options.SlidingExpiration = true;

                options.Events.OnRedirectToLogin = context =>
                {
                    context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                    return context.Response.WriteAsJsonAsync(new { error = "Необхідно увійти в систему." });
                };

                options.Events.OnRedirectToAccessDenied = context =>
                {
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    return context.Response.WriteAsJsonAsync(new { error = "Недостатньо прав для виконання цієї дії." });
                };

                options.Events.OnValidatePrincipal = ValidatePrincipalAsync;
            });

        services
            .AddAuthorizationBuilder()
            .AddPolicy(AdminOnlyPolicy, policy =>
                policy.RequireAuthenticatedUser().RequireRole(nameof(UserRole.Admin)));

        return services;
    }

    public static string? GetGoogleClientId(IConfiguration configuration)
    {
        var raw = configuration["GOOGLE_CLIENT_ID"];
        if (string.IsNullOrWhiteSpace(raw))
        {
            raw = configuration["Auth:GoogleClientId"];
        }

        return string.IsNullOrWhiteSpace(raw) ? null : raw.Trim();
    }

    public static ClaimsPrincipal CreatePrincipal(AppUser user, string authenticationScheme)
    {
        Claim[] claims =
        [
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new(ClaimTypes.Email, user.Email),
            new(ClaimTypes.Name, user.DisplayName ?? user.Email),
            new(ClaimTypes.Role, user.Role.ToString())
        ];

        return new ClaimsPrincipal(new ClaimsIdentity(claims, authenticationScheme));
    }

    private static async Task ValidatePrincipalAsync(CookieValidatePrincipalContext context)
    {
        var userId = context.Principal?.GetUserId();
        if (userId is null)
        {
            context.RejectPrincipal();
            await context.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return;
        }

        var db = context.HttpContext.RequestServices.GetRequiredService<AppDbContext>();
        var user = await db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == userId.Value, context.HttpContext.RequestAborted);

        if (user is null || !user.IsActive)
        {
            context.RejectPrincipal();
            await context.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return;
        }

        var currentRole = context.Principal?.FindFirstValue(ClaimTypes.Role);
        var currentEmail = context.Principal?.FindFirstValue(ClaimTypes.Email);
        var currentName = context.Principal?.FindFirstValue(ClaimTypes.Name);
        var expectedRole = user.Role.ToString();
        var expectedName = user.DisplayName ?? user.Email;

        if (!string.Equals(currentRole, expectedRole, StringComparison.Ordinal) ||
            !string.Equals(currentEmail, user.Email, StringComparison.Ordinal) ||
            !string.Equals(currentName, expectedName, StringComparison.Ordinal))
        {
            context.ReplacePrincipal(CreatePrincipal(user, CookieAuthenticationDefaults.AuthenticationScheme));
            context.ShouldRenew = true;
        }
    }
}
