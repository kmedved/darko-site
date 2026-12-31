import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    CAREER_ARCS_CSV_COLUMNS,
    careerArcsLongevityProfile,
    filterCareerArcsRows,
    formatArcPercent,
    formatArcSigned,
    parseCareerArcsPlayerKey,
    survivorSelectionNotice,
    unpackCareerArcsPlayer
} from '../src/lib/utils/careerArcs.js';
import { packRows } from '../src/lib/utils/columnar.js';
import {
    careerArcsReleaseSource,
    loadCareerArcsRelease,
    validateCareerArcsReferences,
    validateCareerArcsSchema
} from '../scripts/static-release/materialize.mjs';
import { setStaticRelease } from '../src/lib/server/release/source.js';
import { getCareerArcsDirectory, getCareerArcsPlayer } from '../src/lib/server/careerArcs.js';

const read = (file) => fs.readFile(path.resolve(process.cwd(), file), 'utf8');

test('parseCareerArcsPlayerKey accepts linked NBA IDs and negative draft keys, rejects zero or garbage', () => {
    assert.equal(parseCareerArcsPlayerKey('1641705'), '1641705');
    assert.equal(parseCareerArcsPlayerKey('-2026060'), '-2026060');
    assert.equal(parseCareerArcsPlayerKey(' 2544 '), '2544');
    assert.equal(parseCareerArcsPlayerKey('0'), null);
    assert.equal(parseCareerArcsPlayerKey('-0'), null);
    assert.equal(parseCareerArcsPlayerKey('../etc'), null);
    assert.equal(parseCareerArcsPlayerKey(''), null);
});

test('careerArcsLongevityProfile maps s1..s12 survival fractions to LongevityCareerLengthChart percentages', () => {
    const profile = careerArcsLongevityProfile(
        {
            player_key: '1641705',
            player_name: 'Victor Wembanyama',
            remaining_qual_seasons: 14.55,
            s1: 0.999,
            s2: 0.998,
            s5: 0.997,
            s12: 0.81
        },
        { modelVersion: 'v2.3', issueDate: '2026-12-29' }
    );
    assert.equal(profile.player_name, 'Victor Wembanyama');
    assert.equal(profile.model_version, 'v2.3');
    assert.equal(profile.p1, 99.9);
    assert.equal(profile.p5, 99.7);
    assert.equal(profile.p12, 81);
    assert.equal(profile.p3, null);
    assert.equal(careerArcsLongevityProfile(null), null);
});

test('survivorSelectionNotice flags age-42+ extrapolation and matched-career divergence', () => {
    const y1 = { h: 1, total: 0.62, o: 0.2, d: 0.42, p_play: 0.936, age_extrapolation: false, rated_draws: 1917 };
    const y5Alvarado = {
        h: 5, total: 0.62, o: 0.2, d: 0.42, same_careers_delta_total: -0.2,
        p_play: 0.408, age_extrapolation: false, rated_draws: 836
    };
    const surv = survivorSelectionNotice(y5Alvarado, y1, 'total');
    assert.equal(surv.kind, 'survivorship');
    assert.match(surv.title, /Survivor-selection effect/);
    assert.match(surv.body, /−0\.20/);

    const y5Curry = { ...y5Alvarado, age_extrapolation: true, p_play: 0.468 };
    const extrap = survivorSelectionNotice(y5Curry, y1, 'total');
    assert.equal(extrap.kind, 'extrapolation');
    assert.match(extrap.title, /Age 42\+/);
});

test('filterCareerArcsRows supports linked/unlinked scopes and searches draftees by name or key', () => {
    const rows = [
        { player_key: '1641705', nba_id: 1641705, player_name: 'Victor Wembanyama', draft_slot: 1 },
        { player_key: '-2026060', nba_id: null, player_name: 'Malique Lewis', draft_slot: 60 }
    ];
    assert.equal(filterCareerArcsRows(rows, '', 'linked').length, 1);
    assert.equal(filterCareerArcsRows(rows, '', 'unlinked').length, 1);
    assert.deepEqual(filterCareerArcsRows(rows, '-2026060', 'all').map((r) => r.player_name), ['Malique Lewis']);
    assert.deepEqual(filterCareerArcsRows(rows, 'malique', 'all').map((r) => r.player_key), ['-2026060']);
    assert.equal(formatArcSigned(5054.6, 0), '+5,055');
    assert.equal(formatArcPercent(0.014493, 1), '1.4%');
    assert.ok(CAREER_ARCS_CSV_COLUMNS.some((c) => c.accessor === 's15'));
});

