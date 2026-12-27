import { getLatestGameDate } from '$lib/server/daily.js';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';
import { getPlayerProps } from '$lib/server/playerProps.js';
import { easternDate } from '$lib/utils/trending.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1'],
    maxDuration: 60
};

export async function load({ setHeaders }) {
    const [players, latestGame] = await Promise.all([getPlayerProps(), getLatestGameDate().catch(partialFallback(null))]);
    setEdgeCache(setHeaders, DAILY_EDGE_CACHE);
    // The page can sit at the edge for a day, so the browser checks today's date again.
    return { players, throughDate: latestGame ?? null, today: easternDate() };
}
