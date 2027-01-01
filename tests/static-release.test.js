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
import { loadRelease, loadWowyRelease, releaseSource, serverIndex, wowyReleaseSource } from '../scripts/static-release/materialize.mjs';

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

// A small release with every part this site reads, written the way the publisher names files.
function writeRelease(
    dir,
    {
        corrupt = false,
        wrongManifest = false,
        mutate = null,
        legacyCareer = false,
        dailyExtra = null,
        about = null,
        longevityProvenance = null
    } = {}
) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const packed = (rows) => packRows(rows);
    const fullRows = [{ date: '2025-01-01', dpm: 1.5 }, { date: '2025-01-03', dpm: 1.6 }];
    const career = legacyCareer
        ? { history: { ...packed(fullRows), absent: {} }, profile: { keys: ['date', 'dpm'], dense: {}, patches: {} }, coverage: null, maxRows: 5000, truncated: false }
        : { history: { ...packed(fullRows), absent: {} }, trajectory: { keys: ['date', 'dpm'], dense: {}, patches: {} }, profile: { keys: ['date', 'dpm'], dense: {}, patches: {} }, coverage: null, maxRows: 5000, truncated: false };
    const panel = { playerInfo: { nba_id: 2544 }, comps: [], seasons: [], compareSnapshot: { nba_id: 2544 }, currentComps: [], dpmRank: 1, percentiles: {}, longevity: [] };
    const bodies = {
        'active-players': packed([{ nba_id: 2544 }]),
        'search-index': { players: packed([{ nba_id: 2544 }]), snapshots: packed([]), wowyPlayers: packed([]) },
        daily: { ratingsThrough: '2026-12-13', gameUpdates: packed([]), ratingMoves: packed([]), ...(dailyExtra ?? {}) },
        standings: { playedSeason: 2027, east: packed([]), west: packed([]), winDistribution: packed([]) },
        teams: { ratings: [], sim: [], playedSeason: 2027 },
        lineups: { computedOn: '2026-12-13', sizes: { 5: packed([]) } },
        timeline: { calendar: [], trace: [], frames: { frames: [], names: {} } },
        longevity: packed([]),
        ...(about !== null ? { about } : {}),
        ...(longevityProvenance !== null ? { 'longevity-provenance': longevityProvenance } : {})
    };
    const files = {};
    const name = (stem, value) => {
        const body = JSON.stringify(value);
        const file = `${stem}.${sha256(body).slice(0, 8)}.json`;
        files[file] = body;
        return file;
    };
    const shared = Object.fromEntries(Object.entries(bodies).map(([key, value]) => [key, name(key, value)]));
    const history = name('h/2544', career);
    const shard = name('panels/00', { 2544: panel });
    const manifest = { releaseId: 'r1', cutoffGameDate: '2026-12-13', generation: 'g', darkoSiteCommit: 'x', nbaDarkoCommit: 'y', counts: { players: 1 },
        shared, panelShards: { '00': shard }, players: { 2544: { history, panelShard: '00' } }, files: {} };
    for (const [file, body] of Object.entries(files)) {
        mkdirSync(join(dir, file, '..'), { recursive: true });
        writeFileSync(join(dir, file), corrupt && file.startsWith('h/') ? body + ' ' : body);
        manifest.files[file] = { sha256: sha256(body), bytes: Buffer.byteLength(body) };
    }
    mutate?.(manifest);
    const manifestBody = JSON.stringify(manifest);
    writeFileSync(join(dir, 'manifest.json'), manifestBody);
    writeFileSync(join(dir, 'latest.json'), JSON.stringify({ formatVersion: 1, releaseId: 'r1', cutoffGameDate: '2026-12-13', manifest: 'releases/r1/manifest.json',
        manifestSha256: wrongManifest ? '0'.repeat(64) : sha256(manifestBody), ...(mutate?.pointer ?? {}) }));
    return manifest;
}
const dirReader = (dir) => ({ read: async (key, { manifest = false } = {}) => readFileSync(join(dir, manifest ? 'manifest.json' : key)) });

