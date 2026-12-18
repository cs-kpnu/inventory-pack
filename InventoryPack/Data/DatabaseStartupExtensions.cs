using InventoryPack.Features.Auth;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace InventoryPack.Data;

public static class DatabaseStartupExtensions
{
    private const string PostgresFunctionsSql = """
        CREATE OR REPLACE FUNCTION contains_ignore_case(source text, pattern text)
        RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
            SELECT source IS NOT NULL AND pattern IS NOT NULL
               AND position(lower(pattern) in lower(source)) > 0;
        $$;

        CREATE OR REPLACE FUNCTION equals_ignore_case(a text, b text)
        RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
            SELECT a IS NOT NULL AND b IS NOT NULL
               AND btrim(a) <> '' AND btrim(b) <> ''
               AND lower(btrim(a)) = lower(btrim(b));
        $$;
        """;

    public static IServiceCollection AddApplicationDatabase(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        var databaseUrl = Environment.GetEnvironmentVariable("DATABASE_URL");

        if (!string.IsNullOrWhiteSpace(databaseUrl))
        {
            var connectionString = BuildPostgresConnectionString(databaseUrl);
            services.AddDbContext<AppDbContext>(options => options.UseNpgsql(connectionString));
        }
        else
        {
            var sqliteConnectionString = configuration.GetConnectionString("DefaultConnection")
                ?? "Data Source=inventory.db";
            services.AddDbContext<AppDbContext>(options => options.UseSqlite(sqliteConnectionString));
        }

        return services;
    }

    public static async Task InitializeDatabaseAsync(this WebApplication app)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        await db.Database.EnsureCreatedAsync();

        if (db.Database.IsNpgsql())
        {
            await db.Database.ExecuteSqlRawAsync(PostgresFunctionsSql);
        }

        await UserSeeder.SeedAsync(db, app.Configuration, app.Environment.IsDevelopment());
    }

    internal static string BuildPostgresConnectionString(string databaseUrl)
    {
        var trimmed = databaseUrl.Trim();
        if (!trimmed.StartsWith("postgres://", StringComparison.OrdinalIgnoreCase) &&
            !trimmed.StartsWith("postgresql://", StringComparison.OrdinalIgnoreCase))
        {
            return trimmed;
        }

        var uri = new Uri(trimmed);
        var userInfo = uri.UserInfo.Split(':', 2);
        var username = userInfo.Length > 0 && !string.IsNullOrEmpty(userInfo[0])
            ? Uri.UnescapeDataString(userInfo[0])
            : null;
        var password = userInfo.Length > 1
            ? Uri.UnescapeDataString(userInfo[1])
            : null;
        var database = Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/'));

        var builder = new NpgsqlConnectionStringBuilder
        {
            Host = uri.Host,
            Port = uri.Port > 0 ? uri.Port : 5432,
            Database = database,
            Username = username,
            Password = password,
            SslMode = SslMode.Require
        };

        if (!string.IsNullOrEmpty(uri.Query))
        {
            var queryParams = QueryHelpers.ParseQuery(uri.Query);
            if (queryParams.TryGetValue("sslmode", out var sslModeValues) &&
                TryParseSslMode(sslModeValues.ToString(), out var sslMode))
            {
                builder.SslMode = sslMode;
            }
        }

        return builder.ConnectionString;
    }

    private static bool TryParseSslMode(string value, out SslMode sslMode)
    {
        var normalized = value.Trim().Replace("-", string.Empty, StringComparison.Ordinal);
        return Enum.TryParse(normalized, ignoreCase: true, out sslMode);
    }
}
