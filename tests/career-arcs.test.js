import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    arcHeadline,
    bestAheadAge,
    bestSoFar,
    becomes,
    bestTierOdds,
    biggestCareers,
    buildCareerArcsLeague,
    CAREER_ARCS_CSV_COLUMNS,
    careerArcsLongevityProfile,
    careerFlow,
    careerMatchups,
    careerPaths,
    careerPoints,
    careerShareBehind,
    evenOddsPoint,
    extremePaths,
    filterCareerArcsRows,
    filterProjectionTable,
    flowStops,
    formatArcOdds,
    formatArcSigned,
    lastSeasonOdds,
    leagueCareer,
    leagueFrame,
    likelyEnding,
    likelyTier,
    OUT_TIER,
    outcomeDetail,
    outcomeSeasons,
    parseCareerArcsPlayerKey,
    ratherHave,
    replayStandings,
    similarArcs,
    tierOdds,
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
import { SAFE_RELEASE_FILE, readReleaseJson } from '../src/lib/server/release/fetchFile.js';
import { contractTiles } from '../src/lib/utils/playerProfile.js';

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

// Two forecast seasons, two past ones with a season missed between, and three simulated careers.
const flagg = {
    meta: {
        player_key: '7', player_name: 'Cooper Flagg', age_at_first_season: 21.2, o_now: 2, d_now: 0.5, prev_min: 1000,
        future_minutes: 7000, remaining_qual_seasons: 15.4, peak_h: 6, p_best_ahead: 0.96
    },
    years: packRows([
        { h: 1, target_season: 2028, total_display: 3, o_display: 2, d_display: 1, total_p10: 1, total_p25: 2, total_p75: 4, total_p90: 5, p_play: 0.8, minutes: 1600, expected_value: 100, career_ge_h: 0.9, age_extrapolation: false },
        { h: 2, target_season: 2029, total_display: 4, o_display: 2.5, d_display: 1.5, total_p10: 1, total_p25: 2, total_p75: 5, total_p90: 6, p_play: 0.4, minutes: 800, expected_value: 90, career_ge_h: 0.4, age_extrapolation: false }
    ]),
    history: packRows([
        { season: 2024, games: 70, minutes: 1500, o: -1, d: 0 },
        { season: 2026, games: 60, minutes: 500, o: 1, d: 0.5 }
    ]),
    careers: { o: [[1, null, 3], [0.5], []], d: [[1, null, 2], [0], []] }
};

test('a career reads as one line: past seasons, the rating now, then a forecast that carries its odds', () => {
    const player = unpackCareerArcsPlayer(flagg);
    const points = careerPoints(player);
    assert.deepEqual(points.map((point) => [point.kind, point.seasonLabel, Number(point.age.toFixed(1)), point.value, point.play]), [
        ['past', '2023-24', 17.2, -1, 1],
        ['past', '2025-26', 19.2, 1.5, 1],
        ['now', '2026-27', 20.2, 2.5, 1],
        ['future', '2027-28', 21.2, 3, 0.8],
        ['future', '2028-29', 22.2, 4, 0.4]
    ]);
    // Published minutes already count the chance he's gone; the page shows them given that he plays.
    assert.equal(points[3].minutes, 2000);
    assert.equal(evenOddsPoint(points).seasonLabel, '2028-29');
    assert.deepEqual(careerPoints(player, 'd').map((point) => point.value), [0, 0.5, 0.5, 1, 1.5]);

    const paths = careerPaths(player);
    assert.deepEqual(paths.map((path) => path.map((point) => point.value)), [[2, null, 5], [0.5], []]);
    // A newer release also carries the total rounded only after both sides are added.
    const published = { ...player, careers: { ...player.careers, total: [[2.1, null, 5], [0.5], []] } };
    assert.equal(careerPaths(published)[0][0].value, 2.1);
    assert.equal(careerPaths(published, 'o')[0][0].value, 1);
    assert.deepEqual(extremePaths(paths), { best: 0, worst: 2 });
    assert.equal(careerShareBehind(player), 0.3);
});

