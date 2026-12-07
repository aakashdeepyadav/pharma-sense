# PharmaSense Frontend

The frontend is a React, TypeScript, and Vite dashboard for pharmacy inventory operations styled with the light-mode **Clinical Ledger** design system (`#f8fafc` cool-slate canvas, `#ffffff` elevated surfaces, `#0f766e` clinical teal primary actions, semantic pastel KPI decks, and `JetBrains Mono` / `tabular-nums` alignment). It communicates exclusively with the Express API; the browser never connects directly to PostgreSQL.

## Dashboard Architecture & Features

### Section-Based Workspace Navigation
- **Fixed Desktop Sidebar / Sticky Mobile Tab Rail (`Workspace navigation`):** Switches directly between `Workspace → Overview` (`all`), `01 · Operations` (`Alerts`, `Replenishment Queue`), `02 · Intelligence` (`Demand Forecast`, `ML & Analytics`), `03 · Catalog` (`Formulary Catalog`), and `04 · Ledger & Admin` (`Categories`, `Suppliers`, `Purchase Orders`, `Batches & Expiry`, `Stock Movements`, `Audit Trail`, `User Management`).
- **Inline Breadcrumbs & Shortcuts:** Sub-sections render a `← Overview / <Section>` breadcrumb. Use `Cmd/Ctrl+K` to jump to top catalog search (`Formulary Catalog`) and `Cmd/Ctrl+B` (or **Scan Barcode**) to launch the `@zxing/browser` camera/manual scanner.
- **Role-Scoped Presentation:** Supports `Admin`, `Pharmacist`, `Inventory Manager`, `Staff`, and read-only `Management` accounts (enforced authoritatively on the API). Admins manage users and roles under **04 · Ledger & Admin → User Management** (with temporary password generation, Show/Hide toggle, automated credential emails, and **Send reset link** actions); authorized roles search and export CSV audit records under **Audit Trail**. Signed-in users can change passwords and manage account details from the top header, and unauthenticated users can reset temporary/forgotten passwords via `/?resetToken=...` or **Forgot password?**.

### Built-In Analytics Bars, Diagrams & Charts
All charts are rendered with lightweight, dependency-free SVG components (`DonutRing` and `ForecastTrajectoryChart`) backed by live API responses:
- **Overview Analytics Bar:** Combines **Stock Mix & Flow** (available vs issued ratio bar), **Stockout Risk Spectrum** (High / Watch / Healthy SKU bar), and **Top Dispensary SKUs** column mini-bars.
- **Demand Forecast (`02 · Intelligence`):** Displays a **Risk Tier Distribution** donut diagram (`HIGH`, `MEDIUM`, `LOW`, `INSUFFICIENT_DATA`) and **Stock Cover Runway (days)** horizontal bars against a 7-day critical safety buffer marker.
- **ML & Analytics (`02 · Intelligence`):** Displays **Last 30 Days Stock Movement Ratio**, **Category Stock Distribution** donut diagram, **Most Issued Medicines** throughput bars, **Top Signal Drivers**, **Rolling CV Model Benchmark** MAE comparison bars, and a dual-series **LightGBM ML vs Moving Average Baseline** forecast trajectory SVG chart.

### Responsive Phone Support (`320px+`)
- Sticky single-row horizontal navigation strip with auto-centering active pill scrolling and compact user identity badge.
- 2-column Bento KPI deck on standard phones (`>= 375px`, 1 column below `375px` to prevent `320px` overflow) and swipeable quick-action bar.
- Sticky form modal action bar (`Cancel` / `Save medicine`) in tall dialogs (`100dvh`-aware max height), compact table cell padding on small viewports, and `16px` input typography below `640px` to prevent iOS Safari focus auto-zoom.

## Local Development

Start PostgreSQL and the backend first. See the repository [README](../README.md) for database setup, migrations, and seeded local accounts.

```powershell
npm ci
npm run dev
```

By default, the frontend calls `http://localhost:5000`. To use a different API origin, create `.env` with:

```dotenv
VITE_API_URL=http://localhost:5000
```

## Validation Checks

```powershell
npm run lint
npm run build
npx playwright install chromium
npm run test:e2e
```

- **Mocked Browser Suite (`frontend/e2e/auth.spec.ts`, 20 specs):** Verifies authentication error states, `/?resetToken=...` temporary password reset & **Forgot password?** flows, TOTP MFA enrollment/challenge flows, role-scoped action visibility (`Admin`, `Pharmacist`, `Inventory Manager`, `Staff`, `Management`), LightGBM next-day & horizon forecasts, keyboard-accessible dialog focus trapping, `320px`/`768px` narrow-screen responsiveness with zero horizontal overflow, and full sidebar section navigation.
- **Live PostgreSQL Workflow (`frontend/e2e-live/inventory-workflow.spec.ts`):** Uses a disposable database (`E2E_DATABASE_URL`) and exercises end-to-end API flows across medicines, purchase receiving, batch adjustments, alerts, and audit logging.

```powershell
$env:E2E_DATABASE_URL="postgresql://postgres:password123@localhost:5433/pharmasense_e2e?schema=public"
npm run test:e2e:live
```

Never point `E2E_DATABASE_URL` at a shared or production database. CI provisions an isolated PostgreSQL instance automatically.
