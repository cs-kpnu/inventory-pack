using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Auth;

public static class UserSeeder
{
    private static readonly char[] EmailSeparators = [',', ';'];

    public static async Task SeedAsync(
        AppDbContext db,
        IConfiguration configuration,
        bool isDevelopment,
        CancellationToken ct = default)
    {
        var configuredUsers = new Dictionary<string, UserRole>(StringComparer.Ordinal);

        foreach (var email in ReadConfiguredEmails(configuration, "OPERATOR_EMAILS", "Auth:OperatorEmails"))
        {
            configuredUsers[email] = UserRole.Operator;
        }

        foreach (var email in ReadConfiguredEmails(configuration, "ADMIN_EMAILS", "Auth:AdminEmails"))
        {
            configuredUsers[email] = UserRole.Admin;
        }

        if (isDevelopment)
        {
            var devBypassEmail = NormalizeEmail(configuration["Auth:DevBypassEmail"]);
            if (devBypassEmail is not null)
            {
                configuredUsers[devBypassEmail] = UserRole.Admin;
            }
        }

        if (configuredUsers.Count == 0)
        {
            return;
        }

        var existingUsers = await db.Users.ToListAsync(ct);
        var existingByEmail = existingUsers.ToDictionary(u => u.Email, StringComparer.Ordinal);
        var now = DateTime.UtcNow;

        foreach (var (email, role) in configuredUsers)
        {
            if (existingByEmail.TryGetValue(email, out var existing))
            {
                existing.Role = role;
                existing.IsActive = true;
            }
            else
            {
                db.Users.Add(new AppUser
                {
                    Email = email,
                    Role = role,
                    IsActive = true,
                    CreatedAt = now
                });
            }
        }

        foreach (var existing in existingUsers)
        {
            if (!configuredUsers.ContainsKey(existing.Email))
            {
                existing.IsActive = false;
            }
        }

        await db.SaveChangesAsync(ct);
    }

    private static IEnumerable<string> ReadConfiguredEmails(
        IConfiguration configuration,
        string envKey,
        string configSectionPath)
    {
        var rawEnv = configuration[envKey];
        if (!string.IsNullOrWhiteSpace(rawEnv))
        {
            foreach (var part in rawEnv.Split(EmailSeparators, StringSplitOptions.RemoveEmptyEntries))
            {
                var normalized = NormalizeEmail(part);
                if (normalized is not null)
                {
                    yield return normalized;
                }
            }
        }

        var section = configuration.GetSection(configSectionPath);
        if (!string.IsNullOrWhiteSpace(section.Value))
        {
            foreach (var part in section.Value.Split(EmailSeparators, StringSplitOptions.RemoveEmptyEntries))
            {
                var normalized = NormalizeEmail(part);
                if (normalized is not null)
                {
                    yield return normalized;
                }
            }
        }

        foreach (var child in section.GetChildren())
        {
            var normalized = NormalizeEmail(child.Value);
            if (normalized is not null)
            {
                yield return normalized;
            }
        }
    }

    internal static string? NormalizeEmail(string? rawEmail)
    {
        if (string.IsNullOrWhiteSpace(rawEmail))
        {
            return null;
        }

        return rawEmail.Trim().ToLowerInvariant();
    }
}
