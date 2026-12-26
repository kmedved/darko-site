import { getConferenceStandings, getLatestPlayedSeason, getLeagueWinDistribution } from '$lib/server/supabase.js';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getLatestGameDate } from '$lib/server/daily.js';
import { leagueWinDistributions } from '$lib/utils/winDistribution.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1']
};

export async function load({ setHeaders }) {
    setEdgeCache(setHeaders, DAILY_EDGE_CACHE);

    // The season's label, for when the simulation has nothing left to play (a finished season).
    // The win ranges are a side panel: a failed or incomplete read leaves them out, not the page,
    // and that page is kept at the edge only briefly.
    const [eastStandings, westStandings, playedSeason, winRows, ratingsThrough] = await Promise.all([
        getConferenceStandings('East'),
        getConferenceStandings('West'),
        getLatestPlayedSeason().catch(partialFallback(null)),
        getLeagueWinDistribution().catch(partialFallback(null)),
        getLatestGameDate().catch(partialFallback(null))
    ]);
    const teamNames = [...(eastStandings || []), ...(westStandings || [])].map((row) => row.team_name);

    return {
        eastStandings,
        westStandings,
        playedSeason,
        ratingsThrough,
        winDistributions: winRows ? leagueWinDistributions(winRows, teamNames) : null
    };
}
