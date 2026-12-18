using System.Data;
using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Auth;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Tests;

public sealed class UserAvatarTests
{
    [Fact]
    public async Task EnsureSchemaUpgradesAddsAvatarUrlIdempotentlyAndSupportsEfReadWrite()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        await CreateLegacyUsersTableAsync(connection);

        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite(connection)
            .Options;

        await using var db = new AppDbContext(options);

        await DatabaseStartupExtensions.EnsureSchemaUpgradesAsync(db);
        await DatabaseStartupExtensions.EnsureSchemaUpgradesAsync(db);

        var userId = Guid.NewGuid();
        db.Users.Add(new AppUser
        {
            Id = userId,
            Email = "avatar-test@kpnu.edu.ua",
            DisplayName = "Avatar Test",
            AvatarUrl = "https://lh3.googleusercontent.com/a/photo",
            Role = UserRole.Operator,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var loaded = await db.Users.AsNoTracking().SingleAsync(u => u.Id == userId);
        Assert.Equal("https://lh3.googleusercontent.com/a/photo", loaded.AvatarUrl);
    }

    [Fact]
    public async Task EnsureSchemaUpgradesOpensAndClosesClosedSqliteConnection()
    {
        var dbPath = Path.Combine(Path.GetTempPath(), $"inventorypack-avatar-test-{Guid.NewGuid():N}.db");
        try
        {
            await using (var setupConn = new SqliteConnection($"Data Source={dbPath}"))
            {
                await setupConn.OpenAsync();
                await CreateLegacyUsersTableAsync(setupConn);
            }

            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseSqlite($"Data Source={dbPath}")
                .Options;

            await using var db = new AppDbContext(options);
            Assert.Equal(ConnectionState.Closed, db.Database.GetDbConnection().State);

            await DatabaseStartupExtensions.EnsureSchemaUpgradesAsync(db);

            Assert.Equal(ConnectionState.Closed, db.Database.GetDbConnection().State);

            await using var verifyConn = new SqliteConnection($"Data Source={dbPath}");
            await verifyConn.OpenAsync();
            var columns = await ReadColumnsAsync(verifyConn, "Users");
            Assert.Contains("AvatarUrl", columns);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            if (File.Exists(dbPath))
            {
                File.Delete(dbPath);
            }
        }
    }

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

    private static async Task CreateLegacyUsersTableAsync(SqliteConnection connection)
    {
        await using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE "Users" (
                "Id" TEXT NOT NULL PRIMARY KEY,
                "Email" TEXT NOT NULL,
                "GoogleSubject" TEXT NULL,
                "DisplayName" TEXT NULL,
                "Role" TEXT NOT NULL,
                "IsActive" INTEGER NOT NULL,
                "CreatedAt" TEXT NOT NULL,
                "LastLoginAt" TEXT NULL
            );
            """;
        await cmd.ExecuteNonQueryAsync();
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
