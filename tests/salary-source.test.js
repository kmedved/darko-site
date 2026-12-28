import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMcpHandler } from '@modelcontextprotocol/server';

import {
    ESTIMATED_SALARY_SOURCES,
    isEstimatedSalary,
    salarySourceNote,
    withEstimatedTag
} from '../src/lib/utils/salarySource.js';
import { projectPlayers } from '../src/lib/server/playerViews.js';
import { contractTiles } from '../src/lib/utils/playerProfile.js';
import { csvText } from '../src/lib/utils/csv.js';
import {
    compareCsvColumns,
    leaderboardCsvColumns,
    teamPlayersCsvColumns
} from '../src/lib/utils/csvPresets.js';
import { activePlayerPool, interpretAsk } from '../src/lib/utils/askDarko.js';
import { createDarkoServer } from '../src/lib/server/mcp/server.js';
import { chartSpecSchema } from '../src/lib/server/charts/schema.js';

test('salarySource labels est_minimum and est_two_way as estimated and leaves reported, documented and absent plain', () => {
    assert.deepEqual([...ESTIMATED_SALARY_SOURCES].sort(), ['est_minimum', 'est_two_way']);

    for (const source of ['est_minimum', 'est_two_way']) {
        assert.equal(isEstimatedSalary(source), true);
        assert.equal(isEstimatedSalary({ salary_source: source }), true);
        assert.equal(withEstimatedTag('$2.3M', { salary_source: source }), '$2.3M est.');
        assert.equal(withEstimatedTag('+$1.1M', source), '+$1.1M est.');
        assert.equal(withEstimatedTag('—', source), '—');
        assert.equal(withEstimatedTag('', source), '');
    }
    assert.equal(salarySourceNote({ salary_source: 'est_minimum' }), 'Estimated (minimum)');
    assert.equal(salarySourceNote({ salary_source: 'est_two_way' }), 'Estimated (two-way)');

    for (const source of ['reported', 'documented', null, undefined, '']) {
        assert.equal(isEstimatedSalary(source), false);
        assert.equal(isEstimatedSalary({ salary_source: source }), false);
        assert.equal(salarySourceNote({ salary_source: source }), null);
        assert.equal(withEstimatedTag('$12.0M', { salary_source: source }), '$12.0M');
    }
    assert.equal(isEstimatedSalary(null), false);
    assert.equal(isEstimatedSalary(undefined), false);
});

test('player views carry salary_source on leaderboard, lab, ask and scatterplot and default to null when absent', () => {
    const withSource = { nba_id: 1, actual_salary: 2_300_000, surplus_value: 1_200_000, salary_source: 'est_minimum' };
    const prePublish = { nba_id: 2, actual_salary: 20_000_000, surplus_value: 5_000_000 };

    for (const view of ['leaderboard', 'lab', 'ask', 'scatterplot']) {
        const [a, b] = projectPlayers([withSource, prePublish], view);
        assert.equal(a.salary_source, 'est_minimum', `${view} passes salary_source through`);
        assert.equal(b.salary_source, null, `${view} yields null when salary_source is absent`);
    }
});

test('contractTiles marks est_minimum and est_two_way with est. and keeps reported, documented and pre-publish plain', () => {
    const base = { sal_market_fixed: 6_000_000, actual_salary: 2_300_000, surplus_value: 3_700_000 };

    const estMin = contractTiles({ ...base, salary_source: 'est_minimum' });
    assert.deepEqual(
        estMin.map((tile) => [tile.key, tile.value, tile.note]),
        [
            ['fair', '$6.0M', "DARKO's market estimate"],
            ['salary', '$2.3M est.', 'Estimated (minimum)'],
            ['surplus', '+$3.7M est.', 'Prorated value minus est. salary']
        ]
    );

    const estTwoWay = contractTiles({ ...base, actual_salary: 600_000, surplus_value: 900_000, salary_source: 'est_two_way' });
    assert.deepEqual(
        estTwoWay.map((tile) => [tile.key, tile.value, tile.note]),
        [
            ['fair', '$6.0M', "DARKO's market estimate"],
            ['salary', '$0.6M est.', 'Estimated (two-way)'],
            ['surplus', '+$0.9M est.', 'Prorated value minus est. salary']
        ]
    );

    for (const extra of [{ salary_source: 'reported' }, { salary_source: 'documented' }, { salary_source: null }, {}]) {
        const tiles = contractTiles({ ...base, ...extra });
        assert.deepEqual(
            tiles.map((tile) => [tile.key, tile.value, tile.note]),
            [
                ['fair', '$6.0M', "DARKO's market estimate"],
                ['salary', '$2.3M', 'Actual'],
                ['surplus', '+$3.7M', 'Value minus salary']
            ]
        );
    }
});

