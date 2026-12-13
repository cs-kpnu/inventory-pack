using InventoryPack.Data;
using InventoryPack.Endpoints;
using InventoryPack.Features.Assets;
using InventoryPack.Features.Assets.Handlers;
using InventoryPack.Features.Assets.Import;
using InventoryPack.Features.Assets.Import.Excel;
using InventoryPack.Features.Auth;
using InventoryPack.Features.Inventory;
using InventoryPack.Features.LedgerEntries;
using InventoryPack.Features.LedgerEntries.Handlers;
using InventoryPack.Features.RejectedRows;
using InventoryPack.Features.RejectedRows.Handlers;
using InventoryPack.Features.Reports;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOpenApi();
builder.Services.AddApplicationDatabase(builder.Configuration);

builder.Services.AddKeyedSingleton<IAssetImporter, ExcelAssetImporter>(".xlsx");
builder.Services.AddScoped<ImportAssetsHandler>();
builder.Services.AddScoped<RegisterAssetsHandler>();
builder.Services.AddScoped<UpdatePrintConfirmationHandler>();
builder.Services.AddScoped<GetLedgerEntriesHandler>();
builder.Services.AddScoped<GetLedgerEntryHandler>();
builder.Services.AddScoped<GetRejectedRowsHandler>();
builder.Services.AddScoped<GetRejectedRowHandler>();
builder.Services.AddInventoryFeature();
builder.Services.AddReportsFeature();

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.UseMiddleware<DevBypassAuthMiddleware>();
    app.MapOpenApi();
    app.MapHealthEndpoints();
}
else
{
    app.UseHttpsRedirection();
}

await app.InitializeDatabaseAsync();

app.MapAssetsEndpoints();
app.MapLedgerEntriesEndpoints();
app.MapRejectedRowsEndpoints();
app.MapInventoryEndpoints();
app.MapReportsEndpoints();

app.Run();
