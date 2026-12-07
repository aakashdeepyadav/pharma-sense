# Forecast Dataset Quality Report

## Purpose

This report summarizes the automated quality, coverage, and readiness checks for PharmaSense's forecasting datasets in `research/data/`. It separates synthetic pipeline-development data from operational-research data and documents whether each dataset meets the baseline evaluation gate defined in [DATA_CONTRACT.md](../research/data/DATA_CONTRACT.md).

**Approval status:** Baseline research pipeline checks pass; **no dataset is approved for production forecasting claims** without privacy review, data-owner sign-off, and stockout-censoring validation.

## 1. Synthetic Pipeline Dataset (`research/data/synthetic_demand.csv`)

- **Generator:** `backend/src/scripts/generateSyntheticDemand.ts` (`npm run research:demand`, deterministic LCG seed `20260930`).
- **Validator:** `backend/src/scripts/validateDemandDataset.ts` (`npm run research:validate`), output in [synthetic_data_quality.json](../research/results/synthetic_data_quality.json).
- **Status:** `PASS_WITH_WARNINGS`
- **Coverage:**
  - `540` rows across `3` synthetic medicines (`Synthetic Paracetamol`, `Synthetic Amoxicillin`, `Synthetic Cetirizine`)
  - `180` consecutive UTC calendar days (`2026-01-01` through `2026-06-29`)
  - `0` duplicate `(medicine_id, date)` rows, `0` negative/non-integer quantities, `0` future dates
  - `0` zero-demand rows (`zeroDemandRows = 0`)
- **Chronological 80/20 baseline split** ([synthetic_baseline_evaluation.json](../research/results/synthetic_baseline_evaluation.json)):
  - Train window: `2026-01-01` to `2026-05-24` (`144` observations per medicine)
  - Test window: `2026-05-25` to `2026-06-29` (`36` observations per medicine)

| Medicine | Naive MAE | Naive RMSE | Naive Bias | MA(7) MAE | MA(7) RMSE | MA(7) Bias | Zero-Demand Test Points |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Synthetic Paracetamol | 3.72 | 4.23 | -2.78 | 2.63 | 3.32 | -0.04 | 0 |
| Synthetic Amoxicillin | 3.39 | 3.85 | -3.39 | 1.68 | 2.03 | -0.15 | 0 |
| Synthetic Cetirizine | 1.64 | 1.89 | -1.42 | 1.13 | 1.37 | -0.08 | 0 |

- **Warnings:**
  - Synthetic-only data; must never be mixed into operational inventory or used as proof of production accuracy.
  - Omits `medicine_category`, `is_stockout_censored`, and `organization_group`.

## 2. Operational Research Dataset (`research/data/operational_demand.csv`)

- **Readiness evaluator:** `research/check_data_readiness.py` (`npm run research:readiness`), output in [data_readiness_report.json](../research/results/data_readiness_report.json).
- **Status:** `baseline_ready: true`, `production_ready: false` (`synthetic_or_approved: "approval-required"`).
- **Coverage & distribution:**
  - `20,080` rows across `20` medicines (`MED-001` through `MED-020`)
  - `1,004` complete UTC calendar days (`2024-01-01` through `2026-09-30`, extracted as of `2026-11-28`)
  - `100%` per-medicine calendar coverage (`0` missing calendar days per medicine)
  - `quantity_issued` range: `3` to `41` units (mean `14.51`)
  - `0` zero-demand rows (`zero_demand_rate = 0.0` across all 20 medicines)
  - `0` stockout-censored rows (`stockout_censored_rows = 0`)
- **Quality gate checks:**
  - Non-empty dataset: passed (`20,080` rows)
  - Unique `(medicine_id, date)` rows: passed (`0` duplicates)
  - No future dates: passed (`0` future rows)
  - Non-negative integer demand: passed (`0` invalid rows)
  - Minimum history (`>= 30` days) and minimum medicine count (`>= 2`): passed
  - Chronological 80/20 split coverage: passed (`train_through: 2026-03-13`, `803` observations per medicine; `test_from: 2026-03-14`, `201` observations per medicine)
- **LightGBM holdout check** ([lightgbm_forecast_metrics.json](../research/results/lightgbm_forecast_metrics.json), [lightgbm_predictions.csv](../research/results/lightgbm_predictions.csv)):
  - Feature-filtered split (`15,560` train rows / `3,900` holdout rows across 20 medicines, `195` test rows per medicine)
  - LightGBM (`lightgbm_baseline`): MAE `0.7476`, RMSE `1.3442`, signed bias `-0.0117` (versus 7-day moving average MAE `1.8336` and naive MAE `2.0013`)

## 3. Operational Database Export Alignment (`research/export_operational_demand.py`)

`research/export_operational_demand.py` exports `StockTransaction` (`type = 'OUT'`) grouped by UTC calendar day and medicine, joined with `Medicine` and `Category`, formatted to match [DATA_CONTRACT.md](../research/data/DATA_CONTRACT.md):

- UTC ISO calendar dates (`YYYY-MM-DD`)
- Pseudonymous `medicine_id` (`MED-001`, ...)
- `medicine_name`, `medicine_category`, `quantity_issued`, `is_stockout_censored`, and `is_synthetic = false`

Because the current operational PostgreSQL schema does not record failed/unmet stock-issue requests, `is_stockout_censored` defaults to `false` on export and is flagged as a dataset limitation.

## 4. Reproducibility Commands

```bash
cd backend
npm run research:demand
npm run research:validate
npm run research:evaluate
npm run research:readiness
cd ..
python -m unittest research.test_check_data_readiness research.test_export_operational_demand
```
