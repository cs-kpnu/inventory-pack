using InventoryPack.Data;
using InventoryPack.Data.Entities;
using InventoryPack.Features.Printing;
using Microsoft.EntityFrameworkCore;

namespace InventoryPack.Features.Inventory.Handlers;

public abstract record RecordInventoryScanResult
{
    public sealed record Created(RecordInventoryScanResponse Response) : RecordInventoryScanResult;

    public sealed record Duplicate(RecordInventoryScanResponse Response) : RecordInventoryScanResult;

    public sealed record BadRequest(string Message) : RecordInventoryScanResult;

    public sealed record NotFound(string Message) : RecordInventoryScanResult;

    public sealed record Conflict(string Message) : RecordInventoryScanResult;
}

public sealed class RecordInventoryScanHandler(AppDbContext db)
{
    public async Task<RecordInventoryScanResult> HandleAsync(
        Guid sessionId,
        RecordInventoryScanRequest request,
        Guid scannedByUserId,
        CancellationToken ct = default)
    {
        if (!TagPayloadFormatter.TryParse(request.Payload, out var assetId))
        {
            return new RecordInventoryScanResult.BadRequest(
                "Невірний формат QR-коду. Очікується UA1:<32 HEX символи>.");
        }

        var session = await db.InventorySessions
            .AsNoTracking()
            .Where(s => s.Id == sessionId)
            .Select(s => new
            {
                s.Id,
                s.ScopeMvo,
                s.ScopeMvosJson,
                s.ScopeSubaccount,
                s.ScopeSubaccountsJson,
                s.Status
            })
            .FirstOrDefaultAsync(ct);

        if (session is null)
        {
            return new RecordInventoryScanResult.NotFound("Сесію інвентаризації не знайдено.");
        }

        if (session.Status == InventorySessionStatus.Completed)
        {
            return new RecordInventoryScanResult.Conflict("Інвентаризацію вже завершено.");
        }

        var asset = await db.Assets
            .AsNoTracking()
            .Where(a => a.Id == assetId)
            .Select(a => new
            {
                a.Id,
                a.CodeGroupId,
                Code = a.CodeGroup.Code,
                a.RegisteredForMvo,
                a.RegisteredFromLedgerEntryId
            })
            .FirstOrDefaultAsync(ct);

        if (asset is null)
        {
            return new RecordInventoryScanResult.NotFound(
                "Об'єкт з таким QR-кодом не зареєстровано в базі даних.");
        }

        var entriesByCodeGroup = await InventoryScopeEvaluator.LoadLedgerEntriesByCodeGroupsAsync(
            db,
            [asset.CodeGroupId],
            ct);

        var linkedEntries = entriesByCodeGroup.TryGetValue(asset.CodeGroupId, out var entries)
            ? entries
            : [];

        var scope = InventoryScope.FromStorage(
            session.ScopeMvo,
            session.ScopeMvosJson,
            session.ScopeSubaccount,
            session.ScopeSubaccountsJson);

        var scopeOutcome = InventoryScopeEvaluator.EvaluateScanOutcome(
            asset.RegisteredForMvo,
            linkedEntries,
            scope);

        var preferredEntry = InventoryScopeEvaluator.ResolvePreferredEntry(
            linkedEntries,
            scope,
            asset.RegisteredFromLedgerEntryId,
            asset.RegisteredForMvo);

        var itemName = preferredEntry?.Name ?? InventoryScopeEvaluator.FallbackItemName;
        var subaccount = MvoNormalizer.Normalize(preferredEntry?.Subaccount);

        var formattedPayload = TagPayloadFormatter.Format(asset.Id);

        var existingScan = await FindExistingScanAsync(sessionId, asset.Id, ct);
        if (existingScan is not null)
        {
            return BuildDuplicateResult(
                existingScan,
                asset.Id,
                formattedPayload,
                asset.Code,
                itemName,
                asset.RegisteredForMvo,
                subaccount,
                scopeOutcome);
        }

        var scanner = await db.Users
            .AsNoTracking()
            .Where(u => u.Id == scannedByUserId)
            .Select(u => new { u.DisplayName, u.Email })
            .FirstOrDefaultAsync(ct);

        if (scanner is null)
        {
            return new RecordInventoryScanResult.BadRequest("Поточного користувача не знайдено в системі.");
        }

        var newScan = new InventoryScan
        {
            SessionId = sessionId,
            AssetId = asset.Id,
            ScannedByUserId = scannedByUserId,
            ScannedAt = DateTime.UtcNow
        };

        db.InventoryScans.Add(newScan);

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            db.Entry(newScan).State = EntityState.Detached;

            var concurrentScan = await FindExistingScanAsync(sessionId, asset.Id, ct);
            if (concurrentScan is not null)
            {
                return BuildDuplicateResult(
                    concurrentScan,
                    asset.Id,
                    formattedPayload,
                    asset.Code,
                    itemName,
                    asset.RegisteredForMvo,
                    subaccount,
                    scopeOutcome);
            }

            throw;
        }

        var scanDto = new InventoryScanItemDto(
            newScan.Id,
            asset.Id,
            formattedPayload,
            asset.Code,
            itemName,
            asset.RegisteredForMvo,
            scopeOutcome.ToString(),
            InventoryScopeEvaluator.FormatUserName(scanner.DisplayName, scanner.Email),
            InventoryScopeEvaluator.SpecifyUtc(newScan.ScannedAt),
            subaccount,
            scannedByUserId);

        return new RecordInventoryScanResult.Created(
            new RecordInventoryScanResponse(scopeOutcome.ToString(), scanDto));
    }

    private Task<ExistingScanProjection?> FindExistingScanAsync(
        Guid sessionId,
        Guid assetId,
        CancellationToken ct)
    {
        return db.InventoryScans
            .AsNoTracking()
            .Where(scan => scan.SessionId == sessionId && scan.AssetId == assetId)
            .Select(scan => new ExistingScanProjection(
                scan.Id,
                scan.ScannedByUserId,
                scan.ScannedByUser.DisplayName,
                scan.ScannedByUser.Email,
                scan.ScannedAt))
            .FirstOrDefaultAsync(ct);
    }

    private static RecordInventoryScanResult.Duplicate BuildDuplicateResult(
        ExistingScanProjection existingScan,
        Guid assetId,
        string formattedPayload,
        string code,
        string itemName,
        string? registeredForMvo,
        string? subaccount,
        ScanOutcome scopeOutcome)
    {
        var dto = new InventoryScanItemDto(
            existingScan.ScanId,
            assetId,
            formattedPayload,
            code,
            itemName,
            registeredForMvo,
            scopeOutcome.ToString(),
            InventoryScopeEvaluator.FormatUserName(existingScan.ScannedByDisplayName, existingScan.ScannedByEmail),
            InventoryScopeEvaluator.SpecifyUtc(existingScan.ScannedAt),
            subaccount,
            existingScan.ScannedByUserId);

        return new RecordInventoryScanResult.Duplicate(
            new RecordInventoryScanResponse(nameof(ScanOutcome.Duplicate), dto));
    }

    private sealed record ExistingScanProjection(
        Guid ScanId,
        Guid ScannedByUserId,
        string? ScannedByDisplayName,
        string? ScannedByEmail,
        DateTime ScannedAt
    );
}
