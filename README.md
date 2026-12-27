<div align="center">
  <a href="https://inventorypack.app/">
    <img src="frontend/public/favicon.svg" width="68" height="68" alt="InventoryPack logo" />
  </a>

  <h1>InventoryPack</h1>

  <p>
    Web-based asset accounting and QR inventory tracking for<br />
    Kamianets-Podilskyi Ivan Ohiienko National University.
  </p>

  <p>
    <a href="https://inventorypack.app/"><img src="https://img.shields.io/badge/live-inventorypack.app-10B981?style=flat-square" alt="Live site" /></a>
    <img src="https://img.shields.io/badge/.NET-10-202124?style=flat-square" alt=".NET 10" />
    <img src="https://img.shields.io/badge/Angular-22-202124?style=flat-square" alt="Angular 22" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-202124?style=flat-square" alt="MIT License" /></a>
  </p>

  <p>
    <strong>English</strong> &middot; <a href="README.uk.md">Українська</a>
  </p>
</div>

---

InventoryPack replaces paper checklists and manual spreadsheet reconciliation during university asset audits. Accounting exports are imported from Excel, turned into registered items with QR labels, checked on site with a phone camera or a USB scanner, and exported as ready-to-print reconciliation reports.

Production instance: **[inventorypack.app](https://inventorypack.app/)**

## How it works

1. **Import from Excel** — Upload an `.xlsx` ledger export. Rows are validated on import; malformed or duplicate entries go to `/rejected` for review instead of silently failing.
2. **Register and label** — Filter the catalog by materially responsible person (MVO) or subaccount, register assets, and generate `UA1:` QR codes for thermal label printing.
3. **Run an inventory session** — Start a session scoped to a specific MVO, subaccount, or the full catalog and track progress across found, missing, and out-of-scope items.
4. **Scan on site** — Scan QR tags via a smartphone camera or a keyboard-wedge USB scanner while results update in real time.
5. **Export reports** — Download reconciliation reports in `.xlsx`, `.pdf`, or `.csv` with filterable discrepancies, missing QR tags, and out-of-scope scans.

## Status & Roadmap

- [x] Excel (`.xlsx`) import with validation, quantity guard, and `/rejected` review UI (with conflicting-code grouping)
- [x] Asset catalog with multi-MVO and multi-subaccount filters, registration, and QR tag printing
- [x] Google Sign-In cookie authentication and role-based access (`Admin` / `Operator`)
- [x] Multi-scope inventory sessions (`/inventory`) with action menus, completion confirmation, and O(1) batched progress counts
- [x] Desktop `/inventory/:id` live reconciliation workspace (`Звірка` / `Стрічка`, 3-tier tag drilldown, USB/webcam scan modal, context menus, 3s polling) and mobile camera scanner with torch toggle
- [x] Inventory report exports (`.xlsx` with `Зведення` summary sheet, `.pdf`, `.csv`) and descriptive filenames
- [x] Installable PWA app shell (`@angular/service-worker` + Web App Manifest)
- [x] Docker + PostgreSQL + automated deployment to `inventorypack.app`
- [ ] Read-only mobile `/catalog` lookup, mobile field-scanning tabs/filters/audio cues, and `Admin` / `Operator` session RBAC
- [ ] Offline scan outbox queue (IndexedDB) for field scanning without connectivity
- [ ] Dynamic cross-filtering sidebar facets, `Admin` session reopen, and EF Core migrations before production data

## Tech Stack

| Layer | Technology |
| --- | --- |
| Backend | ASP.NET Core (.NET 10, Minimal APIs, Vertical Slice), EF Core, MiniExcel, QuestPDF |
| Frontend | Angular 22, TypeScript 6, Tailwind CSS v4, Lucide icons, Vitest |
| Database | SQLite (local dev), PostgreSQL / Npgsql (production) |
| Auth | Google ID-token sign-in, HTTP-only cookies, `Admin` / `Operator` RBAC |
| Hosting | Docker container on Heroku (`inventorypack.app`) |

## Local Development

### Prerequisites

- [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)
- [Node.js](https://nodejs.org/) (with npm)

### Run backend

```bash
dotnet run --project InventoryPack --urls http://localhost:8080
```

On first launch in `Development` mode:
- SQLite creates `InventoryPack/inventory.db` automatically via `EnsureCreatedAsync()` (no EF migrations).
- `DevBypassAuthMiddleware` signs requests in automatically as `dev.admin@kpnu.edu.ua` (`Admin`), so you don't need Google OAuth credentials to work locally.

### Run frontend

```bash
cd frontend
npm install
npm start
```

The Angular dev server runs on `http://localhost:4200` and proxies `/api` requests to `http://localhost:8080`.

### Build & tests

```bash
# Backend build & xUnit tests (analyzers & code style enforced)
dotnet build InventoryPack
dotnet test InventoryPack.Tests

# Frontend unit tests (Vitest)
cd frontend && npm run test -- --watch=false

# Frontend production build
cd frontend && npm run build
```

## Production Configuration

When running outside `Development`, configure the following environment variables:

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL (falls back to local SQLite if unset) |
| `GOOGLE_CLIENT_ID` | Google OAuth 2.0 Client ID used to verify Sign-In ID tokens |
| `ADMIN_EMAILS` | Comma- or semicolon-separated list of emails seeded with the `Admin` role |
| `OPERATOR_EMAILS` | Comma- or semicolon-separated list of emails seeded with the `Operator` role |

## Team

Built at the Department of Computer Science, Kamianets-Podilskyi Ivan Ohiienko National University:

- [@w1zard21-dotcom](https://github.com/w1zard21-dotcom) — Developer
- [@Pusyok](https://github.com/Pusyok) — Developer
- [@kosinov-dev](https://github.com/kosinov-dev) — Project Supervisor

## License

Released under the [MIT License](LICENSE).
