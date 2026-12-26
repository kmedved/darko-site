import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getLatestGameDate } from '$lib/server/daily.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';
import { getPlayersIndex } from '$lib/server/supabase.js';
import { sitemapXml } from '$lib/utils/sitemap.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1']
};

export async function GET({ setHeaders }) {
    setEdgeCache(setHeaders, DAILY_EDGE_CACHE);
    const [players, ratingsThrough] = await Promise.all([
        getPlayersIndex(),
        getLatestGameDate().catch(partialFallback(null))
    ]);
    return new Response(sitemapXml({ players, ratingsThrough }), { headers: { 'content-type': 'application/xml' } });
}
