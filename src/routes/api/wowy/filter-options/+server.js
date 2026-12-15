import { json } from '@sveltejs/kit';
import { getWowyAllTimeFilterOptions } from '$lib/server/supabase.js';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';

export async function GET({ url, setHeaders }) {
    const ratingMode = url.searchParams.get('rating') === 'adjusted' ? 'adjusted' : 'average';
    const options = await getWowyAllTimeFilterOptions(ratingMode);
    // The choices change only when WOWY is republished.
    setEdgeCache(setHeaders, DAILY_EDGE_CACHE);
    return json(options);
}
