from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
OPERATIONAL_PATH = ROOT / 'research' / 'data' / 'operational_demand.csv'
SYNTHETIC_PATH = ROOT / 'research' / 'data' / 'synthetic_demand.csv'

REQUIRED_COLUMNS = {
    'date',
    'medicine_id',
    'medicine_name',
    'medicine_category',
    'quantity_issued',
    'is_stockout_censored',
}
MINIMUM_DAYS = 30
MINIMUM_MEDICINES = 2
TRAIN_RATIO = 0.8


def parse_boolean(value: object, column: str, row_number: int) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)) and value in (0, 1):
        return bool(value)
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {'true', '1', 'yes'}:
            return True
        if normalized in {'false', '0', 'no'}:
            return False
    raise ValueError(f'Row {row_number}: {column} must be a boolean value.')


def load_dataset(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path)
    missing = sorted(REQUIRED_COLUMNS - set(df.columns))
    if missing:
        raise ValueError(f'{path.name} is missing required columns: {missing}')

    date_text = df['date'].astype('string').str.strip()
    iso_dates = date_text.str.fullmatch(r'\d{4}-\d{2}-\d{2}').fillna(False)
    if not iso_dates.all():
        raise ValueError(f'{path.name} contains {int((~iso_dates).sum())} dates that are not ISO calendar dates.')
    dates = pd.to_datetime(date_text, format='%Y-%m-%d', errors='coerce', utc=True)
    if dates.isna().any():
        raise ValueError(f'{path.name} contains {int(dates.isna().sum())} invalid calendar dates.')
    df['date'] = dates

    medicine_ids = df['medicine_id'].astype('string').str.strip()
    missing_ids = medicine_ids.isna() | medicine_ids.eq('')
    if missing_ids.any():
        raise ValueError(f'{path.name} contains {int(missing_ids.sum())} missing medicine identifiers.')
    df['medicine_id'] = medicine_ids

    for column in ('medicine_name', 'medicine_category'):
        values = df[column].astype('string').str.strip()
        missing_values = values.isna() | values.eq('')
        if missing_values.any():
            raise ValueError(f'{path.name} contains {int(missing_values.sum())} missing {column} values.')
        df[column] = values

    quantities = pd.to_numeric(df['quantity_issued'], errors='coerce')
    invalid_quantities = quantities.isna() | quantities.lt(0) | quantities.mod(1).ne(0)
    if invalid_quantities.any():
        raise ValueError(
            f'{path.name} contains {int(invalid_quantities.sum())} quantities that are not non-negative integers.'
        )
    df['quantity_issued'] = quantities.astype('int64')

    for row_index, value in enumerate(df['is_stockout_censored'], start=2):
        parse_boolean(value, 'is_stockout_censored', row_index)
    df['is_stockout_censored'] = df['is_stockout_censored'].map(
        lambda value: parse_boolean(value, 'is_stockout_censored', 0)
    )

    if 'is_synthetic' in df.columns:
        df['is_synthetic'] = df['is_synthetic'].map(
            lambda value: None if pd.isna(value) else parse_boolean(value, 'is_synthetic', 0)
        )
    return df.reset_index(drop=True)


