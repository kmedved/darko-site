import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { allowlistedUrl } from '../src/lib/server/queryAllowlist.js';
import { DEFAULT_LIMITS, freshnessProblems, freshnessWarnings, limitsFromEnv } from '../scripts/site-health.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const now = Date.parse('2026-12-16T16:00:00Z');
const live = '2026-12-16T15:58:00Z';

test('a site serving last night’s games from this morning’s build is fresh', () => {
    assert.deepEqual(freshnessProblems({ ratings_through: '2026-12-15', built_at: '2026-12-16T13:05:00Z', generated_at: live }, { now }), []);
    assert.deepEqual(freshnessWarnings({ built_at: '2026-12-16T13:05:00Z' }, { now }), []);
});

test('a build a day or two old only warns (a day without games); days old fails', () => {
    const holiday = { ratings_through: '2026-12-14', built_at: '2026-12-14T13:05:00Z', generated_at: live };
    assert.deepEqual(freshnessProblems(holiday, { now }), []);
    assert.match(freshnessWarnings(holiday, { now }).join(' '), /50 hours old/);
    const [problem] = freshnessProblems({ ratings_through: '2026-12-15', built_at: '2026-12-11T13:05:00Z', generated_at: live }, { now });
    assert.match(problem, /over 96 hours ago/);
});

test('a status served from cache is not evidence the site is up', () => {
    const [problem] = freshnessProblems({ ratings_through: '2026-12-15', built_at: '2026-12-16T13:05:00Z', generated_at: '2026-12-16T15:30:00Z' }, { now });
    assert.match(problem, /more than 15 minutes ago: a cached copy/);
    assert.match(freshnessProblems({ ratings_through: '2026-12-15', built_at: '2026-12-16T13:05:00Z' }, { now }).join(' '), /an unknown time/);
});

test('ratings with no new game for days are stale, and an unknown date is always a problem', () => {
    const stale = freshnessProblems({ ratings_through: '2026-12-10', built_at: '2026-12-16T13:05:00Z', generated_at: live }, { now });
    assert.match(stale.join(' '), /run through 2026-12-10, 6 days ago \(limit 4\)/);
    const unknown = freshnessProblems({ ratings_through: null, built_at: '2026-12-16T13:05:00Z', generated_at: live }, { now, freshness: false });
    assert.match(unknown.join(' '), /could not say which games/);
});

test('between seasons the age limits can be turned off; limits come from repository variables', () => {
    assert.deepEqual(freshnessProblems({ ratings_through: '2026-06-20', built_at: '2026-06-21T13:00:00Z', generated_at: live }, { now, freshness: false }), []);
    assert.deepEqual(limitsFromEnv({}), { ...DEFAULT_LIMITS, freshness: true, requireStatic: false });
    assert.deepEqual(limitsFromEnv({ DARKO_HEALTH_FRESHNESS: 'OFF', DARKO_HEALTH_MAX_BUILD_HOURS: '120', DARKO_HEALTH_MAX_DATA_DAYS: 'x' }), {
        ...DEFAULT_LIMITS,
        maxBuildHours: 120,
        freshness: false,
        requireStatic: false
    });
});

test('a static release must be named and readable; once required, a site back on Supabase fails (#975)', () => {
    const fresh = { ratings_through: '2026-12-15', built_at: '2026-12-16T13:05:00Z', generated_at: live };
    const serving = { ...fresh, data_source: 'static', release_id: 'archive_2026-12-16', static_read: 'ok', static_read_ms: 12 };
    const supabase = { ...fresh, data_source: 'supabase', release_id: null };
    for (const requireStatic of [false, true]) {
        assert.deepEqual(freshnessProblems(serving, { now, requireStatic }), [], `a readable release, requireStatic ${requireStatic}`);
        // Static, whether required or not: it must say which release and read it.
        for (const release_id of [null, undefined, '', '   ', 42]) {
            assert.match(freshnessProblems({ ...serving, release_id }, { now, requireStatic }).join(' '), /not which one \(no release_id\)/, JSON.stringify(release_id));
        }
        const [unread] = freshnessProblems({ ...serving, static_read: 'failed', static_read_error: 'redirect', static_read_status: 302 }, { now, requireStatic });
        assert.match(unread, /could not read its own static release files \(its self-fetch of \/data\/ failed: redirect, HTTP 302\)/);
        assert.equal(freshnessProblems({ ...serving, static_read: undefined }, { now, requireStatic }).length, 1, 'no probe result is a failure');
        // Even with freshness off between seasons.
        assert.equal(freshnessProblems({ ...serving, static_read: 'failed' }, { now, requireStatic, freshness: false }).length, 1);
    }
    // Not required yet (Production on Supabase): fine. Required: Supabase, or no status field, fails.
    assert.deepEqual(freshnessProblems(supabase, { now }), []);
    assert.match(freshnessProblems(supabase, { now, requireStatic: true }).join(' '), /not serving a static release \(data_source: supabase\) but DARKO_HEALTH_REQUIRE_STATIC is on/);
    assert.match(freshnessProblems(fresh, { now, requireStatic: true }).join(' '), /data_source: missing/);
    assert.equal(freshnessProblems(supabase, { now, requireStatic: true, freshness: false }).length, 1);
    for (const [value, expected] of [['on', true], ['ON', true], [' true ', true], ['1', true], ['off', false], ['', false], ['yes please', false], [undefined, false]]) {
        assert.equal(limitsFromEnv({ DARKO_HEALTH_REQUIRE_STATIC: value }).requireStatic, expected, String(value));
    }
    assert.match(read('.github/workflows/site-health.yml'), /DARKO_HEALTH_REQUIRE_STATIC: \$\{\{ vars\.DARKO_HEALTH_REQUIRE_STATIC \}\}/);
});

test('the status endpoint reports the data date and build time, briefly cached; the workflow runs hourly', () => {
    const status = read('src/routes/api/status/+server.js');
    assert.match(status, /getLatestGameDate\(\)\.catch\(partialFallback\(null\)\)/);
    assert.match(status, /edgeSMaxAge: 300, swr: 60, sie: 300/);
    assert.match(status, /built_at:/);
    assert.equal(allowlistedUrl(new URL('https://www.darko.app/api/status?x=1')).href, 'https://www.darko.app/api/status');
    const workflow = read('.github/workflows/site-health.yml');
    assert.match(workflow, /cron: '23 \* \* \* \*'/);
    assert.match(workflow, /node scripts\/check-site-health\.mjs https:\/\/www\.darko\.app/);
    assert.match(workflow, /vars\.DARKO_HEALTH_FRESHNESS/);
});