test('a release without past seasons or simulated careers still draws the forecast alone', () => {
    const { history, careers, ...old } = flagg;
    const { peak_h, p_best_ahead, ...meta } = old.meta;
    const player = unpackCareerArcsPlayer({ ...old, meta });
    assert.deepEqual(careerPoints(player).map((point) => point.kind), ['now', 'future', 'future']);
    assert.deepEqual(careerPaths(player), []);
    assert.equal(careerShareBehind(player), null);
    assert.equal(arcHeadline(player), 'Projected at +3.0 next season, with about 15 more seasons after this one.');
});

test('the headline gives the chance of a new best, never a verdict, and his best season ahead has an age either way', () => {
    const player = unpackCareerArcsPlayer(flagg);
    assert.equal(Math.floor(bestAheadAge(player.meta)), 26);
    assert.equal(arcHeadline(player), '96% chance of a season rated above today’s +2.5. About 15 more seasons after this one.');
    // His best season to come is his second, but he has already had a better one.
    // A past season above today's rating is the one to beat, and next season can be the best he has left.
    const veteran = {
        ...player,
        meta: { ...player.meta, peak_h: 1, p_best_ahead: 0.1, remaining_qual_seasons: 0.6 },
        history: [...player.history, { season: 2025, games: 70, minutes: 2500, o: 4, d: 0.8 }]
    };
    assert.equal(Math.floor(bestAheadAge(veteran.meta)), 21);
    assert.equal(bestSoFar(veteran), 'his best so far, +4.8 in 2024-25');
    assert.equal(arcHeadline(veteran), '10% chance of a season rated above his best so far, +4.8 in 2024-25. About 1 more season after this one.');
    // Nobody has rated him yet, so there's no best to beat, but one of his seasons will still be his best.
    const { p_best_ahead, ...unrated } = player.meta;
    assert.equal(arcHeadline({ ...player, meta: unrated }), 'Projected at +3.0 next season, with about 15 more seasons after this one.');
    assert.equal(Math.floor(bestAheadAge(unrated)), 26);
});

test('simulated odds never read as certain', () => {
    assert.deepEqual([0, 0.004, 0.5, 0.996, 1, null].map(formatArcOdds), ['<1%', '<1%', '50%', '>99%', '>99%', '—']);
});

test('simulated careers sort into levels by season', () => {
    // An MVP candidate who misses a season, a starter who fades, one more season, and none.
    const careers = '0-01 345 3 '.split(' ');
    assert.deepEqual(unpackCareerArcsPlayer({ ...flagg, career_tiers: '0-01 345 3 ' }).careerTiers, careers);
    assert.deepEqual(tierOdds(careers, 1), [0.25, 0, 0, 0.5, 0, 0, 0.25]);
    assert.deepEqual(tierOdds(careers, 2), [0, 0, 0, 0, 0.25, 0, 0.75]);
    // The best of each: MVP candidate, starter, starter, and never plays again.
    assert.deepEqual(bestTierOdds(careers), [0.25, 0, 0, 0.5, 0, 0, 0.25]);
});

test('what he could become reads as the outcome he is likelier than not to reach', () => {
    const rising = [0.61, 0.27, 0.06, 0.06, 0, 0, 0];
    assert.equal(becomes(rising, 3), '61% chance he becomes an MVP candidate.');
    assert.equal(becomes(rising, 0), '61% chance he has another season as an MVP candidate.');
    assert.equal(becomes([0, 0, 0.1, 0.6, 0.2, 0, 0.1], 3), '70% chance he has another season as a starter or better.');
    assert.equal(becomes([0, 0, 0.1, 0.6, 0.2, 0, 0.1], 3, '2031-32'), '70% chance he’s a starter or better in 2031-32.');
    assert.equal(becomes([0, 0, 0, 0, 0.2, 0.4, 0.4], 4, '2031-32'), '60% chance he’s in the league in 2031-32.');
    assert.equal(becomes([0, 0, 0, 0, 0.1, 0.1, 0.8], 5, '2031-32'), '80% chance he’s out of the league in 2031-32.');
    assert.equal(becomes([0, 0, 0, 0, 0.1, 0.1, 0.8], 5), '80% chance this is his last season.');
    // A rookie yet to play has no season to have another of.
    assert.equal(becomes([0, 0, 0, 0.1, 0.2, 0.3, 0.4], null), '60% chance he plays in the NBA.');
    assert.equal(becomes([0, 0, 0, 0.1, 0.1, 0.1, 0.7], null), '70% chance he doesn’t play in the NBA.');
    assert.equal(likelyTier([0, 0, 0.1, 0.6, 0.2, 0, 0.1]), 3);
    // A picked level counts every better one, and explains its own share.
    assert.equal(becomes(rising, 3, null, 2), '94% chance he becomes an All-Star or better.');
    assert.equal(outcomeDetail(rising, 2), '6% chance that’s as good as he gets.');
    assert.equal(outcomeDetail(rising, 0, null, [5, 15, 30]), 'As valuable per game as today’s top 5.');
    const later = [0.1, 0, 0, 0.3, 0.2, 0.1, 0.3];
    assert.equal(becomes(later, 3, '2031-32', 6), '30% chance he’s out of the league in 2031-32.');
    assert.equal(outcomeDetail(later, 6, '2031-32'), '70% chance he’s still playing.');
    assert.equal(outcomeDetail(later, 5, '2031-32'), '10% chance he’s on the bench.');
    assert.equal(outcomeDetail(later, 3, '2031-32'), '30% chance he’s exactly that, and no better.');
    assert.deepEqual(outcomeSeasons(['3'.repeat(12)]), [3, 5, 10]);
    assert.deepEqual(outcomeSeasons(['33']), [1, 3, 5]);
});

