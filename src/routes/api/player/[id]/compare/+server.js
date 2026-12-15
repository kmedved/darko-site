import { error, json } from '@sveltejs/kit';

import { getPlayerSeasons } from '$lib/server/daily.js';
import { setEdgeCache } from '$lib/server/cacheHeaders.js';
import { buildComparePayload } from '$lib/server/comparePlayer.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';
import { displayHistory } from '$lib/server/historyDisplay.js';
import { PLAYER_HISTORY_CACHE, roundHistoryValue } from '$lib/server/playerPage.js';
import { staticRelease } from '$lib/server/release/source.js';
import { packRows } from '$lib/utils/columnar.js';
import { COMPARE_CHART_COLUMNS, COMPARE_FORMAT_VERSION } from '$lib/utils/compareTransport.js';
import { MAX_FULL_HISTORY_ROWS, getFullPlayerHistory } from '$lib/server/supabase.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1']
};

/**
 * One player's Compare data (src/lib/utils/compareTransport.js): the latest row, the chart's
 * columns over the career at four decimals, and games played. Cached at the edge like a player page.
 */
export async function GET({ params, setHeaders }) {
    const nbaId = Number(params.id);
    if (!Number.isInteger(nbaId) || nbaId <= 0) throw error(400, 'Invalid nba_id');

    // From the static release: its Compare snapshot (the latest row at full precision, with games)
    // and the chart's columns from the public history, already at four decimals.
    const release = staticRelease();
    if (release) {
        const [panel, career] = await Promise.all([release.panel(nbaId), release.career(nbaId)]);
        if (!panel || !career?.full.length) throw error(404, `Player ${nbaId} not found`);
        setEdgeCache(setHeaders, PLAYER_HISTORY_CACHE);
        return json({
            formatVersion: COMPARE_FORMAT_VERSION,
            nba_id: nbaId,
            player: panel.compareSnapshot,
            history: packRows(career.full.map((row) => Object.fromEntries(COMPARE_CHART_COLUMNS.map((key) => [key, roundHistoryValue(row?.[key] ?? null)])))),
            truncated: career.truncated
        });
    }

    // Games played are a side detail: without the season table they stay unknown.
    const seasons = getPlayerSeasons(nbaId).catch(partialFallback(null));
    let history;
    try {
        // 1996–97 DPM is the site's displayed blend (docs/wowy-1997-display.md), as on every page.
        history = await displayHistory(await getFullPlayerHistory(nbaId, { maxRows: MAX_FULL_HISTORY_ROWS }));
    } catch (e) {
        throw error(500, e?.message || 'Failed to load player history');
    }
    const rows = Array.isArray(history?.rows) ? history.rows : [];
    if (rows.length === 0) throw error(404, `Player ${nbaId} not found`);

    const payload = buildComparePayload({ nbaId, rows, seasons: await seasons, truncated: history?.truncated });
    setEdgeCache(setHeaders, PLAYER_HISTORY_CACHE);
    return json(payload);
}
