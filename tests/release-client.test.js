import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { packRows } from '../src/lib/utils/columnar.js';
import { profileShellRows } from '../src/lib/utils/profileShell.js';
import { seasonEndLine } from '../src/lib/utils/comps.js';
import { lastPlayedDate } from '../src/lib/utils/seismograph.js';
import { clientFiles } from '../scripts/static-release/materialize.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// A tiny release, served by a mocked fetch to a page that names it in its meta tag.
const full = [
    { date: '2024-01-02', season: 2024, tm_id: 1, dpm: 1.1, age: 30, o_dpm: 0.5, x_pts_100: 25 },
    { date: '2024-04-10', season: 2024, tm_id: 1, dpm: 1.3, age: 30, o_dpm: 0.6, x_pts_100: 26 },
    { date: '2024-10-25', season: 2025, tm_id: 1, dpm: 1.5, age: 31, o_dpm: 0.7, x_pts_100: 27 }
];
const career = { history: { ...packRows(full), absent: {} }, trajectory: { keys: ['date', 'dpm'], dense: {}, patches: {} }, profile: { keys: Object.keys(full[0]), dense: {}, patches: {} }, coverage: null, maxRows: 5000, truncated: false };
const snapshot = { nba_id: 7, player_name: 'Seven', dpm: 1.523456, games_regular: 200, games_playoffs: 10 };
const search = { players: packRows([{ nba_id: 7, player_name: 'Seven Player', dpm: 1.5, date: '2024-10-25' }, { nba_id: 893, player_name: 'Michael Jordan', dpm: null, date: null }]), snapshots: packRows([{ nba_id: 893, date: '2003-04-16', team_name: 'Washington Wizards', dpm: 1.3622744, o_dpm: 1, d_dpm: 0.36 }]), wowyPlayers: packRows([]) };
const files = {
    '/data/client.aaaaaaaa.json': { formatVersion: 1, releaseId: 'r1', search: 'search-index.bbbbbbbb.json', players: { 7: ['h/7.cccccccc.json', 's/7.dddddddd.json'], 8: ['h/8.eeeeeeee.json', 's/8.ffffffff.json'] } },
    '/data/h/7.cccccccc.json': career,
    '/data/s/7.dddddddd.json': snapshot,
    '/data/search-index.bbbbbbbb.json': search
};
const requests = [];
let reloads = 0;
let pointer = { releaseId: 'r1' };
globalThis.document = { querySelector: (selector) => (selector === 'meta[name="darko-release"]' ? { getAttribute: () => 'r1 client.aaaaaaaa.json' } : null) };
globalThis.sessionStorage = new Map(Object.entries({}));
globalThis.sessionStorage.getItem = function (key) { return this.get(key) ?? null; };
globalThis.sessionStorage.setItem = function (key, value) { this.set(key, value); };
globalThis.location = { reload: () => (reloads += 1) };
globalThis.fetch = async (url) => {
    const path = String(url);
    requests.push(path);
    if (path === '/release.json') return new Response(JSON.stringify(pointer), { status: 200 });
    if (path in files) return new Response(JSON.stringify(files[path]), { status: 200 });
    return new Response('gone', { status: 404 });
};
const api = await import('../src/lib/api.js');
const { pinnedRelease } = await import('../src/lib/release/client.js');

test('a page naming a release reads histories from it, the same rows the API serves', async () => {
    assert.deepEqual(pinnedRelease(), { releaseId: 'r1', client: 'client.aaaaaaaa.json' });
    assert.deepEqual(await api.apiPlayerHistory(7, { full: true }), full);
    assert.deepEqual(await api.apiPlayerHistory(7, { full: true, view: 'trajectory' }), full.map(({ date, dpm }) => ({ date, dpm })));
    assert.deepEqual(await api.apiPlayerHistory(7, { limit: 2 }), full.slice(-2));
    assert.deepEqual(await api.apiPlayerHistory(7, { full: true, includeMetadata: true }), { rows: full, truncated: false, maxRows: 5000 });
    assert.deepEqual(await api.apiPlayerHistory(999, { full: true }), [], 'a player the release lacks has no rows');
});