test('CSV exports append est. for estimated salaries and keep reported, documented and pre-publish rows plain', () => {
    const rows = [
        { player_name: 'Reported Player', actual_salary: 20_000_000, surplus_value: 5_000_000, salary_source: 'reported' },
        { player_name: 'Documented Player', actual_salary: 12_000_000, surplus_value: -2_000_000, salary_source: 'documented' },
        { player_name: 'Min Est Player', actual_salary: 2_300_000, surplus_value: 1_400_000, salary_source: 'est_minimum' },
        { player_name: 'Two Way Player', actual_salary: 600_000, surplus_value: -100_000, salary_source: 'est_two_way' },
        { player_name: 'Pre Publish Player', actual_salary: 15_000_000, surplus_value: 3_000_000 },
        { player_name: 'Blank Salary Player', actual_salary: null, surplus_value: null, salary_source: 'est_minimum' }
    ];

    const leaderboardCsv = csvText({ rows, columns: leaderboardCsvColumns }).replace(/^\uFEFF/, '').split('\r\n');
    const header = leaderboardCsv[0].split(',');
    const salaryIdx = header.indexOf('Salary');
    const surplusIdx = header.indexOf('Surplus Value');
    const readCols = (line) => line.split(',');

    assert.deepEqual([readCols(leaderboardCsv[1])[salaryIdx], readCols(leaderboardCsv[1])[surplusIdx]], ['$20.0M', '+$5.0M']);
    assert.deepEqual([readCols(leaderboardCsv[2])[salaryIdx], readCols(leaderboardCsv[2])[surplusIdx]], ['$12.0M', '-$2.0M']);
    assert.deepEqual([readCols(leaderboardCsv[3])[salaryIdx], readCols(leaderboardCsv[3])[surplusIdx]], ['$2.3M est.', '+$1.4M est.']);
    assert.deepEqual([readCols(leaderboardCsv[4])[salaryIdx], readCols(leaderboardCsv[4])[surplusIdx]], ['$0.6M est.', '-$0.1M est.']);
    assert.deepEqual([readCols(leaderboardCsv[5])[salaryIdx], readCols(leaderboardCsv[5])[surplusIdx]], ['$15.0M', '+$3.0M']);
    assert.deepEqual([readCols(leaderboardCsv[6])[salaryIdx], readCols(leaderboardCsv[6])[surplusIdx]], ['—', '—']);

    for (const columns of [compareCsvColumns, teamPlayersCsvColumns]) {
        const lines = csvText({ rows, columns }).replace(/^\uFEFF/, '').split('\r\n');
        const idx = lines[0].split(',').indexOf('Surplus Value');
        assert.equal(lines[1].split(',')[idx], '+$5.0M');
        assert.equal(lines[3].split(',')[idx], '+$1.4M est.');
        assert.equal(lines[4].split(',')[idx], '-$0.1M est.');
        assert.equal(lines[5].split(',')[idx], '+$3.0M');
        assert.equal(lines[6].split(',')[idx], '—');
    }
});

