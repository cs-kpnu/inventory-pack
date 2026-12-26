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

        if (request.ScopeMvos is { Count: > InventoryScope.MaxItemsPerDimension })
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Кількість обраних МВО не може перевищувати {InventoryScope.MaxItemsPerDimension}.");
        }

        if (request.ScopeSubaccounts is { Count: > InventoryScope.MaxItemsPerDimension })
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Кількість обраних субрахунків не може перевищувати {InventoryScope.MaxItemsPerDimension}.");
        }

        var normalizedLegacyMvo = MvoNormalizer.Normalize(request.ScopeMvo);
        if (normalizedLegacyMvo is { Length: > MvoNormalizer.MaxLength })
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Поле МВО не може перевищувати {MvoNormalizer.MaxLength} символів.");
        }

        var normalizedLegacySubaccount = MvoNormalizer.Normalize(request.ScopeSubaccount);
        if (normalizedLegacySubaccount is { Length: > MaxSubaccountLength })
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Поле субрахунку не може перевищувати {MaxSubaccountLength} символів.");
        }

        if (normalizedLegacyMvo is not null && request.ScopeMvos is { Count: > 0 })
        {
            var normalizedArrayMvos = InventoryScope.NormalizeList(request.ScopeMvos);
            if (normalizedArrayMvos.Count != 1 || !MvoNormalizer.Equals(normalizedArrayMvos[0], normalizedLegacyMvo))
            {
                return new CreateInventorySessionResult.BadRequest(
                    "Поля scopeMvo та scopeMvos не можуть суперечити одне одному.");
            }
        }

        if (normalizedLegacySubaccount is not null && request.ScopeSubaccounts is { Count: > 0 })
        {
            var normalizedArraySubaccounts = InventoryScope.NormalizeList(request.ScopeSubaccounts);
            if (normalizedArraySubaccounts.Count != 1 || !MvoNormalizer.Equals(normalizedArraySubaccounts[0], normalizedLegacySubaccount))
            {
                return new CreateInventorySessionResult.BadRequest(
                    "Поля scopeSubaccount та scopeSubaccounts не можуть суперечити одне одному.");
            }
        }

        var scope = InventoryScope.Create(
            request.ScopeMvos,
            request.ScopeSubaccounts,
            request.ScopeMvo,
            request.ScopeSubaccount);

        if (scope.Mvos.Count > InventoryScope.MaxItemsPerDimension)
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Кількість обраних МВО не може перевищувати {InventoryScope.MaxItemsPerDimension}.");
        }

        if (scope.Mvos.Any(m => m.Length > MvoNormalizer.MaxLength))
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Поле МВО не може перевищувати {MvoNormalizer.MaxLength} символів.");
        }

        if (scope.Subaccounts.Count > InventoryScope.MaxItemsPerDimension)
        {
            return new CreateInventorySessionResult.BadRequest(
                $"Кількість обраних субрахунків не може перевищувати {InventoryScope.MaxItemsPerDimension}.");
        }

        if (scope.Subaccounts.Any(s => s.Length > MaxSubaccountLength))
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
            ScopeMvo = scope.SingleMvo,
            ScopeSubaccount = scope.SingleSubaccount,
            ScopeMvosJson = scope.SerializeMvos(),
            ScopeSubaccountsJson = scope.SerializeSubaccounts(),
            Status = InventorySessionStatus.Open,
            CreatedByUserId = createdByUserId,
            StartedAt = DateTime.UtcNow
        };

        db.InventorySessions.Add(session);
        await db.SaveChangesAsync(ct);

        var registeredInScopeAssets = await InventoryScopeEvaluator.CountRegisteredInScopeAssetsAsync(
            db,
            scope,
            ct);
        var expectedLedgerRows = await InventoryScopeEvaluator.CountExpectedLedgerRowsAsync(
            db,
            scope,
            ct);

        var dto = new InventorySessionSummaryDto(
            session.Id,
            session.Title,
            scope.SingleMvo,
            scope.SingleSubaccount,
            scope.Mvos,
            scope.Subaccounts,
            session.Status.ToString(),
            InventoryScopeEvaluator.FormatUserName(creator.DisplayName, creator.Email),
            InventoryScopeEvaluator.SpecifyUtc(session.StartedAt),
            InventoryScopeEvaluator.SpecifyUtc(session.CompletedAt),
            TotalScans: 0,
            MatchedScans: 0,
            OutOfScopeScans: 0,
            RegisteredInScopeAssets: registeredInScopeAssets,
            ExpectedLedgerRows: expectedLedgerRows);

        return new CreateInventorySessionResult.Success(dto);
    }
}
