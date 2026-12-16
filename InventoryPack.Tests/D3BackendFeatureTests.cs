using InventoryPack.Data;
using InventoryPack.Features.Auth;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Tests;

public sealed class D3BackendFeatureTests
{
    [Fact]
    public async Task EnsureSchemaUpgradesAddsAvatarUrlColumnIdempotentlyOnLegacySqliteDb()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();

        await using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = """
                CREATE TABLE "Users" (
                    "Id" TEXT NOT NULL PRIMARY KEY,
                    "Email" TEXT NOT NULL,
                    "DisplayName" TEXT NULL,
                    "Role" TEXT NOT NULL,
                    "IsActive" INTEGER NOT NULL,
                    "CreatedAt" TEXT NOT NULL
                );
                """;
            await cmd.ExecuteNonQueryAsync();
        }

        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite(connection)
            .Options;

        await using var db = new AppDbContext(options);

        await DatabaseStartupExtensions.EnsureSchemaUpgradesAsync(db);
        await DatabaseStartupExtensions.EnsureSchemaUpgradesAsync(db);

        var userColumns = await ReadColumnsAsync(connection, "Users");

        Assert.Contains("AvatarUrl", userColumns);
    }

    [Fact]
    public void NormalizeAvatarUrlValidatesSchemeAndLength()
    {
        Assert.Equal(
            "https://lh3.googleusercontent.com/a/photo.jpg",
            AuthEndpoints.NormalizeAvatarUrl("  https://lh3.googleusercontent.com/a/photo.jpg  "));
        Assert.Null(AuthEndpoints.NormalizeAvatarUrl(""));
        Assert.Null(AuthEndpoints.NormalizeAvatarUrl("javascript:alert(1)"));
        Assert.Null(AuthEndpoints.NormalizeAvatarUrl("https://example.com/" + new string('a', 1000)));
    }

    private static async Task<HashSet<string>> ReadColumnsAsync(SqliteConnection connection, string tableName)
    {
        HashSet<string> cols = new(StringComparer.OrdinalIgnoreCase);
        await using var cmd = connection.CreateCommand();
        cmd.CommandText = $"PRAGMA table_info(\"{tableName}\");";
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            cols.Add(reader.GetString(1));
        }

        return cols;
    }
}
