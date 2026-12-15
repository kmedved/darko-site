// Browsers keep a page or response for five minutes before asking again (#945). Longer is not
// safe yet: a page held across the nightly redeploy can name script files the new deployment no
// longer serves. Elo voting's endpoints send `no-store` and never come through here.
export const BROWSER_MAX_AGE = 300;

// For pages and endpoints whose data changes only with the nightly publish. That publish (and
// each WOWY publish) redeploys the site, which empties the edge cache, so 24 hours only bounds a
// cached copy if a redeploy fails.
export const DAILY_EDGE_CACHE = Object.freeze({ edgeSMaxAge: 86_400, swr: 86_400, sie: 86_400 });

export function setEdgeCache(
    setHeaders,
    {
        browserMaxAge = BROWSER_MAX_AGE,
        edgeSMaxAge = 3600,
        swr = 86400,
        sie = 86400
    } = {}
) {
    const browser = `public, max-age=${browserMaxAge}${browserMaxAge === 0 ? ', must-revalidate' : ''}`;
    const edge = `public, s-maxage=${edgeSMaxAge}, stale-while-revalidate=${swr}, stale-if-error=${sie}`;

    setHeaders({
        'cache-control': browser,
        'cdn-cache-control': edge,
        'vercel-cdn-cache-control': edge
    });
}
