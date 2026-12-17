import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { READ_FAILURES, ReleaseReadError, probeRelease, readReleaseJson, releaseRequestHeaders } from '../src/lib/server/release/fetchFile.js';
import { remember } from '../src/lib/server/release/remember.js';

// How the server reads its own release files on Vercel (#975, PR #71 Preview failure): SvelteKit's
// fetch of a static asset there is a network request that carries none of the visitor's
// credentials, so an SSO-protected Preview answered it with a redirect to an HTML login page, pages
// failed on response.json(), and /api/status still said static_read: ok.

const FILE = 'teams.0123abcd.json';
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function mockFetch(respond) {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url, init });
        return respond(url, init);
    };
    return { calls, fetchImpl };
}
const response = (body, contentType, status = 200) => new Response(body, { status, headers: contentType ? { 'content-type': contentType } : {} });
const jsonResponse = (body, status = 200) => response(body, 'application/json', status);
const loginPage = () => response('<!DOCTYPE html><html><head><title>Login – Vercel</title></head><body>…</body></html>', 'text/html; charset=utf-8');
const redirect = (location = 'https://vercel.com/sso-api?url=https%3A%2F%2Fpreview.example&nonce=secret-nonce') => new Response(null, { status: 302, headers: { location } });
const headers = (entries) => new Headers(entries);
const failsWith = (category, check = () => {}) => (error) => {
    assert.ok(error instanceof ReleaseReadError, String(error));
    assert.equal(error.category, category, error.message);
    check(error);
    return true;
};

test('an HTML 200 (a login page) fails a page read and the status probe', async () => {
    const { fetchImpl } = mockFetch(loginPage);
    await assert.rejects(readReleaseJson(fetchImpl, FILE), failsWith('non_json', (error) => {
        assert.equal(error.details.status, 200);
        assert.match(error.details.contentType, /text\/html/);
        assert.match(error.details.snippet, /^<!DOCTYPE html>/);
        assert.match(error.message, /teams\.0123abcd\.json: HTTP 200 text\/html/);
    }));
    const probe = await probeRelease(fetchImpl, FILE);
    assert.deepEqual({ ok: probe.ok, category: probe.category, status: probe.status }, { ok: false, category: 'non_json', status: 200 });
    assert.match(probe.error, /HTTP 200 text\/html/);
});

test('only the exact application/json media type is JSON', async () => {
    for (const contentType of ['application/json', 'application/json; charset=utf-8', 'Application/JSON;charset=UTF-8', ' application/json ']) {
        assert.deepEqual(await readReleaseJson(mockFetch(() => response('{"a":1}', contentType)).fetchImpl, FILE), { a: 1 }, contentType);
    }
    for (const contentType of ['text/html; note=application/json', 'application/json-patch+json', 'application/jsonp', 'text/plain', 'application/x-application/json', null]) {
        await assert.rejects(readReleaseJson(mockFetch(() => response('{"a":1}', contentType)).fetchImpl, FILE), failsWith('non_json'), String(contentType));
        assert.equal((await probeRelease(mockFetch(() => response('{"a":1}', contentType)).fetchImpl, FILE)).category, 'non_json', String(contentType));
    }
});

test('a redirect fails both without being followed; its query and fragment are never reported', async () => {
    for (const location of ['https://vercel.com/sso-api?url=x&nonce=secret-nonce', 'https://vercel.com/sso-api#token=secret-token', 'https://vercel.com/sso-api?nonce=secret#secret']) {
        const { calls, fetchImpl } = mockFetch(() => redirect(location));
        await assert.rejects(readReleaseJson(fetchImpl, FILE), failsWith('redirect', (error) => {
            assert.equal(error.details.status, 302);
            assert.equal(error.details.location, 'https://vercel.com/sso-api');
            assert.doesNotMatch(JSON.stringify({ message: error.message, details: error.details }), /nonce|secret|token/);
        }));
        const probe = await probeRelease(fetchImpl, FILE);
        assert.deepEqual({ ok: probe.ok, category: probe.category, status: probe.status, location: probe.location }, { ok: false, category: 'redirect', status: 302, location: 'https://vercel.com/sso-api' });
        assert.doesNotMatch(JSON.stringify(probe), /nonce|secret|token/);
        assert.equal(calls.length, 2);
        for (const { url, init } of calls) {
            assert.equal(url, `/data/${FILE}`);
            assert.equal(init.redirect, 'manual');
        }
        assert.equal(calls[1].init.cache, 'no-store', 'the probe reads fresh');
        assert.equal(calls[0].init.cache, undefined, 'page reads use the normal (immutable) cache');
    }
    // A browser-style manual redirect (opaque, status 0) is a redirect too.
    const opaque = { type: 'opaqueredirect', status: 0, headers: new Headers(), body: null, text: async () => '' };
    await assert.rejects(readReleaseJson(async () => opaque, FILE), failsWith('redirect'));
});

