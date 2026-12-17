import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildStaticActiveWowyRows,
    filterStaticWowyAdjustedSeasonPlayers,
    prepareStaticWowyAdjustedLeaderboard,
    queryStaticWowyAdjustedAllTimePage
} from '../src/lib/server/wowyStatic.js';

const SAMPLE_ROWS = [
    {
        leaderboard_rank: 1, season: 1991, nba_id: 893, player_name: 'Michael Jordan',
        team_code: 'CHI', team_name: 'Chicago Bulls', team_codes: ['CHI'], team_names: ['Chicago Bulls'],
        filter_position: 'G', height_inches: 78,
        wowy_rapm: 8.5, wowy_orapm: 6.1, wowy_drapm: 2.4, exposure: 6500,
        first_date: '1990-11-02', last_date: '1991-06-12', season_games: 99,
        playoff_games: 17, playoff_possessions: 1300, minutes: 3700, bpm: 10.8,
        method_version: 'v1', application_model: 'm1'
    },
    {
        leaderboard_rank: 2, season: 2024, nba_id: 203999, player_name: 'Nikola Jokic',
        team_code: 'DEN', team_name: 'Denver Nuggets', team_codes: ['DEN'], team_names: ['Denver Nuggets'],
        filter_position: 'C', height_inches: 83,
        wowy_rapm: 7.2, wowy_orapm: 5.5, wowy_drapm: 1.7, exposure: 5900,
        first_date: '2023-10-24', last_date: '2024-05-19', season_games: 91,
        playoff_games: 12, playoff_possessions: 900, minutes: 3200, bpm: 13.2,
        method_version: 'v1', application_model: 'm1'
    },
    {
        leaderboard_rank: 3, season: 2024, nba_id: 2544, player_name: 'LeBron James',
        team_code: 'LAL/CLE', team_name: 'Los Angeles Lakers / Cleveland Cavaliers',
        team_codes: ['LAL', 'CLE'], team_names: ['Los Angeles Lakers', 'Cleveland Cavaliers'],
        filter_position: 'G-F', height_inches: 81,
        wowy_rapm: 4.1, wowy_orapm: 3.3, wowy_drapm: 0.8, exposure: 4800,
        first_date: '2023-10-24', last_date: '2024-04-29', season_games: 76,
        playoff_games: 5, playoff_possessions: 380, minutes: 2700, bpm: 6.5,
        method_version: 'v1', application_model: 'm1'
    },
    {
        leaderboard_rank: 4, season: 2024, nba_id: 101, player_name: null,
        team_code: 'BOS', team_name: 'Boston Celtics', team_codes: ['BOS'], team_names: ['Boston Celtics'],
        filter_position: null, height_inches: null,
        wowy_rapm: 4.1, wowy_orapm: 2.0, wowy_drapm: 2.1, exposure: 1200,
        first_date: '2023-11-01', last_date: '2024-03-01', season_games: 30,
        playoff_games: 0, playoff_possessions: 0, minutes: null, bpm: null,
        method_version: 'v1', application_model: 'm1'
    }
];

const DEFAULT_OPTS = {
    limit: 100, offset: 0,
    minPossessions: null, maxPossessions: null,
    search: null, team: null, position: null,
    minHeight: null, maxHeight: null,
    sortColumn: 'wowy_rapm', sortDirection: 'desc'
};

test('prepareStaticWowyAdjustedLeaderboard builds exact all-time rows and filter options', () => {
    const prepared = prepareStaticWowyAdjustedLeaderboard(SAMPLE_ROWS, [83, 78, 50, 99, 81, 81]);
    assert.deepEqual(prepared.heights, [78, 81, 83]);
    assert.deepEqual(prepared.teams.map((t) => t.value), ['BOS', 'CHI', 'CLE', 'DEN', 'LAL']);
    const first = prepared.entries[0].row;
    assert.equal(first.league, 'NBA');
    assert.equal(first.cross_league_level_identified, true);
    assert.equal(first.snapshot_context, 'season-adjusted');
    assert.equal(first.season_possessions, 6500);
    assert.equal(first.date, '1991-06-12');
    assert.equal(first.tm_id, null);
    assert.equal(first.position, null);
    assert.equal(first.career_game_num, null);
    assert.equal(prepared.entries[2].row.team_sort_label, 'LAL / CLE');
});

