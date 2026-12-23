import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createBoundedFetch, FetchQueueTimeoutError } from '../src/lib/server/boundedFetch.js';
import { allowlistedUrl, allowlistRedirect, LEADERBOARD_PARAMS } from '../src/lib/server/queryAllowlist.js';
import { BROWSER_MAX_AGE, DAILY_EDGE_CACHE, setEdgeCache } from '../src/lib/server/cacheHeaders.js';
import { LEADERBOARD_STATE_PARAMS, leaderboardSearchParams } from '../src/lib/utils/leaderboardState.js';
import { MCP_CACHED_SOURCES, withCachedReads } from '../src/lib/server/mcp/cachedSources.js';
import { createPlayerNameLookup } from '../src/lib/server/playerNameCache.js';
import { handle, handleError } from '../src/hooks.server.js';
import { setStaticRelease } from '../src/lib/server/release/source.js';
import { PARTIAL_EDGE_CACHE, partialFallback } from '../src/lib/server/edgeCacheGuard.js';
import { HISTORY_FETCH_CONCURRENCY, settleWithConcurrency } from '../src/lib/utils/settleWithConcurrency.js';
import { readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const site = (path) => new URL(path, 'https://www.darko.app');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- boundedFetch: timeout and concurrency cap for every Supabase read (#945) ----

test('a database request that hangs fails at the timeout instead of holding the page', async () => {
    const hanging = (_input, { signal }) =>
        new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason));
        });
    const boundedFetch = createBoundedFetch({ fetchImpl: hanging, timeoutMs: 30, maxConcurrent: 2 });
    const started = Date.now();
    await assert.rejects(boundedFetch('https://db.example/rest/v1/x'), (error) => error.name === 'TimeoutError');
    assert.ok(Date.now() - started < 1_000);
    assert.deepEqual(boundedFetch.stats(), { active: 0, waiting: 0 });
});

test('at most maxConcurrent requests run at once; the rest wait their turn', async () => {
    let running = 0;
    let peak = 0;
    const slow = async () => {
        running += 1;
        peak = Math.max(peak, running);
        await sleep(15);
        running -= 1;
        return new Response('[]', { status: 200 });
    };
    const boundedFetch = createBoundedFetch({ fetchImpl: slow, maxConcurrent: 3, queueTimeoutMs: 5_000 });
    const responses = await Promise.all(Array.from({ length: 10 }, () => boundedFetch('https://db.example/')));
    assert.equal(peak, 3);
    assert.ok(responses.every((response) => response.status === 200));
    assert.deepEqual(boundedFetch.stats(), { active: 0, waiting: 0 });
});

test('a request that waits too long for a slot fails without reaching the database', async () => {
    let calls = 0;
    const slow = async () => {
        calls += 1;
        await sleep(100);
        return new Response('[]');
    };
    const boundedFetch = createBoundedFetch({ fetchImpl: slow, maxConcurrent: 1, queueTimeoutMs: 20 });
    const first = boundedFetch('https://db.example/a');
    await assert.rejects(boundedFetch('https://db.example/b'), FetchQueueTimeoutError);
    assert.equal((await first).status, 200);
    assert.equal(calls, 1);
    assert.deepEqual(boundedFetch.stats(), { active: 0, waiting: 0 });
});

test('responses keep status, headers and body, including PostgREST range and empty responses', async () => {
    const replies = {
        '/range': () => new Response('[{"a":1}]', { status: 206, headers: { 'content-range': '0-0/9' } }),
        '/empty': () => new Response(null, { status: 204 }),
        '/error': () => new Response('{"message":"nope"}', { status: 400, statusText: 'Bad Request' })
    };
    const boundedFetch = createBoundedFetch({ fetchImpl: async (input) => replies[new URL(input).pathname]() });
    const range = await boundedFetch('https://db.example/range');
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), '0-0/9');
    assert.deepEqual(await range.json(), [{ a: 1 }]);
    const empty = await boundedFetch('https://db.example/empty');
    assert.equal(empty.status, 204);
    assert.equal(await empty.text(), '');
    const failed = await boundedFetch('https://db.example/error');
    assert.equal(failed.status, 400);
    assert.equal(failed.statusText, 'Bad Request');
    assert.equal((await failed.json()).message, 'nope');
});

test("a caller's own abort signal still cancels the request", async () => {
    // As fetch does, an already-aborted signal rejects at once.
    const hanging = (_input, { signal }) =>
        new Promise((_resolve, reject) => {
            if (signal.aborted) reject(signal.reason);
            signal.addEventListener('abort', () => reject(signal.reason));
        });
    const boundedFetch = createBoundedFetch({ fetchImpl: hanging, timeoutMs: 10_000 });
    const controller = new AbortController();
    const request = boundedFetch('https://db.example/', { signal: controller.signal });
    controller.abort(new Error('caller gave up'));
    await assert.rejects(request, /caller gave up/);
});

test('the site-wide Supabase client uses the bounded fetch', () => {
    const source = read('src/lib/server/supabase.js');
    assert.match(source, /import \{ createBoundedFetch \} from '\.\/boundedFetch\.js';/);
    assert.match(source, /global: \{ fetch: createBoundedFetch\(\) \}/);
    // The active-players list follows the nightly redeploy, not a 60-second refetch.
    assert.match(source, /activePlayers: 3_600_000/);
});

