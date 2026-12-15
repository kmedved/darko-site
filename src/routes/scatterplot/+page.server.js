import { getActivePlayers } from '$lib/server/supabase.js';
import { projectPlayers } from '$lib/server/playerViews.js';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
	regions: ['pdx1']
};

export async function load({ setHeaders }) {
	setEdgeCache(setHeaders, DAILY_EDGE_CACHE);

	const players = projectPlayers(await getActivePlayers(), 'scatterplot');

	return { players };
}