test('the build verifies every release file and the manifest before using them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'darko-release-'));
    try {
        const manifest = writeRelease(dir);
        const release = await loadRelease(dirReader(dir));
        assert.equal(release.files.size, Object.keys(manifest.files).length);
        assert.deepEqual(serverIndex(release, { pages: { 2544: 'a' }, careers: { 2544: 'b' } }).players, { 2544: ['a', 'b', manifest.players[2544].history.split('.')[1]] });
        writeRelease(dir, { corrupt: true });
        await assert.rejects(loadRelease(dirReader(dir)), /failed its checksum: h\/2544/);
        writeRelease(dir, { wrongManifest: true });
        await assert.rejects(loadRelease(dirReader(dir)), /manifest does not match latest\.json/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('every manifest reference must be a verified file with a matching name (Astra)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'darko-release-'));
    try {
        writeRelease(dir, { mutate: (m) => { m.players[2544].history = 'h/2544.00000000.json'; } });
        await assert.rejects(loadRelease(dirReader(dir)), /names a file it doesn't carry for player 2544's career/);
        writeRelease(dir, { mutate: (m) => { m.players[2544].panelShard = '31'; } });
        await assert.rejects(loadRelease(dirReader(dir)), /names a panel shard the release doesn't have: 31/);
        writeRelease(dir, { mutate: (m) => { delete m.shared.lineups; } });
        await assert.rejects(loadRelease(dirReader(dir)), /for the lineups dataset/);
        // A file whose name's hash isn't its checksum.
        writeRelease(dir, { mutate: (m) => {
            const [file] = Object.keys(m.files).filter((f) => f.startsWith('teams.'));
            m.files[file].sha256 = 'f'.repeat(64);
        } });
        await assert.rejects(loadRelease(dirReader(dir)), /does not match its checksum|failed its checksum/);
        // Path traversal in a manifest reference or the pointer.
        writeRelease(dir, { mutate: (m) => { m.files['../etc.aaaaaaaa.json'] = { sha256: 'a'.repeat(64), bytes: 1 }; } });
        await assert.rejects(loadRelease(dirReader(dir)), /Unexpected release file name: \.\.\/etc/);
        for (const manifestKey of ['releases/../../secret/manifest.json', 'releases/../manifest.json', 'releases/./manifest.json']) {
            const traversal = () => {};
            traversal.pointer = { manifest: manifestKey };
            writeRelease(dir, { mutate: traversal });
            await assert.rejects(loadRelease(dirReader(dir)), /Unsafe release manifest key/, manifestKey);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('each reference names the file of its own player, shard or dataset (Astra)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'darko-release-'));
    try {
        // Jordan's entry naming LeBron's (real, verified) career file: every checksum passes.
        writeRelease(dir, { mutate: (m) => { m.players[893] = { history: m.players[2544].history, panelShard: '00' }; } });
        await assert.rejects(loadRelease(dirReader(dir)), /wrong file for player 893's career: h\/2544\./);
        writeRelease(dir, { mutate: (m) => { m.shared.teams = m.shared.standings; } });
        await assert.rejects(loadRelease(dirReader(dir)), /wrong file for the teams dataset/);
        writeRelease(dir, { mutate: (m) => { m.panelShards['01'] = m.panelShards['00']; } });
        await assert.rejects(loadRelease(dirReader(dir)), /wrong file for panel shard 01/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a release in an older format-1 draft fails the build, not a page (Astra)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'darko-release-'));
    try {
        // Pre-nba_darko#989 careers had no trajectory view: their checksums verify, and the decoder
        // would have thrown on the first player page.
        writeRelease(dir, { legacyCareer: true });
        await assert.rejects(loadRelease(dirReader(dir)), /Incompatible static release: player 2544's career lacks the trajectory and profile views/);
        writeRelease(dir, { mutate: (m) => { m.cutoffGameDate = '2026-12-14'; } });
        await assert.rejects(loadRelease(dirReader(dir)), /name different releases|daily dataset/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('/api/status proves the release can be read now; the health check fails when it can’t (Fable)', async () => {
    const status = read('src/routes/api/status/+server.js');
    assert.match(status, /const probe = provider\?\.probe \? await provider\.probe\(\) : null;\s*if \(probe && !probe\.ok\) \{\s*markPartialRender\(\);/);
    assert.match(status, /static_read: probe\.ok \? 'ok' : 'failed'/);
    // The probe itself (fresh, strict, credentialed) is tested in static-release-fetch.test.js.
    assert.match(read('src/lib/server/release/index.js'), /probe\(\) \{[\s\S]*?return probeRelease\(/);
    const { freshnessProblems } = await import('../scripts/site-health.mjs');
    const live = new Date().toISOString();
    const base = { ratings_through: new Date().toISOString().slice(0, 10), built_at: live, generated_at: live, data_source: 'static', release_id: 'archive_2026-12-14' };
    assert.deepEqual(freshnessProblems({ ...base, static_read: 'ok' }), []);
    assert.match(freshnessProblems({ ...base, static_read: 'failed' }).join(' '), /could not read its own static release files/);
    assert.deepEqual(freshnessProblems({ ...base, data_source: 'supabase' }), [], 'a Supabase build has nothing to probe');
});

test('a failed longevity read falls back and marks the page partial (Fable)', () => {
    assert.match(read('src/lib/server/supabase.js'), /release\.shared\('longevity'\)\.catch\(\(\) => \{\s*markPartialRender\(\);\s*return null;\s*\}\)/);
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
    assert.match(supabase, /key: env\.SUPABASE_SERVER_KEY \|\| env\.SUPABASE_SERVICE_ROLE_KEY \|\| PUBLIC_SUPABASE_ANON_KEY/);
});

test('the build puts the release in static output, cached for a year, and never in a function', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.match(pkg.scripts.build, /^node scripts\/static-release\/materialize\.mjs && /);
    const vercel = JSON.parse(read('vercel.json'));
    const rule = vercel.headers.find((entry) => entry.source === '/data/(.*)');
    assert.ok(rule.headers.some((h) => h.key === 'Cache-Control' && h.value === 'public, max-age=31536000, immutable'));
    assert.match(read('.gitignore'), /\/static\/data\//);
    // Read from this deployment's own /data/ (static-release-fetch.test.js: credentials, no redirects).
    assert.match(read('src/lib/server/release/fetchFile.js'), /fetchImpl\(`\/data\/\$\{file\}`, \{/);
    assert.match(read('src/lib/server/release/index.js'), /const event = getRequestEvent\(\);\s*return \[event\.fetch,/);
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
    assert.match(
        supabase,
        /if \(release && options\.activeOnly !== false\) \{[\s\S]*?if \(rows\?\.length && rows\.length === active\.length\) \{[\s\S]*?return rows\.map\(\(row\) =>/
    );
});

test('the build validates optional longevity-provenance while staying backward-compatible (#1789)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'darko-release-1789-'));
    try {
        const valid = {
            schemaVersion: 1,
            modelSource: 'survivorship_projection_v1',
            purpose: 'production',
            trainedThroughDate: '2026-06-13',
            trainedThroughSeason: 2026,
            bundleSha256: 'a'.repeat(64),
            scoredAtUtc: '2026-12-31T17:26:21.204988+00:00',
            rowScope: "Rows dated through the bundle's through_date are in-sample for it."
        };
        const manifest = writeRelease(dir, { longevityProvenance: valid });
        const release = await loadRelease(dirReader(dir));
        assert.equal(serverIndex(release).shared['longevity-provenance'], manifest.shared['longevity-provenance']);

        writeRelease(dir, { longevityProvenance: { ...valid, trainedThroughDate: '2026-02-31' } });
        await assert.rejects(loadRelease(dirReader(dir)), /the longevity-provenance dataset doesn't have the shape/);

        writeRelease(dir, { longevityProvenance: { ...valid, purpose: 'unknown' } });
        await assert.rejects(loadRelease(dirReader(dir)), /the longevity-provenance dataset doesn't have the shape/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the build validates optional Home/Daily/About static summaries while staying backward-compatible (#1173)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'darko-release-1173-'));
    try {
        // Releases from #1173 onward carry daily.seasonGames, daily.ageRecords and shared.about.
        const manifest = writeRelease(dir, {
            dailyExtra: {
                seasonGames: { season: 2027, rows: packRows([{ nba_id: 2544, games: 24 }]) },
                ageRecords: { season: 2027, rows: packRows([{ nba_id: 2544, player_name: 'LeBron James', age: 41, dpm: 2.1, age_rank: 1, age_count: 30 }]) }
            },
            about: {
                totals: { players: 3006, playerSeasons: 15000, games: 700000, seasons: 31, firstSeason: 1997, lastSeason: 2027 },
                rookies: { year: 2026, players: packRows([{ nba_id: 1, player_name: 'Rookie One', draft_slot: 1, draft_year: 2026, dpm: 0.4 }]) }
            }
        });
        const release = await loadRelease(dirReader(dir));
        assert.equal(serverIndex(release).shared.about, manifest.shared.about);

        // Malformed optional summaries fail at build time, not at request time.
        writeRelease(dir, { dailyExtra: { seasonGames: { season: '2027', rows: [] } } });
        await assert.rejects(loadRelease(dirReader(dir)), /the daily dataset doesn't have the shape/);

        writeRelease(dir, { dailyExtra: { ageRecords: { season: 2027, rows: 'bad' } } });
        await assert.rejects(loadRelease(dirReader(dir)), /the daily dataset doesn't have the shape/);

        writeRelease(dir, { about: { totals: { players: 'bad' }, rookies: null } });
        await assert.rejects(loadRelease(dirReader(dir)), /the about dataset doesn't have the shape/);

        writeRelease(dir, { about: { totals: null, rookies: { year: '2026', players: [] } } });
        await assert.rejects(loadRelease(dirReader(dir)), /the about dataset doesn't have the shape/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('Home, Daily, About and player-season readers use the static release first (#1173)', () => {
    const daily = read('src/lib/server/daily.js');
    for (const fn of ['getGameMinutes', 'getRatingSeries', 'getAgeRecords', 'getSeasonGames', 'getModelTotals', 'getPlayerSeasons']) {
        assert.match(daily, new RegExp(`export async function ${fn}\\([\\s\\S]*?const release = staticRelease\\(\\);`), fn);
    }
    assert.match(daily, /const panel = await release\.panel\(nbaId\);\s*return panel \? panel\.seasons : \[\];/);

    const supabase = read('src/lib/server/supabase.js');
    for (const fn of ['getRookieStarts', 'getPlayerSeasonRows']) {
        assert.match(supabase, new RegExp(`export async function ${fn}\\([\\s\\S]*?const release = staticRelease\\(\\);`), fn);
    }
    assert.match(supabase, /const SEASON_ROW_KEYS = SEASON_ROW_COLUMNS\.split/);
    // Static career profiles carry the 1996-97 WOWY blend; raw 1997 season rows must stay unblended (#1173).
    assert.match(supabase, /if \(release && year !== 1997\) \{[\s\S]*?if \(!rows\.some\(isBurnInRow\)\)/);

    const releaseIndex = read('src/lib/server/release/index.js');
    assert.match(releaseIndex, /seasonGames:\s*raw\.seasonGames/);
    assert.match(releaseIndex, /ageRecords:\s*raw\.ageRecords/);
    assert.match(releaseIndex, /about:\s*\(raw\)\s*=>/);
});

function writeWowyRelease(dir, { corrupt = false, mutate = null, summaries = false, badSummary = null } = {}) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const files = {};
    const emit = (stem, value) => {
        const body = JSON.stringify(value);
        const file = `${stem}.${sha256(body).slice(0, 8)}.json`;
        files[file] = body;
        return file;
    };
    const h2544 = emit('wowy/h/2544', packRows([{
        nba_id: 2544, player_name: 'LeBron James', date: '2026-12-16', season: 2027,
        career_game_num: 1, age: 41.9, wowy_rapm: 3.1, wowy_orapm: 2.2, wowy_drapm: 0.9,
        league: 'NBA', cross_league_level_identified: true
    }]));
    const hNeg = emit('wowy/h/-77', packRows([{
        nba_id: -77, player_name: 'Old Timer', date: '1969-10-20', season: 1970,
        career_game_num: 1, age: 25.0, wowy_rapm: 1.5, wowy_orapm: 1.0, wowy_drapm: 0.5,
        league: 'ABA', cross_league_level_identified: false
    }]));
    const shared = {
        'search-index': emit('wowy/search-index', [
            { nba_id: -77, player_name: 'Old Timer' },
            { nba_id: 2544, player_name: 'LeBron James' }
        ])
    };
    if (summaries) {
        shared.publication = emit('wowy/publication', badSummary === 'publication'
            ? { publication: null, adjustedPublication: null, seasons: 'bad' }
            : {
                publication: { publication_id: 'rolling_20261217', data_through: '2026-12-16', season_from: 1957, season_through: 2027, season_adjusted_from: 1978 },
                adjustedPublication: { publication_id: 'adj_20261217', season_from: 1978, season_through: 2026, data_through: '2026-06-20' },
                seasons: [2027, 2026, 2025]
            });
        shared['latest-players'] = emit('wowy/latest-players', badSummary === 'latest-players'
            ? { keys: ['nba_id'], values: [] }
            : packRows([{ nba_id: 2544, player_name: 'LeBron James', date: '2026-12-16', career_game_num: 1, wowy_rapm: 3.1, wowy_orapm: 2.2, wowy_drapm: 0.9, exposure: 1000 }]));
        shared['player-dim'] = emit('wowy/player-dim', badSummary === 'player-dim'
            ? { keys: ['nba_id'], values: [[]] }
            : packRows([{ nba_id: 2544, player_name: 'LeBron James', current_team: 'Los Angeles Lakers', position: 'F', height: 81, rookie_season: 2004 }]));
        shared.leaderboard = emit('wowy/leaderboard', badSummary === 'leaderboard'
            ? { adjusted: packRows([]), heights: 'bad' }
            : {
                adjusted: packRows([{
                    leaderboard_rank: 1, season: 2026, nba_id: 2544, player_name: 'LeBron James',
                    team_code: 'LAL', team_name: 'Los Angeles Lakers', team_codes: ['LAL'], team_names: ['Los Angeles Lakers'],
                    filter_position: 'F', height_inches: 81, wowy_rapm: 4.5, wowy_orapm: 3.1, wowy_drapm: 1.4,
                    exposure: 4000, first_date: '2025-10-21', last_date: '2026-04-12', season_games: 70,
                    playoff_games: 5, playoff_possessions: 300, minutes: 2450, bpm: 6.2,
                    method_version: 'v1', application_model: 'm1'
                }]),
                heights: [75, 81]
            });
    }
    const manifest = {
        formatVersion: 1, releaseId: 'rolling_20261217-20261217T135800000000Z', cutoffGameDate: '2026-12-16',
        generation: '2026-12-17T13:58:00.000000+00:00',
        manifest: 'wowy/releases/rolling_20261217-20261217T135800000000Z/manifest.json',
        counts: { players: 2, rows: 2, bytes: 0 },
        shared,
        files: {}
    };
    for (const [file, body] of Object.entries(files)) {
        mkdirSync(join(dir, file, '..'), { recursive: true });
        writeFileSync(join(dir, file), corrupt && file === h2544 ? body + ' ' : body);
        manifest.files[file] = { sha256: sha256(body), bytes: Buffer.byteLength(body), rows: 1 };
    }
    mutate?.(manifest, { h2544, hNeg });
    const manifestBody = JSON.stringify(manifest);
    mkdirSync(join(dir, 'wowy'), { recursive: true });
    writeFileSync(join(dir, 'wowy/manifest.json'), manifestBody);
    writeFileSync(join(dir, 'wowy/latest.json'), JSON.stringify({
        formatVersion: 1, releaseId: manifest.releaseId, cutoffGameDate: manifest.cutoffGameDate,
        generation: manifest.generation, manifest: manifest.manifest,
        manifestSha256: sha256(manifestBody), ...(mutate?.pointer ?? {})
    }));
    return manifest;
}

const wowyDirReader = (dir) => ({
    read: async (key, { manifest = false, optional = false } = {}) => {
        const target = join(dir, manifest ? 'wowy/manifest.json' : key);
        try {
            return readFileSync(target);
        } catch (error) {
            if (optional && error?.code === 'ENOENT') return null;
            throw error;
        }
    }
});

test('the build verifies optional WOWY releases (both pre-#1177 and full #1177 summaries)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'darko-wowy-release-'));
    try {
        // Missing wowy/latest.json returns null when optional.
        assert.equal(await loadWowyRelease(wowyDirReader(dir), { optional: true }), null);

        // Pre-#1177 WOWY release (wowy/h + wowy/search-index only).
        writeWowyRelease(dir, { summaries: false });
        const minimal = await loadWowyRelease(wowyDirReader(dir), { optional: false });
        assert.equal(Object.keys(minimal.players).length, 2);
        assert.ok(minimal.players['-77'].startsWith('wowy/h/-77.'));

        // Full #1177 WOWY release with all four summary files.
        writeWowyRelease(dir, { summaries: true });
        const full = await loadWowyRelease(wowyDirReader(dir), { optional: false });
        assert.ok(full.manifest.shared.publication);
        assert.ok(full.manifest.shared['latest-players']);
        assert.ok(full.manifest.shared['player-dim']);
        assert.ok(full.manifest.shared.leaderboard);

        // Corrupt checksum fails build.
        writeWowyRelease(dir, { corrupt: true });
        await assert.rejects(loadWowyRelease(wowyDirReader(dir), { optional: false }), /failed its checksum: wowy\/h\/2544/);

        // Unsafe manifest key traversal fails build.
        const badPointer = () => {};
        badPointer.pointer = { manifest: 'wowy/releases/../secret/manifest.json' };
        writeWowyRelease(dir, { mutate: badPointer });
        await assert.rejects(loadWowyRelease(wowyDirReader(dir), { optional: false }), /Unsafe WOWY release manifest key/);

        // Malformed optional summaries fail at build time.
        for (const badSummary of ['publication', 'latest-players', 'player-dim', 'leaderboard']) {
            writeWowyRelease(dir, { summaries: true, badSummary });
            await assert.rejects(loadWowyRelease(wowyDirReader(dir), { optional: false }), /doesn't have the shape/, badSummary);
        }

        // wowyReleaseSource respects explicit dir vs optional inheritance.
        assert.equal(wowyReleaseSource({}, null), null);
        assert.deepEqual(wowyReleaseSource({ DARKO_STATIC_WOWY_RELEASE_DIR: '/tmp/w' }, null), { kind: 'dir', dir: '/tmp/w', optional: false });
        assert.deepEqual(wowyReleaseSource({}, { kind: 'dir', dir: '/tmp/d' }), { kind: 'dir', dir: '/tmp/d', optional: true });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('WOWY readers use the static WOWY release first (#1177)', () => {
    const supabase = read('src/lib/server/supabase.js');
    for (const fn of ['getActiveWowyPlayers', 'getWowyAllTimeFilterOptions', 'getWowyLeaderboardSeasons', 'getWowyAdjustedSeasonPlayers', 'getWowyPlayerHistory', 'getWowyPublication', 'getWowySeasonAdjustedPublication', 'getWowyPlayersIndex']) {
        assert.match(supabase, new RegExp(`export async function ${fn}\\([\\s\\S]*?const release = staticRelease\\(\\);`), fn);
    }
    assert.match(supabase, /async function fetchWowyAllTimePage\([\s\S]*?const release = staticRelease\(\);/);
    // Pre-#1177 history-only WOWY releases must preserve public.players bio metadata rather than
    // substituting active-season panel metadata.
    const wowyHistoryFn = supabase.slice(
        supabase.indexOf('export async function getWowyPlayerHistory'),
        supabase.indexOf('export async function getWowyPublication')
    );
    assert.doesNotMatch(wowyHistoryFn, /release\.panel\(/);
    assert.match(wowyHistoryFn, /getPlayersMapByIds\(\[numericId\]\)/);
    const releaseIndex = read('src/lib/server/release/index.js');
    assert.match(releaseIndex, /wowyHas\(/);
    assert.match(releaseIndex, /wowyShared\(/);
    assert.match(releaseIndex, /wowyHistory\(/);
});
