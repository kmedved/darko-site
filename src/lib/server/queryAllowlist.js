import { CHART_QUERY_KEYS } from '../utils/careerChartSpec.js';
import { DISPLAY_VIEW_QUERY_KEY, LEGACY_DISPLAY_VIEW_QUERY_KEY, isDisplayView } from '../displayMode.js';
import { AS_OF_PARAM, canonicalAsOfDate, isDateAwarePath } from '../utils/timeMachine.js';
import { COLUMN_SETS } from '../utils/leaderboardColumns.js';
import { LEADERBOARD_RANGE_PARAMS, LEADERBOARD_STATE_PARAMS, MAX_QUERY_LENGTH } from '../utils/leaderboardState.js';
import { AGE_GROUPS, POSITION_GROUPS } from '../utils/leaderboardViews.js';
import { FANTASY_PRESETS } from '../utils/fantasyScoring.js';
import { WOWY_POSITIONS, WOWY_RANGE_PARAMS } from '../utils/wowyFilterState.js';
import { VALID_LINEUP_SIZES } from './lineupRatings.js';

// Query strings on the routes that read the most data (#945). The CDN caches each distinct URL
// separately, so every unknown parameter (or a junk value) would be a fresh render and a fresh
// set of database reads. On these routes anything not listed is dropped with one cached
// redirect. A feature that adds a parameter to one of these routes must add it here.

const FIRST_SEASON = 1997;
const anyValue = () => true;
const oneOf = (values) => (value) => values.includes(value);
const seasonYear = (value, options = {}) => {
    if (!/^\d{4}$/.test(value)) return false;
    const year = Number(value);
    const seasons = options.calendar?.map((row) => Number(row?.season)).filter(Number.isInteger);
    if (seasons?.length) return seasons.includes(year);
    const upper = options.maxAsOfDate ? Number(options.maxAsOfDate.slice(0, 4)) + 1 : new Date().getUTCFullYear() + 1;
    return year >= FIRST_SEASON && year <= upper;
};
const finiteNumber = (value) => value.trim() !== '' && Number.isFinite(Number(value));

// Every page keeps the Time Machine date (carried across navigation by +layout.svelte) and the
// display-view preview (?display=, legacy ?view=). Valid ?asof= dates are bounded to DARKO's
// history and canonicalized against the season calendar when available (#1175).
const PAGE_PARAMS = {
    [AS_OF_PARAM]: (value, options) => canonicalAsOfDate(value, { calendar: options.calendar, maxDate: options.maxAsOfDate }),
    [DISPLAY_VIEW_QUERY_KEY]: isDisplayView,
    [LEGACY_DISPLAY_VIEW_QUERY_KEY]: isDisplayView
};

// Career-chart sharing parameters: a player link carrying them opens as that player's chart
// in the assistant (chartSpecFromUrl), so they stay.
const CHART_PARAMS = Object.fromEntries(CHART_QUERY_KEYS.map((key) => [key, anyValue]));

// The leaderboard's own state (leaderboardState.js), each value as the board writes it: a team
// abbreviation, a listed position or age group, the column set and Distribution stat, the sort,
// the search text (up to 60 characters) and the stat ranges.
const LEADERBOARD_VALUES = {
    team: (value) => /^[A-Za-z]{2,4}$/.test(value.trim()),
    pos: oneOf(POSITION_GROUPS.map((group) => group.key)),
    age: oneOf(AGE_GROUPS.map((group) => group.key)),
    watch: (value) => value === '1',
    q: (value) => value.length <= MAX_QUERY_LENGTH,
    sort: (value) => /^[a-z0-9_]{1,60}$/.test(value),
    dir: oneOf(['asc', 'desc']),
    dist: (value) => /^[a-z0-9_]{1,40}$/.test(value),
    cols: oneOf(COLUMN_SETS.map((set) => set.key)),
    ...Object.fromEntries(LEADERBOARD_RANGE_PARAMS.map((key) => [key, finiteNumber]))
};
export const LEADERBOARD_PARAMS = Object.fromEntries(LEADERBOARD_STATE_PARAMS.map((key) => [key, LEADERBOARD_VALUES[key]]));

