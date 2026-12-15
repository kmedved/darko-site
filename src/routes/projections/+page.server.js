import { error } from '@sveltejs/kit';
import { getActivePlayers } from '$lib/server/supabase.js';
import { getLatestGameDate } from '$lib/server/daily.js';
import { AS_OF_EDGE_CACHE, getFantasyPlayersOnDate } from '$lib/server/history.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';
import { projectPlayers } from '$lib/server/playerViews.js';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import { AS_OF_PARAM, parseAsOfDate } from '$lib/utils/timeMachine.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1'],
    maxDuration: 60
};

// Today's projections, or every player's as of the Time Machine date (history: null today).
export async function load({ url, setHeaders }) {
    const asOfDate = parseAsOfDate(url.searchParams.get(AS_OF_PARAM));

    if (asOfDate) {
        const result = await getFantasyPlayersOnDate(asOfDate);
        // An expected error, which handleError never sees, so no cache header is set before it.
        if (!result) {
            throw error(503, "Fantasy Lab can't show past dates right now: DARKO's season calendar is unavailable.");
        }
        setEdgeCache(setHeaders, AS_OF_EDGE_CACHE);
        return {
            players: projectPlayers(result.rows, 'fantasy'),
            asOf: result.dataDate,
            history: {
                date: asOfDate,
                season: result.season,
                pastRegularSeason: result.pastRegularSeason
            }
        };
    }

    const [active, latestGame] = await Promise.all([getActivePlayers(), getLatestGameDate().catch(partialFallback(null))]);
    setEdgeCache(setHeaders, DAILY_EDGE_CACHE);
    const players = projectPlayers(active, 'fantasy');
    // In season each player's latest row is dated his team's next game, so the latest of those is
    // days ahead for teams idle until then; the projections are as of the last game played.
    const asOf =
        latestGame ??
        players.reduce(
            (latest, player) => (typeof player.date === 'string' && player.date > latest ? player.date : latest),
            ''
        );

    return { players, asOf: asOf || null, history: null };
}
