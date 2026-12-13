namespace InventoryPack.Data.Entities;

public class InventoryScan
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid SessionId { get; set; }
    public InventorySession Session { get; set; } = null!;

    public Guid AssetId { get; set; }
    public Asset Asset { get; set; } = null!;

    public Guid ScannedByUserId { get; set; }
    public AppUser ScannedByUser { get; set; } = null!;

    public DateTime ScannedAt { get; set; } = DateTime.UtcNow;
}
