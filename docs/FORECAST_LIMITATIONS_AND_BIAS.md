# Forecasting Limitations and Bias Report

## Purpose

This report documents known statistical, operational, and governance limitations in PharmaSense's demand forecasting pipeline so experimental metrics are never misrepresented as production readiness.

## 1. Synthetic & Non-Production Data Limitations

- **Synthetic data is only for pipeline verification:** `research/data/synthetic_demand.csv` is generated deterministically from smoothed weekday, sine-wave seasonality, and bounded uniform noise formulas. Accuracy on synthetic curves does not predict accuracy on real pharmacy demand.
- **Unapproved operational research dataset:** `research/data/operational_demand.csv` (`20,080` rows, `2024-01-01` to `2026-09-30`) has `is_synthetic = false`, which passes baseline structural readiness checks (`baseline_ready: true`), but lacks formal privacy review, data-owner sign-off, and real clinic provenance (`production_ready: false`).

## 2. Demand Censoring & Stockout Bias

- **Right-censoring from unrecorded stockouts:** Both `operational_demand.csv` (`stockout_censored_rows = 0`) and the PostgreSQL `StockTransaction` ledger record only completed `OUT` movements. When inventory hits zero, unmet patient or ward requests are not logged as failed-issue events.
- **Downward demand bias:** Training on observed `OUT` transactions during stockout periods systematically understates true demand, which can cause future replenishment recommendations to under-order fast-moving or previously stocked-out medicines.
- **Required mitigation:** Record failed/partial issue events (or daily start-of-day stock availability and zero-stock flags) before treating model predictions as unconstrained demand.

## 3. Zero-Demand & Sparsity Behavior

- **Zero-demand gap in current benchmarks:** Neither `synthetic_demand.csv` (`min > 0`) nor `operational_demand.csv` (`min = 3`, `max = 41`) contains zero-demand days. As a result, `zeroDemand.mae` is currently `null` in [synthetic_baseline_evaluation.json](../research/results/synthetic_baseline_evaluation.json) and `zero_actuals = 0` in [lightgbm_predictions.csv](../research/results/lightgbm_predictions.csv).
- **Real pharmacy intermittency risk:** Slow-moving or specialty medicines in real pharmacies frequently exhibit intermittent zero-demand days. Continuous regression models (including `LGBMRegressor` with L2 loss and 7-day moving averages) tend to predict small positive fractional demand on zero-demand days (positive bias on intermittent items) unless evaluated and calibrated specifically on intermittent series.
- **Missing days vs. true zero demand:** `research/check_data_readiness.py` explicitly preserves missing `(medicine_id, date)` rows as calendar coverage gaps rather than silently imputing `0`. Live API endpoints (`forecast-baseline`, `forecast-risk`, `forecast-ml/predictions`) fill missing dates in a continuous UTC window with `0` only after confirming active demand history exists, and reject items with zero active demand days (`INSUFFICIENT_HISTORY`).

## 4. Model, Feature, and Horizon Constraints

- **30-day cold-start requirement:** Live LightGBM inference (`GET /api/v1/reports/forecast-ml/predictions`) requires 30 full UTC calendar days of history with at least one `OUT` movement; newly introduced medicines fall back to `INSUFFICIENT_HISTORY` and rule-based reorder levels.
- **One-day ML horizon:** The exported LightGBM model predicts `t + 1` day demand (`forecast_horizon_days: 1`), whereas procurement lead times and `forecast-baseline` span 7–30 days. Multi-day replenishment calculations must not assume 1-day point forecasts capture multi-day variance or lead-time uncertainty.
- **No prediction intervals:** Point forecasts do not emit confidence bounds or quantile estimates, so safety stock buffers remain rule-based.
- **Chronological split & drift sensitivity:** All evaluations enforce chronological splitting (`80/20` holdout and rolling time-series folds) without random shuffling. Even with chronological splits, sudden formulary changes, seasonal epidemics, or supplier disruptions require active drift monitoring (`assessDemandDrift` and `assessForecastQuality`).
- **Scope & generalization:** Results cannot be generalized beyond the represented medicines, time period, and organization groups.

## 5. Governance & Safety Posture

- Forecast outputs are strictly read-only and advisory (`advisoryOnly: true`, `productionReady: false`).
- Replenishment decisions (`POST /api/v1/reports/replenishment/decision`) require human approval (`Admin`, `Pharmacist`, or `Inventory Manager`) and write only to `ReplenishmentReview` and `AuditLog` — never creating purchases or stock movements automatically.
- Production claims remain blocked until the acceptance gate in [DATA_CONTRACT.md](../research/data/DATA_CONTRACT.md) and [REAL_DATA_READINESS_CHECKLIST.md](REAL_DATA_READINESS_CHECKLIST.md) is signed off.
