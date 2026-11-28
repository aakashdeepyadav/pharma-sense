from __future__ import annotations

import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from research.check_data_readiness import assess_dataset, load_dataset


AS_OF = datetime(2026, 3, 1, tzinfo=timezone.utc)


def make_dataset(days: int = 40) -> pd.DataFrame:
    dates = pd.date_range('2026-01-01', periods=days, freq='D')
    return pd.DataFrame([
        {
            'date': date,
            'medicine_id': medicine_id,
            'medicine_name': f'Medicine {medicine_id}',
            'medicine_category': 'Synthetic category',
            'quantity_issued': 0 if index % 10 == 0 else index + 1,
            'is_stockout_censored': False,
            'is_synthetic': False,
        }
        for index, date in enumerate(dates)
        for medicine_id in ('MED-A', 'MED-B')
    ])


class DatasetReadinessTests(unittest.TestCase):
    def test_reports_chronological_split_zero_demand_and_per_medicine_coverage(self) -> None:
        report = assess_dataset(make_dataset(), as_of=AS_OF)

        self.assertTrue(report['baseline_ready'])
        self.assertFalse(report['production_ready'])
        self.assertEqual(report['date_range']['calendar_days'], 40)
        self.assertEqual(report['quality_checks']['chronological_split_coverage']['strategy'],
                         '80% chronological train / 20% chronological test by date')
        self.assertEqual(report['medicine_coverage'][0]['chronological_split'], {
            'train_observations': 32,
            'test_observations': 8,
        })
        self.assertEqual(report['medicine_coverage'][0]['zero_demand_days'], 4)

    def test_reports_missing_days_as_gaps_not_zero_demand(self) -> None:
        dataset = make_dataset()
        missing_day = dataset.index[(dataset['medicine_id'] == 'MED-B') & (dataset.index // 2 == 5)][0]
        dataset = dataset.drop(index=missing_day)

        report = assess_dataset(dataset, as_of=AS_OF)
        medicine = next(item for item in report['medicine_coverage'] if item['medicine_id'] == 'MED-B')

        self.assertEqual(medicine['missing_calendar_days'], 1)
        self.assertIn('not treated as zero-demand days', report['warnings'][0])

    def test_duplicate_rows_and_future_dates_block_baseline_readiness(self) -> None:
        dataset = make_dataset()
        dataset = pd.concat([dataset, dataset.iloc[[0]], dataset.iloc[[0]]], ignore_index=True)
        dataset['date'] = pd.to_datetime(dataset['date'], utc=True)
        dataset.loc[len(dataset) - 1, 'date'] = pd.Timestamp('2026-03-02', tz='UTC')

        report = assess_dataset(dataset, as_of=AS_OF)

        self.assertFalse(report['baseline_ready'])
        self.assertEqual(report['quality_checks']['unique_medicine_date_rows']['duplicate_rows'], 1)
        self.assertGreater(report['quality_checks']['no_future_dates']['future_rows'], 0)

    def test_mixed_synthetic_and_non_synthetic_rows_are_blocked(self) -> None:
        dataset = make_dataset()
        dataset.loc[0, 'is_synthetic'] = True

        report = assess_dataset(dataset, as_of=AS_OF)

        self.assertEqual(report['synthetic_or_approved'], 'mixed')
        self.assertFalse(report['baseline_ready'])
        self.assertTrue(any('must not be mixed' in reason for reason in report['reasons']))

    def test_unknown_synthetic_marker_blocks_baseline_readiness(self) -> None:
        dataset = make_dataset()
        dataset['is_synthetic'] = dataset['is_synthetic'].astype('object')
        dataset.loc[0, 'is_synthetic'] = None

        report = assess_dataset(dataset, as_of=AS_OF)

        self.assertEqual(report['synthetic_or_approved'], 'unknown')
        self.assertFalse(report['baseline_ready'])

    def test_load_dataset_rejects_non_integer_demand(self) -> None:
        dataset = make_dataset()
        dataset.loc[0, 'quantity_issued'] = -1
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'invalid.csv'
            dataset.to_csv(path, index=False, date_format='%Y-%m-%d')

            with self.assertRaisesRegex(ValueError, 'non-negative integers'):
                load_dataset(path)


if __name__ == '__main__':
    unittest.main()
