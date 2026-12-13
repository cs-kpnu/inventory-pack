namespace InventoryPack.Features.Reports;

public static class ReportsEndpoints
{
    public static IServiceCollection AddReportsFeature(this IServiceCollection services)
    {
        return services;
    }

    public static IEndpointRouteBuilder MapReportsEndpoints(this IEndpointRouteBuilder app)
    {
        return app;
    }
}
