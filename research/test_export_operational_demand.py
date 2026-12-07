from __future__ import annotations

import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from research.check_data_readiness import assess_dataset, load_dataset
from research.export_operational_demand import build_query, format_export_dataframe


class ExportOperationalDemandTests(unittest.TestCase):
    def test_build_query_includes_contract_columns(self) -> None:
        query = build_query()
        self.assertIn('medicine_name', query)
        self.assertIn('medicine_category', query)
        self.assertIn('INNER JOIN "Medicine"', query)
        self.assertIn('INNER JOIN "Category"', query)

    def test_format_export_dataframe_passes_readiness_loader_and_checks(self) -> None:
        start = date(2026, 1, 1)
        rows = [
            (
                start + timedelta(days=offset),
                medicine_id,
                f'Medicine {medicine_id}',
                'Analgesic',
                5 + offset + medicine_id,
            )
            for offset in range(35)
            for medicine_id in (1, 2)
        ]
        df = format_export_dataframe(rows)

        self.assertEqual(
            list(df.columns),
            [
                'date',
                'medicine_id',
                'medicine_name',
                'medicine_category',
                'quantity_issued',
                'is_stockout_censored',
                'is_synthetic',
            ],
        )

        with tempfile.TemporaryDirectory() as directory:
            csv_path = Path(directory) / 'operational_demand.csv'
            df.to_csv(csv_path, index=False)
            loaded = load_dataset(csv_path)
            report = assess_dataset(loaded, as_of=datetime(2026, 3, 1, tzinfo=timezone.utc))

        self.assertTrue(report['baseline_ready'])
        self.assertFalse(report['production_ready'])
        self.assertEqual(report['synthetic_or_approved'], 'approval-required')
        self.assertEqual(report['metrics']['medicines'], 2)


if __name__ == '__main__':
    unittest.main()
