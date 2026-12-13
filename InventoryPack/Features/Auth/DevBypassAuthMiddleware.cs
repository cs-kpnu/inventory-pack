using System.Security.Claims;
using InventoryPack.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Auth;

public sealed class DevBypassAuthMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context, AppDbContext db, IConfiguration configuration)
    {
        if (context.User.Identity?.IsAuthenticated != true)
        {
            var normalizedEmail = UserSeeder.NormalizeEmail(configuration["Auth:DevBypassEmail"]);
            if (normalizedEmail is not null)
            {
                var user = await db.Users
                    .AsNoTracking()
                    .FirstOrDefaultAsync(
                        u => u.Email == normalizedEmail && u.IsActive,
                        context.RequestAborted);

                if (user is not null)
                {
                    Claim[] claims =
                    [
                        new(ClaimTypes.NameIdentifier, user.Id.ToString()),
                        new(ClaimTypes.Email, user.Email),
                        new(ClaimTypes.Name, user.DisplayName ?? user.Email),
                        new(ClaimTypes.Role, user.Role.ToString())
                    ];

                    context.User = new ClaimsPrincipal(new ClaimsIdentity(claims, "DevBypass"));
                }
            }
        }

        await next(context);
    }
}
