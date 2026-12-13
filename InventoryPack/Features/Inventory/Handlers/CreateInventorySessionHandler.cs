using InventoryPack.Data;
using InventoryPack.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public abstract record CreateInventorySessionResult
{
    public sealed record Success(InventorySessionSummaryDto Session) : CreateInventorySessionResult;

    public sealed record BadRequest(string Message) : CreateInventorySessionResult;
}

public sealed class CreateInventorySessionHandler(AppDbContext db)
{
    private const int MaxTitleLength = 200;
    private const int MaxSubaccountLength = 32;

    public async Task<CreateInventorySessionResult> HandleAsync(
        CreateInventorySessionRequest request,
        Guid createdByUserId,
        CancellationToken ct = default)
    {
        var title = request.Title?.Trim();
        if (string.IsNullOrWhiteSpace(title))
        {
            return new CreateInventorySessionResult.BadRequest("Назва сесії інвентаризації є обов'язковою.");
        }

        if (title.Length > MaxTitleLength)
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Назва сесії не може перевищувати {MaxTitleLength} символів.");
        }

        var scopeMvo = MvoNormalizer.Normalize(request.ScopeMvo);
        if (scopeMvo is { Length: > MvoNormalizer.MaxLength })
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Поле МВО не може перевищувати {MvoNormalizer.MaxLength} символів.");
        }

        var scopeSubaccount = string.IsNullOrWhiteSpace(request.ScopeSubaccount)
            ? null
            : request.ScopeSubaccount.Trim();

        if (scopeSubaccount is { Length: > MaxSubaccountLength })
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Поле субрахунку не може перевищувати {MaxSubaccountLength} символів.");
        }

        var creator = await db.Users
            .AsNoTracking()
            .Where(u => u.Id == createdByUserId)
            .Select(u => new { u.DisplayName, u.Email })
            .FirstOrDefaultAsync(ct);

        if (creator is null)
        {
            return new CreateInventorySessionResult.BadRequest("Поточного користувача не знайдено в системі.");
        }

        var session = new InventorySession
        {
            Title = title,
            ScopeMvo = scopeMvo,
            ScopeSubaccount = scopeSubaccount,
            Status = InventorySessionStatus.Open,
            CreatedByUserId = createdByUserId,
            StartedAt = DateTime.UtcNow
        };

        db.InventorySessions.Add(session);
        await db.SaveChangesAsync(ct);

        var registeredInScopeAssets = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
            db,
            session.ScopeMvo,
            session.ScopeSubaccount,
            ct);

        var dto = new InventorySessionSummaryDto(
            session.Id,
            session.Title,
            session.ScopeMvo,
            session.ScopeSubaccount,
            session.Status.ToString(),
            InventoryScopeEvaluator.FormatUserName(creator.DisplayName, creator.Email),
            InventoryScopeEvaluator.SpecifyUtc(session.StartedAt),
            InventoryScopeEvaluator.SpecifyUtc(session.CompletedAt),
            TotalScans: 0,
            MatchedScans: 0,
            OutOfScopeScans: 0,
            RegisteredInScopeAssets: registeredInScopeAssets);

        return new CreateInventorySessionResult.Success(dto);
    }
}
