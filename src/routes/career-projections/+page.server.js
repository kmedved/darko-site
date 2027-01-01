import { setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getCareerArcsDirectory, getCareerArcsPlayer } from '$lib/server/careerArcs.js';
import { getActivePlayers } from '$lib/server/supabase.js';
import { packRows } from '$lib/utils/columnar.js';
import { parseCareerArcsPlayerKey } from '$lib/utils/careerArcs.js';
import { AS_OF_PARAM, parseAsOfDate } from '$lib/utils/timeMachine.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1']
};

const CAREER_ARCS_PAGE_CACHE = Object.freeze({ edgeSMaxAge: 3600, swr: 86400, sie: 86400 });

export async function load({ url, setHeaders }) {
    setEdgeCache(setHeaders, CAREER_ARCS_PAGE_CACHE);
    const asOfDate = parseAsOfDate(url.searchParams.get(AS_OF_PARAM));
    const directory = await getCareerArcsDirectory();
    if (!directory) {
        return {
            available: false,
            metadata: null,
            players: [],
            matchups: [],
            requestedPlayerKey: null,
            initialPlayer: null,
            asOfDate
        };
    }

    const requested = parseCareerArcsPlayerKey(url.searchParams.get('player'));
    // Flagg opens in the explorer below the league. Only an explicit player link jumps to it.
    const requestedPlayerKey = directory.byKey.has(requested) ? requested : null;
    const explorerKey = requestedPlayerKey ?? '1642843';
    const [initialPlayer, active] = await Promise.all([
        directory.byKey.has(explorerKey) ? getCareerArcsPlayer(explorerKey) : null,
        getActivePlayers()
    ]);
    // Use the same current roster as the Active Leaderboard. A past club is not a current team.
    const teams = new Map(active.map((player) => [player.nba_id, player.team_name]));

    return {
        available: true,
        metadata: directory.metadata,
        players: packRows(directory.players.map((row) => ({ ...row, team_name: teams.get(row.nba_id) ?? null }))),
        matchups: directory.matchups,
        requestedPlayerKey,
        initialPlayer,
        asOfDate
    };
}
