import test from 'node:test';
import assert from 'node:assert/strict';

import { propsCsvColumns } from '../src/lib/utils/csvPresets.js';
import { propsRows } from '../src/lib/utils/playerProps.js';

const GAMES = [{ game_id: 22600439, date: '2026-12-26', tip: '3:30 pm ET', home: 1610612737, away: 1610612766 }];
const line = { minutes: 30.25, pts: 18.5, orb: 1.111, drb: 5.222, ast: 4.333, stl: 1, blk: 0.5, fg3m: 2.1, fg3a: 5.9 };
const PLAYERS = [
    { nba_id: 1, game_id: 22600439, tm_id: 1610612737, ...line },
    { nba_id: 2, game_id: 22600439, tm_id: 1610612766, ...line, pts: 25 }
];
const ACTIVE = [{ nba_id: 1, player_name: 'Home Player', position: 'G' }, { nba_id: 2, player_name: 'Away Player', position: 'C' }];

test("each row is a player's next game: his opponent, his side and his totals, most points first", () => {
    const [away, home] = propsRows(GAMES, PLAYERS, ACTIVE);
    assert.deepEqual([away.player_name, away.team, away.opponent, away.home], ['Away Player', 'CHA', 'ATL', false]);
    assert.deepEqual([home.player_name, home.team, home.opponent, home.home], ['Home Player', 'ATL', 'CHA', true]);
    assert.deepEqual([home.date, home.tip, home.minutes, home.reb, home.pra], ['2026-12-26', '3:30 pm ET', 30.25, 6.333, 29.166]);
    assert.deepEqual(
        propsCsvColumns.map(({ accessor, format }) => (format ?? String)(typeof accessor === 'function' ? accessor(home) : home[accessor])),
        ['Home Player', 'G', 'ATL', 'CHA', 'Home', '2026-12-26', '3:30 pm ET', '30.25', '18.50', '6.33', '4.33', '2.10', '5.90', '1.00', '0.50', '29.17', '1.11', '5.22']
    );
});
