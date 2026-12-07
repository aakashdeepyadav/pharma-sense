# Forecast API and Contract Proposal

## Purpose

This document defines the read-only forecasting API contract for PharmaSense, including experimental/synthetic labeling rules, dataset readiness gates, and promotion requirements before any production forecasting claim is made.

## 1. Design Principles

1. **Read-only forecast endpoints:** All forecast endpoints use `GET` and never modify inventory, batches, purchases, or ledger records.
2. **Explicit experimental & advisory labeling:** Every forecast payload surfaces `advisoryOnly: true`, `experimental: true`, `productionReady: false`, data-source provenance, and explicit `limitations`.
3. **Human-in-the-loop replenishment:** `GET /api/v1/reports/replenishment` and `POST /api/v1/reports/replenishment/decision` keep procurement decisions human-reviewed and auditable.
4. **Separation of research and operational state:** Research scripts read exported or synthetic CSVs under `research/data/` and write versioned artifacts under `research/results/` and `backend/ml-artifacts/`; they never mutate operational PostgreSQL tables.

## 2. Implemented Read-Only Forecast Endpoints

All endpoints require a valid bearer JWT (`401 AUTHENTICATION_REQUIRED` when missing/invalid).

### `GET /api/v1/reports/demand-history`
- **Query:** `from` (optional ISO date), `to` (optional ISO date; default last 90 days)
- **Behavior:** Aggregates completed `StockTransaction` (`type = 'OUT'`) by UTC calendar day and medicine.
- **Labels:** `meta.definition` documents UTC day aggregation over completed `OUT` movements.

### `GET /api/v1/reports/forecast-risk`
- **Behavior:** Computes 7-day moving-average daily demand, stock cover days, 7-day projected stock, risk level (`LOW` | `MEDIUM` | `HIGH` | `INSUFFICIENT_DATA`), drift status, and monitoring status across active medicines.
- **Labels in `meta`:** `advisoryOnly: true`, `experimental: true`, `productionReady: false`, `limitations[]`.

### `GET /api/v1/reports/forecast-baseline`
- **Query:** `medicineId` (required positive integer), `window` (`1..30`, default `7`), `horizon` (`1..30`, default `7`), `from`, `to`.
- **Behavior:** Returns moving-average predictions, historical MAE, observation count, and readiness status (`READY_FOR_BASELINE` | `INSUFFICIENT_HISTORY`).
- **Labels in `data`:** `dataSource: "operational_stock_out_transactions"`, `advisoryOnly: true`, `experimental: true`, `productionReady: false`, `limitations[]`.

### `GET /api/v1/reports/forecast-ml`
- **Behavior:** Reads packaged `lightgbm_forecast_metrics.json` and `lightgbm_replenishment_example.json`.
- **Labels in `data`:** `available`, `advisoryOnly: true`, `experimental: true`, `productionReady: false`, `metrics` (includes `data_source`, `production_ready`, `model_selection`, `data_profile`), `replenishmentExample`.

### `GET /api/v1/reports/forecast-ml/predictions`
- **Query:** `medicineId` (optional positive integer).
- **Behavior:** Evaluates the exported `backend/ml-artifacts/lightgbm_model.json` booster in TypeScript over the last 30 full UTC calendar days of `OUT` transactions. Returns `INSUFFICIENT_HISTORY` when fewer than 30 days or 0 active demand days exist.
- **Labels in `data`:** `model`, `trainingDataSource` (`"synthetic"` | `"operational"`), `trainedAt`, `inferenceDataSource`, `advisoryOnly: true`, `experimental: true`, `productionReady: false`, `limitations[]`, `forecasts[]`.

### `GET /api/v1/reports/forecast-readiness`
- **Behavior:** Exposes read-only research artifacts (`data_readiness_report.json`, `synthetic_data_quality.json`, `synthetic_baseline_evaluation.json`) so reviewers and dashboards can inspect dataset coverage, chronological splits, naive vs. moving-average baselines, and blocking reasons directly from the API.
- **Labels in `data`:** `available`, `advisoryOnly: true`, `experimental: true`, `productionReady: false`, `readinessReport`, `syntheticQualityReport`, `syntheticBaselineEvaluation`.

## 3. Proposed Future Contract Extensions (Gated on Approved Real Data)

Once an approved real or de-identified dataset satisfies [DATA_CONTRACT.md](../research/data/DATA_CONTRACT.md) and [REAL_DATA_READINESS_CHECKLIST.md](REAL_DATA_READINESS_CHECKLIST.md):

1. **Censoring-aware evaluation breakdown:** Require separate MAE, RMSE, bias, and zero-demand MAE reporting for `is_stockout_censored = false` vs. `true` periods in `forecast-readiness` and `forecast-ml`.
2. **Quantile / interval forecasts (`p10`, `p50`, `p90`):** Extend `forecast-ml/predictions` to return uncertainty bands alongside point predictions to inform safety stock decisions.
3. **Per-medicine model promotion flag:** Keep `productionReady: false` until a medicine passes minimum observation coverage, drift checks, and documented governance sign-off (`project lead`, `ML engineer`, `supervisor`).
