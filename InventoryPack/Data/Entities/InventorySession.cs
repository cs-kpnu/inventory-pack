namespace InventoryPack.Data.Entities;

public class InventorySession
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required string Title { get; set; }
    public string? ScopeMvo { get; set; }
    public string? ScopeSubaccount { get; set; }
    public string? ScopeMvosJson { get; set; }
    public string? ScopeSubaccountsJson { get; set; }
    public InventorySessionStatus Status { get; set; } = InventorySessionStatus.Open;

    public Guid CreatedByUserId { get; set; }
    public AppUser CreatedByUser { get; set; } = null!;

    public DateTime StartedAt { get; set; } = DateTime.UtcNow;
    public DateTime? CompletedAt { get; set; }

    public List<InventoryScan> Scans { get; set; } = [];
}
