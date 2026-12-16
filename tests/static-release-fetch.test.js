import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { ReleaseReadError, probeRelease, readReleaseJson, releaseRequestHeaders } from '../src/lib/server/release/fetchFile.js';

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
const jsonResponse = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'application/json' } });
const loginPage = () => new Response('<!DOCTYPE html><html><head><title>Login – Vercel</title></head><body>…</body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const redirect = () => new Response(null, { status: 302, headers: { location: 'https://vercel.com/sso-api?url=https%3A%2F%2Fpreview.example&nonce=secret-nonce' } });
const headers = (entries) => new Headers(entries);

test('an HTML 200 (a login page) fails a page read and the status probe', async () => {
    const { fetchImpl } = mockFetch(loginPage);
    await assert.rejects(readReleaseJson(fetchImpl, FILE), (error) => {
        assert.ok(error instanceof ReleaseReadError);
        assert.equal(error.details.status, 200);
        assert.match(error.details.contentType, /text\/html/);
        assert.match(error.details.snippet, /^<!DOCTYPE html>/);
        assert.match(error.message, /teams\.0123abcd\.json: HTTP 200 text\/html/);
        return true;
    });
    const probe = await probeRelease(fetchImpl, FILE);
    assert.equal(probe.ok, false);
    assert.equal(probe.status, 200);
    assert.match(probe.contentType, /text\/html/);
    assert.match(probe.error, /HTTP 200 text\/html/);
});

test('a redirect fails both without being followed, and its query (an SSO nonce) is never reported', async () => {
    const { calls, fetchImpl } = mockFetch(redirect);
    await assert.rejects(readReleaseJson(fetchImpl, FILE), (error) => {
        assert.equal(error.details.status, 302);
        assert.equal(error.details.location, 'https://vercel.com/sso-api');
        assert.doesNotMatch(JSON.stringify({ message: error.message, details: error.details }), /nonce|secret/);
        return true;
    });
    const probe = await probeRelease(fetchImpl, FILE);
    assert.deepEqual({ ok: probe.ok, status: probe.status, location: probe.location }, { ok: false, status: 302, location: 'https://vercel.com/sso-api' });
    assert.doesNotMatch(JSON.stringify(probe), /nonce|secret/);
    assert.equal(calls.length, 2);
    for (const { url, init } of calls) {
        assert.equal(url, `/data/${FILE}`);
        assert.equal(init.redirect, 'manual');
    }
    assert.equal(calls[1].init.cache, 'no-store', 'the probe reads fresh');
    assert.equal(calls[0].init.cache, undefined, 'page reads use the normal (immutable) cache');
});

test('error statuses fail both; a valid JSON dataset passes both; empty or invalid JSON fails the probe', async () => {
    for (const status of [404, 500, 503]) {
        const { fetchImpl } = mockFetch(() => new Response('Not Found', { status, headers: { 'content-type': 'text/plain' } }));
        await assert.rejects(readReleaseJson(fetchImpl, FILE), new RegExp(`HTTP ${status}`));
        assert.equal((await probeRelease(fetchImpl, FILE)).ok, false);
    }
    // JSON content type but an error status still fails.
    assert.equal((await probeRelease(mockFetch(() => jsonResponse('{"a":1}', 500)).fetchImpl, FILE)).ok, false);

    const good = mockFetch(() => jsonResponse('{"BOS":{"wins":50}}'));
    assert.deepEqual(await readReleaseJson(good.fetchImpl, FILE), { BOS: { wins: 50 } });
    const probe = await probeRelease(good.fetchImpl, FILE);
    assert.equal(probe.ok, true);
    assert.equal(probe.status, 200);
    assert.equal(typeof probe.ms, 'number');
    // application/json with a charset is still JSON.
    assert.equal((await probeRelease(mockFetch(() => new Response('[1]', { headers: { 'content-type': 'application/json; charset=utf-8' } })).fetchImpl, FILE)).ok, true);

    for (const body of ['{}', '[]', 'null', '']) {
        const result = await probeRelease(mockFetch(() => jsonResponse(body)).fetchImpl, FILE);
        assert.equal(result.ok, false, `probe body ${JSON.stringify(body)}`);
    }
    const invalid = mockFetch(() => jsonResponse('{"BOS":'));
    await assert.rejects(readReleaseJson(invalid.fetchImpl, FILE), /invalid JSON/);
    const result = await probeRelease(invalid.fetchImpl, FILE);
    assert.equal(result.ok, false);
    assert.match(result.error, /invalid JSON/);
    // A network failure is a failed probe, not a thrown status route.
    const down = await probeRelease(async () => { throw new TypeError('fetch failed'); }, FILE);
    assert.deepEqual({ ok: down.ok, status: down.status, error: down.error }, { ok: false, status: null, error: 'fetch failed' });
});

test('Preview credentials go with the read: SSO cookie, bypass header or the automation secret, authorization', async () => {
    const { calls, fetchImpl } = mockFetch(() => jsonResponse('{"BOS":1}'));
    const incoming = headers({
        cookie: '_vercel_jwt=jwt-value; theme=dark; sb-access-token=user-token',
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
    assert.equal(sent.cookie, '_vercel_jwt=jwt-value; theme=dark; sb-access-token=user-token', 'on Preview every cookie goes, for SSO');
    assert.equal(sent['x-vercel-set-bypass-cookie'], undefined, 'never asks for a bypass cookie (a 307)');

    // No visitor header: the automation secret.
    assert.equal(releaseRequestHeaders(headers({}), { bypassSecret: 'env-secret' })['x-vercel-protection-bypass'], 'env-secret');
    // Neither: nothing.
    assert.deepEqual(releaseRequestHeaders(headers({}), {}), { accept: 'application/json' });
    assert.deepEqual(releaseRequestHeaders(null, {}), { accept: 'application/json' });
});

test('Production sends only Vercel auth cookies with an asset read, never a visitor’s others', () => {
    const incoming = headers({ cookie: 'sb-access-token=user-token; _vercel_jwt=jwt; theme=dark; __Host-_vercel_bypass=b; __Secure-_vercel_x=y; my_vercel=z' });
    for (const vercelEnv of ['production', null]) {
        const sent = releaseRequestHeaders(incoming, { vercelEnv });
        assert.equal(sent.cookie, '_vercel_jwt=jwt; __Host-_vercel_bypass=b; __Secure-_vercel_x=y', String(vercelEnv));
    }
    assert.equal(releaseRequestHeaders(headers({ cookie: 'sb-access-token=user-token; theme=dark' }), { vercelEnv: 'production' }).cookie, undefined);
});

test('only content-addressed relative release names are read', async () => {
    const { calls, fetchImpl } = mockFetch(() => jsonResponse('{"a":1}'));
    for (const name of ['/teams.0123abcd.json', '../teams.0123abcd.json', 'h/../teams.0123abcd.json', 'https://evil.example/teams.0123abcd.json', '//evil.example/teams.0123abcd.json', 'h/a/b.0123abcd.json', 'teams.json', 'teams.0123ABCD.json', '', null, undefined]) {
        await assert.rejects(readReleaseJson(fetchImpl, name), /Unsafe static release path/, String(name));
        assert.equal((await probeRelease(fetchImpl, name)).ok, false, String(name));
    }
    assert.equal(calls.length, 0, 'nothing unsafe is fetched');
    await readReleaseJson(fetchImpl, 'h/2544.0123abcd.json');
    await readReleaseJson(fetchImpl, 'panels/p-07.0123abcd.json');
    assert.deepEqual(calls.map((call) => call.url), ['/data/h/2544.0123abcd.json', '/data/panels/p-07.0123abcd.json']);
});

test('the release provider reads every file and its probe through the hardened reader', () => {
    const provider = read('src/lib/server/release/index.js');
    assert.match(provider, /import \{ probeRelease, readReleaseJson \} from '\.\/fetchFile\.js';/);
    assert.match(provider, /incoming: event\.request\.headers, bypassSecret: env\.VERCEL_AUTOMATION_BYPASS_SECRET \|\| null, vercelEnv: env\.VERCEL_ENV \|\| null/);
    assert.match(provider, /return readReleaseJson\(fetchImpl, name, options\);/);
    assert.match(provider, /return probeRelease\(fetchImpl, index\.shared\.teams \?\? Object\.values\(index\.shared\)\[0\], options\);/);
    // No other way to fetch a release file.
    assert.equal(provider.match(/\.fetch\b/g)?.length, 1, 'event.fetch is passed to the reader, never called directly');
    assert.doesNotMatch(provider, /response\.json\(\)/);
    const status = read('src/routes/api/status/+server.js');
    assert.match(status, /static_read_error: probe\.error \?\? null, static_read_status: probe\.status \?\? null/);
});