def assess_dataset(
    df: pd.DataFrame,
    dataset_name: str = 'operational_demand.csv',
    as_of: datetime | None = None,
) -> dict:
    as_of_timestamp = pd.Timestamp(as_of or datetime.now(timezone.utc))
    as_of_date = (
        as_of_timestamp.tz_localize('UTC')
        if as_of_timestamp.tzinfo is None
        else as_of_timestamp.tz_convert('UTC')
    ).normalize()
    rows = len(df)
    dates = pd.to_datetime(df['date'], errors='coerce', utc=True) if rows else pd.Series(dtype='datetime64[ns, UTC]')
    quantities = pd.to_numeric(df['quantity_issued'], errors='coerce') if rows else pd.Series(dtype='float64')
    medicine_ids = df['medicine_id'].astype('string').str.strip() if rows else pd.Series(dtype='string')
    duplicate_count = int(df.assign(date=dates, medicine_id=medicine_ids).duplicated(
        subset=['date', 'medicine_id'],
    ).sum()) if rows else 0
    future_count = int(dates.gt(as_of_date).sum()) if rows else 0
    invalid_quantity_count = int(
        (quantities.isna() | quantities.lt(0) | quantities.mod(1).ne(0)).sum()
    ) if rows else 0
    unique_dates = sorted(dates.dropna().unique())
    medicine_count = int(medicine_ids.nunique())

    date_from = pd.Timestamp(unique_dates[0]) if unique_dates else None
    date_to = pd.Timestamp(unique_dates[-1]) if unique_dates else None
    expected_calendar_days = (date_to - date_from).days + 1 if date_from is not None and date_to is not None else 0
    split_index = max(1, math.floor(len(unique_dates) * TRAIN_RATIO)) if unique_dates else 0
    split_date = pd.Timestamp(unique_dates[split_index - 1]) if split_index else None

    if 'is_synthetic' not in df.columns:
        source_classification = 'unknown'
    else:
        synthetic_values = df['is_synthetic'].map(
            lambda value: None if pd.isna(value) else parse_boolean(value, 'is_synthetic', 0)
        )
        known_flags = set(synthetic_values.dropna().tolist())
        if not known_flags or synthetic_values.isna().any():
            source_classification = 'unknown'
        elif known_flags == {True}:
            source_classification = 'synthetic'
        elif known_flags == {False}:
            source_classification = 'approval-required'
        else:
            source_classification = 'mixed'

    per_medicine = []
    split_coverage_passed = bool(unique_dates) and split_index < len(unique_dates)
    for medicine_id in sorted(medicine_ids.dropna().unique()):
        mask = medicine_ids.eq(medicine_id)
        medicine_dates = dates[mask].dropna()
        medicine_quantities = quantities[mask]
        unique_medicine_dates = sorted(medicine_dates.unique())
        train_count = int((medicine_dates <= split_date).sum()) if split_date is not None else 0
        test_count = int((medicine_dates > split_date).sum()) if split_date is not None else 0
        split_coverage_passed = split_coverage_passed and train_count > 0 and test_count > 0
        zero_demand_count = int(medicine_quantities.eq(0).sum())
        observed_days = len(unique_medicine_dates)
        per_medicine.append({
            'medicine_id': str(medicine_id),
            'observations': int(mask.sum()),
            'observed_days': observed_days,
            'missing_calendar_days': max(expected_calendar_days - observed_days, 0),
            'calendar_coverage_rate': round(observed_days / expected_calendar_days, 4)
            if expected_calendar_days else 0,
            'zero_demand_days': zero_demand_count,
            'zero_demand_rate': round(zero_demand_count / int(mask.sum()), 4)
            if int(mask.sum()) else 0,
            'chronological_split': {
                'train_observations': train_count,
                'test_observations': test_count,
            },
        })

    censored_count = int(df['is_stockout_censored'].map(
        lambda value: parse_boolean(value, 'is_stockout_censored', 0)
    ).sum()) if rows else 0
    quality_checks = {
        'non_empty_dataset': {'passed': rows > 0, 'rows': rows},
        'unique_medicine_date_rows': {'passed': duplicate_count == 0, 'duplicate_rows': duplicate_count},
        'no_future_dates': {'passed': future_count == 0, 'future_rows': future_count},
        'non_negative_integer_demand': {
            'passed': invalid_quantity_count == 0,
            'invalid_rows': invalid_quantity_count,
        },
        'minimum_history': {'passed': len(unique_dates) >= MINIMUM_DAYS, 'required_days': MINIMUM_DAYS},
        'minimum_medicine_count': {
            'passed': medicine_count >= MINIMUM_MEDICINES,
            'required_medicines': MINIMUM_MEDICINES,
        },
        'chronological_split_coverage': {
            'passed': split_coverage_passed,
            'strategy': '80% chronological train / 20% chronological test by date',
            'train_through': split_date.date().isoformat() if split_date is not None else None,
            'test_from': pd.Timestamp(unique_dates[split_index]).date().isoformat()
            if split_index < len(unique_dates) else None,
        },
    }

    blocking_reasons = []
    for check_name, check in quality_checks.items():
        if not check['passed']:
            blocking_reasons.append(f'{check_name.replace("_", " ").capitalize()} check did not pass.')
    if source_classification == 'synthetic':
        blocking_reasons.append('Synthetic data cannot establish operational dataset readiness.')
    elif source_classification == 'mixed':
        blocking_reasons.append('Synthetic and non-synthetic rows must not be mixed.')
    elif source_classification == 'unknown':
        blocking_reasons.append('Dataset source cannot be established because its synthetic marker is missing.')

    warnings = []
    if any(item['missing_calendar_days'] for item in per_medicine):
        warnings.append('Missing medicine/date rows are reported as gaps and are not treated as zero-demand days.')
    if censored_count == 0:
        warnings.append('No stockout-censored rows are represented; observed issues may understate requested demand.')

    baseline_ready = not blocking_reasons
    return {
        'report_version': '2.0.0',
        'dataset': dataset_name,
        'scope': 'Research dataset readiness; this report is not production approval.',
        'synthetic_or_approved': source_classification,
        'baseline_ready': baseline_ready,
        'production_ready': False,
        'approved_dataset_required': True,
        'required_signoff': ['project lead', 'ML engineer', 'supervisor'],
        'date_range': {
            'from': date_from.date().isoformat() if date_from is not None else None,
            'to': date_to.date().isoformat() if date_to is not None else None,
            'extracted_as_of': as_of_date.date().isoformat(),
            'calendar_days': expected_calendar_days,
        },
        'metrics': {
            'rows': rows,
            'medicines': medicine_count,
            'unique_days': len(unique_dates),
            'zero_demand_rows': int(quantities.eq(0).sum()) if rows else 0,
            'stockout_censored_rows': censored_count,
        },
        'quality_checks': quality_checks,
        'medicine_coverage': per_medicine,
        'reasons': blocking_reasons,
        'warnings': warnings,
        'limitations': [
            'A passing baseline readiness check does not imply privacy review, owner approval, or production fitness.',
            'Forecast evaluation must keep the chronological split and report limitations by medicine.',
        ],
    }


def evaluate_operational_readiness(as_of: datetime | None = None) -> dict:
    if not OPERATIONAL_PATH.exists():
        return assess_dataset(pd.DataFrame(columns=REQUIRED_COLUMNS), as_of=as_of)
    try:
        dataset = load_dataset(OPERATIONAL_PATH)
    except (OSError, ValueError, pd.errors.EmptyDataError, pd.errors.ParserError) as exc:
        report = assess_dataset(pd.DataFrame(columns=REQUIRED_COLUMNS), as_of=as_of)
        report['dataset'] = OPERATIONAL_PATH.name
        report['baseline_ready'] = False
        report['reasons'] = [f'Operational dataset failed validation: {exc}']
        return report
    return assess_dataset(dataset, OPERATIONAL_PATH.name, as_of)


def main() -> None:
    report = evaluate_operational_readiness()
    output_path = ROOT / 'research' / 'results' / 'data_readiness_report.json'
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
