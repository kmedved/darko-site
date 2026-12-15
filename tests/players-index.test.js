import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { loadPlayersIndex } from '../src/lib/server/playersIndex.js';

const merge = (player, active) => ({ ...player, active: Boolean(active) });

test('both player-index reads failing return an error, with no unhandled rejection (#987)', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
        await assert.rejects(
            loadPlayersIndex({
                // The paged read fails first; the active-player read fails a moment later.
                readRatedPlayers: async () => {
                    throw new Error('players read failed');
                },
                readActivePlayers: () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('active read failed')), 5)),
                merge
            }),
            /players read failed/
        );
        // Long enough for the later rejection to settle and be reported if nothing handled it.
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.deepEqual(unhandled, []);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }
});

test('the players index merges today’s active snapshot and sorts by name', async () => {
    const rows = await loadPlayersIndex({
        readRatedPlayers: async () => [
            { nba_id: 2, player_name: 'Zed' },
            { nba_id: 1, player_name: 'Abe' },
            { nba_id: 0, player_name: 'No id' }
        ],
        readActivePlayers: async () => [{ nba_id: 2 }],
        merge
    });
    assert.deepEqual(rows, [
        { nba_id: 1, player_name: 'Abe', active: false },
        { nba_id: 2, player_name: 'Zed', active: true }
    ]);
});

test('getPlayersIndex reads through loadPlayersIndex', () => {
    const source = readFileSync(new URL('../src/lib/server/supabase.js', import.meta.url), 'utf8');
    assert.match(source, /loadPlayersIndex\(\{\s*readRatedPlayers,\s*readActivePlayers: \(\) => getActivePlayers\(\),/);
    assert.doesNotMatch(source, /const activePlayersPromise = getActivePlayers\(\);/);
});
