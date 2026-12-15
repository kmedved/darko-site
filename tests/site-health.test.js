import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { allowlistedUrl } from '../src/lib/server/queryAllowlist.js';
import { DEFAULT_LIMITS, freshnessProblems, limitsFromEnv } from '../scripts/site-health.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const now = Date.parse('2026-12-16T16:00:00Z');

test('a site serving last night’s games from this morning’s build is fresh', () => {
    assert.deepEqual(freshnessProblems({ ratings_through: '2026-12-15', built_at: '2026-12-16T13:05:00Z' }, { now }), []);
});

test('an old build means the nightly publish or its redeploy stopped', () => {
    const [problem] = freshnessProblems({ ratings_through: '2026-12-15', built_at: '2026-12-14T13:05:00Z' }, { now });
    assert.match(problem, /over 36 hours ago/);
});

test('ratings with no new game for days are stale, and an unknown date is always a problem', () => {
    const stale = freshnessProblems({ ratings_through: '2026-12-10', built_at: '2026-12-16T13:05:00Z' }, { now });
    assert.match(stale.join(' '), /run through 2026-12-10, 6 days ago \(limit 4\)/);
    const unknown = freshnessProblems({ ratings_through: null, built_at: '2026-12-16T13:05:00Z' }, { now, freshness: false });
    assert.match(unknown.join(' '), /could not say which games/);
});

test('between seasons the age limits can be turned off; limits come from repository variables', () => {
    assert.deepEqual(freshnessProblems({ ratings_through: '2026-06-20', built_at: '2026-06-21T13:00:00Z' }, { now, freshness: false }), []);
    assert.deepEqual(limitsFromEnv({}), { ...DEFAULT_LIMITS, freshness: true });
    assert.deepEqual(limitsFromEnv({ DARKO_HEALTH_FRESHNESS: 'OFF', DARKO_HEALTH_MAX_BUILD_HOURS: '48', DARKO_HEALTH_MAX_DATA_DAYS: 'x' }), {
        maxBuildHours: 48,
        maxDataDays: DEFAULT_LIMITS.maxDataDays,
        freshness: false
    });
});

test('the status endpoint reports the data date and build time, briefly cached; the workflow runs hourly', () => {
    const status = read('src/routes/api/status/+server.js');
    assert.match(status, /getLatestGameDate\(\)\.catch\(partialFallback\(null\)\)/);
    assert.match(status, /edgeSMaxAge: 300/);
    assert.match(status, /built_at:/);
    assert.equal(allowlistedUrl(new URL('https://www.darko.app/api/status?x=1')).href, 'https://www.darko.app/api/status');
    const workflow = read('.github/workflows/site-health.yml');
    assert.match(workflow, /cron: '23 \* \* \* \*'/);
    assert.match(workflow, /node scripts\/check-site-health\.mjs https:\/\/www\.darko\.app/);
    assert.match(workflow, /vars\.DARKO_HEALTH_FRESHNESS/);
});
