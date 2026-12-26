import { error, json } from '@sveltejs/kit';

import {
    MAX_FULL_HISTORY_ROWS,
    getFullPlayerHistory,
    getFullPlayerTrajectoryHistory,
    getPlayerHistory
} from '$lib/server/supabase.js';
import { setEdgeCache } from '$lib/server/cacheHeaders.js';
import { displayHistory } from '$lib/server/historyDisplay.js';
import { PLAYER_HISTORY_CACHE } from '$lib/server/playerPage.js';
import { staticRelease } from '$lib/server/release/source.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1']
};

export async function GET({ params, url, setHeaders }) {
    // Compare and Trajectories load each player from here, cached as long as a player page.
    setEdgeCache(setHeaders, PLAYER_HISTORY_CACHE);

    const nbaId = Number(params.id);
    if (!Number.isInteger(nbaId) || nbaId <= 0) {
        throw error(400, 'Invalid nba_id');
    }

    // Contract:
    // - default limit is 1000 when no caller-provided limit exists
    // - bounded limit max is 2000 for non-full requests
    // - full=1 opts into explicit full-history mode via paginated fetch
    const full = url.searchParams.get('full') === '1';
    const trajectory = url.searchParams.get('view') === 'trajectory';
    const limitParam = url.searchParams.get('limit');
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : 1000;
    const limit = Number.isInteger(parsedLimit) && parsedLimit > 0 ? parsedLimit : 1000;
    const boundedLimit = Math.max(1, Math.min(2000, limit));

    // From the static release: the public history at four decimals (owner-approved, #975), its
    // trajectory view, or the latest rows of it; the 1996-97 blend is already applied.
    const release = staticRelease();
    if (release) {
        const career = await release.career(nbaId, { allColumns: !(full && trajectory) });
        const rows = career ? (full && trajectory ? career.trajectory : career.full) : [];
        if (!full) return json(rows.slice(-boundedLimit));
        return json({ rows, truncated: career?.truncated ?? false, maxRows: career?.maxRows ?? MAX_FULL_HISTORY_ROWS });
    }

    try {
        if (full) {
            const historyLoader = trajectory
                ? getFullPlayerTrajectoryHistory
                : getFullPlayerHistory;
            // 1996–97 DPM is the site's displayed blend (docs/wowy-1997-display.md), as on every page.
            return json(await displayHistory(await historyLoader(nbaId, { maxRows: MAX_FULL_HISTORY_ROWS })));
        }

        return json(await displayHistory(await getPlayerHistory(nbaId, boundedLimit)));
    } catch (e) {
        throw error(500, e?.message || 'Failed to load player history');
    }
}
