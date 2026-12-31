import { error, json } from '@sveltejs/kit';

import { setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getCareerArcsPlayer } from '$lib/server/careerArcs.js';
import { parseCareerArcsPlayerKey } from '$lib/utils/careerArcs.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1']
};

const CAREER_ARCS_CACHE = Object.freeze({ edgeSMaxAge: 3600, swr: 86400, sie: 86400 });

export async function GET({ params, setHeaders }) {
    const key = parseCareerArcsPlayerKey(params.key);
    if (!key) error(400, 'Invalid Career Arcs player key');
    const payload = await getCareerArcsPlayer(key);
    if (!payload) error(404, `Career Arcs projection not found for ${key}`);
    setEdgeCache(setHeaders, CAREER_ARCS_CACHE);
    return json(payload);
}
