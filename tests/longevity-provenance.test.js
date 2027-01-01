import test from 'node:test';
import assert from 'node:assert/strict';

import {
    annotateLongevityRow,
    annotateLongevityTrajectory,
    buildLongevityTrajectory,
    classifyLongevityEstimate,
    isValidLongevityProvenance,
    isoDateOnly
} from '../src/lib/utils/longevityProvenance.js';

const PROD_PROVENANCE = {
    schemaVersion: 1,
    modelSource: 'survivorship_projection_v1',
    purpose: 'production',
    trainedThroughDate: '2026-06-13',
    trainedThroughSeason: 2026,
    bundleSha256: '8af5a2faafd2829bdff9b17ca44e390de32fd8b2c89948848ddac8c5fcbe2b35',
    scoredAtUtc: '2026-12-31T17:26:21.204988+00:00',
    rowScope: "Rows dated through the bundle's through_date are in-sample for it."
};

test('isoDateOnly accepts valid ISO dates and rejects malformed or impossible calendar dates', () => {
    assert.equal(isoDateOnly('2026-06-13'), '2026-06-13');
    assert.equal(isoDateOnly('2026-06-13T00:00:00Z'), '2026-06-13');
    assert.equal(isoDateOnly('2026-02-31'), null);
    assert.equal(isoDateOnly('not-a-date'), null);
    assert.equal(isoDateOnly(null), null);
});

test('classifyLongevityEstimate separates in-sample dates (<= cutoff) from post-cutoff forecasts (> cutoff)', () => {
    assert.equal(isValidLongevityProvenance(PROD_PROVENANCE), true);
    assert.deepEqual(classifyLongevityEstimate('2024-04-14', PROD_PROVENANCE), {
        estimate_source: 'retrospective_in_sample',
        in_sample: true,
        model_source: 'survivorship_projection_v1',
        model_trained_through: '2026-06-13',
        model_trained_through_season: 2026
    });
    // Exact training cutoff date is inclusive in-sample per the production manifest row_scope.
    assert.deepEqual(classifyLongevityEstimate('2026-06-13', PROD_PROVENANCE), {
        estimate_source: 'retrospective_in_sample',
        in_sample: true,
        model_source: 'survivorship_projection_v1',
        model_trained_through: '2026-06-13',
        model_trained_through_season: 2026
    });
    assert.deepEqual(classifyLongevityEstimate('2026-12-31', PROD_PROVENANCE), {
        estimate_source: 'post_cutoff_forecast',
        in_sample: false,
        model_source: 'survivorship_projection_v1',
        model_trained_through: '2026-06-13',
        model_trained_through_season: 2026
    });
    assert.deepEqual(classifyLongevityEstimate('2026-12-31', null), {
        estimate_source: null,
        in_sample: null,
        model_source: null,
        model_trained_through: null,
        model_trained_through_season: null
    });
});

test('buildLongevityTrajectory keeps latest row per season and labels in-sample vs post-cutoff', () => {
    const rows = [
        { season: 2024, date: '2024-04-14', x_retirement_age: 32.9531 },
        { season: 2024, date: '2023-10-25', x_retirement_age: 32.1 },
        { season: 2026, date: '2026-06-13', x_retirement_age: 36.4474 },
        { season: 2027, date: '2026-12-31', x_retirement_age: 37.0976 }
    ];

    const points = buildLongevityTrajectory(rows, PROD_PROVENANCE);
    assert.deepEqual(points, [
        {
            season_start: '2023-24',
            season_start_year: 2023,
            as_of_date: '2024-04-14',
            projected_retirement_age: 33,
            estimate_source: 'retrospective_in_sample',
            in_sample: true,
            model_source: 'survivorship_projection_v1',
            model_trained_through: '2026-06-13',
            model_trained_through_season: 2026
        },
        {
            season_start: '2025-26',
            season_start_year: 2025,
            as_of_date: '2026-06-13',
            projected_retirement_age: 36.4,
            estimate_source: 'retrospective_in_sample',
            in_sample: true,
            model_source: 'survivorship_projection_v1',
            model_trained_through: '2026-06-13',
            model_trained_through_season: 2026
        },
        {
            season_start: '2026-27',
            season_start_year: 2026,
            as_of_date: '2026-12-31',
            projected_retirement_age: 37.1,
            estimate_source: 'post_cutoff_forecast',
            in_sample: false,
            model_source: 'survivorship_projection_v1',
            model_trained_through: '2026-06-13',
            model_trained_through_season: 2026
        }
    ]);
});

test('annotateLongevityRow and annotateLongevityTrajectory enrich active and trajectory payloads', () => {
    const active = annotateLongevityRow(
        { nba_id: 1641705, player_name: 'Victor Wembanyama', est_retirement_age: 37.1 },
        PROD_PROVENANCE,
        { asOfDate: '2026-12-31' }
    );
    assert.equal(active.as_of_date, '2026-12-31');
    assert.equal(active.estimate_source, 'post_cutoff_forecast');
    assert.equal(active.in_sample, false);
    assert.equal(active.model_trained_through, '2026-06-13');

    const [point] = annotateLongevityTrajectory(
        [{ season_start: '2023-24', season_start_year: 2023, as_of_date: '2024-04-14', projected_retirement_age: 33 }],
        PROD_PROVENANCE
    );
    assert.equal(point.estimate_source, 'retrospective_in_sample');
    assert.equal(point.in_sample, true);
});