// ---- Query-string allowlist on the heaviest routes (#945) ----

test('player pages keep the Time Machine date, the display preview and chart sharing parameters', () => {
    for (const path of [
        '/player/2544',
        '/player/2544?asof=2016-06-19',
        '/player/2544?display=shiny',
        '/player/2544?view=modern',
        '/player/2544?metric=o_dpm&scale=age&ids=2544',
        '/player/2544?asof=2016-06-19&display=shiny&min=1&max=200&title=Hello%20there'
    ]) {
        assert.equal(allowlistedUrl(site(path)), null, path);
    }
});

test('player pages drop unknown parameters, junk values and repeats', () => {
    const cases = [
        ['/player/2544?v=123', '/player/2544'],
        ['/player/2544?asof=2016-06-19&_=17349', '/player/2544?asof=2016-06-19'],
        ['/player/2544?asof=yesterday', '/player/2544'],
        ['/player/2544?asof=2016-02-30', '/player/2544'],
        ['/player/2544?display=retro', '/player/2544'],
        ['/player/2544?asof=2016-06-19&asof=2017-01-01', '/player/2544?asof=2016-06-19'],
        ['/player/2544?&&page=2&asof=2016-06-19', '/player/2544?asof=2016-06-19']
    ];
    for (const [from, to] of cases) {
        const next = allowlistedUrl(site(from));
        assert.ok(next, from);
        assert.equal(`${next.pathname}${next.search}`, to, from);
    }
});

test('Compare keeps its ids exactly as written and drops everything else', () => {
    assert.equal(allowlistedUrl(site('/compare?ids=203999,1641705')), null);
    assert.equal(allowlistedUrl(site('/compare?ids=203999%2C1641705&asof=2020-01-01')), null);
    const next = allowlistedUrl(site('/compare?ids=203999,1641705&ref=crawler&display=shiny'));
    assert.equal(`${next.pathname}${next.search}`, '/compare?ids=203999,1641705&display=shiny');
});

test('Trajectories keeps its chart query and page parameters and drops everything else', () => {
    for (const path of [
        '/trajectories',
        '/trajectories?ids=1,2,3,4,5,6&metric=o_dpm&scale=age',
        '/trajectories?ids=203999%2C1641705&title=Two%20centers&colors=%23ff0000,%2300ff00&annotations=a,b' +
            '&at=200&points=0&smooth=0&bandwidth=3&format=square&from=2015-10-01&to=2020-01-01&min=1&max=300&ymin=-2&ymax=8',
        '/trajectories?ids=2544&asof=2016-06-19&display=shiny'
    ]) {
        assert.equal(allowlistedUrl(site(path)), null, path);
    }
    const cases = [
        ['/trajectories?ids=2544&ref=crawler', '/trajectories?ids=2544'],
        ['/trajectories?ids=2544&ids=201939', '/trajectories?ids=2544'],
        ['/trajectories?ids=2544&display=retro', '/trajectories?ids=2544'],
        ['/trajectories?_=1734&ids=2544&metric=o_dpm', '/trajectories?ids=2544&metric=o_dpm'],
        ['/trajectories?cb=1', '/trajectories']
    ];
    for (const [from, to] of cases) {
        const next = allowlistedUrl(site(from));
        assert.ok(next, from);
        assert.equal(`${next.pathname}${next.search}`, to, from);
    }
});

test('the per-player endpoints keep only the values the site sends', () => {
    for (const path of [
        '/api/player/2544/history?full=1',
        '/api/player/2544/history?full=1&view=trajectory',
        '/api/player/2544/history?limit=500',
        '/api/player/2544/seasons'
    ]) {
        assert.equal(allowlistedUrl(site(path)), null, path);
    }
    const cases = [
        ['/api/player/2544/history?full=1&cb=99', '/api/player/2544/history?full=1'],
        ['/api/player/2544/history?full=true', '/api/player/2544/history'],
        ['/api/player/2544/history?limit=2001', '/api/player/2544/history'],
        ['/api/player/2544/history?full=1&view=profile', '/api/player/2544/history?full=1'],
        ['/api/player/2544/seasons?x=1', '/api/player/2544/seasons']
    ];
    for (const [from, to] of cases) {
        const next = allowlistedUrl(site(from));
        assert.equal(`${next.pathname}${next.search}`, to, from);
    }
});

test('routes without a rule keep their query strings untouched', () => {
    for (const path of [
        '/lab?trade=abc&to=BOS',
        '/standings?anything=1',
        '/rewind?asof=2016-06-19&x=1',
        '/scatterplot?x=dpm&y=o_dpm',
        '/api/active-players?view=random',
        '/api/player/2544/wowy-history?anything=1',
        '/api/charts/career.png?ids=2544&width=2400&download=1'
    ]) {
        assert.equal(allowlistedUrl(site(path)), null, path);
    }
});

test('the allowlist redirect is permanent, cached at the edge and re-checked by browsers', () => {
    const response = allowlistRedirect(site('/player/2544?asof=2016-06-19'));
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('location'), '/player/2544?asof=2016-06-19');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
    assert.equal(response.headers.get('vercel-cdn-cache-control'), 'public, s-maxage=86400');
});

