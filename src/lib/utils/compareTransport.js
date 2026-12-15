import { unpackRows } from './columnar.js';

/**
 * One player's Compare data, as `/api/player/[id]/compare` sends it (#945, #975). It replaces the
 * full 75-column history and the separate season table Compare used to fetch per player, and it is
 * the per-player Compare file the static release will serve:
 *
 *   formatVersion  COMPARE_FORMAT_VERSION
 *   nba_id         the player
 *   player         the latest row at full precision, with the latest real team and games played
 *                  (games_regular, games_playoffs; null when the season table can't say). The
 *                  cards, Head to Head and the CSV read it.
 *   history        packRows of COMPARE_CHART_COLUMNS over the career, at four decimals, for each
 *                  card's chart
 *   truncated      whether the history stopped at the row cap
 */
export const COMPARE_FORMAT_VERSION = 1;

/** Players Compare shows at once; Career Trajectories takes the same six. */
export const MAX_COMPARE_PLAYERS = 6;

/** The date and every stat a Compare card's chart can plot (DpmChart.svelte's `stats`). */
export const COMPARE_CHART_COLUMNS = Object.freeze([
    'date',
    'dpm',
    'o_dpm',
    'd_dpm',
    'box_dpm',
    'box_odpm',
    'box_ddpm',
    'on_off_dpm',
    'bayes_rapm_total',
    'market_rating',
    'x_pts_100',
    'x_ast_100',
    'sal_market_fixed'
]);

/** The player as the page uses it: the latest row's fields, plus `rows` for the card's chart. */
export function decodeComparePayload(payload) {
    if (payload?.formatVersion !== COMPARE_FORMAT_VERSION || !payload.player) {
        throw new Error('Unsupported Compare data');
    }
    const rows = unpackRows(payload.history);
    if (rows.length === 0) throw new Error(`No history for player ${payload.nba_id}`);
    return { ...payload.player, rows };
}