test('every simulated career is counted once at each season drawn', () => {
    const careers = ['33', '3', '0005', ''];
    const stops = [0, 1, 4];
    const all = careerFlow(careers, stops, 2);
    assert.deepEqual(all.nodes, [[0, 0, 4, 0, 0, 0, 0], [1, 0, 0, 2, 0, 0, 1], [0, 0, 0, 0, 0, 1, 3]]);
    assert.equal(all.links[1][3][OUT_TIER], 2);
    const starters = careerFlow(careers, stops, 2, { stop: 1, tier: 3 });
    assert.equal(starters.total, 2);
    assert.deepEqual(starters.nodes[2], [0, 0, 0, 0, 0, 0, 2]);

    const long = Array.from({ length: 10 }, (_, index) => '3'.repeat(index + 8));
    assert.deepEqual(flowStops(long, 3, 5), [0, 4, 8, 12, 16]);
    assert.deepEqual(flowStops(long, null, 9), [1, 3, 5, 7, 9, 11, 13, 15, 17]);
});

test('the likely ending is the shortest run of seasons with half the careers', () => {
    const bars = (...odds) => odds.map((share, index) => ({ season: 2027 + index, orLater: false, odds: share }));
    // The dip in the middle doesn't split it, and of two runs as short the likelier one wins.
    assert.deepEqual(likelyEnding(bars(0.1, 0.2, 0.15, 0.2, 0.25, 0.1)), { from: 2, to: 4, odds: 0.15 + 0.2 + 0.25 });
    assert.deepEqual(likelyEnding(bars(0.7, 0.2, 0.1)), { from: 0, to: 0, odds: 0.7 });
    assert.equal(likelyEnding([]), null);
});

test('the chance each season is his last adds up to one', () => {
    const careers = Array.from({ length: 100 }, (_, index) => '3'.repeat(index < 98 ? index % 8 : 20));
    const bars = lastSeasonOdds(careers, 2028);
    assert.equal(bars[0].season, 2027);
    assert.deepEqual([bars.at(-1).season, bars.at(-1).orLater], [2034, true]);
    assert.ok(Math.abs(bars.reduce((sum, bar) => sum + bar.odds, 0) - 1) < 1e-9);
});

