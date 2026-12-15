import { json } from '@sveltejs/kit';

import { getActivePlayers } from '$lib/server/supabase.js';
import { ACTIVE_PLAYER_VIEWS, projectPlayers } from '$lib/server/playerViews.js';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1'],
    maxDuration: 60
};

export async function GET({ url, setHeaders }) {
    setEdgeCache(setHeaders, DAILY_EDGE_CACHE);

    const team = url.searchParams.get('team')?.trim() || '';
    const requestedView = url.searchParams.get('view')?.trim() || '';
    const view = ACTIVE_PLAYER_VIEWS.includes(requestedView) ? requestedView : null;

    const players = await getActivePlayers(team ? { teamName: team } : {});
    // view=random is the light list Trajectories' Random button picks from in the browser, so the
    // day-long edge cache doesn't freeze the pick (#945).
    return json(projectPlayers(players, view));
}
