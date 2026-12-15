import { AsyncLocalStorage } from 'node:async_hooks';

// What the edge may keep of a response, decided once it is rendered (#945).
//
// - Failed: SvelteKit answers a client navigation whose load threw (`__data.json`) with HTTP 200
//   and an error node, and applies the load's `setHeaders` to it, so a database timeout after
//   `setEdgeCache` would pin the error at the edge for a day. `handleError` marks such requests,
//   and they, like any 5xx, go out with `private, no-store`.
// - Partial: a page that rendered without a part it couldn't read (a side panel, a date label)
//   is kept at the edge for only a few minutes, so a later visit tries the read again. Not
//   no-store: if a read failed on every request, the page would lose its edge cache altogether
//   and every visit would reach the database.
// - HTML documents always revalidate in the browser. A document held across the nightly
//   redeploy names script files the new deployment no longer serves; data and API responses
//   keep the browser cache `setEdgeCache` gives them.

export const PARTIAL_EDGE_CACHE = 'public, s-maxage=300, stale-while-revalidate=60';
const REVALIDATE = 'public, max-age=0, must-revalidate';

const failed = new WeakSet();
const partial = new WeakSet();
const requestScope = new AsyncLocalStorage();

/** Keep this request's response out of every cache. `locals` is the request's `event.locals`. */
export function skipEdgeCache(locals) {
    if (locals && typeof locals === 'object') failed.add(locals);
}

/** Run the request (the hook's `resolve`) so a read anywhere inside it can mark it partial. */
export function withEdgeCacheScope(locals, fn) {
    return requestScope.run(locals, fn);
}

/** The request being rendered rendered without one of its parts. */
export function markPartialRender() {
    const locals = requestScope.getStore();
    if (locals && typeof locals === 'object') partial.add(locals);
}

/**
 * A `.catch` handler for a part the page can do without: it renders with `fallback`, and the
 * response is kept at the edge only briefly. `getLatestGameDate().catch(partialFallback(null))`.
 */
export function partialFallback(fallback, label = null) {
    return (error) => {
        if (label) console.error(`${label} failed`, error);
        markPartialRender();
        return fallback;
    };
}

function edit(response, change) {
    try {
        change(response.headers);
        return response;
    } catch {
        // A response with immutable headers (from fetch, or Response.redirect) is copied instead.
        const headers = new Headers(response.headers);
        change(headers);
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
}

/** The response with the cache headers its outcome allows. */
export function finalizeCacheHeaders(locals, response, { isDataRequest = false } = {}) {
    const known = locals && typeof locals === 'object';
    if (response.status >= 500 || (known && failed.has(locals))) {
        return edit(response, (headers) => {
            headers.set('cache-control', 'private, no-store');
            headers.delete('cdn-cache-control');
            headers.delete('vercel-cdn-cache-control');
        });
    }
    if (!response.headers.has('vercel-cdn-cache-control')) return response;
    const isPartial = known && partial.has(locals);
    const isDocument = !isDataRequest && (response.headers.get('content-type') ?? '').startsWith('text/html');
    if (!isPartial && !isDocument) return response;
    return edit(response, (headers) => {
        if (isPartial) {
            headers.set('cdn-cache-control', PARTIAL_EDGE_CACHE);
            headers.set('vercel-cdn-cache-control', PARTIAL_EDGE_CACHE);
        }
        headers.set('cache-control', REVALIDATE);
    });
}
