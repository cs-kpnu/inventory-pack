using Google.Apis.Auth;
using InventoryPack.Data;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Auth;

public static partial class AuthEndpoints
{
    internal const int MaxAvatarUrlLength = 1000;

    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/auth")
            .WithTags("Auth")
            .AllowAnonymous();

        group.MapGet("/config", GetConfig)
            .WithSummary("Get public authentication configuration for the login page");

        group.MapGet("/me", GetMeAsync)
            .WithSummary("Get currently authenticated user session details");

        group.MapPost("/google", LoginWithGoogleAsync)
            .WithSummary("Validate a Google ID token and establish an authenticated cookie session");

        group.MapPost("/logout", (Delegate)LogoutAsync)
            .WithSummary("Sign out the current user session");

        return app;
    }

    private static IResult GetConfig(IConfiguration configuration, IHostEnvironment environment)
    {
        var googleClientId = AuthServiceExtensions.GetGoogleClientId(configuration);
        var devBypassActive = environment.IsDevelopment()
            && UserSeeder.NormalizeEmail(configuration["Auth:DevBypassEmail"]) is not null;

        return Results.Ok(new AuthConfigResponse(googleClientId, devBypassActive));
    }

    private static async Task<IResult> GetMeAsync(
        HttpContext httpContext,
        AppDbContext db,
        CancellationToken ct)
    {
        if (httpContext.User.Identity?.IsAuthenticated != true)
        {
            return Results.Ok(new AuthMeResponse(false, null));
        }

        var userId = httpContext.User.GetUserId();
        if (userId is null)
        {
            return Results.Ok(new AuthMeResponse(false, null));
        }

        var user = await db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == userId.Value && u.IsActive, ct);

        if (user is null)
        {
            return Results.Ok(new AuthMeResponse(false, null));
        }

        return Results.Ok(new AuthMeResponse(
            true,
            new AuthUserDto(user.Id, user.Email, user.DisplayName, user.Role.ToString(), NormalizeAvatarUrl(user.AvatarUrl))));
    }

    private static async Task<IResult> LoginWithGoogleAsync(
        GoogleLoginRequest request,
        AppDbContext db,
        IConfiguration configuration,
        HttpContext httpContext,
        ILoggerFactory loggerFactory,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Credential))
        {
            return Results.BadRequest(new { error = "Відсутній токен автентифікації Google." });
        }

        var clientId = AuthServiceExtensions.GetGoogleClientId(configuration);
        if (clientId is null)
        {
            return Results.Json(
                new { error = "Авторизацію через Google не налаштовано на сервері." },
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        GoogleJsonWebSignature.Payload payload;
        try
        {
            payload = await GoogleJsonWebSignature.ValidateAsync(
                request.Credential,
                new GoogleJsonWebSignature.ValidationSettings
                {
                    Audience = [clientId]
                });
        }
        catch (Exception ex) when (ex is InvalidJwtException
                                       or FormatException
                                       or ArgumentException
                                       or Newtonsoft.Json.JsonException
                                       or System.Text.Json.JsonException)
        {
            LogInvalidGoogleToken(loggerFactory.CreateLogger(typeof(AuthEndpoints)), ex);
            return Results.Json(
                new { error = "Недійсний або прострочений токен Google. Спробуйте увійти ще раз." },
                statusCode: StatusCodes.Status401Unauthorized);
        }

        if (!payload.EmailVerified)
        {
            return Results.Json(
                new { error = "Email облікового запису Google не підтверджено." },
                statusCode: StatusCodes.Status401Unauthorized);
        }

        var normalizedEmail = UserSeeder.NormalizeEmail(payload.Email);
        var user = normalizedEmail is null
            ? null
            : await db.Users.FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct);

        if (user is null || !user.IsActive)
        {
            return Results.Json(
                new { error = "Доступ заборонено. Ваш email не внесено до списку дозволених користувачів." },
                statusCode: StatusCodes.Status403Forbidden);
        }

        if (!string.IsNullOrWhiteSpace(payload.Subject))
        {
            var trimmedSubject = payload.Subject.Trim();
            var subject = trimmedSubject.Length > 128 ? trimmedSubject[..128] : trimmedSubject;

            if (user.GoogleSubject is not null)
            {
                if (!string.Equals(user.GoogleSubject, subject, StringComparison.Ordinal))
                {
                    return Results.Json(
                        new { error = "Доступ заборонено. Обліковий запис Google не відповідає профілю користувача." },
                        statusCode: StatusCodes.Status403Forbidden);
                }
            }
            else
            {
                var existingOwner = await db.Users
                    .FirstOrDefaultAsync(u => u.GoogleSubject == subject && u.Id != user.Id, ct);

                if (existingOwner is not null)
                {
                    if (existingOwner.IsActive)
                    {
                        return Results.Json(
                            new { error = "Доступ заборонено. Цей обліковий запис Google вже прив’язано до іншого активного користувача." },
                            statusCode: StatusCodes.Status403Forbidden);
                    }

                    existingOwner.GoogleSubject = null;
                    await db.SaveChangesAsync(ct);
                }

                user.GoogleSubject = subject;
            }
        }

        if (!string.IsNullOrWhiteSpace(payload.Name))
        {
            var trimmedName = payload.Name.Trim();
            user.DisplayName = trimmedName.Length > 150 ? trimmedName[..150] : trimmedName;
        }

        user.AvatarUrl = NormalizeAvatarUrl(payload.Picture);
        user.LastLoginAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);

        var principal = AuthServiceExtensions.CreatePrincipal(user, CookieAuthenticationDefaults.AuthenticationScheme);
        await httpContext.SignInAsync(
            CookieAuthenticationDefaults.AuthenticationScheme,
            principal,
            new AuthenticationProperties
            {
                IsPersistent = true,
                IssuedUtc = DateTimeOffset.UtcNow
            });

        return Results.Ok(new AuthUserDto(user.Id, user.Email, user.DisplayName, user.Role.ToString(), user.AvatarUrl));
    }

    private static async Task<NoContent> LogoutAsync(HttpContext httpContext)
    {
        await httpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        return TypedResults.NoContent();
    }

    internal static string? NormalizeAvatarUrl(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl))
        {
            return null;
        }

        var trimmed = rawUrl.Trim();
        if (trimmed.Length > MaxAvatarUrlLength)
        {
            return null;
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri)
            || !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
            || string.IsNullOrWhiteSpace(uri.Host))
        {
            return null;
        }

        var normalized = uri.AbsoluteUri;
        return normalized.Length <= MaxAvatarUrlLength ? normalized : null;
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Rejected invalid Google ID token during login.")]
    private static partial void LogInvalidGoogleToken(ILogger logger, Exception exception);
}
