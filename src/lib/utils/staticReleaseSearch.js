import { searchByName } from './nameSearch.js';
import { mergeTrajectoryPlayers } from './playerSearch.js';

/**
 * Player search over a static release's search index (reference: nba_darko
 * pipeline_scripts/publish/static_release_search.mjs). The players index ranks the matches as
 * published; only then does a retired match take its latest DARKO snapshot. Trajectories also
 * searches WOWY-only careers, including negative historical ids.
 */
export function createReleaseSearch(index, snapshots, wowyPlayers) {
    const byId = new Map(snapshots.map((row) => [row.nba_id, row]));
    const extended = mergeTrajectoryPlayers(index, wowyPlayers);
    const blankMetrics = Object.fromEntries(Object.keys(index[0] ?? {}).map((key) => [key, null]));
    return function search(query, { trajectories = false } = {}) {
        const term = (query || '').trim().toLowerCase();
        if (term.length < 2) return [];
        return searchByName(trajectories ? extended : index, term, {
            rank: (row) => {
                const dpm = Number.parseFloat(row.dpm);
                return Number.isFinite(dpm) ? 100 + dpm : 0;
            },
            limit: 15
        }).map((row) => {
            const snapshot = row.date == null ? byId.get(row.nba_id) : null;
            return snapshot ? { ...blankMetrics, ...row, ...snapshot } : row;
        });
    };
}
