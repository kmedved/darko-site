import { setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getCareerArcsDirectory, getCareerArcsPlayer } from '$lib/server/careerArcs.js';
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
            initialPlayerKey: null,
            initialPlayer: null,
            asOfDate
        };
    }

    const requested = parseCareerArcsPlayerKey(url.searchParams.get('player'));
    // Opens on the biggest future still in doubt: a sure thing makes a dull first look.
    const inDoubt = directory.players.find((row) => !(row.tier_odds?.[0] > 0.95));
    const fallbackKey = (inDoubt ?? directory.players[0])?.player_key ?? null;
    const initialPlayerKey = requested && directory.byKey.has(requested) ? requested : fallbackKey;
    const initialPlayer = initialPlayerKey ? await getCareerArcsPlayer(initialPlayerKey) : null;

    return {
        available: true,
        metadata: directory.metadata,
        players: packRows(directory.players),
        matchups: directory.matchups,
        initialPlayerKey,
        initialPlayer,
        asOfDate
    };
}
