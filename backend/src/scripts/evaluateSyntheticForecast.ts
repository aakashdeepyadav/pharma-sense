import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { evaluateForecastMetrics, movingAverageForecast, naiveForecast } from '../domain/forecasting';

type DemandRow = {
  date: string;
  medicineId: number;
  medicineName: string;
  quantity: number;
};

function parseRows(csv: string) {
  const lines = csv.trim().split(/\r?\n/).slice(1);
  return lines.map((line): DemandRow => {
    const [date, medicineId, medicineName, quantity] = line.split(',');
    return { date, medicineId: Number(medicineId), medicineName, quantity: Number(quantity) };
  });
}

function evaluateNaive(values: number[], trainRatio = 0.8) {
  const splitIndex = Math.max(1, Math.floor(values.length * trainRatio));
  const actuals = values.slice(splitIndex);
  const predictions = naiveForecast(values.slice(0, splitIndex), actuals.length);
  return {
    trainSize: splitIndex,
    testSize: actuals.length,
    ...evaluateForecastMetrics(actuals, predictions),
  };
}

function evaluateMovingAverage(values: number[], window: number, trainRatio = 0.8) {
  const splitIndex = Math.max(1, Math.floor(values.length * trainRatio));
  const history = values.slice(0, splitIndex);
  const actuals = values.slice(splitIndex);
  const predictions = actuals.map((_actual, index) => {
    const prediction = movingAverageForecast(history, window, 1)[0] ?? 0;
    history.push(actuals[index]);
    return prediction;
  });
  return {
    trainSize: splitIndex,
    testSize: actuals.length,
    ...evaluateForecastMetrics(actuals, predictions),
  };
}

async function evaluate() {
  const datasetPath = resolve(process.cwd(), '..', 'research', 'data', 'synthetic_demand.csv');
  const outputPath = resolve(process.cwd(), '..', 'research', 'results', 'synthetic_baseline_evaluation.json');
  const rows = parseRows(await readFile(datasetPath, 'utf8'));
  const results = Array.from(new Map(rows.map((row) => [row.medicineId, row])).values()).map((medicine) => {
    const values = rows.filter((row) => row.medicineId === medicine.medicineId).map((row) => row.quantity);
    const medicineRows = rows.filter((row) => row.medicineId === medicine.medicineId);
    const splitIndex = Math.max(1, Math.floor(medicineRows.length * 0.8));
    return {
      medicineId: medicine.medicineId,
      medicineName: medicine.medicineName,
      observations: values.length,
      chronologicalCoverage: {
        train: { from: medicineRows[0]?.date ?? null, to: medicineRows[splitIndex - 1]?.date ?? null, observations: splitIndex },
        test: { from: medicineRows[splitIndex]?.date ?? null, to: medicineRows.at(-1)?.date ?? null, observations: values.length - splitIndex },
      },
      naive: evaluateNaive(values),
      movingAverage: evaluateMovingAverage(values, 7),
    };
  });
  const report = {
    dataset: 'synthetic_demand.csv',
    synthetic: true,
    scope: 'Synthetic medicine demand pipeline development only',
    modelVersion: 'baseline-naive-ma7-v1',
    split: '80% chronological train, 20% chronological test',
    metrics: ['MAE', 'RMSE', 'bias', 'zero-demand MAE'],
    window: 7,
    limitations: [
      'Synthetic-only results must not be interpreted as production forecasting performance.',
      'No stockout-censoring or organization-group information is represented.',
    ],
    productionClaim: false,
    results,
  };
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`Wrote baseline evaluation to ${outputPath}`);
}

evaluate().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});