test('replay follows the highest ratings and keeps a missed season blank when a leader returns', () => {
    // The players in the 2028-29 through 2030-31 top tens in v2.5 draw 745.
    const draw = {
        1641705: [[8.7, 199.5, 0, 38727325], [10.2, 262.2, 0, 50921767], null, [9.7, 165.3, 1, 33965104]],
        203999: [[7.9, 363.8, 0, 79264268], [6.7, 305.4, 0, 63219825], [6.4, 104.3, 1, 22910366], [5, 33.7, 4, 7799428]],
        1628369: [[5, 301.1, 1, 65872597], [6, 419.8, 0, 87230448], [7, 277.1, 0, 60414642], [6.4, 157.5, 0, 34050513]],
        1628401: [[5.1, 239.8, 1, 51591285], [6, 250.7, 1, 56170154], [6.1, 254.3, 1, 56727542], [5, 234.6, 1, 54788978]],
        1627936: [[5.8, 109.7, 3, 24856071], [5.7, 132.8, 2, 30080708], [4.9, 95.6, 3, 21488505], [3.3, 81.1, 3, 21813322]],
        1631096: [[5.7, 161.4, 1, 35369467], [5.6, 330.4, 0, 73693879], [6.3, 339.3, 0, 75239686], [6.9, 318.2, 0, 69539872]],
        1642270: [[4.7, 78.9, 3, 18207913], [5.4, 152.7, 2, 33317753], [6.2, 107.1, 0, 23804150], [5, 87.7, 2, 20630041]],
        1641744: [[3.9, 28.8, 3, 7678875], [5, 135.6, 2, 34264350], [5.4, 192.7, 1, 43646429], [4.4, 190.9, 2, 44992749]],
        1630578: [[3.6, 159.4, 2, 41226253], [4.8, 289.4, 1, 65967252], [5.8, 265.3, 0, 57775045], [5.1, 237, 1, 56141996]],
        1630549: [[3.6, 81.6, 3, 21380003], [4.9, 107.1, 3, 25238381], [5.1, 208.3, 1, 46147279], [4.4, 122.6, 1, 29998702]],
        1630163: [[4.5, 247.4, 1, 60074002], [4.8, 192, 1, 43116065], [5.4, 275.1, 0, 60905125], [3.9, 102.9, 1, 25807624]],
        1627750: [[1.3, 69, 3, 28989770], [3.4, 141.2, 3, 38236977], [5.1, 215.6, 0, 46181242], [4.3, 214.8, 1, 51820307]],
        1642843: [[4, 207.1, 1, 49254057], [4.2, 168.9, 1, 43018390], [4.2, 109.9, 1, 25694907], [4.3, 264.5, 1, 61399675]]
    };
    const rows = Object.keys(draw).map((player_key) => ({ player_key }));
    const players = Object.fromEntries(Object.keys(draw).map((key) => [key, { past: [], now: null }]));
    const { rating, salary: priced } = replayStandings({ players, fairSalary: true }, rows, draw);
    const [, before, missed, back] = rating;
    assert.equal(before.board[0].score, 10.2);
    assert.equal(missed.playing, 12);
    assert.deepEqual(missed.board.slice(0, 3).map((entry) => entry.player.key), ['1628369', '203999', '1631096']);
    assert.equal(missed.board[8].player.key, '1627750');
    assert.equal(missed.board[8].change, 'New');
    assert.equal(new Set(missed.board.map(({ player }) => player.slot)).size, 10);
    assert.equal(back.board[0].player.key, '1641705');
    assert.equal(back.board[0].player.slot, before.board[0].player.slot);
    assert.equal(back.board[0].change, 'Back');
    assert.deepEqual(back.board[0].player.series.slice(-4), [8.7, 10.2, null, 9.7]);
    assert.equal(back.board.at(-1).player.key, '1642843');

    assert.deepEqual(priced[0].board.slice(0, 2).map(({ player, score }) => [player.key, score]), [['203999', 79264268], ['1628369', 65872597]]);
    assert.equal(priced[0].board[0].player.slot, rating[0].board[1].player.slot);
    const returned = priced[3].board.find(({ player }) => player.key === '1641705');
    assert.deepEqual(returned.player.series.slice(-4), [38727325, 50921767, null, 33965104]);
    assert.equal(returned.change, 'Back');
    assert.equal(priced[2].playing, missed.playing);

    const linked = replayStandings({ players }, rows, draw, '1627750').rating[0].board;
    assert.deepEqual(linked.slice(0, 10).map((r) => r.player.key), rating[0].board.map((r) => r.player.key));
    assert.deepEqual([linked.at(-1).player.key, linked.at(-1).rank], ['1627750', 13]);
});