test('error statuses, invalid JSON, empty data and a network failure each fail with their own category', async () => {
    for (const status of [404, 500, 503]) {
        const { fetchImpl } = mockFetch(() => response('Not Found', 'text/plain', status));
        await assert.rejects(readReleaseJson(fetchImpl, FILE), failsWith('http_error', (error) => assert.match(error.message, new RegExp(`HTTP ${status}`))));
        assert.equal((await probeRelease(fetchImpl, FILE)).category, 'http_error');
    }
    assert.equal((await probeRelease(mockFetch(() => jsonResponse('{"a":1}', 500)).fetchImpl, FILE)).category, 'http_error', 'JSON with an error status still fails');

    const invalid = mockFetch(() => jsonResponse('{"BOS":'));
    await assert.rejects(readReleaseJson(invalid.fetchImpl, FILE), failsWith('invalid_json'));
    assert.equal((await probeRelease(invalid.fetchImpl, FILE)).category, 'invalid_json');

    const down = await probeRelease(async () => { throw new TypeError('fetch failed'); }, FILE);
    assert.deepEqual({ ok: down.ok, category: down.category, status: down.status }, { ok: false, category: 'network_error', status: null });
    assert.match(down.error, /fetch failed/);
    await assert.rejects(readReleaseJson(async () => { throw new TypeError('fetch failed'); }, FILE), failsWith('network_error', (error) => assert.ok(error.cause instanceof TypeError)));

    const good = mockFetch(() => jsonResponse('{"BOS":{"wins":50}}'));
    assert.deepEqual(await readReleaseJson(good.fetchImpl, FILE), { BOS: { wins: 50 } });
    const probe = await probeRelease(good.fetchImpl, FILE);
    assert.deepEqual({ ok: probe.ok, status: probe.status, category: probe.category }, { ok: true, status: 200, category: undefined });
    assert.equal(typeof probe.ms, 'number');
    assert.deepEqual(await readReleaseJson(mockFetch(() => jsonResponse('[1]')).fetchImpl, FILE), [1]);
});

test('an empty answer is rejected by the reader itself, so no cache can keep it as the file', async () => {
    for (const body of ['{}', '[]', 'null', '0', '"x"', 'true']) {
        await assert.rejects(readReleaseJson(mockFetch(() => jsonResponse(body)).fetchImpl, FILE), failsWith('empty'), body);
        assert.equal((await probeRelease(mockFetch(() => jsonResponse(body)).fetchImpl, FILE)).category, 'empty', body);
    }
    assert.equal((await probeRelease(mockFetch(() => jsonResponse('')).fetchImpl, FILE)).category, 'invalid_json', 'an empty body');
    // Through the provider's cache: the empty read is forgotten and the next request reads again.
    const cache = new Map();
    let calls = 0;
    const load = () => readReleaseJson(mockFetch(() => jsonResponse(++calls === 1 ? '{}' : '{"BOS":1}')).fetchImpl, FILE);
    await assert.rejects(remember(cache, FILE, load), failsWith('empty'));
    await Promise.resolve();
    assert.equal(cache.has(FILE), false, 'the empty read never stays cached');
    assert.deepEqual(await remember(cache, FILE, load), { BOS: 1 });
    assert.deepEqual(await remember(cache, FILE, load), { BOS: 1 });
    assert.equal(calls, 2, 'the good read is kept');
});

test('every failure the probe reports is one of the fixed categories', async () => {
    const answers = [loginPage, () => redirect(), () => response('x', 'text/plain', 500), () => jsonResponse('{'), () => jsonResponse('{}'), () => { throw new Error('boom'); }];
    const seen = new Set();
    for (const answer of answers) {
        const probe = await probeRelease(async () => answer(), FILE);
        assert.ok(READ_FAILURES.includes(probe.category), probe.category);
        seen.add(probe.category);
    }
    seen.add((await probeRelease(mockFetch(() => jsonResponse('{}')).fetchImpl, '../x.0123abcd.json')).category);
    assert.deepEqual([...seen].sort(), [...READ_FAILURES].sort());
});

