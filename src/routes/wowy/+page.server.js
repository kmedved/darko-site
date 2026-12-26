import {
    getActiveWowyPlayers,
    getWowyAdjustedAllTimePage,
    getWowyAdjustedSeasonPlayers,
    getWowyLeaderboardSeasons,
    getWowyPublication,
    getWowySeasonAdjustedPublication
} from '$lib/server/supabase.js';
import { DAILY_EDGE_CACHE, setEdgeCache } from '$lib/server/cacheHeaders.js';
import { pageShareMetadata } from '$lib/server/charts/share.js';
import {
    ADJUSTED_SEASON_FLOOR,
    filterWowyAdjustedSeasons
} from '$lib/utils/wowySeasons.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1'],
    maxDuration: 60
};

// The leaderboard shows Season-Adjusted WOWY only: all time, or one season within the published
// Season-Adjusted span (season_adjusted_from through wowy_season_adjusted_publication.season_through).
// Current keeps the latest observed game-level ratings. Links from before (?rating=average, or a
// season without adjusted ratings) open the all-time table instead.
export async function load({ url, setHeaders }) {
    prefetchRequestedPlayers(url);
    const [publishedSeasons, publication, adjustedPublication] = await Promise.all([
        getWowyLeaderboardSeasons(),
        getWowyPublication(),
        getWowySeasonAdjustedPublication()
    ]);
    const seasons = filterWowyAdjustedSeasons(
        publishedSeasons,
        publication,
        adjustedPublication
    );
    const requestedSeasonValue = url.searchParams.get('season');
    const requestedSeason = parseSeasonEndYear(requestedSeasonValue);
    const selectedSeason = seasons.includes(requestedSeason) ? requestedSeason : null;
    const unavailableSeason =
        requestedSeason !== null && !seasons.includes(requestedSeason)
            ? requestedSeason
            : null;
    const requestedCurrent =
        url.searchParams.get('view') === 'current' ||
        (typeof requestedSeasonValue === 'string' && requestedSeasonValue.trim() === 'current');
    const selectedView = selectedSeason !== null
        ? 'season'
        : requestedCurrent
            ? 'current'
            : 'all-time';
    let players;
    let allTimeTotal = null;
    let allTimeHasMore = false;

    if (selectedView === 'season') {
        players = await getWowyAdjustedSeasonPlayers(selectedSeason);
    } else if (selectedView === 'current') {
        players = await getActiveWowyPlayers();
    } else {
        const page = await getWowyAdjustedAllTimePage();
        players = page.players;
        allTimeTotal = page.totalCount;
        allTimeHasMore = page.hasMore;
    }

    // WOWY publishes redeploy the site too (nba_darko pipeline_scripts/publish/wowy/site_cache.py).
    setEdgeCache(setHeaders, DAILY_EDGE_CACHE);

    return {
        players,
        publication,
        // The published table this view's ratings come from: Season-Adjusted, or the Daily for Current.
        ratingsPublication: selectedView === 'current' ? publication : adjustedPublication,
        social: pageShareMetadata(url),
        seasons,
        selectedSeason,
        unavailableSeason,
        selectedView,
        // A team code (or, for Current, a team name) to filter by, from a clicked team.
        selectedTeam: parseTeamParam(url.searchParams.get('team')),
        allTimeTotal,
        allTimeHasMore
    };
}

// Start the player query the URL asks for alongside the season list and publication, rather than
// after them, so a cold load waits for one round of database calls instead of two. The checks in
// load() still decide what is shown; the matching call there reuses this in-flight request.
function prefetchRequestedPlayers(url) {
    const seasonValue = url.searchParams.get('season');
    const season = parseSeasonEndYear(seasonValue);
    let request;
    if (season !== null) {
        if (season < ADJUSTED_SEASON_FLOOR || season > new Date().getUTCFullYear() + 1) return;
        request = getWowyAdjustedSeasonPlayers(season);
    } else if (url.searchParams.get('view') === 'current' || seasonValue?.trim() === 'current') {
        request = getActiveWowyPlayers();
    } else {
        request = getWowyAdjustedAllTimePage();
    }
    request.catch(() => {});
}

function parseSeasonEndYear(value) {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!/^\d{4}$/.test(normalized)) return null;

    const season = Number.parseInt(normalized, 10);
    return Number.isInteger(season) ? season : null;
}

function parseTeamParam(value) {
    const normalized = typeof value === 'string' ? value.trim() : '';
    return normalized && normalized.length <= 60 ? normalized : null;
}