test('queryStaticWowyAdjustedAllTimePage matches Postgres filtering, search, sorting and tie-breaks', () => {
    const prepared = prepareStaticWowyAdjustedLeaderboard(SAMPLE_ROWS, [78, 81, 83]);

    // Default order + tie-break (same wowy_rapm 4.1, same season 2024 -> lower nba_id 101 before 2544).
    const all = queryStaticWowyAdjustedAllTimePage(prepared, DEFAULT_OPTS);
    assert.equal(all.totalCount, 4);
    assert.equal(all.hasMore, false);
    assert.equal(all.activated, true);
    assert.deepEqual(all.players.map((p) => p.nba_id), [893, 203999, 101, 2544]);

    // Pagination.
    const page1 = queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, limit: 2, offset: 0 });
    assert.equal(page1.totalCount, 4);
    assert.equal(page1.hasMore, true);
    assert.deepEqual(page1.players.map((p) => p.nba_id), [893, 203999]);
    const page2 = queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, limit: 2, offset: 2 });
    assert.equal(page2.hasMore, false);
    assert.deepEqual(page2.players.map((p) => p.nba_id), [101, 2544]);

    // Possessions, team (by code and full name), composite position (G matches G and G-F), height.
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, minPossessions: 5000 }).players.map((p) => p.nba_id),
        [893, 203999]
    );
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, team: 'CLE' }).players.map((p) => p.nba_id),
        [2544]
    );
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, team: 'Cleveland Cavaliers' }).players.map((p) => p.nba_id),
        [2544]
    );
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, position: 'G' }).players.map((p) => p.nba_id),
        [893, 2544]
    );
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, minHeight: 80, maxHeight: 82 }).players.map((p) => p.nba_id),
        [2544]
    );

    // Search across name, team, season, position, plus SQL LIKE wildcard.
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, search: 'bulls 1991' }).players.map((p) => p.nba_id),
        []
    );
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, search: 'jokic' }).players.map((p) => p.nba_id),
        [203999]
    );
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, search: 'cavaliers' }).players.map((p) => p.nba_id),
        [2544]
    );
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, search: 'michael%1991' }).players.map((p) => p.nba_id),
        [893]
    );
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, search: 'jok_c' }).players.map((p) => p.nba_id),
        [203999]
    );
    // Repeated wildcards must finish linearly with no regex backtracking.
    assert.deepEqual(
        queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, search: '%a%a%a%a%a%a%a%a%a%a%a%a%z' }).players,
        []
    );

    // Nulls always sort last for both asc and desc.
    const nameAsc = queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, sortColumn: 'player_name', sortDirection: 'asc' });
    assert.deepEqual(nameAsc.players.map((p) => p.nba_id), [2544, 893, 203999, 101]);
    const nameDesc = queryStaticWowyAdjustedAllTimePage(prepared, { ...DEFAULT_OPTS, sortColumn: 'player_name', sortDirection: 'desc' });
    assert.deepEqual(nameDesc.players.map((p) => p.nba_id), [203999, 893, 2544, 101]);
});

test('filterStaticWowyAdjustedSeasonPlayers matches the season RPC row shape and sort', () => {
    const prepared = prepareStaticWowyAdjustedLeaderboard(SAMPLE_ROWS, [78, 81, 83]);
    const season2024 = filterStaticWowyAdjustedSeasonPlayers(prepared, 2024);
    assert.deepEqual(season2024.map((p) => p.nba_id), [203999, 101, 2544]);
    for (const row of season2024) {
        assert.equal(row.leaderboard_rank, null);
        assert.equal(row.league, null);
        assert.equal(row.cross_league_level_identified, null);
        assert.equal(row.season_possessions, null);
        assert.equal(row.snapshot_context, 'season-adjusted');
    }
    assert.deepEqual(filterStaticWowyAdjustedSeasonPlayers(prepared, 1985), []);
});

test('buildStaticActiveWowyRows joins active players with latest WOWY observations and bio dim', () => {
    const activePlayers = [
        { nba_id: 2544, player_name: 'LeBron James', team_name: 'Los Angeles Lakers', tm_id: 1610612747, position: 'F' },
        { nba_id: 999999, player_name: 'Unplayed Rookie', team_name: 'Utah Jazz', tm_id: 1610612762, position: 'G' }
    ];
    const latestWowyRows = [
        { nba_id: 2544, player_name: 'LeBron James', date: '2026-12-16', career_game_num: 1900, wowy_rapm: 3.4, wowy_orapm: 2.5, wowy_drapm: 0.9, exposure: 1400 },
        { nba_id: 893, player_name: 'Michael Jordan', date: '2003-04-16', career_game_num: 1250, wowy_rapm: 1.9, wowy_orapm: 1.2, wowy_drapm: 0.7, exposure: 1100 }
    ];
    const playerDimMap = new Map([
        [2544, { nba_id: 2544, player_name: 'LeBron James', current_team: 'Los Angeles Lakers', position: 'Forward', height: 81, rookie_season: 2004 }]
    ]);
    const rows = buildStaticActiveWowyRows({ activePlayers, latestWowyRows, playerDimMap });
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], {
        nba_id: 2544,
        player_name: 'LeBron James',
        team_name: 'Los Angeles Lakers',
        tm_id: 1610612747,
        position: 'F',
        height_inches: 81,
        wowy_rapm: 3.4,
        wowy_orapm: 2.5,
        wowy_drapm: 0.9,
        exposure: 1400,
        date: '2026-12-16',
        career_game_num: 1900
    });
});
