# Frontend UX & Accessibility Validation

Date: 2026-12-07 | Branch: `feat/sendcorex-onboarding-password-reset` (extending `feat/clinical-ledger-light-ui`)

## Summary of UI Architecture & Changes

The frontend implements a strictly light-mode **Clinical Ledger** design system (`#f8fafc` cool-slate canvas, `#ffffff` surfaces, `1px solid #e2e8f0` hairlines, `#0f766e` clinical teal actions, semantic pastel Bento KPI cards) with true single-section navigation, zero-dependency SVG analytics visualizations, and full phone support:

1. **Fixed Sidebar & Section Switching (`Workspace navigation`)**
   - Replaced stacked scroll-spy navigation and the legacy `Management and history` disclosure panel with grouped sidebar views (`Workspace → Overview`, `01 · Operations`, `02 · Intelligence`, `03 · Catalog`, and `04 · Ledger & Admin`) plus inline `← Overview / <Section>` breadcrumbs on dedicated views.
2. **Analytics Bar, SVG Diagrams & Trajectory Charts**
   - Added `DonutRing` and `ForecastTrajectoryChart` components in `frontend/src/App.tsx`:
     - **Overview Analytics Bar:** Stock Mix & Flow segmented bar, Stockout Risk Spectrum bar, and Top Dispensary SKUs vertical mini-bars.
     - **Demand Forecast:** Risk Tier Distribution donut chart and Stock Cover Runway horizontal bars with a 7-day critical safety buffer indicator.
     - **ML & Analytics:** Category Stock Distribution donut alongside Most Issued Medicines bars, scaled Rolling CV MAE benchmark bars, and a dual-series **LightGBM ML vs Moving Avg Baseline** trajectory chart.
3. **Mobile / Phone Ergonomics & Modal Behavior**
   - Verified across `390×844` (touch phone) and `320×640` / `320×900` viewports with zero page-level horizontal overflow (`scrollWidth <= innerWidth`) across all 13 workspace sections and modals.
   - Added sticky modal action footers on long forms (`Add medicine` uses `100dvh`-safe sizing), `16px` mobile form typography on `< 640px` to prevent iOS Safari focus zoom, 2-column Bento KPI deck (`>= 375px`), swipeable quick actions, compact mobile table cell padding, and auto-centering active mobile nav tabs.
4. **Keyboard & Screen Reader Accessibility**
   - Named modal dialogs (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`), initial focus entry, circular `Tab` / `Shift+Tab` focus trapping, `Escape` dismissal returning focus to the opener, global shortcuts (`Cmd/Ctrl+K` catalog search, `Cmd/Ctrl+B` scanner dialog), and explicit `aria-label` attributes (`Scan Barcode`, `Workspace navigation`, `Section breadcrumb`, `Add a new user`).

## Validation Evidence

- **`npm run lint` (`oxlint`):** Passed with 0 warnings and 0 errors across 8 files (`frontend/`).
- **`npm run build` (`tsc -b && vite build`):** Passed cleanly with strict TypeScript compilation.
- **`npm run test:e2e` (`playwright test`):** Passed **20 / 20 tests** in `frontend/e2e/auth.spec.ts` covering:
  - Credential error handling, `/?resetToken=...` temporary password reset & **Forgot password?** flows, TOTP MFA enrollment with recovery codes, and MFA sign-in challenges.
  - Role-based UI scoping (`Admin`, `Pharmacist`, `Inventory Manager`, `Staff`, and read-only `Management`).
  - Narrow-screen checks (`320px` and `768px`) verifying zero horizontal overflow and keyboard tab order across `Audit Trail` controls (`Search audit log` -> `Search` -> `Export CSV`).
  - Keyboard-ready `Add medicine` dialog trapping and `Escape` behavior.
  - LightGBM next-day and 7-day horizon prediction rendering alongside evaluation metrics.
  - Sidebar section switching across all workspace groups (`01 · Operations`, `02 · Intelligence`, `03 · Catalog`, `04 · Ledger & Admin`) and header barcode scanner dialog.
- **Visual & Phone Audit:** Inspected rendered Playwright Chromium captures at `1366×820` (desktop), `390×844` (mobile touch), and `320×640` across Sign-In, Overview, Replenishment Queue, Demand Forecast, ML & Analytics, Formulary Catalog, Purchase Orders, Batches, User Management, and `Add medicine` modal.
- **Live PostgreSQL E2E (`frontend/e2e-live/inventory-workflow.spec.ts`):** Updated sidebar section helpers (`openWorkspaceSection`) to match the current navigation structure cleanly without backend, Prisma schema, or API contract changes.

## Manual Verification Walkthrough

1. Start PostgreSQL, backend, and frontend (`npm run dev` in `backend/` and `frontend/`).
2. Sign in as the seeded `Admin`, review the KPI cards, Overview Analytics Bar, Alerts, and Replenishment table.
3. Open **02 · Intelligence → Demand Forecast** and **ML & Analytics** via the sidebar to inspect risk donut/runway bars, category stock distribution, and the LightGBM vs Moving Average trajectory chart.
4. Create a medicine (`+ Add Medicine` or keyboard focus + `Escape` check), receive a purchase/batch, and issue stock.
5. Open **04 · Ledger & Admin → Audit Trail**, verify the recorded audit entry, test `Tab` focus across search and **Export CSV** on a `320px–390px` viewport, and sign in as `Staff` or `Management` to confirm role-scoped controls.
