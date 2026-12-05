import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildLightGbmFeatures,
  LIGHTGBM_FEATURE_NAMES,
  loadLightGbmArtifact,
  LightGbmArtifact,
  predictLightGbm,
  predictLightGbmHorizon,
} from './lightgbm';

describe('LightGBM inference', () => {
  it('builds the same calendar, lag, and rolling features used by training', () => {
    const values = Array.from({ length: 30 }, (_, index) => index + 1);
    const features = buildLightGbmFeatures(values, new Date('2025-01-04T00:00:00.000Z'));

    assert.equal(features.day_of_week, 5);
    assert.equal(features.day_of_month, 4);
    assert.equal(features.month, 1);
    assert.equal(features.week_of_year, 1);
    assert.equal(features.is_weekend, 1);
    assert.equal(features.lag_1, 30);
    assert.equal(features.lag_2, 29);
    assert.equal(features.lag_3, 28);
    assert.equal(features.lag_7, 24);
    assert.equal(features.lag_14, 17);
    assert.equal(features.lag_21, 10);
    assert.equal(features.lag_28, 3);
    assert.equal(features.lag_30, 1);
    assert.equal(features.rolling_mean_3, 29);
    assert.equal(features.rolling_mean_7, 27);
    assert.equal(features.rolling_mean_14, 23.5);
    assert.equal(features.rolling_mean_30, 15.5);
    assert.equal(features.rolling_min_7, 24);
    assert.equal(features.rolling_max_7, 30);
    assert.equal(features.same_weekday_mean_4w, 13.5);
    assert.equal(features.trend_7_30, 11.5);
    assert.ok(Math.abs(features.rolling_std_7 - 2) < 1e-12);
    assert.ok(Math.abs(features.rolling_std_30 - Math.sqrt(899 / 12)) < 1e-12);
  });

  it('walks exported LightGBM trees and sums their leaf predictions', () => {
    const artifact: LightGbmArtifact = {
      format: 'lightgbm-booster-json-v1',
      model: 'test model',
      training_data_source: 'synthetic',
      trained_at: '2025-01-01T00:00:00.000Z',
      feature_names: [...LIGHTGBM_FEATURE_NAMES],
      booster: {
        tree_info: [
          {
            tree_structure: {
              split_index: 0,
              split_feature: 0,
              threshold: 5,
              decision_type: '<=',
              default_left: true,
              left_child: { leaf_value: 2.5 },
              right_child: { leaf_value: 7.25 },
            },
          },
          { tree_structure: { leaf_value: 1.25 } },
        ],
      },
    };

    const features = Object.fromEntries(LIGHTGBM_FEATURE_NAMES.map((name) => [name, 0]));
    assert.equal(predictLightGbm(artifact, features), 3.75);
    assert.equal(predictLightGbm(artifact, { ...features, day_of_week: 6 }), 8.5);
  });

  it('clips negative regression outputs at zero and rejects incompatible history', () => {
    const artifact: LightGbmArtifact = {
      format: 'lightgbm-booster-json-v1',
      model: 'test model',
      training_data_source: 'synthetic',
      trained_at: '2025-01-01T00:00:00.000Z',
      feature_names: [...LIGHTGBM_FEATURE_NAMES],
      booster: { tree_info: [{ tree_structure: { leaf_value: -3 } }] },
    };
    const features = Object.fromEntries(LIGHTGBM_FEATURE_NAMES.map((name) => [name, 0]));
    assert.equal(predictLightGbm(artifact, features), 0);
    assert.throws(() => buildLightGbmFeatures([1, 2, 3], new Date()), /30 days/);
  });

  it('rejects an artifact without any prediction trees or with average_output enabled', () => {
    const features = Object.fromEntries(LIGHTGBM_FEATURE_NAMES.map((name) => [name, 0]));
    const emptyArtifact: LightGbmArtifact = {
      format: 'lightgbm-booster-json-v1',
      model: 'test model',
      training_data_source: 'synthetic',
      trained_at: '2025-01-01T00:00:00.000Z',
      feature_names: [...LIGHTGBM_FEATURE_NAMES],
      booster: { tree_info: [] },
    };
    const rfArtifact: LightGbmArtifact = {
      format: 'lightgbm-booster-json-v1',
      model: 'rf model',
      training_data_source: 'synthetic',
      trained_at: '2025-01-01T00:00:00.000Z',
      feature_names: [...LIGHTGBM_FEATURE_NAMES],
      booster: { average_output: true, tree_info: [{ tree_structure: { leaf_value: 4 } }] },
    };

    assert.throws(() => predictLightGbm(emptyArtifact, features), /artifact is invalid/);
    assert.throws(() => predictLightGbm(rfArtifact, features), /artifact is invalid/);
  });

  it('loads the packaged model and produces finite single-step and recursive horizon predictions', async () => {
    const artifact = await loadLightGbmArtifact();
    const history = Array.from({ length: 30 }, (_, index) => 12 + (index % 6));
    const startDate = new Date('2026-10-20T00:00:00.000Z');
    const features = buildLightGbmFeatures(history, startDate);
    const prediction = predictLightGbm(artifact, features);
    const horizon = predictLightGbmHorizon(artifact, history, startDate, 7);

    assert.equal(artifact.training_data_source, 'operational');
    assert.equal(artifact.feature_names.length, LIGHTGBM_FEATURE_NAMES.length);
    assert.ok(Number.isFinite(prediction));
    assert.ok(prediction >= 0);
    assert.equal(horizon.length, 7);
    assert.equal(horizon[0].date, '2026-10-20');
    assert.equal(horizon[6].date, '2026-10-26');
    assert.equal(horizon[0].predictedQuantity, Number(prediction.toFixed(2)));
    assert.ok(horizon.every((point) => Number.isFinite(point.predictedQuantity) && point.predictedQuantity >= 0));
  });
});
