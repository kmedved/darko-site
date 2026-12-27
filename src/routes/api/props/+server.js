import { json } from '@sveltejs/kit';

import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getPlayerProps } from '$lib/server/playerProps.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1'],
    maxDuration: 60
};

export async function GET({ setHeaders }) {
    const players = await getPlayerProps();
    setEdgeCache(setHeaders, DAILY_EDGE_CACHE);
    return json(players);
}