test('loadCareerArcsRelease validates manifest, checksums, unlinked keys, and omits cleanly when absent', async () => {
    const missingReader = { read: async (_key, { optional } = {}) => (optional ? null : (() => { throw new Error('missing'); })()) };
    assert.equal(await loadCareerArcsRelease(missingReader, { optional: true }), null);
    assert.equal(careerArcsReleaseSource({}, null), null);
    assert.equal(careerArcsReleaseSource({ DARKO_STATIC_CAREER_ARCS_RELEASE_DIR: '/tmp/ca' }, null).optional, false);

    const crypto = await import('node:crypto');
    const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

    const dirPayload = {
        metadata: { modelVersion: 'v2.3', issueDate: '2026-12-29', firstSeason: 2028, draws: 2048, playerCount: 1 },
        players: packRows([{ player_key: '-2026060', nba_id: null, player_name: 'Malique Lewis', remaining_qual_seasons: 1.78, future_value: 4.3, s1: 0.5, s5: 0.14 }])
    };
    const dirBody = Buffer.from(JSON.stringify(dirPayload));
    const dirSha = sha(dirBody);
    const dirKey = `career-arcs/directory.${dirSha.slice(0, 8)}.json`;

    const pPayload = {
        meta: { player_key: '-2026060', nba_id: null, player_name: 'Malique Lewis' },
        years: packRows([{ h: 1, target_season: 2028, total_display: -0.78, o_display: -0.5, d_display: -0.28, p_play: 0.5, minutes: 350, expected_value: -3.2 }])
    };
    const pBody = Buffer.from(JSON.stringify(pPayload));
    const pSha = sha(pBody);
    const pKey = `career-arcs/h/-2026060.${pSha.slice(0, 8)}.json`;

    const manifest = {
        formatVersion: 1,
        releaseId: 'ca_v2_3_20261229',
        modelVersion: 'v2.3',
        issueDate: '2026-12-29',
        cutoffGameDate: '2026-12-29',
        generation: '2026-12-29/1',
        manifest: 'career-arcs/releases/ca_v2_3_20261229/manifest.json',
        counts: { players: 1, linkedPlayers: 0, unlinkedPlayers: 1, rows: 1, bytes: dirBody.length + pBody.length },
        shared: { directory: dirKey },
        files: {
            [dirKey]: { sha256: dirSha, bytes: dirBody.length, rows: 1 },
            [pKey]: { sha256: pSha, bytes: pBody.length, rows: 1 }
        }
    };
    const manifestBody = Buffer.from(JSON.stringify(manifest));
    const pointer = {
        formatVersion: 1,
        releaseId: manifest.releaseId,
        cutoffGameDate: manifest.cutoffGameDate,
        generation: manifest.generation,
        manifest: manifest.manifest,
        manifestSha256: sha(manifestBody)
    };
    const store = new Map([
        ['career-arcs/latest.json', Buffer.from(JSON.stringify(pointer))],
        [manifest.manifest, manifestBody],
        [dirKey, dirBody],
        [pKey, pBody]
    ]);
    const reader = { read: async (k) => store.get(k) ?? null };
    const loaded = await loadCareerArcsRelease(reader, { optional: false });
    assert.equal(loaded.manifest.modelVersion, 'v2.3');
    assert.deepEqual(loaded.players, { '-2026060': pKey });
    assert.deepEqual(validateCareerArcsReferences(loaded), { '-2026060': pKey });
    validateCareerArcsSchema(loaded);

    const unpacked = unpackCareerArcsPlayer(pPayload);
    assert.equal(unpacked.years[0].seasonLabel, '2027-28');
});

test('server careerArcs helper reads from staticRelease when present and degrades cleanly when absent', async () => {
    try {
        setStaticRelease(null);
        assert.equal(await getCareerArcsDirectory(), null);
        assert.equal(await getCareerArcsPlayer('1641705'), null);

        setStaticRelease({
            careerArcsHas: () => true,
            careerArcsDirectory: async () => ({
                metadata: { modelVersion: 'v2.3', issueDate: '2026-12-29' },
                players: [{ player_key: '1641705', nba_id: 1641705, player_name: 'Victor Wembanyama' }]
            }),
            careerArcsPlayer: async (key) => (key === '1641705' ? { meta: { player_key: '1641705' }, years: packRows([{ h: 1 }]) } : null)
        });
        const dir = await getCareerArcsDirectory();
        assert.equal(dir.byNbaId.get(1641705).player_name, 'Victor Wembanyama');
        assert.equal((await getCareerArcsPlayer('1641705')).meta.player_key, '1641705');
    } finally {
        setStaticRelease(null);
    }
});

test('Career Arcs replaces Longevity in navigation and redirects /longevity while keeping Comps & futures intact', async () => {
    const [layout, redirectRoute, playerPage] = await Promise.all([
        read('src/routes/+layout.svelte'),
        read('src/routes/longevity/+page.server.js'),
        read('src/routes/player/[nbaId]/+page.svelte')
    ]);
    assert.match(layout, /href: '\/career-arcs', label: 'Career Arcs'/);
    assert.doesNotMatch(layout, /href: '\/longevity'/);
    assert.match(redirectRoute, /redirect\(307,/);
    assert.match(playerPage, /careerArcsLongevityProfile\(data\.careerArc, data\.careerArcMeta\)/);
    assert.match(playerPage, /id="comps"/);
});
