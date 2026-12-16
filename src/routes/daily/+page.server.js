import { redirect } from '@sveltejs/kit';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import {
    getAgeRecords,
    getBiggestUpdates,
    getGameMinutes,
    getRatingMoves,
    getRatingSeries,
    getSeasonLeaders
} from '$lib/server/daily.js';
import { AS_OF_EDGE_CACHE, getPlayersOnDate } from '$lib/server/history.js';
import { packWindows } from '$lib/utils/columnar.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';
import { getActivePlayers } from '$lib/server/supabase.js';
import {
    BOARD_SIZE,
    UPDATE_MIN_MINUTES,
    UPDATES_SHOWN,
    WINDOWS,
    boardRows,
    daysBefore,
    movesByWindow,
    pickMovers,
    rotationIds,
    SCOPES,
    seasonFromStart,
    watchCards,
    withWindowMinutes
} from '$lib/utils/daily.js';
import { AS_OF_PARAM, parseAsOfDate, relativeHref, withAsOf } from '$lib/utils/timeMachine.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1'],
    maxDuration: 60
};

const SUGGESTED_ROOKIES = 4;

export async function load({ url, setHeaders }) {
    const asOfDate = parseAsOfDate(url.searchParams.get(AS_OF_PARAM));
    setEdgeCache(setHeaders, asOfDate ? AS_OF_EDGE_CACHE : DAILY_EDGE_CACHE);
    return asOfDate ? rewound(asOfDate, url) : latest();
}

/** A Time Machine date: that day's board and that season's best, from the history tables. */
async function rewound(date, url) {
    const onDate = await getPlayersOnDate(date);
    if (onDate.invalidDate) {
        throw redirect(301, relativeHref(withAsOf(url, null)));
    }
    const leaders = onDate.season ? await getSeasonLeaders(onDate.season) : null;
    return {
        mode: 'rewound',
        date,
        dataDate: onDate.dataDate,
        season: onDate.season,
        board: boardRows(onDate.rows, 12),
        leaders
    };
}

/** Today's edition: the board, the movers and single-game updates of each window, age records. */
async function latest() {
    const [players, moveRows] = await Promise.all([getActivePlayers(), getRatingMoves()]);
    const board = boardRows(players, BOARD_SIZE);
    const rookieSeason = Math.max(...(players ?? []).map((player) => Number(player.season) || 0));
    const suggestedIds = boardRows(
        (players ?? []).filter((player) => Number(player.rookie_season) === rookieSeason),
        SUGGESTED_ROOKIES
    ).map((row) => row.id);
    if (!moveRows?.length) {
        return { mode: 'latest', available: false, board, windows: {}, updates: {}, records: null, series: {}, suggested: [] };
    }

    const moves = movesByWindow(moveRows);
    const seasonWindow = moves.season;
    const end = seasonWindow.end;
    const seasonStart = seasonWindow.start;
    const starts = Object.fromEntries(
        WINDOWS.map(({ key, days }) => [key, key === 'season' ? daysBefore(seasonStart, 1) : daysBefore(end, days)])
    );
    // The season's minutes give each mover their minutes a game, which picks out the rotation. A
    // failed read leaves the page as it was: every player, and no Rotation switch.
    const [gameMinutes, ...updateLists] = await Promise.all([
        getGameMinutes(starts.season, end).catch(partialFallback(null)),
        ...WINDOWS.map(({ key }) => getBiggestUpdates(starts[key], end, UPDATES_SHOWN, { minMinutes: UPDATE_MIN_MINUTES }))
    ]);
    const updates = Object.fromEntries(WINDOWS.map(({ key }, index) => [key, updateLists[index] ?? []]));
    const byWindow = gameMinutes ? withWindowMinutes(moves, gameMinutes, starts, end) : moves;
    let rotationUpdates = null;
    if (gameMinutes) {
        const ids = rotationIds(byWindow);
        const rotationLists = await Promise.all(
            WINDOWS.map(({ key }) =>
                getBiggestUpdates(starts[key], end, UPDATES_SHOWN, { minMinutes: UPDATE_MIN_MINUTES, ids: ids[key] ?? [] })
            )
        );
        rotationUpdates = Object.fromEntries(WINDOWS.map(({ key }, index) => [key, rotationLists[index] ?? []]));
    }

    // Sparklines for everyone the page can show: the board, every window's movers in either
    // scope, the rookies.
    const shown = new Set([...board.map((row) => row.id), ...suggestedIds]);
    for (const { key } of WINDOWS) {
        for (const { key: scope } of SCOPES) {
            const { risers, fallers } = pickMovers(byWindow[key], key, { scope });
            for (const row of [...risers, ...fallers]) shown.add(row.id);
        }
    }
    const season = seasonFromStart(seasonStart);
    // Sparklines and age records read the static release when present, falling back to the database
    // on older releases; if either fails, the page renders without them, briefly cached.
    const [series, records] = await Promise.all([
        getRatingSeries([...shown], seasonStart).catch(partialFallback({})),
        getAgeRecords(season).catch(partialFallback(null))
    ]);

    return {
        mode: 'latest',
        available: true,
        end,
        season,
        seasonStart,
        starts,
        board,
        // Column by column (#945): about 550 movers a window, each repeating the same field names.
        windows: packWindows(byWindow),
        updates,
        rotationUpdates,
        records,
        series,
        suggested: watchCards(suggestedIds, { players, byWindow, series })
    };
}