test('Ask DARKO labels estimated surplus on bargain/overpaid boards and player-vs-player comparisons', () => {
    const players = [
        { nba_id: 1, player_name: 'Alpha Star', team_name: 'Boston Celtics', position: 'G', age: 25, dpm: 4.5, o_dpm: 3.0, d_dpm: 1.5, x_minutes: 34, surplus_value: 25_000_000, salary_source: 'reported' },
        { nba_id: 2, player_name: 'Beta TwoWay', team_name: 'Boston Celtics', position: 'F', age: 22, dpm: 1.2, o_dpm: 0.7, d_dpm: 0.5, x_minutes: 20, surplus_value: 4_200_000, salary_source: 'est_two_way' },
        { nba_id: 3, player_name: 'Gamma Min', team_name: 'Boston Celtics', position: 'C', age: 29, dpm: -1.5, o_dpm: -1.0, d_dpm: -0.5, x_minutes: 18, surplus_value: -1_800_000, salary_source: 'est_minimum' },
        { nba_id: 4, player_name: 'Delta Legacy', team_name: 'Boston Celtics', position: 'G', age: 27, dpm: 0.5, o_dpm: 0.3, d_dpm: 0.2, x_minutes: 22, surplus_value: 2_000_000 }
    ];
    const pool = activePlayerPool(players);

    const bargains = interpretAsk('bargains', { players, pool }).answers.find((a) => a.kind === 'board');
    assert.deepEqual(
        bargains.rows.map((r) => [r.name, r.value]),
        [
            ['Alpha Star', '+$25.0M'],
            ['Beta TwoWay', '+$4.2M est.'],
            ['Delta Legacy', '+$2.0M'],
            ['Gamma Min', '-$1.8M est.']
        ]
    );

    const overpaid = interpretAsk('overpaid', { players, pool }).answers.find((a) => a.kind === 'board');
    assert.equal(overpaid.rows[0].name, 'Gamma Min');
    assert.equal(overpaid.rows[0].value, '-$1.8M est.');

    const vs = interpretAsk('Alpha Star vs Beta TwoWay', { players, pool }).answers.find((a) => a.kind === 'compare');
    const surplusRow = vs.stats.find((row) => row[0] === 'Surplus');
    assert.deepEqual(surplusRow, ['Surplus', '+$25.0M', '+$4.2M est.', 1]);
});

test('supabase reads select salary_source on RATING_COLUMNS and PLAYERS_AS_OF_COLUMNS and retry without salary_source before market columns', async () => {
    const source = await readFile('src/lib/server/supabase.js', 'utf8');
    const ratingColumns = source.match(/const RATING_COLUMNS = \[([\s\S]*?)\]\.join\(', '\);/)[1];
    const asOfColumns = source.match(/const PLAYERS_AS_OF_COLUMNS = \[([\s\S]*?)\]\.join\(', '\);/)[1];
    const trajectoryColumns = source.match(/const TRAJECTORY_RATING_COLUMNS = \[([\s\S]*?)\]\.join\(', '\);/)[1];
    const profileColumns = source.match(/const PLAYER_PROFILE_RATING_COLUMNS = \[([\s\S]*?)\]\.join\(', '\);/)[1];

    assert.match(ratingColumns, /'salary_source'/);
    assert.match(asOfColumns, /'salary_source'/);
    assert.doesNotMatch(trajectoryColumns, /'salary_source'/);
    assert.doesNotMatch(profileColumns, /'salary_source'/);

    const helperMatch = source.match(/const UNDEFINED_COLUMN = '42703';[\s\S]*?async function readMarketColumns\(read, columns\) \{[\s\S]*?\n\}/);
    assert.ok(helperMatch, 'readMarketColumns block should be present in supabase.js');
    const readMarketColumns = new Function(`${helperMatch[0]}\nreturn readMarketColumns;`)();

    const cols = 'nba_id, market_rating, market_playoff_rating, market_as_of, surplus_value, salary_source, actual_salary';

    // 1. Table has both salary_source and market_* columns: succeeds on first query.
    {
        const seen = [];
        const res = await readMarketColumns(async (selected) => {
            seen.push(selected);
            return { data: [{ nba_id: 1, salary_source: 'est_minimum', market_rating: 3.1 }], error: null };
        }, cols);
        assert.equal(res.error, null);
        assert.equal(seen.length, 1);
        assert.match(seen[0], /\bsalary_source\b/);
        assert.match(seen[0], /\bmarket_rating\b/);
    }

    // 2. Pre-#1528 live table (has market_*, lacks salary_source): drops salary_source only and preserves market_*.
    {
        const seen = [];
        const res = await readMarketColumns(async (selected) => {
            seen.push(selected);
            if (selected.includes('salary_source')) return { data: null, error: { code: '42703' } };
            return { data: [{ nba_id: 1, market_rating: 3.1 }], error: null };
        }, cols);
        assert.equal(res.error, null);
        assert.equal(seen.length, 2);
        assert.doesNotMatch(seen[1], /\bsalary_source\b/);
        assert.match(seen[1], /\bmarket_rating\b/);
        assert.match(seen[1], /\bmarket_playoff_rating\b/);
        assert.match(seen[1], /\bmarket_as_of\b/);
    }

    // 3. Older table lacking both salary_source and market_*: drops salary_source first, then market_*.
    {
        const seen = [];
        const res = await readMarketColumns(async (selected) => {
            seen.push(selected);
            if (selected.includes('salary_source') || selected.includes('market_rating')) {
                return { data: null, error: { code: '42703' } };
            }
            return { data: [{ nba_id: 1 }], error: null };
        }, cols);
        assert.equal(res.error, null);
        assert.equal(seen.length, 3);
        assert.doesNotMatch(seen[2], /\bsalary_source\b/);
        assert.doesNotMatch(seen[2], /\bmarket_rating\b/);
        assert.equal(seen[2], 'nba_id, surplus_value, actual_salary');
    }

    // 4. Trajectory query without salary_source skips straight to dropping market_*.
    {
        const seen = [];
        const trajCols = 'nba_id, market_rating, dpm';
        const res = await readMarketColumns(async (selected) => {
            seen.push(selected);
            if (selected.includes('market_rating')) return { data: null, error: { code: '42703' } };
            return { data: [{ nba_id: 1, dpm: 2.0 }], error: null };
        }, trajCols);
        assert.equal(res.error, null);
        assert.equal(seen.length, 2);
        assert.equal(seen[1], 'nba_id, dpm');
    }

    // 5. Non-42703 errors do not retry.
    {
        const seen = [];
        const res = await readMarketColumns(async (selected) => {
            seen.push(selected);
            return { data: null, error: { code: '57014', message: 'statement timeout' } };
        }, cols);
        assert.equal(seen.length, 1);
        assert.equal(res.error.code, '57014');
    }
});

