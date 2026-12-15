import test from 'node:test';
import assert from 'node:assert/strict';

import { buildComparePayload } from '../src/lib/server/comparePlayer.js';
import { compareFailureNotice, parseCompareIds } from '../src/lib/utils/comparePage.js';
import {
    COMPARE_CHART_COLUMNS,
    COMPARE_FORMAT_VERSION,
    MAX_COMPARE_PLAYERS,
    decodeComparePayload
} from '../src/lib/utils/compareTransport.js';
import { csvText } from '../src/lib/utils/csv.js';
import { compareCsvColumns } from '../src/lib/utils/csvPresets.js';

const read = (path) => import('node:fs').then((fs) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
// What /api/player/[id]/compare sends and Compare decodes, without the network.
const roundTrip = (input) => decodeComparePayload(JSON.parse(JSON.stringify(buildComparePayload(input))));

test('parseCompareIds dedupes, filters invalid ids, and caps at six players', () => {
    assert.equal(MAX_COMPARE_PLAYERS, 6);
    assert.deepEqual(parseCompareIds('7,3,7,foo,-1,9,11,13,15,17,19'), [7, 3, 9, 11, 13, 15]);
});

test('six players stay six everywhere Compare is linked from or hands off to', async () => {
    const [page, board, team, trajectories] = await Promise.all([
        read('src/routes/compare/+page.svelte'),
        read('src/routes/+page.svelte'),
        read('src/lib/components/TeamDetailView.svelte'),
        read('src/lib/utils/careerChartSpec.js')
    ]);
    assert.match(page, /if \(kept\.length >= MAX_COMPARE_PLAYERS\) return;/);
    assert.match(team, /Compare the top six<\/a>/);
    assert.doesNotMatch(page, /slice\(0, 4\)|>= 4\b|\/4 players|up to (4|four)/);
    assert.match(board, /const MAX_PICKS = MAX_COMPARE_PLAYERS;/);
    assert.match(team, /\.slice\(0, MAX_COMPARE_PLAYERS\)/);
    // Career Trajectories takes the same six (Open in Career Trajectories).
    assert.match(trajectories, /export const MAX_CHART_PLAYERS = 6;/);
});

test('a player is one compact payload: the latest row in full, the chart columns at four decimals', () => {
    const rows = [
        { nba_id: 7, player_name: 'Seven', date: '2025-01-01', dpm: 1.234567, o_dpm: 0.5, x_fg_pct: 0.4567891, team_name: 'Boston Celtics', tm_id: 2 },
        { nba_id: 7, player_name: 'Seven', date: '2025-07-01', dpm: 2.345678, o_dpm: 0.9, x_fg_pct: 0.5123456, team_name: null, tm_id: -999 }
    ];
    const payload = buildComparePayload({ nbaId: 7, rows, seasons: null });
    assert.equal(payload.formatVersion, COMPARE_FORMAT_VERSION);
    assert.deepEqual(payload.history.keys, [...COMPARE_CHART_COLUMNS]);
    assert.deepEqual(payload.history.values[1], [1.2346, 2.3457], 'chart values at four decimals');
    assert.equal(payload.player.dpm, 2.345678, 'the cards and CSV keep full precision');
    assert.equal(payload.player.x_fg_pct, 0.5123456);
    assert.equal(payload.player.team_name, 'Boston Celtics', 'an offseason row shows the last real team');
    assert.equal(payload.history.keys.includes('x_fg_pct'), false, 'no column the chart cannot draw');

    const player = roundTrip({ nbaId: 7, rows, seasons: null });
    assert.equal(player.rows.length, 2);
    assert.equal(player.rows[1].dpm, 2.3457);
    assert.throws(() => decodeComparePayload({ formatVersion: 99, player: {} }), /Unsupported/);
    assert.throws(() => decodeComparePayload(buildComparePayload({ nbaId: 8, rows: [] })), /No history/);
});

test('every stat a Compare card can chart is in the compact history', async () => {
    const chart = await read('src/lib/components/DpmChart.svelte');
    const stats = [...chart.match(/const stats = \[([\s\S]*?)\];/)[1].matchAll(/key: '([a-z_0-9]+)'/g)].map((match) => match[1]);
    assert.ok(stats.length >= 10);
    for (const key of stats) assert.ok(COMPARE_CHART_COLUMNS.includes(key), key);
});

test('compare counts games played from the season table, not model rows', () => {
    const kobe = roundTrip({
        nbaId: 977,
        rows: [{ nba_id: 977, player_name: 'Kobe', career_game_num: 1777, date: '2016-04-13' }],
        seasons: [
            { season: 2015, games: 35, playoff_games: 0 },
            { season: 2016, games: 66, playoff_games: 0 },
            { season: 2010, games: 73, playoff_games: 23 }
        ]
    });
    assert.deepEqual([kobe.games_regular, kobe.games_playoffs], [174, 23]);
    // Without the season table the games stay unknown rather than falling back to model rows.
    const lebron = roundTrip({ nbaId: 2544, rows: [{ nba_id: 2544, player_name: 'LeBron', career_game_num: 1777 }], seasons: null });
    assert.deepEqual([lebron.games_regular, lebron.games_playoffs], [null, null]);
});

test("Compare's CSV exports the games the page shows, with their coverage and the ratings' date", () => {
    const players = [
        roundTrip({
            nbaId: 977,
            rows: [{ nba_id: 977, player_name: 'Kobe Bryant', career_game_num: 1777, date: '2016-04-13' }],
            seasons: [
                { season: 2015, games: 35, playoff_games: 0 },
                { season: 2010, games: 73, playoff_games: 23 }
            ]
        }),
        roundTrip({
            nbaId: 2544,
            rows: [{ nba_id: 2544, player_name: 'LeBron James', career_game_num: 1777, date: '2026-07-26', dpm: 3.14159 }],
            seasons: null
        })
    ];
    // The real serializer and schema, as the Download CSV button runs them.
    const [header, ...lines] = csvText({ rows: players, columns: compareCsvColumns })
        .replace(/^﻿/, '')
        .split('\r\n')
        .map((line) => line.split(','));
    const column = (name) => lines.map((line) => line[header.indexOf(name)]);
    assert.deepEqual(column('Player'), ['Kobe Bryant', 'LeBron James']);
    assert.deepEqual(column('Regular-season games (since 1996-97)'), ['108', '—']);
    assert.deepEqual(column('Playoff games (since 1996-97)'), ['23', '—']);
    assert.deepEqual(column('Ratings as of'), ['2016-04-13', '2026-07-26']);
    assert.ok(!header.includes('Career Games'));
});

test('a failed player is named, and choosing him again retries instead of doing nothing', async () => {
    assert.equal(compareFailureNotice([]), null);
    assert.match(compareFailureNotice([3, 9]), /3, 9\. Choose one again to retry; adding or removing a player drops them\./);
    const page = await read('src/routes/compare/+page.svelte');
    // Re-selecting a requested player whose load failed clears the failure and loads him again.
    assert.match(page, /if \(requestedIds\.includes\(id\)\) \{[\s\S]*?if \(failed\[id\]\) \{\s*failed = without\(failed, id\);\s*retries \+= 1;/);
    // A dead id leaves the URL with the next add or remove, so it never holds one of the six places.
    assert.match(page, /const kept = shownIds;\s*if \(kept\.length >= MAX_COMPARE_PLAYERS\) return;\s*syncCompareUrl\(\[\.\.\.kept, id\]\);/);
    assert.match(page, /syncCompareUrl\(shownIds\.filter\(\(id\) => id !== nbaId\)\);/);
    // And he stays searchable while failed.
    assert.match(page, /const shownIds = \$derived\(requestedIds\.filter\(\(id\) => !failed\[id\]\)\);/);
    assert.match(page, /const excludeIds = \$derived\(shownIds\);/);
});
