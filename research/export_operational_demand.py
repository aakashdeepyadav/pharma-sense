from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import pandas as pd
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
BACKEND_ENV = ROOT / 'backend' / '.env'
RESEARCH_DATA_DIR = ROOT / 'research' / 'data'
OUTPUT_PATH = RESEARCH_DATA_DIR / 'operational_demand.csv'


def get_database_url() -> str:
    if BACKEND_ENV.exists():
        load_dotenv(BACKEND_ENV)
    database_url = os.getenv('DATABASE_URL')
    if not database_url:
        raise RuntimeError('DATABASE_URL is not set. Configure backend/.env before exporting operational demand data.')

    parsed = urlsplit(database_url)
    cleaned = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, '', ''))
    return cleaned


def build_query() -> str:
    return """
        SELECT
            DATE(st."timestamp" AT TIME ZONE 'UTC') AS date,
            b."medicineId" AS medicine_id,
            m."genericName" AS medicine_name,
            c."name" AS medicine_category,
            SUM(st.quantity) AS quantity_issued
        FROM "StockTransaction" st
        INNER JOIN "Batch" b ON b.id = st."batchId"
        INNER JOIN "Medicine" m ON m.id = b."medicineId"
        INNER JOIN "Category" c ON c.id = m."categoryId"
        WHERE st.type = 'OUT'
        GROUP BY DATE(st."timestamp" AT TIME ZONE 'UTC'), b."medicineId", m."genericName", c."name"
        ORDER BY date, medicine_id
    """


def format_export_dataframe(rows: list[tuple[object, ...]]) -> pd.DataFrame:
    df = pd.DataFrame(
        rows,
        columns=['date', 'medicine_id', 'medicine_name', 'medicine_category', 'quantity_issued'],
    )
    df['date'] = pd.to_datetime(df['date'], utc=True).dt.strftime('%Y-%m-%d')
    df['medicine_id'] = df['medicine_id'].map(lambda value: f'MED-{int(value):03d}')
    df['medicine_name'] = df['medicine_name'].astype(str).str.strip()
    df['medicine_category'] = df['medicine_category'].astype(str).str.strip()
    df['quantity_issued'] = df['quantity_issued'].astype(int)
    # Operational stock-out ledger does not capture unmet demand during stockouts.
    df['is_stockout_censored'] = False
    df['is_synthetic'] = False
    df = df[
        [
            'date',
            'medicine_id',
            'medicine_name',
            'medicine_category',
            'quantity_issued',
            'is_stockout_censored',
            'is_synthetic',
        ]
    ]
    return df.sort_values(['medicine_id', 'date']).reset_index(drop=True)


def export_operational_demand() -> pd.DataFrame:
    import psycopg

    database_url = get_database_url()

    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cursor:
            cursor.execute('SET search_path TO public;')
            cursor.execute(build_query())
            rows = cursor.fetchall()

    if not rows:
        raise RuntimeError('No OUT stock transactions were found in the operational database.')

    df = format_export_dataframe(rows)
    RESEARCH_DATA_DIR.mkdir(parents=True, exist_ok=True)
    df.to_csv(OUTPUT_PATH, index=False)
    return df


def main() -> None:
    df = export_operational_demand()
    print(
        {
            'rows': int(len(df)),
            'medicines': int(df['medicine_id'].nunique()),
            'date_from': str(df['date'].min()),
            'date_to': str(df['date'].max()),
            'output_path': str(OUTPUT_PATH),
        }
    )


if __name__ == '__main__':
    main()