test('Compare reads the small snapshot and the shared career file, shaped as the Compare API decodes', async () => {
    const player = await api.apiPlayerCompare(7);
    assert.equal(player.dpm, 1.523456, 'the snapshot keeps full precision for the CSV');
    assert.equal(player.games_regular, 200);
    assert.equal(player.rows.length, 3);
    assert.deepEqual(Object.keys(player.rows[0]).slice(0, 3), ['date', 'dpm', 'o_dpm']);
    assert.equal(player.rows[0].market_rating, null, 'chart columns the career lacks are null');
});

test('each career file and the manifest are downloaded once per tab, whatever reads them', () => {
    assert.equal(requests.filter((path) => path === '/data/h/7.cccccccc.json').length, 1);
    assert.equal(requests.filter((path) => path === '/data/client.aaaaaaaa.json').length, 1);
    assert.equal(requests.filter((path) => path.startsWith('/api/')).length, 0);
});

test('search runs on the release’s index in the browser, retired players with their latest rating', async () => {
    const rows = await api.apiSearchPlayers('Michael Jordan');
    assert.equal(rows.find((row) => row.nba_id === 893)?.dpm, 1.3622744);
    await api.apiSearchPlayers('Seven');
    assert.equal(requests.filter((path) => path.startsWith('/data/search-index')).length, 1);
    assert.equal(requests.filter((path) => path.startsWith('/api/search-players')).length, 0);
});

test('a release file gone after a newer deploy reloads the tab once; the same release never reloads', async () => {
    await assert.rejects(api.apiPlayerHistory(8, { full: true }), /is gone/);
    assert.equal(reloads, 0, 'same release still current: the file is simply missing');
    pointer = { releaseId: 'r2' };
    await assert.rejects(api.apiPlayerCompare(8), /is gone|No history/);
    assert.equal(reloads, 1, 'a newer release: reload onto it');
    await assert.rejects(api.apiPlayerHistory(8, { full: true }), /is gone/);
    assert.equal(reloads, 1, 'and never again within the guard');
});

test('the thin player shell keeps every value its first render reads', () => {
    const rows = [
        { date: '2023-01-01', season: 2023, tm_id: 1, dpm: 1, age: 29, minutes: 30 },
        { date: '2023-04-01', season: 2023, tm_id: 1, dpm: 2, age: 29, minutes: 31 },
        { date: '2023-07-01', season: 2023, tm_id: -999, dpm: 2, age: 29 },
        { date: '2024-01-01', season: 2024, tm_id: 1, dpm: 3, age: 30, minutes: 33 },
        { date: '2024-02-01', season: 2024, tm_id: 1, dpm: 3.5, age: 30, minutes: 0, future_game: 1 }
    ];
    const shell = profileShellRows(rows);
    assert.ok(shell.length < rows.length);
    assert.deepEqual(shell.at(-1), rows.at(-1));
    assert.deepEqual(seasonEndLine(shell), seasonEndLine(rows));
    assert.equal(lastPlayedDate(shell), lastPlayedDate(rows));
    assert.ok(profileShellRows(rows, { asOf: '2023-02-15' }).includes(rows[0]), 'the Time Machine row');
    assert.deepEqual(profileShellRows([]), []);
});

test('the build derives Compare snapshots and a client manifest from the verified release', () => {
    const manifest = { releaseId: 'r1', cutoffGameDate: '2026-12-13', shared: { 'search-index': 'search-index.bbbbbbbb.json' }, panelShards: { '07': 'panels/07.x.json' }, players: { 7: { history: 'h/7.c.json', panelShard: '07' } } };
    const panels = new Map([['panels/07.x.json', Buffer.from(JSON.stringify({ 7: { compareSnapshot: snapshot } }))]]);
    const { files: derived, client } = clientFiles({ manifest, files: panels });
    const snapshotFile = [...derived.keys()].find((name) => name.startsWith('s/7.'));
    assert.match(snapshotFile, /^s\/7\.[0-9a-f]{8}\.json$/);
    assert.deepEqual(JSON.parse(derived.get(snapshotFile)), snapshot);
    const body = JSON.parse(derived.get(client));
    assert.deepEqual(body.players, { 7: ['h/7.c.json', snapshotFile] });
    assert.equal(body.search, 'search-index.bbbbbbbb.json');
});

