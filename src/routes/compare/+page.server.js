import { setEdgeCache } from '$lib/server/cacheHeaders.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1']
};

// The page is a shell: the browser loads each player from the cached per-player endpoints
// (/api/player/[id]/history and /seasons), so a /compare URL never reads the database and every
// combination of ids shares the same cached players.
const COMPARE_PAGE_CACHE = {
    edgeSMaxAge: 86400,
    swr: 86400,
    sie: 86400
};

export function load({ setHeaders }) {
    setEdgeCache(setHeaders, COMPARE_PAGE_CACHE);
    return {};
}