test('MCP get_players surfaces salary_source in the value group when present and omits it when absent', async () => {
    const activeRows = [
        { nba_id: 1, player_name: 'Est Guard', date: '2026-12-27', season: 2027, dpm: 1.0, x_minutes: 20, actual_salary: 2_300_000, surplus_value: 1_500_000, salary_source: 'est_minimum' },
        { nba_id: 2, player_name: 'Pre Publish Guard', date: '2026-12-27', season: 2027, dpm: 2.0, x_minutes: 30, actual_salary: 18_000_000, surplus_value: 4_000_000 }
    ];
    const handler = createMcpHandler(() => createDarkoServer({
        sources: {
            searchAllPlayers: async () => activeRows,
            getLatestGameDate: async () => '2026-12-27',
            getActivePlayers: async () => activeRows,
            getPlayerComps: async () => [],
            getFullPlayerTrajectoryHistory: async () => ({ rows: [], truncated: false }),
            getFullPlayerHistory: async () => ({ rows: [] }),
            getSeasonStartPlayers: async () => activeRows,
            getPlayersAsOf: async () => ({ rows: activeRows, season: 2027 }),
            getRookieStarts: async () => [],
            getRookieDebuts: async () => [],
            getRatingMoves: async () => []
        },
        chartSpecSchema,
        charts: {}
    }));
    const response = await handler.fetch(new Request('https://darko.app/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'get_players', arguments: { ids: [1, 2], groups: ['value'] } }
        })
    }));
    const text = await response.text();
    const data = text.startsWith('{') ? JSON.parse(text) : JSON.parse(text.split('\n').find((line) => line.startsWith('data: ')).slice(6));
    const [estPlayer, legacyPlayer] = data.result.structuredContent.players;
    assert.equal(estPlayer.values.value.salary_source, 'est_minimum');
    assert.equal(Object.hasOwn(legacyPlayer.values.value, 'salary_source'), false);
});

test('schema doc, API docs, and leaderboard/team/lab templates wire salary_source cleanly', async () => {
    const [schemaDoc, apiDocs, leaderboardPage, teamDetail, labPage] = await Promise.all([
        readFile('SUPABASE_SCHEMA.md', 'utf8'),
        readFile('src/routes/api/docs/+server.js', 'utf8'),
        readFile('src/routes/+page.svelte', 'utf8'),
        readFile('src/lib/components/TeamDetailView.svelte', 'utf8'),
        readFile('src/routes/lab/+page.svelte', 'utf8')
    ]);
    assert.match(schemaDoc, /\*\*All 79 columns, in published order\.\*\*/);
    assert.match(schemaDoc, /\|\s*79\s*\|\s*salary_source\s*\|\s*text\s*\|\s*salary\s*\|/);
    assert.match(apiDocs, /salary_source/);
    assert.match(leaderboardPage, /isEstimatedSalary\(player\)/);
    assert.match(teamDetail, /pay-est/);
    assert.match(labPage, /state\.salary\.estimated/);
});