const RULES = [
    {
        // The leaderboard: the season picker (?season=) and the board's state.
        pattern: /^\/$/,
        params: { ...PAGE_PARAMS, ...LEADERBOARD_PARAMS, season: seasonYear }
    },
    {
        pattern: /^\/team\/[^/]+\/?$/,
        params: { ...PAGE_PARAMS }
    },
    {
        pattern: /^\/daily\/?$/,
        params: { ...PAGE_PARAMS }
    },
    {
        // Ask DARKO links pick the scoring (?scoring=categories); the page then drops it.
        pattern: /^\/projections\/?$/,
        params: { ...PAGE_PARAMS, scoring: oneOf(Object.keys(FANTASY_PRESETS)) }
    },
    {
        pattern: /^\/props\/?$/,
        params: { ...PAGE_PARAMS }
    },
    {
        // ?view=current is WOWY's own, beside the display views the legacy ?view= also carries.
        // ?rating= is from older links (the page opens all time for either value).
        pattern: /^\/wowy\/?$/,
        params: {
            ...PAGE_PARAMS,
            season: (value) => /^\d{4}$/.test(value.trim()) || value.trim() === 'current',
            [LEGACY_DISPLAY_VIEW_QUERY_KEY]: (value) => value === 'current' || isDisplayView(value),
            team: (value) => value.trim().length > 0 && value.trim().length <= 60,
            rating: oneOf(['adjusted', 'average']),
            // The table's own filters and sort (wowyFilterState.js).
            q: (value) => value.length <= MAX_QUERY_LENGTH,
            pos: oneOf(WOWY_POSITIONS),
            sort: (value) => /^[a-z_]{1,40}$/.test(value),
            dir: oneOf(['asc', 'desc']),
            ...Object.fromEntries(WOWY_RANGE_PARAMS.map((key) => [key, finiteNumber]))
        }
    },
    {
        pattern: /^\/lineups\/?$/,
        params: { ...PAGE_PARAMS, size: oneOf(VALID_LINEUP_SIZES.map(String)) }
    },
    {
        pattern: /^\/player\/[^/]+\/?$/,
        params: { ...CHART_PARAMS, ...PAGE_PARAMS }
    },
    {
        pattern: /^\/compare\/?$/,
        params: { ...PAGE_PARAMS, ids: anyValue }
    },
    {
        // The page's own state is the career-chart query (writeCareerQuery), so share links keep it.
        pattern: /^\/trajectories\/?$/,
        params: { ...CHART_PARAMS, ...PAGE_PARAMS }
    },
    {
        // Only the values the site sends (src/lib/api.js): full=1, view=trajectory, limit 1–2000.
        pattern: /^\/api\/player\/[^/]+\/history\/?$/,
        params: {
            full: (value) => value === '1',
            view: (value) => value === 'trajectory',
            limit: (value) => /^[1-9]\d{0,3}$/.test(value) && Number(value) <= 2000
        }
    },
    {
        pattern: /^\/api\/player\/[^/]+\/seasons\/?$/,
        params: {}
    },
    {
        pattern: /^\/api\/player\/[^/]+\/compare\/?$/,
        params: {}
    },
    {
        pattern: /^\/api\/props\/?$/,
        params: {}
    },
    {
        pattern: /^\/api\/status\/?$/,
        params: {}
    }
];

function decodeKey(segment) {
    const [[key] = []] = new URLSearchParams(segment);
    return key ?? '';
}

/**
 * Canonicalize only `?asof=` on a URL (leaving every other query parameter untouched), or null
 * when nothing would change. Used for SvelteKit client-navigation data requests so out-of-range
 * and offseason dates redirect identically to direct document requests (#1175).
 */
export function canonicalizeAsOfUrl(url, options = {}) {
    if (!url.search || !url.searchParams.has(AS_OF_PARAM)) return null;
    return canonicalizeSegments(url, { [AS_OF_PARAM]: PAGE_PARAMS[AS_OF_PARAM] }, options, { keepUnknown: true });
}

/**
 * The URL with only its route's allowed parameters (and any out-of-range or offseason ?asof=
 * dropped or canonicalized, #1175), or null when nothing would change. Kept parameters stay
 * byte-for-byte as sent unless canonicalized; the first of a repeated parameter is the one the
 * page reads, so later copies are dropped.
 */
export function allowlistedUrl(url, options = {}) {
    const rule = RULES.find(({ pattern }) => pattern.test(url.pathname));
    if (!url.search) return null;
    if (!rule) {
        // Date-aware routes without a full parameter rule (/lab, /rewind) still bound ?asof= so
        // arbitrary dates cannot reach getPlayersAsOf on Supabase (#1175).
        if (!isDateAwarePath(url.pathname) || !url.searchParams.has(AS_OF_PARAM)) return null;
        return canonicalizeSegments(url, { [AS_OF_PARAM]: PAGE_PARAMS[AS_OF_PARAM] }, options, { keepUnknown: true });
    }
    return canonicalizeSegments(url, rule.params, options, { keepUnknown: false });
}

function canonicalizeSegments(url, params, options, { keepUnknown }) {
    const kept = [];
    const seen = new Set();
    let changed = false;
    for (const segment of url.search.slice(1).split('&')) {
        const key = segment ? decodeKey(segment) : '';
        const accepts = Object.hasOwn(params, key) ? params[key] : null;
        if (!accepts) {
            if (keepUnknown) {
                kept.push(segment);
            } else {
                changed = true;
            }
            continue;
        }
        if (seen.has(key)) {
            changed = true;
            continue;
        }
        const value = new URLSearchParams(segment).get(key) ?? '';
        const verdict = accepts(value, options);
        if (!verdict) {
            changed = true;
            continue;
        }
        seen.add(key);
        if (typeof verdict === 'string' && verdict !== value) {
            changed = true;
            kept.push(`${encodeURIComponent(key)}=${encodeURIComponent(verdict)}`);
        } else {
            kept.push(segment);
        }
    }
    if (!changed) return null;

    const next = new URL(url.href);
    next.search = kept.length > 0 ? `?${kept.join('&')}` : '';
    return next;
}

/** A redirect the CDN keeps (until the next deploy) while browsers re-check it. */
export function allowlistRedirect(url) {
    const edge = 'public, s-maxage=86400';
    return new Response(null, {
        status: 301,
        headers: {
            location: `${url.pathname}${url.search}`,
            'cache-control': 'public, max-age=0, must-revalidate',
            'cdn-cache-control': edge,
            'vercel-cdn-cache-control': edge
        }
    });
}
