import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getLatestGameDate } from '$lib/server/daily.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';
import { chartSpecFromUrl } from '$lib/server/charts/schema.js';
import { careerChartLinks } from '$lib/utils/careerChartSpec.js';

// The page reads only the latest game date and its own ?chart= link, so each URL is cached for a
// day (#945); a new ?chart= is its own cached copy.
export async function load({ url, setHeaders }) {
  setEdgeCache(setHeaders, DAILY_EDGE_CACHE);
  let chart = null, chartInvalid = false;
  if (url.searchParams.has('chart')) {
    try { chart = careerChartLinks(chartSpecFromUrl(url.searchParams.get('chart'))); }
    catch { chartInvalid = true; }
  }
  const datasetAsOf = await getLatestGameDate().catch(partialFallback(null));
  const sample = careerChartLinks(chartSpecFromUrl('https://www.darko.app/trajectories?ids=1628369,202331&scale=age&display=modern'));
  return { datasetAsOf, chart, chartInvalid, sample };
}
