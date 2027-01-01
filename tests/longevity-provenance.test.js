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

const BUNDLE_SHA = '8af5a2faafd2829bdff9b17ca44e390de32fd8b2c89948848ddac8c5fcbe2b35';
const PROD_PROVENANCE = {
    schemaVersion: 1,
    modelSource: 'survivorship_projection_v1',
    purpose: 'production',
    trainedThroughDate: '2026-06-13',
    trainedThroughSeason: 2026,
    bundleSha256: BUNDLE_SHA,
    scoredAtUtc: '2026-12-31T17:26:21.204988+00:00',
    rowScope: "Rows dated through the bundle's through_date are in-sample for it."
};
const RELEASE_CUTOFF = '2026-12-30';

test('isoDateOnly accepts valid ISO dates and rejects malformed or impossible calendar dates', () => {
    assert.equal(isoDateOnly('2026-06-13'), '2026-06-13');
    assert.equal(isoDateOnly('2026-06-13T00:00:00Z'), '2026-06-13');
    assert.equal(isoDateOnly('2026-02-31'), null);
    assert.equal(isoDateOnly('not-a-date'), null);
    assert.equal(isoDateOnly(null), null);
});

test('classifyLongevityEstimate distinguishes in-sample, post-cutoff retrospective replays, and current forecasts', () => {
    assert.equal(isValidLongevityProvenance(PROD_PROVENANCE), true);
    assert.equal(isValidLongevityProvenance({ ...PROD_PROVENANCE, bundleSha256: 'not-a-sha' }), false);

    assert.deepEqual(classifyLongevityEstimate('2024-04-14', PROD_PROVENANCE, { releaseCutoff: RELEASE_CUTOFF }), {
        estimate_source: 'retrospective_in_sample',
        in_sample: true,
        model_source: 'survivorship_projection_v1',
        model_trained_through: '2026-06-13',
        model_trained_through_season: 2026,
        model_bundle_sha256: BUNDLE_SHA
    });
    // Exact training cutoff date is inclusive in-sample per the production manifest row_scope.
    assert.deepEqual(classifyLongevityEstimate('2026-06-13', PROD_PROVENANCE, { releaseCutoff: RELEASE_CUTOFF }), {
        estimate_source: 'retrospective_in_sample',
        in_sample: true,
        model_source: 'survivorship_projection_v1',
        model_trained_through: '2026-06-13',
        model_trained_through_season: 2026,
        model_bundle_sha256: BUNDLE_SHA
    });
    // Post-cutoff historical observation (on or before release cutoff, e.g. Oct 22, 2026) is out-of-sample but retrospective.
    assert.deepEqual(classifyLongevityEstimate('2026-10-22', PROD_PROVENANCE, { releaseCutoff: RELEASE_CUTOFF }), {
        estimate_source: 'retrospective_post_cutoff',
        in_sample: false,
        model_source: 'survivorship_projection_v1',
        model_trained_through: '2026-06-13',
        model_trained_through_season: 2026,
        model_bundle_sha256: BUNDLE_SHA
    });
    // Current upcoming forecast (after release cutoff).
    assert.deepEqual(classifyLongevityEstimate('2026-12-31', PROD_PROVENANCE, { releaseCutoff: RELEASE_CUTOFF }), {
        estimate_source: 'current_forecast',
        in_sample: false,
        model_source: 'survivorship_projection_v1',
        model_trained_through: '2026-06-13',
        model_trained_through_season: 2026,
        model_bundle_sha256: BUNDLE_SHA
    });
    assert.deepEqual(classifyLongevityEstimate('2026-12-31', null, { releaseCutoff: RELEASE_CUTOFF }), {
        estimate_source: null,
        in_sample: null,
        model_source: null,
        model_trained_through: null,
        model_trained_through_season: null,
        model_bundle_sha256: null
    });
});

