import { careerShareMetadata } from '$lib/server/charts/share.js';
import { setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getPlayerNames } from '$lib/server/supabase.js';
import { staticRelease } from '$lib/server/release/source.js';
import { newsPlayers } from '$lib/utils/trending.js';

// The server only adds the link-preview metadata (player names, cached per player rather than
// per combination); the browser loads the careers from the cached per-player endpoints. Each
// distinct URL is cached at the edge for a day (#945). The nightly publish redeploys the site,
// which clears that cache; without a publish, the news players can lead for up to a day after
// the file goes stale.
const TRAJECTORIES_PAGE_CACHE = {
    edgeSMaxAge: 86400,
    swr: 86400,
    sie: 86400
};

export async function load({ url, setHeaders }) {
    setEdgeCache(setHeaders, TRAJECTORIES_PAGE_CACHE);
    const release = staticRelease();
    const trending = release?.index.shared.trending ? await release.shared('trending') : null;
    return { newsPlayers: newsPlayers(trending), social: await careerShareMetadata(url, { lookupNames: getPlayerNames }) };
}
