# Demand research data

`synthetic_demand.csv` is generated research data. It is not production inventory, not patient data, and must not be used to claim real-world model performance.

Generate it from the backend directory:

```bash
npm run research:demand
```

The generator is deterministic and produces 180 daily observations for three synthetic medicines. It includes weekday effects, mild seasonality, and bounded noise. Experiments must document that the data is synthetic and should later be repeated with an approved real dataset or a clearly documented de-identified source.

Expected columns:

- `date`
- `medicine_id`
- `medicine_name`
- `quantity_issued`
- `is_synthetic`

## Baseline evaluation

Run the chronological 80/20 comparison from the backend directory:

```bash
npm run research:evaluate
```

The result is written to `research/results/synthetic_baseline_evaluation.json`. The current experiment compares a naive last-value baseline with a seven-day moving average using MAE; the moving average also reports RMSE. The current synthetic run is an engineering baseline only and is not evidence of production forecasting performance.
The report includes RMSE, signed forecast bias, zero-demand behavior, chronological train/test coverage, scope, model version, and explicit limitations for each medicine.

## Dataset readiness

Run the operational-data readiness check from the backend directory:

```bash
npm run research:readiness
```

The report is written to `research/results/data_readiness_report.json`. It records the dataset date range and extraction date, per-medicine calendar coverage, missing medicine/date rows, zero-demand rates, stockout-censoring coverage, and an 80/20 chronological split. Missing dates are reported as gaps, never converted into zero demand. Duplicate keys, future dates, invalid quantities, mixed synthetic data, and insufficient history block baseline readiness. A passing baseline check is not production approval; explicit project, ML, and supervisor sign-off is still required.

Run the readiness report tests from the repository root:

```bash
python -m unittest research.test_check_data_readiness
```

## Tuned LightGBM forecasting model

Run the research-grade LightGBM demand model from the backend directory:

```bash
npm run research:ml
```

For an approved operational dataset, use the explicit release command:

```bash
npm run research:ml:operational
```

This command exports the operationally trained artifact used by the live API.
It is intentionally separate from `research:ml` so a synthetic fallback cannot
silently replace an operational release. Confirm the readiness, governance,
privacy, and model-review gates before running it for a deployed environment.

This script benchmarks LightGBM, Extra Trees, Random Forest, and
HistGradientBoosting using the same calendar, lag, and rolling-window
features and three rolling time-series validation folds. It then selects the
best LightGBM configuration for the portable TypeScript inference artifact,
because the live API currently evaluates LightGBM tree exports directly. The
results also identify the best benchmark model overall, including models that
are not yet deployable through the live API. A final chronological holdout,
naive and seven-day moving-average baselines, per-medicine metrics, feature
importance, and dataset coverage profile are also reported.

The current synthetic run selected `lightgbm_regularized`:

- rolling-validation MAE: `1.295`
- final holdout MAE: `1.317`
- final holdout RMSE: `1.661`
- final holdout seven-day moving-average MAE: `1.711`
- final holdout naive MAE: `2.844`

These results show improvement on the synthetic benchmark only. The
operational dataset is evaluated separately and is preferred automatically
when it meets the readiness gate.

The current operational run selected `lightgbm_l1_tuned` using aligned 23-feature engineering (calendar, lags, rolling stats, same-weekday 4-week mean, and 7-vs-30 day trend):

- 20,080 rows across 20 medicines (19,480 feature rows after 30-day lag window)
- 1,004 complete daily dates from 2024-01-01 through 2026-09-30
- no duplicate medicine/date rows and no missing values
- rolling-validation MAE (on training split): `0.408`
- untouched chronological holdout MAE: `0.394`
- untouched chronological holdout RMSE: `1.011`
- untouched chronological holdout seven-day moving-average MAE: `1.709`
- untouched chronological holdout naive MAE: `1.068`

The latest operational multi-model benchmark (rolling validation on the training split) ranked the models as follows by MAE:

- LightGBM L1 tuned (`lightgbm_l1_tuned`): `0.408` (best overall benchmark and currently exported)
- Extra Trees: `0.512` (not currently deployable by the TypeScript runtime)
- HistGradientBoosting: `0.521` (not currently deployable by the TypeScript runtime)
- LightGBM L2 tuned: `0.522`
- LightGBM baseline: `0.526`
- LightGBM regularized: `0.528`
- Random Forest: `0.531` (not currently deployable by the TypeScript runtime)
- LightGBM conservative: `0.692`

These rankings are model-selection evidence on the current operational
dataset, not a guarantee of future performance. Extra Trees should only
replace the live artifact after a compatible inference implementation and
the same governance/release checks are completed.

The operational data contains no stockout-censored rows. That is a limitation
for production demand interpretation: observed issues may not represent
unmet demand during stockouts. The model artifact is therefore operationally
trained but remains advisory until censoring coverage, privacy review, and
business model sign-off are complete.

When the synthetic dataset is selected, the script writes evaluation metrics
and prediction output under `research/results/` and exports a portable tree
model plus dashboard metric artifacts under `backend/ml-artifacts/`. The
exported artifact is retrained on all available synthetic feature rows after
selection so the demonstration inference model uses the full development
history. The API evaluates those exported trees directly in TypeScript; a
separate Python inference server is not required.

The live endpoint `GET /api/v1/reports/forecast-ml/predictions?medicineId={id}` applies the packaged model to 30 full UTC days of that medicine's stock OUT transactions. The packaged model is generated from whichever dataset passes the readiness gate. `npm run research:ml` exports a synthetic artifact for development when operational history is insufficient, while `npm run research:ml:operational` explicitly exports an operational artifact. The operational command must only be run after approved data, representative evaluation, privacy review, and model governance sign-off. Training success alone does not make a model production-calibrated.
