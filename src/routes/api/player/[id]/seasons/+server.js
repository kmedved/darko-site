import { error, json } from '@sveltejs/kit';

import { getPlayerSeasons } from '$lib/server/daily.js';
import { setEdgeCache } from '$lib/server/cacheHeaders.js';
import { PLAYER_HISTORY_CACHE } from '$lib/server/playerPage.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1']
};

/**
 * A player's season table (player_seasons), oldest first, for the games Compare counts; null
 * while the table is unpublished, so the games stay unknown rather than guessed.
 */
export async function GET({ params, setHeaders }) {
    const nbaId = Number(params.id);
    if (!Number.isInteger(nbaId) || nbaId <= 0) throw error(400, 'Invalid nba_id');

    try {
        const seasons = await getPlayerSeasons(nbaId);
        setEdgeCache(setHeaders, PLAYER_HISTORY_CACHE);
        return json(seasons ?? null);
    } catch (e) {
        throw error(500, e?.message || 'Failed to load the seasons');
    }
}