test('the league file carries each career and blends between seasons', () => {
    const star = { ...flagg, meta: { ...flagg.meta, player_key: '8', age_at_first_season: 33 }, history: packRows([{ season: 2025, games: 80, minutes: 3000, o: 6, d: 3 }]) };
    const league = buildCareerArcsLeague([flagg, star]);
    assert.equal(league.firstSeason, 2028);
    assert.deepEqual(league.players['7'].past, [-1, null, 1.5]);
    assert.deepEqual(leagueCareer(league, '7').map((point) => [point.season, point.rating]), [[2024, -1], [2026, 1.5], [2027, 2.5], [2028, 3], [2029, 4]]);

    const rows = [flagg, star].map(({ meta }) => ({ player_key: meta.player_key, player_name: meta.player_name, age_at_first_season: meta.age_at_first_season }));
    const half = leagueFrame(league, rows, 0.5).find((player) => player.key === '7');
    assert.deepEqual([half.rating, half.value, Number(half.play.toFixed(2)), half.age], [3.5, 95, 0.6, 21.7]);
    // The veteran's career is centred earlier, so his ridge comes first.
    assert.deepEqual(biggestCareers(league, rows, 2).map((career) => career.key), ['8', '7']);
    assert.deepEqual(biggestCareers(league, rows, 1, '7').map((career) => career.key), ['8', '7']);
    assert.deepEqual(similarArcs(league, rows, '7').map((row) => row.player_key), ['8']);
});

test('who you would rather have can depend on for how long', () => {
    assert.equal(ratherHave(['Jokic', 'Flagg'], [[10, 18, 20], [5, 12, 25]], 2028), 'Jokic if you keep him through 2028-29. Flagg if it’s any longer.');
    assert.equal(ratherHave(['A', 'B', 'C'], [[9, 10, 11, 12], [5, 12, 13, 13], [1, 2, 9, 20]], 2028), 'A if you keep him through 2027-28. B through 2029-30. C if it’s any longer.');
    assert.equal(ratherHave(['Wembanyama', 'Flagg'], [[9, 18], [3, 6]], 2028), 'Wembanyama, however long you keep him.');
    // Totals that print the same have no leader, however the decimals fall.
    assert.equal(ratherHave(['Harper', 'Doncic'], [[882.1, 938.83, 984], [907, 938.66, 951]], 2028), 'Doncic if you keep him through 2027-28. About even through 2028-29. Harper if it’s any longer.');
    assert.equal(ratherHave(['A', 'B'], [[3.4, 9], [2.6, 5]], 2028), 'About even through 2027-28. A if it’s any longer.');
    assert.equal(ratherHave(['A', 'B'], [[3.4], [2.6]], 2028), 'About even, however long you keep them.');
});

test('featured matchups pair players whose lead changes hands, each in one pair at most', () => {
    const payload = (key, age, values) => ({
        meta: { player_key: key, age_at_first_season: age, o_now: 2, d_now: 1 },
        years: packRows(values.map((expected_value, index) => ({ h: index + 1, target_season: 2028 + index, total_display: 3, p_play: 0.9, expected_value })))
    });
    const matchups = careerMatchups([
        payload('1', 33, [50, 30, 10, 0]),
        payload('2', 21, [20, 30, 40, 50]),
        payload('3', 25, [30, 35, 30, 30]),
        // Ahead of everyone from the start, so there's nothing to argue about.
        payload('4', 24, [90, 90, 90, 90])
    ]);
    assert.deepEqual(matchups.map(({ keys }) => keys), [['2', '1']]);
    assert.deepEqual(matchups[0].values, [[20, 50, 90, 140], [50, 80, 90, 90]]);
    assert.deepEqual(matchups[0].careers[0].slice(0, 2), [[2027, 3], [2028, 2.7]]);
});

