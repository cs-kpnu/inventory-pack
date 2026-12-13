namespace InventoryPack.Features.Inventory;

public static class InventoryEndpoints
{
    public static IServiceCollection AddInventoryFeature(this IServiceCollection services)
    {
        return services;
    }

    public static IEndpointRouteBuilder MapInventoryEndpoints(this IEndpointRouteBuilder app)
    {
        return app;
    }
}
