# Backend API contracts

These contracts describe the backend endpoints under `/api/v1`. All protected endpoints require a bearer JWT (`Authorization: Bearer <token>`), validate payloads with Zod, and enforce roles server-side against the live PostgreSQL user record.

## Authentication & User Lifecycle

| Endpoint | Allowed roles | Success | Common errors | Write boundary/audit |
| --- | --- | --- | --- | --- |
| `POST /api/v1/auth/login` | Public (rate-limited) | `200`, JWT or MFA challenge | `400`, `401`, `429` | Verifies bcrypt password; checks active user |
| `POST /api/v1/auth/mfa/setup` | Challenge token (`mfa-enrollment`) | `200`, secret & `otpauthUrl` | `400`, `401`, `409`, `429` | Encrypts TOTP secret with AES-256-GCM |
| `POST /api/v1/auth/mfa/confirm` | Challenge token (`mfa-enrollment`) | `200`, JWT & 10 recovery codes | `400`, `401`, `409`, `429` | Enables MFA, increments `sessionVersion`, logs `AUTH_MFA_ENABLED` |
| `POST /api/v1/auth/mfa/verify` | Challenge token (`mfa-verification`) | `200`, JWT | `400`, `401`, `429` | Enforces TOTP replay window or single-use recovery code |
| `POST /api/v1/auth/forgot-password` | Public (rate-limited) | `200`, generic message | `400 VALIDATION_ERROR`, `429` | Emails 24h single-use reset link via SendCorex if active & `CorexAPI` set |
| `POST /api/v1/auth/reset-password` | Public (`password-reset` token, rate-limited) | `200`, `{ passwordReset: true, email }` | `400`, `401 INVALID_RESET_TOKEN`, `409`, `429` | Atomic `sessionVersion` increment + `AUTH_PASSWORD_RESET_COMPLETED` audit |
| `GET /api/v1/auth/me` | Any authenticated role | `200`, user profile | `401`, `404` | Read-only |
| `PATCH /api/v1/auth/me` | Any authenticated role | `200`, updated profile | `400`, `409` | Profile update + `AUTH_PROFILE_UPDATED` audit |
| `POST /api/v1/auth/change-password` | Any authenticated role | `200`, `{ passwordChanged: true }` | `400`, `401` | Updates hash, increments `sessionVersion`, revokes current token |
| `POST /api/v1/auth/logout` | Any authenticated role | `200`, `{ loggedOut: true }` | `401`, `503 LOGOUT_FAILED` | Stores SHA-256 token hash in `RevokedAccessToken` + audit |
| `GET /api/v1/users` / `GET /api/v1/users/roles` | Admin | `200` | `401`, `403` | Read-only user and role listing |
| `POST /api/v1/users` | Admin | `201`, user + `meta.emailDelivery` | `400`, `409` | Creates user + `USER_CREATED`; emails credentials, role, temp password & 24h reset link via SendCorex |
| `PATCH /api/v1/users/:id` | Admin | `200`, updated user | `400`, `404`, `409` | `Serializable` transaction protecting last active Admin; deactivation increments `sessionVersion` |
| `POST /api/v1/users/:id/reset-password` | Admin | `200`, user + `meta.emailDelivery` | `400`, `404` | Resets hash, increments `sessionVersion`, emails temp password & reset link |
| `POST /api/v1/users/:id/send-reset-link` | Admin | `200`, `{ email }` + `meta.emailDelivery` | `404`, `409`, `502`, `503 EMAIL_NOT_CONFIGURED` | Emails 24h single-use reset link and logs `USER_PASSWORD_RESET_LINK_SENT` |
| `POST /api/v1/users/:id/reset-mfa` | Admin (password confirmation) | `200`, updated user | `400`, `401`, `404`, `409` | Clears MFA fields, increments `sessionVersion`, logs `USER_MFA_RESET` |
| `POST /api/v1/admin/seed-demo` | Admin (disabled when `DISABLE_DEMO_SEED=true`) | `200`, demo inventory counts + one-time RBAC demo credentials | `400 VALIDATION_ERROR`, `403 DEMO_SEED_DISABLED` | Idempotently seeds catalog, batches, 45d stock history, alerts, optional RBAC demo accounts, and logs `DEMO_DATA_SEEDED` |

