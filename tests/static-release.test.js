import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { packRows } from '../src/lib/utils/columnar.js';
import { compactValue, unpackCareer, unpackHistory, unpackView } from '../src/lib/utils/staticReleaseFormat.js';
import { createReleaseSearch } from '../src/lib/utils/staticReleaseSearch.js';
import { signGet } from '../scripts/static-release/sigv4.mjs';
import { loadRelease, releaseSource, serverIndex } from '../scripts/static-release/materialize.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const sha256 = (body) => createHash('sha256').update(body).digest('hex');

// The publisher's packers (nba_darko pipeline_scripts/publish/static_release_views.mjs), to hold the
// site's decoder to the files they write.
function packView(rows, base, round = false) {
    const keys = [...new Set(rows.flatMap(Object.keys))];
    const patches = {};
    const dense = {};
    for (const key of keys) {
        const column = [];
        for (let i = 0; i < rows.length; i++) {
            const from = round ? compactValue(base[i][key]) : base[i][key];
            if (Object.hasOwn(rows[i], key)) {
                if (rows[i][key] !== from) column.push([i, rows[i][key]]);
            } else if (Object.hasOwn(base[i], key)) column.push([i]);
        }
        if (column.length === rows.length && column.every((entry) => entry.length === 2)) dense[key] = column.map(([, value]) => value);
        else if (column.length) patches[key] = column;
    }
    return { keys, dense, patches };
}
function packHistory(rows) {
    const packed = packRows(rows);
    const absent = {};
    for (const key of packed.keys) for (let i = 0; i < rows.length; i++) if (!Object.hasOwn(rows[i], key)) (absent[key] ??= []).push(i);
    // Encode one column as runs and one as deltas, as the publisher does where they are smaller.
    const runs = {};
    const deltas = {};
    const values = packed.values.map((column, index) => {
        const key = packed.keys[index];
        if (key === 'team_name') {
            const pairs = [];
            for (const value of column) {
                const last = pairs.at(-1);
                if (last && last[0] === value) last[1]++;
                else pairs.push([value, 1]);
            }
            runs[key] = pairs;
            return null;
        }
        if (key === 'dpm') {
            let previous = 0;
            deltas[key] = [10_000, column.map((value) => {
                if (value === null) return null;
                const ticks = Math.round(value * 10_000);
                const delta = ticks - previous;
                previous = ticks;
                return delta;
            })];
            return null;
        }
        return column;
    });
    return { keys: packed.keys, values, runs, deltas, absent };
}

test('the site decodes format v1 career files exactly as the publisher wrote them', () => {
    const full = [
        { date: '2025-01-01', team_name: 'Boston Celtics', dpm: 1.2345, o_dpm: 0.5, extra: 1 },
        { date: '2025-01-03', team_name: 'Boston Celtics', dpm: null, o_dpm: 0.6 },
        { date: '2025-01-05', team_name: 'Utah Jazz', dpm: -0.0001, o_dpm: null, extra: 2 }
    ];
    const trajectory = full.map(({ extra, ...row }, i) => ({ ...row, game: i + 1 }));
    const profile = [{ ...full[0], dpm: 1.5 }, { ...full[1] }, { date: full[2].date, team_name: 'Utah Jazz', dpm: -0.0001 }];
    const artifact = { history: packHistory(full), trajectory: packView(trajectory, full), profile: packView(profile, full), coverage: { partial_career: false }, maxRows: 5000, truncated: false };
    const decoded = unpackCareer(JSON.parse(JSON.stringify(artifact)));
    assert.deepEqual(decoded.full, full, 'absent cells stay absent; runs and deltas recover exact values');
    assert.deepEqual(decoded.trajectory, trajectory);
    assert.deepEqual(decoded.profile, profile, 'patches set and remove keys');
    assert.deepEqual([decoded.coverage, decoded.maxRows, decoded.truncated], [{ partial_career: false }, 5000, false]);
    assert.deepEqual(unpackHistory(packHistory([])), []);
    assert.deepEqual(unpackView([{ a: 1.23456 }], { keys: ['a'] }, true), [{ a: 1.2346 }]);
});

