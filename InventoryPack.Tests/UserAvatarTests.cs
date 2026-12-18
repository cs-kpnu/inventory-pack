using InventoryPack.Data;
using InventoryPack.Features.Auth;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Tests;

public sealed class UserAvatarTests
{
    [Fact]
    public async Task EnsureSchemaUpgradesAddsAvatarUrlIdempotentlyOnLegacySqliteDb()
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

        HashSet<string> columns = new(StringComparer.OrdinalIgnoreCase);
        await using (var pragmaCmd = connection.CreateCommand())
        {
            pragmaCmd.CommandText = "PRAGMA table_info(\"Users\");";
            await using var reader = await pragmaCmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                columns.Add(reader.GetString(1));
            }
        }

        Assert.Contains("AvatarUrl", columns);
    }

    [Fact]
    public void NormalizeAvatarUrlAcceptsValidHttpsAndTrimsWhitespace()
    {
        var result = AuthEndpoints.NormalizeAvatarUrl("  https://lh3.googleusercontent.com/a/photo=s96-c  ");
        Assert.Equal("https://lh3.googleusercontent.com/a/photo=s96-c", result);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("http://example.com/avatar.png")]
    [InlineData("javascript:alert(1)")]
    [InlineData("data:image/png;base64,AAAA")]
    [InlineData("/relative/path.png")]
    public void NormalizeAvatarUrlRejectsInvalidSchemesAndEmptyValues(string? input)
    {
        Assert.Null(AuthEndpoints.NormalizeAvatarUrl(input));
    }

    [Fact]
    public void NormalizeAvatarUrlRejectsUrlsLongerThanMaxLength()
    {
        var tooLong = "https://example.com/" + new string('a', AuthEndpoints.MaxAvatarUrlLength);
        Assert.Null(AuthEndpoints.NormalizeAvatarUrl(tooLong));
    }
}