test('buildLongevityTrajectory preserves non-truncated panel ages while recomputing truncated veteran endpoints', () => {
    const rows = [
        { season: 1997, date: '1997-04-20', x_retirement_age: 39.05 },
        { season: 2024, date: '2024-04-14', x_retirement_age: 32.9531 },
        { season: 2024, date: '2023-10-25', x_retirement_age: 32.1 },
        { season: 2026, date: '2026-06-13', x_retirement_age: 36.4474 },
        { season: 2027, date: '2026-10-22', x_retirement_age: 25.07 }
    ];
    // For <= 1,000 rows, existing non-truncated panel ages are preserved (39.0 rather than 4dp-rounded 39.1).
    const points = buildLongevityTrajectory(rows, PROD_PROVENANCE, {
        releaseCutoff: RELEASE_CUTOFF,
        existingPoints: [{ season_start: '1996-97', season_start_year: 1996, projected_retirement_age: 39 }]
    });
    assert.equal(points[0].projected_retirement_age, 39);
    assert.equal(points[1].as_of_date, '2024-04-14');
    assert.equal(points[1].estimate_source, 'retrospective_in_sample');
    assert.equal(points[2].as_of_date, '2026-06-13');
    assert.equal(points[2].estimate_source, 'retrospective_in_sample');
    assert.equal(points[3].as_of_date, '2026-10-22');
    assert.equal(points[3].estimate_source, 'retrospective_post_cutoff');
    assert.equal(points[3].in_sample, false);

    // When career rows exceed the legacy 1,000-row cap, the last panel season may have been mid-season
    // truncated (e.g. LeBron 2013-14 = 41.0 mid-season vs 41.2 season-end) and must be recomputed.
    const veteranRows = [
        ...Array.from({ length: 999 }, (_, i) => ({ season: 2004, date: '2004-04-14', x_retirement_age: 34.3 + (i === 998 ? 0 : 0) })),
        { season: 2014, date: '2014-01-15', x_retirement_age: 41.0 },
        { season: 2014, date: '2014-06-15', x_retirement_age: 41.2 },
        { season: 2027, date: '2027-01-01', x_retirement_age: 43.7 }
    ];
    const veteranPanel = [
        { season_start: '2003-04', season_start_year: 2003, projected_retirement_age: 34.3 },
        { season_start: '2013-14', season_start_year: 2013, projected_retirement_age: 41 }
    ];
    const veteran = buildLongevityTrajectory(veteranRows, PROD_PROVENANCE, {
        releaseCutoff: RELEASE_CUTOFF,
        existingPoints: veteranPanel
    });
    assert.equal(veteran.length, 3);
    assert.equal(veteran[0].projected_retirement_age, 34.3);
    assert.equal(veteran[1].projected_retirement_age, 41.2);
    assert.equal(veteran[1].estimate_source, 'retrospective_in_sample');
    assert.equal(veteran[2].as_of_date, '2027-01-01');
    assert.equal(veteran[2].estimate_source, 'current_forecast');
    assert.equal(veteran[2].in_sample, false);
});

test('annotateLongevityRow and annotateLongevityTrajectory enrich active and trajectory payloads', () => {
    const active = annotateLongevityRow(
        { nba_id: 1641705, player_name: 'Victor Wembanyama', est_retirement_age: 37.1 },
        PROD_PROVENANCE,
        { asOfDate: '2026-12-31', releaseCutoff: RELEASE_CUTOFF }
    );
    assert.equal(active.as_of_date, '2026-12-31');
    assert.equal(active.estimate_source, 'current_forecast');
    assert.equal(active.in_sample, false);
    assert.equal(active.model_trained_through, '2026-06-13');
    assert.equal(active.model_bundle_sha256, BUNDLE_SHA);

    const [point] = annotateLongevityTrajectory(
        [{ season_start: '2023-24', season_start_year: 2023, as_of_date: '2024-04-14', projected_retirement_age: 33 }],
        PROD_PROVENANCE,
        { releaseCutoff: RELEASE_CUTOFF }
    );
    assert.equal(point.estimate_source, 'retrospective_in_sample');
    assert.equal(point.in_sample, true);
    assert.equal(point.model_bundle_sha256, BUNDLE_SHA);
});
