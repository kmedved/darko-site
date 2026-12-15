import { getActivePlayers } from '$lib/server/supabase.js';
import { projectPlayers } from '$lib/server/playerViews.js';
import { packRows } from '$lib/utils/columnar.js';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
	regions: ['pdx1']
};

export async function load({ setHeaders }) {
	setEdgeCache(setHeaders, DAILY_EDGE_CACHE);

	// Column by column (#945): every player repeats the same field names.
	return { players: packRows(projectPlayers(await getActivePlayers(), 'scatterplot')) };
}