test('a late failure of an evicted read never removes the newer entry under its name (Astra)', async () => {
    const cache = new Map();
    let rejectFirst;
    const first = remember(cache, 'a', () => new Promise((_, reject) => { rejectFirst = reject; }), 1);
    first.catch(() => {});
    remember(cache, 'b', () => Promise.resolve('b'), 1); // evicts the pending 'a'
    assert.equal(cache.has('a'), false);
    const second = remember(cache, 'a', () => Promise.resolve('a, again'), 1); // evicts 'b'
    assert.equal(await second, 'a, again');
    rejectFirst(new Error('late'));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(cache.get('a'), second, 'the newer read stays cached');
    assert.equal(await remember(cache, 'a', () => Promise.reject(new Error('must not reload')), 1), 'a, again');

    // The cached entry's own failure is still forgotten, so the next request retries.
    const failing = remember(cache, 'c', () => Promise.reject(new Error('down')), 1);
    await assert.rejects(failing, /down/);
    await Promise.resolve();
    assert.equal(cache.has('c'), false);
    // Concurrent requests share one read; recently used entries are kept.
    const lru = new Map();
    let loads = 0;
    const load = () => Promise.resolve(++loads);
    assert.equal(remember(lru, 'x', load, 2), remember(lru, 'x', load, 2));
    remember(lru, 'y', load, 2);
    remember(lru, 'x', load, 2); // touch x
    remember(lru, 'z', load, 2); // evicts y, the least recently used
    assert.deepEqual([...lru.keys()], ['x', 'z']);
});

test('Preview credentials go with the read: SSO cookie, bypass header or the automation secret, authorization', async () => {
    const { calls, fetchImpl } = mockFetch(() => jsonResponse('{"BOS":1}'));
    const incoming = headers({
        cookie: '_vercel_jwt=jwt-value; __vdpl=dpl_old; theme=dark; sb-access-token=user-token',
        authorization: 'Basic dXNlcjpwYXNz',
        'x-vercel-protection-bypass': 'header-bypass',
        'x-vercel-set-bypass-cookie': 'true'
    });
    await readReleaseJson(fetchImpl, FILE, { incoming, bypassSecret: 'env-secret', vercelEnv: 'preview' });
    const sent = calls[0].init.headers;
    assert.equal(calls[0].init.redirect, 'manual');
    assert.equal(sent.accept, 'application/json');
    assert.equal(sent['x-vercel-protection-bypass'], 'header-bypass', "the visitor's bypass header wins");
    assert.equal(sent.authorization, 'Basic dXNlcjpwYXNz');
    assert.equal(sent.cookie, '_vercel_jwt=jwt-value; theme=dark; sb-access-token=user-token', "on Preview every cookie goes, for SSO, but Skew Protection's __vdpl");
    assert.equal(sent['x-vercel-set-bypass-cookie'], undefined, 'never asks for a bypass cookie (a 307)');

    assert.equal(releaseRequestHeaders(headers({}), { bypassSecret: 'env-secret' })['x-vercel-protection-bypass'], 'env-secret');
    assert.deepEqual(releaseRequestHeaders(headers({}), {}), { accept: 'application/json' });
    assert.deepEqual(releaseRequestHeaders(null, {}), { accept: 'application/json' });
});

test('every read is pinned to this deployment; a stale Skew Protection cookie never goes with it', async () => {
    const { calls, fetchImpl } = mockFetch(() => jsonResponse('{"BOS":1}'));
    const incoming = headers({ cookie: '__vdpl=dpl_old; _vercel_jwt=jwt; __Host-__vdpl=dpl_old2; __Secure-__VDPL=dpl_old3; theme=dark' });
    await readReleaseJson(fetchImpl, FILE, { incoming, vercelEnv: 'preview', deploymentId: 'dpl_new' });
    assert.equal(calls[0].init.headers['x-deployment-id'], 'dpl_new', 'the read goes to this deployment');
    assert.equal(calls[0].init.headers.cookie, '_vercel_jwt=jwt; theme=dark');
    await probeRelease(fetchImpl, FILE, { incoming, vercelEnv: 'production', deploymentId: 'dpl_new' });
    assert.equal(calls[1].init.headers['x-deployment-id'], 'dpl_new', 'the probe too, on Production');
    assert.equal(calls[1].init.headers.cookie, '_vercel_jwt=jwt');
    for (const deploymentId of [null, undefined, '', '   ', '\t\n', 42]) {
        assert.equal('x-deployment-id' in releaseRequestHeaders(incoming, { vercelEnv: 'preview', deploymentId }), false, String(deploymentId));
    }
    assert.equal(releaseRequestHeaders(incoming, { vercelEnv: 'preview', deploymentId: '  dpl_trimmed  ' })['x-deployment-id'], 'dpl_trimmed');
    assert.equal(releaseRequestHeaders(headers({ cookie: '__vdpl=dpl_old' }), { vercelEnv: 'preview' }).cookie, undefined, 'nothing left, no cookie header');
});

