import { redirect } from '@sveltejs/kit';
import {
    getActivePlayers,
    getLeaderboardSeasons,
    getSeasonStartPlayers
} from '$lib/server/supabase.js';
import { AS_OF_EDGE_CACHE, getPlayersOnDate } from '$lib/server/history.js';
import { getLatestGameDate, getSeasonGames } from '$lib/server/daily.js';
import { getPaceImpact } from '$lib/server/paceImpact.js';
import { projectPlayers } from '$lib/server/playerViews.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import { AS_OF_PARAM, parseAsOfDate, relativeHref, withAsOf } from '$lib/utils/timeMachine.js';
import { packRows } from '$lib/utils/columnar.js';
import { withChangeSince } from '$lib/utils/leaderboardViews.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1'],
    maxDuration: 60
};

export async function load({ url, setHeaders }) {
    const asOfDate = parseAsOfDate(url.searchParams.get(AS_OF_PARAM));
    setEdgeCache(setHeaders, asOfDate ? AS_OF_EDGE_CACHE : DAILY_EDGE_CACHE);

    let seasons;
    let snapshot;
    let today = null;
    let asOf = null;
    let selectedSeason = null;
    let ratingsThrough = null;
    let seasonGames = null;
    let paceImpact = null;
    if (asOfDate) {
        // Today's board too, for each player's rating now and the change since the date.
        const [allSeasons, result, current] = await Promise.all([
            getLeaderboardSeasons(),
            getPlayersOnDate(asOfDate),
            getActivePlayers()
        ]);
        if (result.invalidDate) {
            throw redirect(301, relativeHref(withAsOf(url, null)));
        }
        seasons = allSeasons;
        snapshot = result.rows;
        today = current;
        asOf = { date: asOfDate, dataDate: result.dataDate, season: result.season };
    } else {
        seasons = await getLeaderboardSeasons();
        const requestedSeason = parseSeasonEndYear(url.searchParams.get('season'));
        selectedSeason = seasons.includes(requestedSeason) ? requestedSeason : null;
        if (selectedSeason === null) {
            // Today's board says how fresh it is: the last game in the published updates. A date that
            // can't be read leaves the label off rather than failing the board.
            // This season's games played, for the rail's podium cards (null leaves them on the
            // games in DARKO's data, as on the other boards). Pace impact is today's only, too.
            [snapshot, ratingsThrough, seasonGames, paceImpact] = await Promise.all([
                getActivePlayers(),
                getLatestGameDate().catch(partialFallback(null)),
                seasons.length > 0 ? getSeasonGames(Math.max(...seasons)).catch(partialFallback(null)) : null,
                getPaceImpact().catch(partialFallback(null))
            ]);
        } else {
            snapshot = await getSeasonStartPlayers(selectedSeason);
        }
    }
    // Blend only the historical display; raw pipeline ratings and other consumers stay intact.
    if (Number(asOf?.season ?? selectedSeason) === 1997) {
        const { blendHistoricalRows } = await import('$lib/server/wowy1997.js');
        snapshot = blendHistoricalRows(snapshot).sort((a, b) => {
            const left = Number.parseFloat(a?.dpm), right = Number.parseFloat(b?.dpm);
            if (!Number.isFinite(left)) return Number.isFinite(right) ? 1 : 0;
            return Number.isFinite(right) ? right - left : -1;
        });
    }
    const projected = projectPlayers(snapshot, 'leaderboard');
    const players = today ? withChangeSince(projected, today) : projected;

    return {
        // Column by column: every player repeats the same ~22 field names.
        players: packRows(players.map((player, index) => ({
            ...player,
            _rank: index + 1,
            ...(seasonGames ? { season_games: seasonGames.get(Number(player.nba_id)) ?? 0 } : {}),
            ...paceImpact?.get(Number(player.nba_id))
        }))),
        seasons,
        selectedSeason,
        asOf,
        ratingsThrough
    };
}

function parseSeasonEndYear(value) {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!/^\d{4}$/.test(normalized)) return null;

    const season = Number.parseInt(normalized, 10);
    return Number.isInteger(season) ? season : null;
}