test('release search ranks the published index, then fills a retired match’s latest rating', () => {
    const index = [
        { nba_id: 893, player_name: 'Michael Jordan', dpm: null, date: null },
        { nba_id: 2544, player_name: 'LeBron James', dpm: 1.4, date: '2026-12-14' },
        { nba_id: 1, player_name: 'Michael Carter-Williams', dpm: -2, date: '2026-12-14' }
    ];
    const snapshots = [{ nba_id: 893, date: '2003-04-16', team_name: 'Washington Wizards', dpm: 1.3622744, o_dpm: 1, d_dpm: 0.36 }];
    const wowy = [{ nba_id: -77, player_name: 'Michael Old-Timer' }];
    const search = createReleaseSearch(index, snapshots, wowy);
    const jordan = search('Michael Jordan').find((row) => row.nba_id === 893);
    assert.equal(jordan.dpm, 1.3622744);
    assert.equal(jordan.team_name, 'Washington Wizards');
    assert.deepEqual(search('j'), [], 'two characters at least');
    assert.ok(!search('Old-Timer').some((row) => row.nba_id === -77), 'WOWY-only careers only in Trajectories');
    assert.ok(search('Old-Timer', { trajectories: true }).some((row) => row.nba_id === -77));
});

function writeRelease(dir, { corrupt = false, wrongManifest = false } = {}) {
    const files = { 'active-players.aaaaaaaa.json': '[1]', 'h/2544.bbbbbbbb.json': '{"history":{}}' };
    const manifest = { releaseId: 'r1', cutoffGameDate: '2026-12-13', generation: 'g', darkoSiteCommit: 'x', nbaDarkoCommit: 'y', counts: { players: 1 },
        shared: { 'active-players': 'active-players.aaaaaaaa.json' }, panelShards: { '00': 'panels/00.cccccccc.json' },
        players: { 2544: { history: 'h/2544.bbbbbbbb.json', panelShard: '00' } }, files: {} };
    for (const [name, body] of Object.entries(files)) {
        mkdirSync(join(dir, name, '..'), { recursive: true });
        writeFileSync(join(dir, name), corrupt && name.startsWith('h/') ? body + ' ' : body);
        manifest.files[name] = { sha256: sha256(body), bytes: Buffer.byteLength(body) };
    }
    const manifestBody = JSON.stringify(manifest);
    writeFileSync(join(dir, 'manifest.json'), manifestBody);
    writeFileSync(join(dir, 'latest.json'), JSON.stringify({ formatVersion: 1, releaseId: 'r1', cutoffGameDate: '2026-12-13', manifest: 'releases/r1/manifest.json',
        manifestSha256: wrongManifest ? '0'.repeat(64) : sha256(manifestBody) }));
}
const dirReader = (dir) => ({ read: async (key, { manifest = false } = {}) => readFileSync(join(dir, manifest ? 'manifest.json' : key)) });

