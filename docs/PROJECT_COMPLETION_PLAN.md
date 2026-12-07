# Project Completion Estimate

## Status as of 2026-12-07

**Estimated completion: 85% for the full production-ready project.** The
inventory application, Clinical Ledger UI, SendCorex onboarding/password-reset
integration, aligned 23-feature LightGBM inference, and local verification are
complete for the tested scope. The remaining work is mainly production
operations and evidence-based forecasting; neither can be closed by local code
changes alone.

This is a weighted planning estimate, not a claim that every possible feature
has shipped. The weights make the scope explicit:

| Workstream | Weight | Completion | Weighted points | Evidence / open work |
|---|---:|---:|---:|---|
| Core inventory application | 50% | 100% | 50 | Authentication, TOTP MFA, SendCorex onboarding & single-use reset links, 5 RBAC roles, inventory, receiving/issuing, purchase history, alerts, Clinical Ledger UI with SVG analytics & barcode scanner, reporting, live LightGBM inference, and replenishment review are implemented. |
| Local verification | 25% | 100% | 25 | Backend build and 53 tests, frontend lint/build and 20 mocked browser tests, and 6 Python readiness tests pass locally (`2026-12-07`); database quality (`0` errors) and reconciliation (`0` discrepancies) pass against the seeded local PostgreSQL database. |
| Production operations | 15% | 65% | 9.75 | Render Blueprint (`render.yaml`) and Vercel CSP (`vercel.json`) configure MFA, secrets, and `CorexAPI` (`noreply@pharmasense.tech`), and Supabase Postgres is supported via `DATABASE_URL`; actual hosted deploy, MFA recovery rehearsal, backup/restore, monitoring, and rollback remain open. |
| Production forecasting | 10% | 0% | 0 | Current forecasting remains advisory/research. The roadmap requires representative operational history (at least 12 months of daily demand with stockout censoring) before model validation and a governed pilot. |

Calculation: `50 + 25 + (15 * 0.65) + (10 * 0) = 84.75%` (~85%).
The local inventory application alone is effectively complete; the ~15
percentage points left in the full-project estimate are not all coding tasks.

## What remains

### Production launch

The Render target is configured in `render.yaml`, but no Render account,
repository connection, or deployed environment is available in this workspace.
Complete these gates in the Render account:

1. Connect the repository to Render and create the Blueprint resources. Review
   the paid plans and keep the API and database in the same region.
2. Provide the one-time administrator setup values, confirm migrations and
   health checks, then remove the bootstrap variables after the first login.
3. Verify authenticator enrollment, recovery codes, and administrator recovery
   for every operational account; keep the API at one instance while request/login limiting is process-local.
4. Configure monitoring and log review; verify a backup by rehearsing restore
   and documenting the recovery point and operator.
5. Review migration compatibility, rehearse rollback/recovery, assign owners,
   then complete [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) and production
   sign-off.

Hosted CI status, actual deployment, backup restoration, and production
sign-off remain unverified; local passing checks do not close those gates.

### Production forecasting

The repository roadmap calls for at least 12 months of representative daily
operational demand across multiple medicines and organization groups, with
stockout censoring and availability context. If that history already exists,
the next work is data validation, benchmark/model comparison, monitoring design,
and a human-reviewed pilot. If it does not, collect it before claiming
production forecast readiness. See
[PRODUCTION_FORECASTING_ROADMAP.md](PRODUCTION_FORECASTING_ROADMAP.md).

## Verification record

### Current repository verification (2026-12-07)

- Backend TypeScript build passed.
- Full backend test suite passed: **53 tests, 0 failures** (including SendCorex email unit tests and onboarding/reset-link API integration tests).
- Database quality passed against local PostgreSQL with `0` errors (`9` expected `EXPIRED_BATCH_HAS_STOCK` warnings on aged local demo batches); the check did not modify data.
- Stock reconciliation passed with `0` discrepancies and `0` unsupported movements; the check did not modify data.
- Frontend lint (`oxlint`) passed with `0` warnings and `0` errors.
- Frontend production build (`tsc -b && vite build`) passed.
- All **20 mocked Playwright browser tests** passed (including `/?resetToken=...` temporary password reset and **Forgot password?** flows).
- Python readiness check (`check_data_readiness.py`) and **6 Python readiness unit tests** passed.
- The live LightGBM inference engine (`lightgbm_l1_tuned`, aligned 23-feature model) achieved chronological holdout MAE `0.394` and RMSE `1.011` on `operational_demand.csv` (20 medicines, 1,004 daily dates, 20,080 rows, 0 stockout-censored rows) versus `1.709` for the 7-day moving-average baseline and `1.068` for the naive baseline.

### Previously recorded verification (2026-10-21 & 2026-12-06)

- Prisma schema validation and synthetic demand dataset validation passed with documented research warnings and no validation errors.
- The MFA migration, enrollment, replay rejection, and single-use recovery flow passed against a temporary PostgreSQL schema; that schema was dropped afterward.
- Live browser workflow: 1 passed against a disposable isolated PostgreSQL database (`2.4 minutes`); the temporary database was removed.
- Local administrator browser smoke: passed with all API calls successful, no browser console warnings, and 290 unique stock transaction rows across pages.
- Backend and frontend production dependency audits: 0 vulnerabilities.
- Clinical Ledger UI visual & phone audit passed across `1366×820`, `390×844`, and `320×640` Chromium captures with zero horizontal overflow.
- Render Blueprint YAML syntax parses successfully; the Render CLI schema validator and an actual account deployment have not been run.

These are local results recorded through 2026-12-07. They do not establish hosted CI
success or production deployment readiness.