function hookEvent(path, { method = 'GET', isDataRequest = false, isSubRequest = false } = {}) {
    return { url: site(path), request: new Request(site(path), { method }), isDataRequest, isSubRequest, locals: {} };
}

test('the request hook redirects unknown parameters before anything renders', async () => {
    let rendered = 0;
    const resolve = async () => {
        rendered += 1;
        return new Response('page');
    };
    const redirected = await handle({ event: hookEvent('/player/2544?junk=1&asof=2016-06-19'), resolve });
    assert.equal(redirected.status, 301);
    assert.equal(redirected.headers.get('location'), '/player/2544?asof=2016-06-19');
    assert.equal(rendered, 0);

    const head = await handle({ event: hookEvent('/compare?ids=1,2&x=1', { method: 'HEAD' }), resolve });
    assert.equal(head.status, 301);

    const trajectories = await handle({ event: hookEvent('/trajectories?ids=2544,201939&x=1'), resolve });
    assert.equal(trajectories.status, 301);
    assert.equal(trajectories.headers.get('location'), '/trajectories?ids=2544,201939');

    // SvelteKit's own data requests and server-internal fetches pass through.
    await handle({ event: hookEvent('/player/2544?junk=1', { isDataRequest: true }), resolve });
    await handle({ event: hookEvent('/api/player/2544/history?full=1&x=1', { isSubRequest: true }), resolve });
    // A clean URL renders.
    await handle({ event: hookEvent('/player/2544?asof=2016-06-19'), resolve });
    assert.equal(rendered, 3);
});

test('tracking parameters keep their existing temporary redirect, combined with the allowlist', async () => {
    const resolve = async () => new Response('page');
    await assert.rejects(
        handle({ event: hookEvent('/lab?utm_source=x&trade=abc'), resolve }),
        (error) => error.status === 302 && error.location === '/lab?trade=abc'
    );
    const both = await handle({ event: hookEvent('/player/2544?utm_source=x&junk=1'), resolve });
    assert.equal(both.status, 301);
    assert.equal(both.headers.get('location'), '/player/2544');
});

test('?asof= and ?season= are bounded to valid Time Machine dates before hitting route loads (#1175)', async () => {
    const calendar = [
        { season: 2016, first_game: '2015-10-27', regular_season_end: '2016-04-13', last_game: '2016-06-19' },
        { season: 2017, first_game: '2016-10-25', regular_season_end: '2017-04-12', last_game: '2017-06-12' },
        { season: 2027, first_game: '2026-10-20', regular_season_end: '2026-12-15', last_game: '2026-12-15' }
    ];
    const opts = { calendar, maxAsOfDate: '2026-12-15' };
    // Valid in-season dates pass through unchanged.
    assert.equal(allowlistedUrl(site('/?asof=2016-06-19'), opts), null);
    assert.equal(allowlistedUrl(site('/daily?asof=2026-12-15'), opts), null);
    assert.equal(allowlistedUrl(site('/lab?trade=abc&to=BOS&asof=2016-06-19'), opts), null);
    assert.equal(allowlistedUrl(site('/?season=2016'), opts), null);
    // Out-of-range, ancient, future, and post-cutoff ?asof= drop cleanly.
    for (const [from, to] of [
        ['/?asof=1990-01-01', '/'],
        ['/?asof=2030-01-01', '/'],
        ['/?asof=2026-12-16', '/'],
        ['/daily?asof=2015-10-26', '/daily'],
        ['/lab?trade=abc&asof=2099-05-01', '/lab?trade=abc'],
        ['/?season=1850', '/'],
        ['/?season=2099', '/'],
        // Offseason gap canonicalizes onto the previous season's last_game.
        ['/?asof=2016-08-15', '/?asof=2016-06-19'],
        ['/projections?asof=2016-10-10&scoring=categories', '/projections?asof=2016-06-19&scoring=categories'],
        ['/lab?trade=abc&asof=2016-08-15', '/lab?trade=abc&asof=2016-06-19']
    ]) {
        const next = allowlistedUrl(site(from), opts);
        assert.ok(next, from);
        assert.equal(`${next.pathname}${next.search}`, to, from);
    }

    // Through handle() with a static release installed, out-of-range and offseason ?asof= redirect
    // with 301 before resolve() ever runs.
    let rendered = 0;
    const resolve = async () => {
        rendered += 1;
        return new Response('ok');
    };
    setStaticRelease({
        index: { releaseId: 'r1', cutoffGameDate: '2026-12-15', client: 'client.12345678.json', shared: { timeline: 'timeline.12345678.json' } },
        shared: async (name) => (name === 'timeline' ? { calendar } : null)
    });
    try {
        const future = await handle({ event: hookEvent('/?asof=2026-12-16'), resolve });
        assert.equal(future.status, 301);
        assert.equal(future.headers.get('location'), '/');
        const offseason = await handle({ event: hookEvent('/?asof=2016-08-15'), resolve });
        assert.equal(offseason.status, 301);
        assert.equal(offseason.headers.get('location'), '/?asof=2016-06-19');
        const valid = await handle({ event: hookEvent('/?asof=2016-06-19'), resolve });
        assert.equal(valid.status, 200);
        assert.equal(rendered, 1);

        // Client-side navigation (__data.json / isDataRequest) carrying an out-of-range or
        // offseason ?asof= redirects identically instead of reaching loaders (#1175).
        const dataFutureLab = await handle({
            event: hookEvent('/lab?trade=abc&asof=2026-12-16', { isDataRequest: true }),
            resolve
        });
        assert.equal(dataFutureLab.status, 301);
        assert.equal(dataFutureLab.headers.get('location'), '/lab?trade=abc');

        const dataFutureFantasy = await handle({
            event: hookEvent('/projections?asof=2026-12-16', { isDataRequest: true }),
            resolve
        });
        assert.equal(dataFutureFantasy.status, 301);
        assert.equal(dataFutureFantasy.headers.get('location'), '/projections');

        const dataOffseasonFantasy = await handle({
            event: hookEvent('/projections?asof=2016-08-15&scoring=categories', { isDataRequest: true }),
            resolve
        });
        assert.equal(dataOffseasonFantasy.status, 301);
        assert.equal(dataOffseasonFantasy.headers.get('location'), '/projections?asof=2016-06-19&scoring=categories');

        const dataValid = await handle({
            event: hookEvent('/lab?asof=2016-06-19', { isDataRequest: true }),
            resolve
        });
        assert.equal(dataValid.status, 200);
        assert.equal(rendered, 2);
    } finally {
        setStaticRelease(null);
    }
});

