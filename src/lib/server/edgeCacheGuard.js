// Never keep a failed or degraded render at the edge (#945).
//
// SvelteKit answers a client navigation whose load failed (`__data.json`) with HTTP 200 and an
// error node, and it applies the load's `setHeaders` to that response too. A page that set its
// 24-hour edge cache before a database read timed out would otherwise pin the error in the CDN
// until the next redeploy. `handleError` marks every request that hit an unexpected error; a load
// that renders without one of its parts (a side panel whose read failed) marks itself. The request
// hook then sends such responses, and any 5xx, with `private, no-store`.

const skipped = new WeakSet();

/** Keep this request's response out of every cache. `locals` is the request's `event.locals`. */
export function skipEdgeCache(locals) {
    if (locals && typeof locals === 'object') skipped.add(locals);
}

export function isEdgeCacheSkipped(locals) {
    return Boolean(locals && typeof locals === 'object' && skipped.has(locals));
}

/** The response with its edge and browser caching replaced by `private, no-store`. */
export function withoutEdgeCache(response) {
    const strip = (headers) => {
        headers.set('cache-control', 'private, no-store');
        headers.delete('cdn-cache-control');
        headers.delete('vercel-cdn-cache-control');
    };
    try {
        strip(response.headers);
        return response;
    } catch {
        // A response with immutable headers (from fetch, or Response.redirect) is copied instead.
        const headers = new Headers(response.headers);
        strip(headers);
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
}

/** Whether a finished response may keep the cache headers its route set. */
export function mayCacheResponse(locals, response) {
    return response.status < 500 && !isEdgeCacheSkipped(locals);
}