test('Production sends only Vercel auth cookies with an asset read, never a visitor’s others', () => {
    const incoming = headers({ cookie: 'sb-access-token=user-token; _vercel_jwt=jwt; __vdpl=dpl_old; theme=dark; __Host-_vercel_bypass=b; __Secure-_vercel_x=y; my_vercel=z' });
    for (const vercelEnv of ['production', null]) {
        const sent = releaseRequestHeaders(incoming, { vercelEnv });
        assert.equal(sent.cookie, '_vercel_jwt=jwt; __Host-_vercel_bypass=b; __Secure-_vercel_x=y', String(vercelEnv));
    }
    assert.equal(releaseRequestHeaders(headers({ cookie: 'sb-access-token=user-token; theme=dark' }), { vercelEnv: 'production' }).cookie, undefined);
});

test('only content-addressed relative release names are read', async () => {
    const { calls, fetchImpl } = mockFetch(() => jsonResponse('{"a":1}'));
    for (const name of ['/teams.0123abcd.json', '../teams.0123abcd.json', 'h/../teams.0123abcd.json', 'wowy/../teams.0123abcd.json', 'wowy/h/foo.0123abcd.json', 'wowy/h/1/2.0123abcd.json', 'https://evil.example/teams.0123abcd.json', '//evil.example/teams.0123abcd.json', 'h/a/b.0123abcd.json', 'teams.json', 'teams.0123ABCD.json', '', null, undefined]) {
        await assert.rejects(readReleaseJson(fetchImpl, name), failsWith('unsafe_path'), String(name));
        assert.equal((await probeRelease(fetchImpl, name)).category, 'unsafe_path', String(name));
    }
    assert.equal(calls.length, 0, 'nothing unsafe is fetched');
    await readReleaseJson(fetchImpl, 'h/2544.0123abcd.json');
    await readReleaseJson(fetchImpl, 'panels/p-07.0123abcd.json');
    await readReleaseJson(fetchImpl, 'wowy/leaderboard.0123abcd.json');
    await readReleaseJson(fetchImpl, 'wowy/h/2544.0123abcd.json');
    await readReleaseJson(fetchImpl, 'wowy/h/-282057143518991.0123abcd.json');
    assert.deepEqual(calls.map((call) => call.url), [
        '/data/h/2544.0123abcd.json',
        '/data/panels/p-07.0123abcd.json',
        '/data/wowy/leaderboard.0123abcd.json',
        '/data/wowy/h/2544.0123abcd.json',
        '/data/wowy/h/-282057143518991.0123abcd.json'
    ]);
});

test('the release provider reads every file and its probe through the hardened reader; /api/status shows only a category', () => {
    const provider = read('src/lib/server/release/index.js');
    assert.match(provider, /import \{ probeRelease, readReleaseJson \} from '\.\/fetchFile\.js';/);
    assert.match(provider, /import \{ remember \} from '\.\/remember\.js';/);
    assert.doesNotMatch(provider, /function remember\(/, 'one cache implementation, the tested one');
    assert.match(provider, /incoming: event\.request\.headers, bypassSecret: env\.VERCEL_AUTOMATION_BYPASS_SECRET \|\| null, vercelEnv: env\.VERCEL_ENV \|\| null, deploymentId: env\.VERCEL_DEPLOYMENT_ID \|\| null/);
    assert.match(provider, /return readReleaseJson\(fetchImpl, name, options\);/);
    assert.match(provider, /return probeRelease\(fetchImpl, index\.shared\.teams \?\? Object\.values\(index\.shared\)\[0\], options\);/);
    assert.equal(provider.match(/\.fetch\b/g)?.length, 1, 'event.fetch is passed to the reader, never called directly');
    assert.doesNotMatch(provider, /response\.json\(\)/);
    const status = read('src/routes/api/status/+server.js');
    assert.match(status, /static_read_error: probe\.category, static_read_status: probe\.status \?\? null/);
    assert.doesNotMatch(status, /static_read_error: probe\.error/);
    assert.match(status, /console\.error\(`\[api\/status\] static read failed \(\$\{probe\.category\}\): \$\{probe\.error\}`\)/, 'the details go to the server log');
});