test('the leaderboard keeps its season, Time Machine date and every filter it writes', () => {
    // Every parameter the board writes has a rule, so a new one can't be dropped silently.
    assert.deepEqual(Object.keys(LEADERBOARD_PARAMS), [...LEADERBOARD_STATE_PARAMS]);
    assert.ok(Object.values(LEADERBOARD_PARAMS).every((accepts) => typeof accepts === 'function'));

    const written = leaderboardSearchParams({
        team: 'Los Angeles Lakers', position: 'guards', age: '30+', watch: true, q: 'jokic murray', sort: 'o_dpm',
        dir: 'asc', dist: 'd_dpm', cols: 'impact', ranges: { dpm: { min: -1.5, max: 4 }, mpg: { min: 20, max: null } }
    });
    assert.equal(allowlistedUrl(site(`/?season=2025&${written}`)), null, written.toString());
    assert.equal(allowlistedUrl(site('/?asof=2016-06-19&display=shiny')), null);

    assert.equal(allowlistedUrl(site('/?season=2025&fbx=1')).href, site('/?season=2025').href);
    assert.equal(allowlistedUrl(site('/?age=old&pos=wing&dir=up&dpm_min=abc&season=25')).href, site('/').href);
    assert.equal(allowlistedUrl(site(`/?q=${'x'.repeat(61)}`)).href, site('/').href);
});

test('team pages, the Daily, the Fantasy Lab, WOWY and Lineups keep only their own parameters', () => {
    for (const path of [
        '/team/Los%20Angeles%20Lakers?asof=2016-06-19',
        '/daily?asof=2016-06-19&view=modern',
        '/projections?scoring=categories',
        '/wowy?view=current&team=LAL',
        '/wowy?season=current',
        '/wowy?season=1983&rating=adjusted&display=shiny',
        '/lineups?size=3&asof=2025-01-01'
    ]) {
        assert.equal(allowlistedUrl(site(path)), null, path);
    }
    const dropped = {
        '/team/Boston%20Celtics?tab=2': '/team/Boston%20Celtics',
        '/daily?window=7': '/daily',
        '/projections?scoring=bogus&asof=2016-06-19': '/projections?asof=2016-06-19',
        '/wowy?view=table&season=83&team=LAL': '/wowy?team=LAL',
        '/lineups?size=7&variant=x': '/lineups'
    };
    for (const [path, expected] of Object.entries(dropped)) {
        assert.equal(allowlistedUrl(site(path)).href, site(expected).href, path);
    }
});

// ---- Edge and browser caching: data that changes once a night stays cached for a day ----

test('pages and endpoints whose data changes nightly are cached at the edge for a day', () => {
    assert.deepEqual(DAILY_EDGE_CACHE, { edgeSMaxAge: 86_400, swr: 86_400, sie: 86_400 });
    for (const path of [
        'src/routes/+page.server.js',
        'src/routes/daily/+page.server.js',
        'src/routes/teams/+page.server.js',
        'src/routes/standings/+page.server.js',
        'src/routes/projections/+page.server.js',
        'src/routes/lab/+page.server.js',
        'src/routes/scatterplot/+page.server.js',
        'src/routes/about/+page.server.js',
        'src/routes/assistant/+page.server.js',
        'src/routes/wowy/+page.server.js',
        'src/routes/api/active-players/+server.js',
        'src/routes/api/wowy/all-time/+server.js',
        'src/routes/api/wowy/filter-options/+server.js',
        'src/routes/api/wowy-publication/+server.js'
    ]) {
        assert.match(read(path), /DAILY_EDGE_CACHE\)/, path);
    }
    assert.match(read('src/lib/server/teamPage.js'), /export const TEAM_PAGE_CACHE = DAILY_EDGE_CACHE;/);
    assert.match(read('src/lib/server/lineupsPage.js'), /export const LINEUPS_PAGE_CACHE = DAILY_EDGE_CACHE;/);
    // A dated (Time Machine) view keeps its own longer cache.
    assert.match(read('src/routes/+page.server.js'), /asOfDate \? AS_OF_EDGE_CACHE : DAILY_EDGE_CACHE/);
});