test('filterCareerArcsRows searches draftees by name or key', () => {
    const rows = [
        { player_key: '1641705', nba_id: 1641705, player_name: 'Victor Wembanyama', team_abbr: 'SAS', draft_year: 2023, draft_slot: 1, future_fair_salary: 522956654, peak_rating: 11.3241 },
        { player_key: '-2026060', nba_id: null, player_name: 'Malique Lewis', draft_slot: 60 }
    ];
    assert.equal(filterCareerArcsRows(rows, '').length, 2);
    assert.deepEqual(filterCareerArcsRows(rows, '-2026060').map((r) => r.player_name), ['Malique Lewis']);
    assert.deepEqual(filterCareerArcsRows(rows, 'malique').map((r) => r.player_key), ['-2026060']);
    const filters = { team: 'SAS', draft: '2023', pick: '1-5', ranges: { future_fair_salary: { min: 523 }, peak_rating: { max: 11.3 } } };
    assert.deepEqual(filterProjectionTable(rows, filters), [rows[0]]);
    assert.deepEqual(filterProjectionTable(rows, { ...filters, pick: '2' }), []);
    assert.deepEqual(filterProjectionTable(rows, { team: 'none', draft: '', pick: '60', ranges: {} }), [rows[1]]);
    assert.equal(formatArcSigned(5054.6, 0), '+5,055');
    assert.ok(CAREER_ARCS_CSV_COLUMNS.some((c) => c.accessor === 's15'));
    assert.ok(!CAREER_ARCS_CSV_COLUMNS.some((c) => ['best_rating', 'best_draw', 'best_season'].includes(c.accessor)));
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

test('Career Projections is in the navigation, and /longevity and /career-arcs redirect to it, while keeping Comps & futures intact', async () => {
    const [layout, redirectRoute, playerPage, clientJs] = await Promise.all([
        read('src/routes/+layout.svelte'),
        read('src/routes/longevity/+page.server.js'),
        read('src/routes/player/[nbaId]/+page.svelte'),
        read('src/lib/release/client.js')
    ]);
    assert.match(layout, /href: '\/career-projections', label: 'Career Projections'/);
    assert.doesNotMatch(layout, /href: '\/longevity'/);
    assert.match(redirectRoute, /redirect\(307,/);
    const { load } = await import('../src/routes/career-arcs/+page.server.js');
    assert.throws(() => load({ url: new URL('https://www.darko.app/career-arcs?player=1642843&vs=203999') }), { status: 307, location: '/career-projections?player=1642843&vs=203999' });
    assert.match(playerPage, /careerArcsLongevityProfile\(data\.careerArc, data\.careerArcMeta\)/);
    assert.match(playerPage, /id="comps"/);
    // Independent Career Arcs hot-swap changes client manifest even with the same daily releaseId.
    assert.match(clientJs, /current\?\.client && current\.client !== active\?\.client/);
});

test('fetchFile SAFE_RELEASE_FILE accepts Career Arcs directory and linked/unlinked player paths', async () => {
    const valid = [
        'career-arcs/directory.fddfd97d.json',
        'career-arcs/h/1641705.a1b2c3d4.json',
        'career-arcs/h/-2026060.deadbeef.json'
    ];
    for (const file of valid) {
        assert.ok(SAFE_RELEASE_FILE.test(file), `expected valid release file: ${file}`);
        const data = await readReleaseJson(
            async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }),
            file
        );
        assert.deepEqual(data, { ok: true });
    }
    assert.equal(SAFE_RELEASE_FILE.test('career-arcs/h/../secret.deadbeef.json'), false);
    assert.equal(SAFE_RELEASE_FILE.test('career-arcs/h/abc.deadbeef.json'), false);
});

test('contractTiles uses Career Arcs remaining seasons when available instead of mixing legacy longevity', () => {
    const info = {
        age: 22.8,
        sal_market_fixed: 45_000_000,
        actual_salary: 12_000_000,
        surplus_value: 33_000_000,
        warp: 11.2,
        projected_years_remaining: 11.1,
        x_retirement_age: 33.9
    };
    const withArc = contractTiles(info, {
        inSeason: true,
        careerArc: { remaining_qual_seasons: 14.55, age_at_first_season: 24.1 }
    });
    assert.equal(withArc.find((t) => t.key === 'seasons').value, '14.6');
    assert.equal(withArc.find((t) => t.key === 'seasons').note, 'Career Projections (30-yr sim)');
    assert.equal(withArc.find((t) => t.key === 'retires').value, '37.4');
    assert.equal(withArc.find((t) => t.key === 'retires').note, 'From Career Projections');

    const fallback = contractTiles(info, { inSeason: true, careerArc: null });
    assert.equal(fallback.find((t) => t.key === 'seasons').value, '11.1');
    assert.equal(fallback.find((t) => t.key === 'seasons').note, 'Projected, within 15');
});