## Inventory, Operations, Alerts & Intelligence

| Endpoint | Allowed roles | Success | Common errors | Write boundary/audit |
| --- | --- | --- | --- | --- |
| `GET /api/v1/categories` / `POST` / `PATCH /:id` | Read: any; Write: Admin, Pharmacist, Inventory Manager | `200` / `201` | `400`, `404`, `409 DUPLICATE_CATEGORY` | Writes and audit events are atomic |
| `GET /api/v1/medicines` / `GET /:id` / `POST` / `PATCH /:id` | Read: any; Write: Admin, Pharmacist, Inventory Manager | `200` / `201` | `400`, `404`, `409 DUPLICATE_BARCODE` | Paginated search/barcode filter; writes + audit atomic |
| `POST /api/v1/medicines/scan-lookup` | Any authenticated role | `200`, parsed GS1/QR fields + inventory match + optional openFDA/OpenAI reference (`OpenAPI_KEY`) | `400 VALIDATION_ERROR`, `500 SCAN_LOOKUP_FAILED` | Read-only identification; skips AI gracefully if `OpenAPI_KEY` unset |
| `GET /api/v1/suppliers` | Any authenticated role | `200`, paginated `data` | `400 VALIDATION_ERROR`, `500 FETCH_SUPPLIERS_FAILED` | Read-only |
| `POST /api/v1/suppliers` / `PATCH /:id` | Admin, Inventory Manager | `201` / `200` | `400 VALIDATION_ERROR`, `401 AUTHENTICATION_REQUIRED`, `404` | Supplier and audit event in one transaction |
| `POST /api/v1/purchases` | Admin, Pharmacist, Inventory Manager | `201` | `400 VALIDATION_ERROR` | Purchase, items, and creation audit in one transaction |
| `GET /api/v1/purchases?page=1&pageSize=25` / `GET /:id` | Any authenticated role | `200`, newest first with pagination metadata | `400 VALIDATION_ERROR`, `404` | Read-only purchase history |
| `POST /api/v1/purchases/:id/receive` | Admin, Pharmacist, Inventory Manager | `200` | `404 PURCHASE_NOT_FOUND`, `409 PURCHASE_ALREADY_RECEIVED`, `409 DUPLICATE_BATCH` | Batch, stock-IN ledger, purchase status, and audit are atomic |
| `GET /api/v1/batches` / `POST /api/v1/batches` | Read: any; Write: Admin, Pharmacist, Inventory Manager | `200` / `201` | `400 VALIDATION_ERROR`, `409 DUPLICATE_BATCH` | Batch, stock-IN ledger, and audit are atomic |
| `GET /api/v1/inventory/transactions` | Any authenticated role | `200`, paginated `data` | `400 VALIDATION_ERROR` | Read-only ledger history |
| `POST /api/v1/inventory/transactions` | Admin, Pharmacist, Inventory Manager, Staff | `201` | `400 VALIDATION_ERROR`, `404 BATCH_NOT_FOUND`, `409 INSUFFICIENT_STOCK`, `409 EXPIRED_BATCH` | Quantity update, ledger row, and audit are atomic |
| `GET /api/v1/alerts` | Any authenticated role | `200`, open & acknowledged alerts | `500 CALCULATE_ALERTS_FAILED` | Evaluates stock/expiry rules and reconciles alert rows |
| `PATCH /api/v1/alerts/:id/acknowledge` | Admin, Pharmacist, Inventory Manager, Staff | `200` | `400 INVALID_ALERT_ID`, `403 FORBIDDEN`, `404 ALERT_NOT_FOUND` | Alert acknowledgement and audit are atomic |
| `GET /api/v1/audit-logs` | Admin, Inventory Manager | `200`, paginated `data` | `400`, `403` | Read-only searchable audit trail |
| `GET /api/v1/reports/summary` / `demand-history` / `forecast-risk` / `forecast-baseline` | Any authenticated role | `200` | `400`, `404 MEDICINE_NOT_FOUND` | Read-only analytics & moving-average baseline |
| `GET /api/v1/reports/replenishment` | Any authenticated role | `200`, recommendations with the latest persisted review and reviewer | `400 VALIDATION_ERROR` | Read-only; never creates purchases or stock movements |
| `GET /api/v1/reports/forecast-ml` | Any authenticated role | `200`, evaluation metrics & replenishment example | `500` | Read-only benchmark artifact inspection |
| `GET /api/v1/reports/forecast-ml/readiness` | Any authenticated role | `200`, Python readiness report | `200` (`available: false` if Python unavailable) | Read-only dataset readiness check |
| `POST /api/v1/reports/forecast-ml/retrain` | Admin | `200`, retrained model summary | `400`, `403`, `500 RETRAIN_ML_MODEL_FAILED` | Runs Python training script, reloads artifact, logs `ML_MODEL_RETRAINED` |
| `GET /api/v1/reports/forecast-ml/predictions?medicineId={id}&horizon=7` | Any authenticated role | `200`, 1–30 day LightGBM estimates or `INSUFFICIENT_HISTORY` | `400 VALIDATION_ERROR`, `404 MEDICINE_NOT_FOUND`, `503 FORECAST_MODEL_UNAVAILABLE` | Read-only inference over recent stock OUT history; no inventory changes |
| `GET /api/v1/reports/admin-statistics` | Admin | `200`, inventory and 30-day movement statistics | `401 AUTHENTICATION_REQUIRED`, `403 FORBIDDEN`, `500 CALCULATE_ADMIN_STATISTICS_FAILED` | Read-only administrative statistics |
| `POST /api/v1/reports/replenishment/decision` | Admin, Pharmacist, Inventory Manager | `200`, saved decision and reviewer | `400 VALIDATION_ERROR`, `404 MEDICINE_NOT_FOUND` | Latest review and audit event are written atomically; previous review history remains in the audit log |

