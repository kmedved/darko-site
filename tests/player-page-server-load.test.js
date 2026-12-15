import test from 'node:test';
import assert from 'node:assert/strict';

import { isHttpError } from '@sveltejs/kit';

import { loadPlayerPageData } from '../src/lib/server/playerPage.js';

test('player page load answers an id that isn\'t a player id with 404', async () => {
    // No such page, rather than "Something went wrong": abc, 0, -5, and a decimal that would load
    // the same player at a second address.
    for (const nbaIdParam of ['abc', '0', '-5', '1628983.5']) {
        await assert.rejects(
            () =>
                loadPlayerPageData({
                    nbaIdParam,
                    loadFullHistory: async () => ({ rows: [] })
                }),
            (err) => isHttpError(err, 404),
            nbaIdParam
        );
    }
});

test('player page load returns 404 when no history rows exist', async () => {
    await assert.rejects(
        () =>
            loadPlayerPageData({
                nbaIdParam: '9',
                loadFullHistory: async () => ({
                    rows: [],
                    truncated: false,
                    maxRows: 5000
                })
            }),
        (err) => isHttpError(err, 404)
    );
});

test('player page load returns playerInfo, historyRows, and historyMeta', async () => {
    let cacheOptions = null;
    const historyRows = [
        { nba_id: 7, player_name: 'Test Player', date: '2025-01-01' },
        { nba_id: 7, player_name: 'Test Player', date: '2025-01-02' }
    ];

    const result = await loadPlayerPageData({
        nbaIdParam: '7',
        setHeaders: () => {},
        setCacheHeaders: (_setHeaders, options) => {
            cacheOptions = options;
        },
        loadFullHistory: async () => ({
            rows: historyRows,
            truncated: true,
            maxRows: 5000
        })
    });

    // A day at the edge (#945): ratings change nightly and the nightly redeploy refreshes the CDN.
    assert.deepEqual(cacheOptions, {
        edgeSMaxAge: 86400,
        swr: 86400,
        sie: 86400
    });
    assert.equal(result.nbaId, 7);
    assert.deepEqual(result.historyRows, historyRows);
    assert.deepEqual(result.playerInfo, historyRows[1]);
    assert.deepEqual(result.historyMeta, {
        truncated: true,
        maxRows: 5000
    });
});

test('player page load prefers separately loaded snapshot metadata', async () => {
    const historyRows = [{ nba_id: 7, date: '2025-01-01', dpm: 1 }];
    const playerInfo = { nba_id: 7, date: '2025-01-01', dpm: 1, player_name: 'Test Player', s1: 90 };

    const result = await loadPlayerPageData({
        nbaIdParam: '7',
        loadFullHistory: async () => ({
            rows: historyRows,
            playerInfo,
            truncated: false,
            maxRows: 5000
        })
    });

    assert.equal(result.playerInfo, playerInfo);
    assert.deepEqual(result.historyRows, historyRows);
});

test('player history ships at four decimals', async () => {
    const result = await loadPlayerPageData({
        nbaIdParam: '7',
        loadFullHistory: async () => ({
            rows: [{ nba_id: 7, date: '2025-01-01', dpm: 5.82380151, age: 38.3665534990691, season: 2025 }],
            truncated: false,
            maxRows: 5000
        })
    });

    assert.deepEqual(result.historyRows, [{ nba_id: 7, date: '2025-01-01', dpm: 5.8238, age: 38.3666, season: 2025 }]);
});