test('browsers keep a response for five minutes; the edge keeps it for its own time', () => {
    let headers = null;
    setEdgeCache((value) => (headers = value), DAILY_EDGE_CACHE);
    assert.equal(BROWSER_MAX_AGE, 300);
    assert.equal(headers['cache-control'], 'public, max-age=300');
    assert.equal(headers['vercel-cdn-cache-control'], 'public, s-maxage=86400, stale-while-revalidate=86400, stale-if-error=86400');
    assert.equal(headers['cdn-cache-control'], headers['vercel-cdn-cache-control']);
    setEdgeCache((value) => (headers = value), { browserMaxAge: 0 });
    assert.equal(headers['cache-control'], 'public, max-age=0, must-revalidate');
    // Elo voting never passes through the shared cache headers.
    for (const path of ['src/routes/api/rate/pair/+server.js', 'src/routes/api/rate/leaderboard/+server.js']) {
        assert.match(read(path), /'cache-control': 'no-store'/, path);
        assert.doesNotMatch(read(path), /setEdgeCache/, path);
    }
});

// ---- A failed or partial render is never cached at the edge for a day ----

const EDGE = 'public, s-maxage=86400, stale-while-revalidate=86400, stale-if-error=86400';
// A rendered response as a route's setEdgeCache leaves it. SvelteKit sends a client navigation
// whose load threw as HTTP 200 with an error node, carrying those same headers.
const cachedResponse = (status = 200, type = 'application/json') =>
    new Response('{"type":"data","nodes":[{"type":"error","error":{"message":"Internal Error"}}]}', {
        status,
        headers: { 'content-type': type, 'cache-control': 'public, max-age=300', 'cdn-cache-control': EDGE, 'vercel-cdn-cache-control': EDGE }
    });
const assertNotCached = (response, label) => {
    assert.equal(response.headers.get('cache-control'), 'private, no-store', label);
    assert.equal(response.headers.get('cdn-cache-control'), null, label);
    assert.equal(response.headers.get('vercel-cdn-cache-control'), null, label);
};
const quietly = async (fn) => {
    const original = console.error;
    console.error = () => {};
    try {
        return await fn();
    } finally {
        console.error = original;
    }
};

test('a load that throws (a database timeout) is sent with no-store, not cached for a day', async () => {
    await quietly(async () => {
        const failing = await handle({
            event: hookEvent('/daily/__data.json', { isDataRequest: true }),
            resolve: async (event) => {
                handleError({ error: new Error('timeout'), event, status: 500, message: 'Internal Error' });
                return cachedResponse();
            }
        });
        assert.equal(failing.status, 200, "SvelteKit's own status is kept");
        assertNotCached(failing, 'data request with an error node');

        // A server error page or endpoint failure keeps none of its cache headers either.
        assertNotCached(await handle({ event: hookEvent('/teams'), resolve: async () => cachedResponse(503) }), '5xx');
        // handleError works without a request's locals and never throws.
        assert.deepEqual(handleError({ error: new Error('x'), event: {}, status: 500, message: 'm' }), { message: 'm' });
    });

    // A healthy load, and an expected 404 (handleError never sees it), keep their headers.
    for (const status of [200, 404]) {
        const ok = await handle({ event: hookEvent('/teams/__data.json', { isDataRequest: true }), resolve: async () => cachedResponse(status) });
        assert.equal(ok.headers.get('vercel-cdn-cache-control'), EDGE, String(status));
        assert.equal(ok.headers.get('cache-control'), 'public, max-age=300', String(status));
    }
});

