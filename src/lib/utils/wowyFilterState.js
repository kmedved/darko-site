/**
 * The WOWY table's filters and sort, carried in the URL beside ?season=, ?view= and ?team= so a
 * link reopens the same view.
 */
import { MAX_QUERY_LENGTH } from './leaderboardState.js';

export const WOWY_POSITIONS = Object.freeze(['G', 'F', 'C']);
// Named as in /api/wowy/all-time. The server's query allowlist keeps exactly these.
export const WOWY_RANGE_PARAMS = Object.freeze(['min_height', 'max_height', 'min_possessions', 'max_possessions']);

const DEFAULTS = Object.freeze({ q: '', pos: 'all', sort: 'wowy_rapm', dir: 'desc' });

/** The filters a URL asks for; anything missing or unknown is the default. */
export function readWowyFilters(params) {
    const number = (key) => {
        const value = params.get(key)?.trim();
        return value && Number.isFinite(Number(value)) ? value : '';
    };
    const pos = params.get('pos');
    return {
        q: (params.get('q') ?? '').slice(0, MAX_QUERY_LENGTH),
        pos: WOWY_POSITIONS.includes(pos) ? pos : DEFAULTS.pos,
        sort: params.get('sort') || DEFAULTS.sort,
        dir: params.get('dir') === 'asc' ? 'asc' : DEFAULTS.dir,
        ...Object.fromEntries(WOWY_RANGE_PARAMS.map((key) => [key, number(key)]))
    };
}

/** Write the filters into `params`, leaving defaults out. */
export function writeWowyFilters(params, filters) {
    for (const key of ['q', 'pos', 'sort', 'dir', ...WOWY_RANGE_PARAMS]) {
        const value = String(filters[key] ?? '').trim();
        if (value && value !== DEFAULTS[key]) params.set(key, value);
        else params.delete(key);
    }
    return params;
}
