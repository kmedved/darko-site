import { error } from '@sveltejs/kit';

import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getLatestGameDate } from '$lib/server/daily.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';
import { getTeamPageData } from '$lib/server/supabase.js';
import { knownTeamName } from '$lib/utils/teamRouteUtils.js';

export const TEAM_PAGE_CACHE = DAILY_EDGE_CACHE;

export function setTeamPageCacheHeaders(setHeaders) {
    setEdgeCache(setHeaders, TEAM_PAGE_CACHE);
}

export function resolveTeamPageName(rawTeamParam, normalizeTeamParam) {
    const teamName = normalizeTeamParam(rawTeamParam || '').trim();
    if (!teamName) {
        throw error(400, 'Team not specified');
    }

    const known = knownTeamName(teamName);
    if (!known) {
        throw error(404, 'Team not found');
    }
    return known;
}

export async function getTeamPagePayload({
    rawTeamParam,
    normalizeTeamParam
}) {
    const teamName = resolveTeamPageName(rawTeamParam, normalizeTeamParam);
    // The rating says how fresh it is (the last game in the published updates); a date that can't
    // be read leaves the label off rather than failing the page.
    const [teamData, ratingsThrough] = await Promise.all([
        getTeamPageData(teamName),
        getLatestGameDate().catch(partialFallback(null))
    ]);

    return {
        teamName,
        ...teamData,
        ratingsThrough
    };
}

export async function loadTeamPageData({
    rawTeamParam,
    normalizeTeamParam,
    setHeaders
}) {
    setTeamPageCacheHeaders(setHeaders);

    return getTeamPagePayload({
        rawTeamParam,
        normalizeTeamParam
    });
}
