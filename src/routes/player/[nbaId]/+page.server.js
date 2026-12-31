import { careerShareMetadata } from '$lib/server/charts/share.js';
import { setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getPlayerComps } from '$lib/server/comps.js';
import { getLatestGameDate, getPlayerSeasons } from '$lib/server/daily.js';
import { partialFallback } from '$lib/server/edgeCacheGuard.js';
import { getPaceImpact } from '$lib/server/paceImpact.js';
import { getLateClockShare } from '$lib/server/lateClockShare.js';
import { getCareerArcsDirectory } from '$lib/server/careerArcs.js';
import { error } from '@sveltejs/kit';
import { PLAYER_HISTORY_CACHE, loadPlayerPageData, parsePlayerRouteId } from '$lib/server/playerPage.js';
import { staticRelease } from '$lib/server/release/source.js';
import { packRows } from '$lib/utils/columnar.js';
import { getActivePlayers, getFullPlayerProfileHistory, MAX_FULL_HISTORY_ROWS } from '$lib/server/supabase.js';
import { currentPlayerComps } from '$lib/utils/currentPlayerComps.js';
import { dpmRank } from '$lib/utils/playerProfile.js';
import { playerPercentiles } from '$lib/utils/playerPercentiles.js';
import { isBurnInRow } from '$lib/utils/historyBurnIn.js';
import { profileShellRows } from '$lib/utils/profileShell.js';
import { AS_OF_PARAM, parseAsOfDate } from '$lib/utils/timeMachine.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1'],
    maxDuration: 60
};

export async function load({ params, url, setHeaders }) {
    // Comps and seasons are side panels: without them the page still loads, and that partial page
    // is kept at the edge only briefly, so a later visit tries again (#945).
    const nbaId = parsePlayerRouteId(params.nbaId);
    const release = staticRelease();
    if (release) return loadFromRelease(release, nbaId, setHeaders, parseAsOfDate(url.searchParams.get(AS_OF_PARAM)));
    const sidePanel = (label, promise) => promise.catch(partialFallback([], `player ${label}`));
    const active = sidePanel('active players', getActivePlayers());
    const comps = sidePanel('comps', getPlayerComps(nbaId));
    const seasons = sidePanel('seasons', getPlayerSeasons(nbaId).then((rows) => rows ?? []));
    // The date the percentiles are stamped with; without it they fall back to the row's own.
    const ratingsThrough = getLatestGameDate().catch(partialFallback(null));
    const careerArcsDir = getCareerArcsDirectory().catch(partialFallback(null));
    const { historyRows: rawHistoryRows, ...page } = await loadPlayerPageData({
        nbaIdParam: params.nbaId,
        setHeaders,
        setCacheHeaders: setEdgeCache,
        loadFullHistory: (nbaId) =>
            getFullPlayerProfileHistory(nbaId, {
                maxRows: MAX_FULL_HISTORY_ROWS
            })
    });
    let historyRows = rawHistoryRows, displayedPlayer = page.playerInfo;
    if (historyRows.some(isBurnInRow) || isBurnInRow(page.playerInfo)) {
        const { blendHistoricalDpm, blendHistoricalRows } = await import('$lib/server/wowy1997.js');
        historyRows = blendHistoricalRows(historyRows);
        displayedPlayer = blendHistoricalDpm(page.playerInfo);
    }
    // The career history ships column by column; the page rebuilds the rows.
    const shareUrl = new URL(`/player/${nbaId}?ids=${nbaId}`, 'https://www.darko.app');
    const social = await careerShareMetadata(shareUrl, { title: `${page.playerInfo.player_name} — DARKO`, description: `Explore ${page.playerInfo.player_name}'s DARKO NBA ratings and career history.` });
    social.url = `https://www.darko.app/player/${nbaId}`;
    return {
        ...page, social,
        playerInfo: displayedPlayer,
        history: packRows(historyRows),
        comps: await comps,
        seasons: await seasons,
        currentComps: currentPlayerComps(page.playerInfo, await active),
        dpmRank: dpmRank(nbaId, await active),
        // Ranked here against the list already loaded, not by the browser downloading it (#945).
        percentiles: playerPercentiles(displayedPlayer, await active),
        lateClockShare: null,
        careerArc: (await careerArcsDir)?.byNbaId.get(nbaId) ?? null,
        careerArcMeta: (await careerArcsDir)?.metadata ?? null,
        ratingsThrough: await ratingsThrough
    };
}

/**
 * The same page from the static release (#975 Phase 2.2): the player's panel holds what the page's
 * side panels read (the displayed snapshot, comps, seasons, current comps, rank and percentiles,
 * worked out by these same readers when the release was built), and the history rows its first
 * render reads (profileShell.js). The browser loads the full profile view from the release's career
 * file itself (Phase 2.2b), so a crawler gets every rating in a page of a few dozen kilobytes. Only
 * a Time Machine date needs the career here, for its own row (#1174). No database read.
 */
async function loadFromRelease(release, nbaId, setHeaders, asOf) {
    setEdgeCache(setHeaders, PLAYER_HISTORY_CACHE);
    const [panel, career, daily, paceImpact, lateClock, careerArcsDir] = await Promise.all([
        release.panel(nbaId),
        asOf ? release.career(nbaId) : null,
        release.shared('daily'),
        getPaceImpact().catch(partialFallback(null)),
        getLateClockShare().catch(partialFallback(null)),
        getCareerArcsDirectory().catch(partialFallback(null))
    ]);
    if (!panel?.history.values[0]?.length) error(404, `Player ${nbaId} not found`);
    const name = panel.playerInfo?.player_name;
    const shareUrl = new URL(`/player/${nbaId}?ids=${nbaId}`, 'https://www.darko.app');
    const social = await careerShareMetadata(shareUrl, { title: `${name} — DARKO`, description: `Explore ${name}'s DARKO NBA ratings and career history.` });
    social.url = `https://www.darko.app/player/${nbaId}`;
    const lateClockEntry = lateClock?.players.get(nbaId) ?? null;
    return {
        nbaId,
        playerInfo: panel.playerInfo,
        historyMeta: panel.historyMeta,
        social,
        history: career ? packRows(profileShellRows(career.profile, { asOf })) : panel.history,
        historyComplete: false,
        // Which release this page came from, so a tab reading an older one reloads rather than mix.
        releaseId: release.index.releaseId,
        paceImpact: paceImpact?.get(nbaId) ?? null,
        lateClockShare: lateClockEntry
            ? {
                  season: lateClock.season,
                  through: lateClock.through,
                  priorShare: lateClock.priorShare,
                  priorWeight: lateClock.priorWeight,
                  ...lateClockEntry
              }
            : null,
        careerArc: careerArcsDir?.byNbaId.get(nbaId) ?? null,
        careerArcMeta: careerArcsDir?.metadata ?? null,
        comps: panel.comps,
        seasons: panel.seasons,
        currentComps: panel.currentComps,
        dpmRank: panel.dpmRank,
        percentiles: panel.percentiles,
        hasWowy: Boolean(release.index.wowy?.players?.[String(nbaId)]),
        ratingsThrough: daily.ratingsThrough ?? null
    };
}