test('a page missing a part it could not read is kept at the edge for minutes, not a day', async () => {
    // As Standings renders when only its win ranges fail.
    const partial = await quietly(() =>
        handle({
            event: hookEvent('/standings/__data.json', { isDataRequest: true }),
            resolve: async () => {
                const [standings, winRanges] = await Promise.all([
                    Promise.resolve(['East', 'West']),
                    Promise.reject(new Error('timeout')).catch(partialFallback(null, 'win ranges'))
                ]);
                assert.deepEqual([standings.length, winRanges], [2, null]);
                return cachedResponse();
            }
        })
    );
    assert.equal(partial.status, 200);
    assert.equal(partial.headers.get('vercel-cdn-cache-control'), PARTIAL_EDGE_CACHE);
    assert.equal(partial.headers.get('cdn-cache-control'), PARTIAL_EDGE_CACHE);
    assert.equal(partial.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
    assert.match(PARTIAL_EDGE_CACHE, /s-maxage=300\b/);

    // Each request is judged on its own: a concurrent healthy one keeps its day.
    const healthy = await handle({ event: hookEvent('/standings/__data.json', { isDataRequest: true }), resolve: async () => cachedResponse() });
    assert.equal(healthy.headers.get('vercel-cdn-cache-control'), EDGE);
});

test('every fallback in a cached route marks the render partial', () => {
    const files = [];
    const walk = (dir) => {
        for (const entry of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
            const path = `${dir}/${entry.name}`;
            if (entry.isDirectory()) walk(path);
            else if (/^\+(page\.server|server)\.(js|ts)$/.test(entry.name)) files.push(path);
        }
    };
    walk('src/routes');
    for (const path of [...files, 'src/lib/server/teamPage.js', 'src/lib/server/history.js']) {
        assert.doesNotMatch(read(path), /\.catch\(\(\) => (null|\[\])\)/, `${path}: use partialFallback(...)`);
    }
    for (const path of ['src/routes/standings/+page.server.js', 'src/routes/about/+page.server.js', 'src/routes/daily/+page.server.js', 'src/routes/+page.server.js']) {
        assert.match(read(path), /\.catch\(partialFallback\(/, path);
    }
    assert.match(read('src/routes/player/[nbaId]/+page.server.js'), /promise\.catch\(partialFallback\(\[\], `player \$\{label\}`\)\)/);
    // The Fantasy Lab's expected 503 is thrown before any cache header is set.
    const projections = read('src/routes/projections/+page.server.js');
    assert.ok(projections.indexOf('throw error(503') < projections.indexOf('setEdgeCache(setHeaders, AS_OF_EDGE_CACHE)'));
});

test('HTML documents revalidate in the browser; data and API responses keep five minutes', async () => {
    const page = await handle({ event: hookEvent('/teams'), resolve: async () => cachedResponse(200, 'text/html') });
    assert.equal(page.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
    assert.equal(page.headers.get('vercel-cdn-cache-control'), EDGE, 'the edge still keeps the document for a day');
    const api = await handle({ event: hookEvent('/api/active-players'), resolve: async () => cachedResponse(200, 'application/json') });
    assert.equal(api.headers.get('cache-control'), 'public, max-age=300');
    // A response the route didn't cache is left alone.
    const plain = await handle({ event: hookEvent('/rate'), resolve: async () => new Response('x', { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } }) });
    assert.equal(plain.headers.get('cache-control'), 'no-store');
});

test("Trajectories' Random button picks in the browser from the cached list", () => {
    assert.doesNotMatch(read('src/routes/api/active-players/+server.js'), /Math\.random/);
    assert.match(read('src/routes/trajectories/+page.svelte'), /apiActivePlayers\(\{ view: 'random' \}\);[\s\S]{0,200}Math\.floor\(Math\.random\(\) \* players\.length\)/);
});

// ---- Pages that restore many players fetch them a few at a time ----

test('history fetches run at most a few at a time and keep their order', async () => {
    let running = 0;
    let peak = 0;
    const results = await settleWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (value) => {
        running += 1;
        peak = Math.max(peak, running);
        await sleep(5);
        running -= 1;
        if (value === 4) throw new Error('four');
        return value * 10;
    });
    assert.equal(peak, 3);
    assert.deepEqual(results.map((result) => result.status === 'fulfilled' ? result.value : result.reason.message), [10, 20, 30, 'four', 50, 60, 70]);
    assert.deepEqual(await settleWithConcurrency([], 3, async () => 1), []);
    assert.equal(HISTORY_FETCH_CONCURRENCY, 3);
});

test('Career Trajectories restores and reloads players through the limit', () => {
    const page = read('src/routes/trajectories/+page.svelte');
    assert.equal((page.match(/settleWithConcurrency\((playersToLoad|uniqueIds), HISTORY_FETCH_CONCURRENCY,/g) ?? []).length, 2);
    assert.doesNotMatch(page, /Promise\.allSettled\(\s*(playersToLoad|uniqueIds)\.map/);
});

test('the Fantasy Lab says its date is unknown rather than borrowing a future game date', () => {
    const load = read('src/routes/projections/+page.server.js');
    assert.match(load, /asOf: latestGame \?\? null/);
    assert.doesNotMatch(load, /player\.date > latest/);
    assert.match(read('src/routes/projections/+page.svelte'), /' as of a date that is unknown right now'/);
});

// ---- Requests the browser no longer makes ----

test('links preload their code on hover and their data only on tap', () => {
    assert.match(read('src/app.html'), /<body data-sveltekit-preload-data="tap" data-sveltekit-preload-code="hover">/);
});

test('the Time Machine loads its timeline only once the strip is shown', () => {
    const strip = read('src/lib/components/TimeMachine.svelte');
    const state = read('src/lib/timeMachineState.svelte.js');
    assert.match(strip, /if \(!browser \|\| timeline \|\| timeMachineFold\.folded\) return;\s*fetch\('\/api\/history\/timeline'\)/);
    // The fold state follows every fold change, starting from the attribute app.html sets.
    assert.match(state, /function applyFold\(folded\) \{\s*timeMachineFold\.folded = folded;/);
    assert.match(state, /document\.documentElement\.dataset\.timeMachine === 'collapsed'/);
    // Ask DARKO already loads its players and calendar only when it opens.
    const ask = read('src/lib/components/AskDarko.svelte');
    assert.match(ask, /if \(open\) \{\s*returnFocus = document\.activeElement;\s*query = '';\s*loadData\(\);/);
    assert.equal(ask.match(/\bloadData\(\);/g).length, 1, "called only on open");
});

// ---- MCP: read-only lookups cached per instance, never limited per address ----

function countingSource(values = {}) {
    const calls = [];
    const make = (name) => async (...args) => {
        calls.push([name, ...args]);
        if (values[name] instanceof Error) throw values[name];
        return values[name] ?? { name, args };
    };
    return { calls, sources: Object.fromEntries(MCP_CACHED_SOURCES.map((name) => [name, make(name)])) };
}

test('repeated MCP lookups read the database once per argument list', async () => {
    const { calls, sources } = countingSource();
    const cached = withCachedReads({ ...sources, getActivePlayers: async () => ['untouched'] });
    assert.equal(cached.getActivePlayers, cached.getActivePlayers, 'sources with their own cache pass through');
    await cached.getLatestGameDate();
    await cached.getLatestGameDate();
    await cached.getPlayerComps(2544);
    await cached.getPlayerComps(2544);
    await cached.getPlayerComps(203999);
    await Promise.all([cached.getRatingMoves(), cached.getRatingMoves()]);
    assert.deepEqual(calls, [['getLatestGameDate'], ['getPlayerComps', 2544], ['getPlayerComps', 203999], ['getRatingMoves']]);
});

test('a failed MCP lookup is not kept, and kept values expire and stay bounded', async () => {
    let now = 0;
    const { calls, sources } = countingSource({ getRatingMoves: new Error('down') });
    const cached = withCachedReads(sources, { ttlMs: 100, maxEntries: 2, now: () => now });
    await assert.rejects(cached.getRatingMoves());
    await assert.rejects(cached.getRatingMoves());
    assert.equal(calls.filter(([name]) => name === 'getRatingMoves').length, 2);

    await cached.getPlayerComps(1);
    now = 150;
    await cached.getPlayerComps(1);
    assert.equal(calls.filter(([name, id]) => name === 'getPlayerComps' && id === 1).length, 2, 'expired after the TTL');

    await cached.getPlayerComps(2);
    await cached.getPlayerComps(3);
    await cached.getPlayerComps(1);
    assert.equal(calls.filter(([name, id]) => name === 'getPlayerComps' && id === 1).length, 3, 'the oldest entry left first');
});

test('the MCP route shares one cache across requests and records usage as before', () => {
    const route = read('src/routes/mcp/+server.ts');
    assert.match(route, /const cachedSources = withCachedReads\(\{ \.\.\.sources, getLatestGameDate, getPlayerComps, getRatingMoves \}\);/);
    assert.match(route, /sources: cachedSources,/);
    assert.match(route, /onToolCall, userAgent/);
    assert.doesNotMatch(route, /rate.?limit/i);
});

// ---- Compare loads in the browser from the cached per-player endpoints ----

test('Compare never reads the database on the server and caches its shell for a day', () => {
    const server = read('src/routes/compare/+page.server.js');
    assert.doesNotMatch(server, /supabase|getFullPlayerHistory|getPlayerSeasons|loadComparePageData/);
    assert.match(server, /edgeSMaxAge: 86400/);

    const page = read('src/routes/compare/+page.svelte');
    // One compact request a player, only for players not already loaded, a few at a time.
    assert.match(page, /const player = await apiPlayerCompare\(id\);/);
    assert.match(page, /ids\.filter\(\(id\) => !loaded\[id\] && !pending\[id\] && !failed\[id\]\)/);
    assert.match(page, /settleWithConcurrency\(toLoad, HISTORY_FETCH_CONCURRENCY,/);
    assert.match(page, /parseCompareIds\(\$page\.url\.searchParams\.get\('ids'\)\)/);
    assert.doesNotMatch(page, /apiPlayerHistory|apiPlayerSeasons|data\.preloadedPlayers/);
});

test('the per-player endpoints Compare uses are cached for a day like player pages', () => {
    const playerPage = read('src/lib/server/playerPage.js');
    assert.match(playerPage, /export const PLAYER_HISTORY_CACHE = \{\n\s+edgeSMaxAge: 86400,/);
    for (const path of ['src/routes/api/player/[id]/history/+server.js', 'src/routes/api/player/[id]/seasons/+server.js', 'src/routes/api/player/[id]/compare/+server.js']) {
        assert.match(read(path), /setEdgeCache\(setHeaders, PLAYER_HISTORY_CACHE\)/, path);
    }
    const api = read('src/lib/api.js');
    assert.match(api, /export async function apiPlayerCompare\(nbaId\)/);
    assert.match(api, /`\/api\/player\/\$\{id\}\/compare`/);
});

test('links into Compare ask crawlers not to follow them', () => {
    for (const path of [
        'src/lib/components/CurrentPlayerComps.svelte',
        'src/lib/components/TeamDetailView.svelte',
        'src/routes/player/[nbaId]/+page.svelte',
        'src/routes/+page.svelte'
    ]) {
        const source = read(path);
        const links = source.match(/<a [^>]*href=["{][^"}]*compare[^>]*>/g) ?? [];
        assert.ok(links.length > 0, path);
        for (const link of links) assert.match(link, /rel="nofollow"/, `${path}: ${link}`);
    }
});

// ---- Trajectories: names cached per player, page cached per URL ----

function nameSource(known) {
    const calls = [];
    const fetchNames = async (ids) => {
        calls.push([...ids].sort((a, b) => a - b));
        return new Map(ids.filter((id) => known[id]).map((id) => [id, known[id]]));
    };
    return { calls, fetchNames };
}

test('a new combination of players already looked up reads nothing from the database', async () => {
    const { calls, fetchNames } = nameSource({ 1: 'A', 2: 'B', 3: 'C' });
    const lookup = createPlayerNameLookup({ fetchNames, ttlMs: 60_000 });
    assert.deepEqual(await lookup([1, 2]), ['A', 'B']);
    assert.deepEqual(await lookup([2, 1]), ['B', 'A']);
    assert.deepEqual(await lookup([2, 3, 1]), ['B', 'C', 'A']);
    assert.deepEqual(calls, [[1, 2], [3]]);
});

// Negative IDs are WOWY's players without an official one.
test('unknown and invalid IDs come back null, and an unknown ID is read only once', async () => {
    const { calls, fetchNames } = nameSource({ 1: 'A' });
    const lookup = createPlayerNameLookup({ fetchNames, ttlMs: 60_000 });
    assert.deepEqual(await lookup([1, 999, 0, -4, 1.5, Number.NaN]), ['A', null, null, null, null, null]);
    assert.deepEqual(await lookup([999, 1, 1]), [null, 'A', 'A']);
    assert.deepEqual(await lookup([]), []);
    assert.deepEqual(calls, [[-4, 1, 999]]);
});

test('simultaneous requests for the same players share one database read', async () => {
    let release;
    const gate = new Promise((resolve) => {
        release = resolve;
    });
    const calls = [];
    const fetchNames = async (ids) => {
        calls.push([...ids]);
        await gate;
        return new Map(ids.map((id) => [id, `P${id}`]));
    };
    const lookup = createPlayerNameLookup({ fetchNames, ttlMs: 60_000 });
    const first = lookup([1, 2]);
    const second = lookup([2, 1]);
    const third = lookup([2, 3]);
    release();
    assert.deepEqual(await first, ['P1', 'P2']);
    assert.deepEqual(await second, ['P2', 'P1']);
    assert.deepEqual(await third, ['P2', 'P3']);
    assert.deepEqual(calls, [[1, 2], [3]]);
});

test('a failed name read caches nothing, so the next request tries again', async () => {
    let fail = true;
    const calls = [];
    const fetchNames = async (ids) => {
        calls.push([...ids]);
        if (fail) throw new Error('timeout');
        return new Map(ids.map((id) => [id, `P${id}`]));
    };
    const lookup = createPlayerNameLookup({ fetchNames, ttlMs: 60_000 });
    await assert.rejects(lookup([1]), /timeout/);
    fail = false;
    assert.deepEqual(await lookup([1]), ['P1']);
    assert.deepEqual(calls, [[1], [1]]);
});

test('names expire after their TTL and the name cache stays within its bound', async () => {
    let clock = 0;
    const { calls, fetchNames } = nameSource({ 1: 'A', 2: 'B', 3: 'C' });
    const lookup = createPlayerNameLookup({ fetchNames, ttlMs: 1_000, maxEntries: 2, now: () => clock });
    await lookup([1]);
    clock = 500;
    await lookup([1]);
    clock = 1_600;
    await lookup([1]);
    assert.deepEqual(calls, [[1], [1]]);
    await lookup([2, 3]);
    assert.equal(lookup.size(), 2);
});

test('Trajectories looks names up per player and caches each URL at the edge for a day', () => {
    const server = read('src/routes/trajectories/+page.server.js');
    assert.match(server, /setEdgeCache\(setHeaders, TRAJECTORIES_PAGE_CACHE\)/);
    assert.match(server, /edgeSMaxAge: 86400/);
    assert.match(server, /lookupNames: getPlayerNames/);

    const supabase = read('src/lib/server/supabase.js');
    const start = supabase.indexOf('export async function getPlayerNames');
    assert.ok(start > 0);
    assert.match(supabase.slice(start, supabase.indexOf('\n}\n', start)), /return lookupPlayerNames\(ids\);/);
    assert.match(supabase, /createPlayerNameLookup\(\{/);
    // The old per-combination key filled the shared 300-entry cache with one entry per link.
    assert.doesNotMatch(supabase, /cacheKey\('playerNames'/);
});

// ---- robots.txt ----

test('robots.txt keeps general crawlers off the data endpoints but not off link previews', () => {
    const robots = read('static/robots.txt');
    const groups = robots.split(/\n\s*\n/).filter((group) => /User-agent:/i.test(group));
    const general = groups.find((group) => /User-agent: \*/.test(group));
    for (const rule of ['Allow: /api/charts/', 'Disallow: /api/', 'Disallow: /mcp', 'Disallow: /compare', 'Disallow: /*?*asof=', 'Disallow: /*?*ids=']) {
        assert.ok(general.includes(rule), rule);
    }
    // Pages themselves stay open: nothing disallows the root or player pages.
    assert.doesNotMatch(general, /Disallow: \/\s*$/m);
    assert.doesNotMatch(general, /Disallow: \/player/);
    const previews = groups.find((group) => /User-agent: Twitterbot/.test(group));
    assert.match(previews, /User-agent: facebookexternalhit/);
    assert.match(previews, /User-agent: Slackbot/);
    assert.match(previews, /^Disallow:\s*$/m);
});

// ---- #946: the production check follows the widget's versioned URI ----

test('the production check reads the chart widget URI from the server instead of pinning a version', () => {
    const check = read('scripts/check-darko-plugin.mjs');
    assert.doesNotMatch(check, /ui:\/\/darko\/career-chart\/v\d+\.html'/);
    assert.match(check, /tool\.name === 'create_career_chart'\)\._meta\.ui\.resourceUri/);
    assert.match(check, /rpc\('resources\/read', \{ uri: widgetUri \}\)/);
});