test('the build verifies every release file and the manifest before using them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'darko-release-'));
    try {
        writeRelease(dir);
        const release = await loadRelease(dirReader(dir));
        assert.equal(release.files.size, 2);
        assert.deepEqual(serverIndex(release).players, { 2544: ['h/2544.bbbbbbbb.json', '00'] });
        writeRelease(dir, { corrupt: true });
        await assert.rejects(loadRelease(dirReader(dir)), /failed its checksum: h\/2544/);
        writeRelease(dir, { wrongManifest: true });
        await assert.rejects(loadRelease(dirReader(dir)), /manifest does not match latest\.json/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the release source: a directory, complete R2 settings, or none (Supabase)', () => {
    assert.equal(releaseSource({}), null);
    assert.deepEqual(releaseSource({ DARKO_STATIC_RELEASE_DIR: '/tmp/x' }), { kind: 'dir', dir: '/tmp/x' });
    const r2 = { DARKO_STATIC_R2_ACCOUNT_ID: 'a'.repeat(32), DARKO_STATIC_R2_BUCKET: 'b', DARKO_STATIC_R2_PREFIX: '/site/', DARKO_STATIC_R2_ACCESS_KEY_ID: 'k', DARKO_STATIC_R2_SECRET_ACCESS_KEY: 's' };
    assert.equal(releaseSource(r2).prefix, 'site');
    assert.throws(() => releaseSource({ DARKO_STATIC_R2_BUCKET: 'b' }), /incomplete: missing DARKO_STATIC_R2_ACCOUNT_ID/);
    assert.throws(() => releaseSource({ ...r2, DARKO_STATIC_R2_ACCOUNT_ID: 'nope' }), /not a Cloudflare account ID/);
});

test('R2 requests are signed with AWS Signature Version 4 (AWS’s GET Object example)', () => {
    const headers = signGet({
        url: 'https://examplebucket.s3.amazonaws.com/test.txt',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        region: 'us-east-1',
        now: new Date('2013-05-24T00:00:00Z'),
        headers: { Range: 'bytes=0-9' }
    });
    assert.equal(
        headers.authorization,
        'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'
    );
});

test('the data readers try the static release first and stay loadable by the release exporter', () => {
    for (const path of ['src/lib/server/supabase.js', 'src/lib/server/daily.js', 'src/lib/server/history.js', 'src/lib/server/comps.js', 'src/routes/api/status/+server.js', 'src/routes/api/player/[id]/compare/+server.js']) {
        const source = read(path);
        assert.match(source, /from '(\.\/|\$lib\/server\/)release\/source\.js'/, path);
        // The exporter (nba_darko static_release_site.mjs) imports these with no $app/server and no
        // import.meta.glob; the release provider is installed by hooks.server.js instead.
        assert.doesNotMatch(source, /\$app\/server|release\/index\.js|import\.meta\.glob/, path);
    }
    assert.match(read('src/hooks.server.js'), /export async function init\(\) \{\s*const \{ staticReleaseProvider \} = await import\('\.\/lib\/server\/release\/index\.js'\);\s*setStaticRelease\(staticReleaseProvider\);/);
    const supabase = read('src/lib/server/supabase.js');
    for (const fn of ['loadAllActivePlayers', 'getPlayersIndex', 'searchAllPlayers', 'getLeaderboardSeasons', 'getConferenceStandings', 'getLeagueWinDistribution', 'getTeamsOverviewData', 'getLineupRatings', 'getLineupSizeCounts', 'getLineupsComputedOn']) {
        assert.match(supabase, new RegExp(`function ${fn}\\([^)]*\\)[^{]*\\{\\s*const release = staticRelease\\(\\);`), fn);
    }
    assert.match(supabase, /key: env\.SUPABASE_SERVER_KEY \|\| PUBLIC_SUPABASE_ANON_KEY/);
});

test('the build puts the release in static output, cached for a year, and never in a function', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.match(pkg.scripts.build, /^node scripts\/static-release\/materialize\.mjs && /);
    const vercel = JSON.parse(read('vercel.json'));
    const rule = vercel.headers.find((entry) => entry.source === '/data/(.*)');
    assert.ok(rule.headers.some((h) => h.key === 'Cache-Control' && h.value === 'public, max-age=31536000, immutable'));
    assert.match(read('.gitignore'), /\/static\/data\//);
    assert.match(read('src/lib/server/release/index.js'), /getRequestEvent\(\)\s*\.fetch\(`\/data\/\$\{name\}`\)/);
});

test('career charts and link previews read the release’s trajectory and debut evidence, not the database', () => {
    const service = read('src/lib/server/charts/service.js');
    assert.match(service, /async function loadChartHistory\(id, release\) \{\s*if \(!release\) return establishCareerCoverage\(await getFullPlayerTrajectoryHistory\(id\), id, getWowyPlayerHistory\);/);
    assert.match(service, /return \{ rows: career\.trajectory, truncated: career\.truncated, maxRows: career\.maxRows, nba_debut_date: career\.coverage\?\.nba_debut_date \?\? null \};/);
    // The release's rows are blended for 1996-97 already.
    assert.match(service, /const needsBlend = !release && BURN_IN_METRICS\.has\(spec\.metric\)/);
    assert.match(service, /from '\.\.\/release\/source\.js'/);
    assert.doesNotMatch(service, /\$app\/server|release\/index\.js/);
});

test('with a release built in, /api/status reports that release, never the database’s date', () => {
    const status = read('src/routes/api/status/+server.js');
    assert.match(status, /const ratingsThrough = release \? release\.cutoffGameDate : await getLatestGameDate\(\)\.catch\(partialFallback\(null\)\);/);
    assert.match(status, /data_source: release \? 'static' : 'supabase'/);
    assert.match(status, /release_id: release\?\.releaseId \?\? null/);
});

test('longevity comes from the release when its file holds the active players (nba_darko#1123 on)', () => {
    const supabase = read('src/lib/server/supabase.js');
    assert.match(supabase, /if \(release && options\.activeOnly !== false\) \{[\s\S]*?if \(rows\?\.length && rows\.length === active\.length\) return rows;/);
});
