import { CHART_QUERY_KEYS } from '../utils/careerChartSpec.js';
import { DISPLAY_VIEW_QUERY_KEY, LEGACY_DISPLAY_VIEW_QUERY_KEY, isDisplayView } from '../displayMode.js';
import { AS_OF_PARAM } from '../utils/timeMachine.js';

// Query strings on the routes that read the most data (#945). The CDN caches each distinct URL
// separately, so every unknown parameter (or a junk value) would be a fresh render and a fresh
// set of database reads. On these routes anything not listed is dropped with one cached
// redirect. A feature that adds a parameter to one of these routes must add it here.

const isCalendarDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const anyValue = () => true;

// Every page keeps the Time Machine date (carried across navigation by +layout.svelte) and the
// display-view preview (?display=, legacy ?view=).
const PAGE_PARAMS = {
    [AS_OF_PARAM]: isCalendarDate,
    [DISPLAY_VIEW_QUERY_KEY]: isDisplayView,
    [LEGACY_DISPLAY_VIEW_QUERY_KEY]: isDisplayView
};

// Career-chart sharing parameters: a player link carrying them opens as that player's chart
// in the assistant (chartSpecFromUrl), so they stay.
const CHART_PARAMS = Object.fromEntries(CHART_QUERY_KEYS.map((key) => [key, anyValue]));

const RULES = [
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
    }
];

function decodeKey(segment) {
    const [[key] = []] = new URLSearchParams(segment);
    return key ?? '';
}

/**
 * The URL with only its route's allowed parameters, or null when nothing would change (or the
 * route has no rule). Kept parameters stay byte-for-byte as sent; the first of a repeated
 * parameter is the one the page reads, so later copies are dropped.
 */
export function allowlistedUrl(url) {
    const rule = RULES.find(({ pattern }) => pattern.test(url.pathname));
    if (!rule || !url.search) return null;

    const kept = [];
    const seen = new Set();
    let dropped = false;
    for (const segment of url.search.slice(1).split('&')) {
        const key = segment ? decodeKey(segment) : '';
        const accepts = Object.hasOwn(rule.params, key) ? rule.params[key] : null;
        const value = accepts ? new URLSearchParams(segment).get(key) : null;
        if (!accepts || seen.has(key) || !accepts(value ?? '')) {
            dropped = true;
            continue;
        }
        seen.add(key);
        kept.push(segment);
    }
    if (!dropped) return null;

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
