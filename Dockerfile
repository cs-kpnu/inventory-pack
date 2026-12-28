FROM node:24-alpine AS frontend-build
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS backend-build
ARG BUILD_CONFIGURATION=Release
WORKDIR /src
COPY InventoryPack/InventoryPack.csproj InventoryPack/
RUN dotnet restore InventoryPack/InventoryPack.csproj
COPY InventoryPack/ InventoryPack/
RUN dotnet build InventoryPack/InventoryPack.csproj --no-restore -c $BUILD_CONFIGURATION /p:UseAppHost=false
RUN dotnet publish InventoryPack/InventoryPack.csproj --no-build -c $BUILD_CONFIGURATION -o /app/publish /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
WORKDIR /app
# Tune .NET GC and glibc malloc arenas for 512 MB Linux containers (0x3C = 60% managed heap cap)
ENV DOTNET_gcServer=0 \
    DOTNET_GCConserveMemory=6 \
    DOTNET_GCHeapHardLimitPercent=0x3C \
    MALLOC_ARENA_MAX=2
COPY --from=backend-build /app/publish ./
COPY --from=frontend-build /frontend/dist/frontend/browser ./wwwroot
CMD ["sh", "-c", "ASPNETCORE_HTTP_PORTS=${PORT:-8080} exec dotnet InventoryPack.dll"]