test('pages name their release; the pointer is never cached; player pages ship a thin shell; links preload', () => {
    assert.match(read('src/app.html'), /<meta name="darko-release" content="%darko\.release%" \/>/);
    assert.match(read('src/hooks.server.js'), /transformPageChunk: \(\{ html \}\) => html\.replace\('%darko\.release%', releaseMeta\)/);
    const vercel = JSON.parse(read('vercel.json'));
    assert.ok(vercel.headers.find((rule) => rule.source === '/release.json').headers.some((h) => h.key === 'Cache-Control' && h.value === 'no-store'));
    assert.match(read('src/routes/player/[nbaId]/+page.server.js'), /history: packRows\(profileShellRows\(career\.profile, \{ asOf \}\)\),\s*historyComplete: false,/);
    const page = read('src/routes/player/[nbaId]/+page.svelte');
    // The shell rows never draw as the career; the chart waits, or says it couldn't load and retries.
    // A loaded career counts only for this player from this page's release (Astra).
    assert.match(page, /const releaseHistoryCurrent = \$derived\(releaseHistory\?\.nbaId === data\.nbaId && releaseHistory\?\.releaseId === data\.releaseId\);/);
    assert.match(page, /const historyRows = \$derived\(releaseHistoryCurrent \? releaseHistory\.rows :/);
    assert.match(page, /const awaitingHistory = \$derived\(data\.historyComplete === false && !releaseHistoryCurrent\);/);
    assert.match(page, /releaseHistory = \{ nbaId: id, releaseId: pinned\.releaseId, rows: career\.profile \};/);
    assert.match(page, /\{#if awaitingHistory\}[\s\S]*?onclick=\{\(\) => \(releaseHistoryAttempt \+= 1\)\}>Retry<\/button>[\s\S]*?\{:else\}\s*<TalentTrendChart/);
    // Data from another release than the tab's reloads rather than mixing.
    assert.match(page, /if \(!pinned \|\| \(data\.releaseId && data\.releaseId !== pinned\.releaseId\)\) \{\s*if \(!recoverFromStaleChunk\(\)\)/);
    assert.match(read('src/routes/player/[nbaId]/+page.server.js'), /releaseId: release\.index\.releaseId,/);
    assert.match(read('src/routes/+layout.svelte'), /hoverPreload = setTimeout\(\(\) => preloadReleaseCareer\(match\[1\]\), 120\);/);
    assert.match(read('src/lib/components/AskDarko.svelte'), /const found = await apiSearchEveryPlayer\(text\);/);
});

test('a hover preload that finds a file gone never reloads; the reader’s own request does', async () => {
    const { preloadReleaseCareer } = await import('../src/lib/release/client.js');
    globalThis.sessionStorage.clear();
    const before = reloads;
    pointer = { releaseId: 'r3' };
    preloadReleaseCareer(8);
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(reloads, before, 'speculative: no reload');
    await assert.rejects(api.apiPlayerHistory(8, { full: true }), /is gone/);
    assert.equal(reloads, before + 1, 'the reader asking for him reloads onto the newer release');
});

test('the build rejects a panel shard naming an unexpected player id', () => {
    const manifest = { releaseId: 'r1', cutoffGameDate: '2026-12-13', shared: { 'search-index': 's.json' }, panelShards: { '07': 'panels/07.x.json' }, players: { 7: { history: 'h/7.c.json', panelShard: '07' } } };
    for (const id of ['../etc', '8']) {
        const panels = new Map([['panels/07.x.json', Buffer.from(JSON.stringify({ [id]: { compareSnapshot: {} } }))]]);
        assert.throws(() => clientFiles({ manifest, files: panels }), /unexpected player id/, id);
    }
});

test('the build refuses to pair a career with another player’s Compare snapshot (Astra)', () => {
    const manifest = { releaseId: 'r1', cutoffGameDate: '2026-12-13', shared: { 'search-index': 's.json' }, panelShards: { '07': 'panels/07.x.json' }, players: { 7: { history: 'h/7.c.json', panelShard: '07' } } };
    const shard = (snapshotId) => new Map([['panels/07.x.json', Buffer.from(JSON.stringify({ 7: { compareSnapshot: { nba_id: snapshotId } } }))]]);
    assert.throws(() => clientFiles({ manifest, files: shard(893) }), /Player 7's Compare snapshot belongs to player 893/);
    assert.throws(() => clientFiles({ manifest, files: new Map([['panels/07.x.json', Buffer.from(JSON.stringify({ 7: { compareSnapshot: null } }))]]) }), /belongs to player undefined/);
    assert.doesNotThrow(() => clientFiles({ manifest, files: shard(7) }));
});