Errors use the following shape:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": []
  }
}
```

Unauthenticated requests return `401`; authenticated users without the
endpoint role return `403`. Invalid request data is rejected before a
transaction starts.

Replenishment review state is shared across users and stored per medicine.
Submitting another decision updates the current review state while retaining
each decision as an attributed audit event. Review decisions are advisory only
and do not initiate a purchase or stock change.

The LightGBM prediction endpoint uses the packaged `backend/ml-artifacts`
artifact and the latest 30 full UTC calendar days of stock OUT transactions.
Zero-demand days are valid history; it returns insufficient history when the
window has no demand activity. The current artifact remains advisory and is
not production-approved until representative data and governance sign-off are
complete.

## Email delivery & session invalidation

- When `CorexAPI` is configured, `POST /api/v1/users` and `POST /api/v1/users/:id/reset-password` send HTML credential emails from `noreply@pharmasense.tech` via SendCorex (`POST https://mail.sendcorex.com/v3.0/send`) including a 24-hour `/?resetToken=...` link (`tokenPurpose: 'password-reset'`). Email delivery results are reported in `meta.emailDelivery` and never block user creation if unconfigured.
- Logout persists a SHA-256 fingerprint of the access token in `RevokedAccessToken`, so revocation survives API restarts and replicas.
- Password changes, password resets (both Admin-triggered and `POST /api/v1/auth/reset-password`), MFA enrollment/resets, and account deactivation increment `User.sessionVersion`. Because `password-reset` tokens carry `sessionVersion`, consuming a reset link invalidates both the link itself (single-use) and all prior access tokens.
