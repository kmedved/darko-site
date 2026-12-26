import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    filterWowyAdjustedSeasons,
    resolveWowyAdjustedSeasonBounds
} from '../src/lib/utils/wowySeasons.js';

const WOWY_PAGE = 'src/routes/wowy/+page.svelte';
const WOWY_PAGE_SERVER = 'src/routes/wowy/+page.server.js';
const WOWY_ALL_TIME_API = 'src/routes/api/wowy/all-time/+server.js';

async function read(file) {
    return fs.readFile(path.resolve(process.cwd(), file), 'utf8');
}

test('WOWY leaderboard loader serves Season-Adjusted ratings, Current, and URL-selected seasons', async () => {
    const contents = await read(WOWY_PAGE_SERVER);

    assert.match(contents, /getActiveWowyPlayers/);
    assert.match(contents, /getWowyAdjustedAllTimePage/);
    assert.match(contents, /getWowyAdjustedSeasonPlayers/);
    assert.match(contents, /getWowyLeaderboardSeasons/);
    assert.match(contents, /getWowyPublication/);
    assert.match(contents, /getWowySeasonAdjustedPublication/);
    // The leaderboard no longer offers the unweighted season averages.
    assert.doesNotMatch(contents, /getWowyAllTimePage\b/);
    assert.doesNotMatch(contents, /getWowySeasonPlayers\b/);
    assert.doesNotMatch(contents, /searchParams\.get\('rating'\)/);
    assert.match(contents, /load\(\{ url, setHeaders \}\)/);
    assert.match(
        contents,
        /Promise\.all\(\[\s*getWowyLeaderboardSeasons\(\),\s*getWowyPublication\(\),\s*getWowySeasonAdjustedPublication\(\)\s*\]\)/s
    );
    assert.match(
        contents,
        /const seasons = filterWowyAdjustedSeasons\(\s*publishedSeasons,\s*publication,\s*adjustedPublication\s*\);/s
    );
    assert.match(contents, /url\.searchParams\.get\('season'\)/);
    assert.match(contents, /seasons\.includes\(requestedSeason\)/);
    assert.match(contents, /const unavailableSeason =\s*requestedSeason !== null && !seasons\.includes\(requestedSeason\)\s*\? requestedSeason\s*: null;/);
    assert.match(contents, /unavailableSeason,/);
    assert.match(contents, /url\.searchParams\.get\('view'\) === 'current'/);
    assert.match(contents, /requestedSeasonValue\.trim\(\) === 'current'/);
    assert.match(contents, /const selectedView = selectedSeason !== null/);
    assert.match(contents, /players = await getWowyAdjustedSeasonPlayers\(selectedSeason\);/);
    assert.match(contents, /players = await getActiveWowyPlayers\(\);/);
    assert.match(contents, /const page = await getWowyAdjustedAllTimePage\(\);/);
    assert.match(contents, /allTimeTotal = page\.totalCount/);
    assert.match(contents, /allTimeHasMore = page\.hasMore/);
    // A clicked team arrives as ?team= and the page filters to it.
    assert.match(contents, /selectedTeam: parseTeamParam\(url\.searchParams\.get\('team'\)\)/);
    // A day at the edge (#945): each WOWY publish redeploys the site, which empties the cache.
    assert.match(contents, /setEdgeCache\(setHeaders, DAILY_EDGE_CACHE\);/);
});

test('WOWY leaderboard shows Season-Adjusted ratings by season, all time, and Current', async () => {
    const contents = await read(WOWY_PAGE);

    assert.match(contents, /import \{ goto, replaceState \} from '\$app\/navigation';/);
    assert.match(contents, /formatSeasonEndYearLabel/);
    assert.match(contents, /data\.selectedView === 'all-time'/);
    assert.match(contents, /const hasAllTimeRanks/);
    assert.match(contents, /return hasAllTimeRanks \? 'all-time' : 'current';/);
    assert.match(contents, /const isAllTimeView/);
    assert.match(contents, /WOWY RAPM ratings for NBA player-seasons since 1977-78\./);
    assert.match(contents, /Every modeled player-season since 1977-78\./);
    assert.doesNotMatch(contents, /const pageDescription = \$derived\([\s\S]*?loaded 100 at a time/);
    assert.doesNotMatch(contents, /const viewStatusDetail = \$derived\([\s\S]*?loaded 100 at a time/);
    assert.match(contents, /<title>WOWY RAPM — DARKO<\/title>/);
    assert.doesNotMatch(contents, /<title>WOWY RAPM — DARKO DPM<\/title>/);
    assert.match(contents, /<PageHeader id="wowy-title" eyebrow="Game-level impact"/);
    assert.match(contents, /<PageHeader id="wowy-title" eyebrow="Season impact"/);
    assert.match(contents, /Every WOWY RAPM player-season/);
    assert.match(contents, /'All-time seasons'/);
    assert.match(contents, /no default possession cutoff/);
    assert.match(contents, /<option value="all-time">All time<\/option>/);
    assert.match(contents, /<option value="current">Current<\/option>/);
    assert.match(contents, /Latest observed/);
    assert.match(contents, /isCurrentView[\s\S]*Latest observed WOWY RAPM ratings for current active NBA players/);
    assert.match(contents, /WOWY RAPM ratings for one NBA season/);
    assert.match(contents, /does not use DARKO projection rows/);
    assert.match(contents, /Current active players/);
    assert.match(contents, /id="wowy-season-filter"/);
    assert.match(contents, /data\.selectedSeason === null/);
    assert.match(contents, /params\.set\('view', 'current'\)/);
    assert.match(contents, /goto\(seasonHref\(event\.currentTarget\.value\), \{ keepFocus: true \}\);/);

    // Only the Season-Adjusted view is exposed: no rating toggle and no average or opening-game views.
    assert.doesNotMatch(contents, /wowy-rating-mode/);
    assert.doesNotMatch(contents, /<span>Average<\/span>/);
    assert.doesNotMatch(contents, /selectRatingMode|preloadRatingMode|isAdjustedRatings|selectedRatingMode/);
    assert.doesNotMatch(contents, /seasonAverageTableColumns|openingGameTableColumns|\ballTimeTableColumns\b/);
    assert.doesNotMatch(contents, /Avg WOWY RAPM|unweighted average|Opening-game snapshot/i);
    assert.doesNotMatch(contents, /isSeasonSummaryHistory|historicalSnapshotContext/);
    // With one kind of rating left, nothing on the page calls it "Adjusted".
    assert.doesNotMatch(contents.slice(contents.lastIndexOf('</script>')), /adjust/i);
    assert.doesNotMatch(contents, /(label|tooltip|header): '[^']*adjust/i);
    assert.doesNotMatch(contents, /adjusted seasons|adjusted ratings|'Season adjusted'|Season-Adjusted (WOWY|RAPM|player-season)/);

    // Seasons and teams are links: a season opens it, a team opens its season filtered to that team.
    assert.match(contents, /function playerSeasonHref\(player\)/);
    assert.match(contents, /function teamSeasonHref\(player, team\)/);
    assert.match(contents, /if \(team\) params\.set\('team', team\);/);
    assert.match(contents, /href=\{playerSeasonHref\(player\)\}/);
    assert.match(contents, /href=\{teamSeasonHref\(player, team\)\}/);
    assert.match(contents, /href=\{teamSeasonHref\(player, player\.team_name\)\}/);
    assert.match(contents, /class="wowy-filter-link"/);
    assert.match(contents, /teamFilter = team \?\? 'all';/);
    assert.match(contents, /const team = data\.selectedTeam;/);
    assert.match(contents, /replaceState\(url, \{\}\);/);

    assert.match(contents, /snapshot_context/);
    assert.match(contents, /team_code/);
    assert.match(contents, /team_codes/);
    assert.match(contents, /team_names/);
    assert.match(contents, /isHistoricalSeasonSummary/);
    assert.match(contents, /teamFilterValues/);
    assert.match(contents, /teamOptionEntries/);
    assert.match(contents, /if \(isHistoricalSeasonSummary\(player\)\)/);
    assert.match(contents, /wowy_rapm/);
    assert.match(contents, /wowy_orapm/);
    assert.match(contents, /wowy_drapm/);
    assert.match(contents, /exposure/);
    assert.match(contents, /career_game_num/);
    assert.match(contents, /season_games/);
    assert.match(contents, /leaderboard_rank/);
    assert.match(contents, /allTimeRank\(player, fallbackRank\)/);
    assert.match(contents, /function playerRowKey\(player\)/);
    assert.match(contents, /\{#each visiblePlayers as player, index \(playerRowKey\(player\)\)\}/);
    assert.match(contents, /formatPlayerSeason\(player\)/);
    assert.match(contents, /allTimeAdjustedTableColumns/);
    assert.match(contents, /label: 'Season'/);
    assert.match(contents, /label: 'Minutes'/);
    assert.match(contents, /label: 'BPM'/);
    assert.match(contents, /publication\.data_through/);
    assert.match(contents, /href="\/wowy\/about"/);
    assert.match(contents, /About WOWY RAPM/);
    assert.match(contents, /\/trajectories\?ids=\$\{encodeURIComponent\(player\.nba_id\)\}&metric=wowy_rapm/);
    assert.doesNotMatch(contents, /Final observed/i);
    assert.doesNotMatch(contents, /opening roster/i);
    assert.doesNotMatch(contents, /before that team’s opening game/i);
    assert.doesNotMatch(contents, /Observed leaders|leaderCards|buildLeaderCard|wowy-leader-/);
});

test('single-season Adjusted uses the same Minutes and BPM context as all-time', async () => {
    const contents = await read(WOWY_PAGE);
    const adjustedStart = contents.indexOf('const seasonAdjustedTableColumns');
    const adjustedEnd = contents.indexOf('const allTimeAdjustedTableColumns', adjustedStart);
    const adjustedColumns = contents.slice(adjustedStart, adjustedEnd);

    assert.ok(adjustedStart >= 0 && adjustedEnd > adjustedStart);
    assert.match(adjustedColumns, /label: 'WOWY RAPM'/);
    assert.match(adjustedColumns, /label: 'O-RAPM'/);
    assert.match(adjustedColumns, /label: 'D-RAPM'/);
    assert.match(adjustedColumns, /label: 'Minutes'/);
    assert.match(adjustedColumns, /label: 'BPM'/);
    assert.doesNotMatch(adjustedColumns, /label: 'Possessions'/);
    assert.doesNotMatch(adjustedColumns, /label: 'Games'/);
    assert.doesNotMatch(adjustedColumns, /label: 'Last game'/);
    assert.match(contents, /\{#if !isCurrentView\}/);

    // Current view distinguishes its rating label from Season views, renames Sample G -> Games,
    // and omits the Exposure column from the visible table and sort set.
    const currentColsStart = contents.indexOf('const currentTableColumns = [');
    const currentColsEnd = contents.indexOf('const seasonAdjustedTableColumns', currentColsStart);
    const currentCols = contents.slice(currentColsStart, currentColsEnd);
    assert.ok(currentColsStart >= 0 && currentColsEnd > currentColsStart);
    assert.match(currentCols, /label: 'Daily WOWY'/);
    assert.doesNotMatch(currentCols, /label: 'WOWY RAPM'/);
    assert.match(currentCols, /label: 'Games'/);
    assert.doesNotMatch(currentCols, /label: 'Sample G'/);
    assert.doesNotMatch(currentCols, /key: 'exposure'|label: 'Exposure'/);
    const currentSortMatch = contents.match(/const currentSortColumns = new Set\(\[([\s\S]*?)\]\);/);
    assert.ok(currentSortMatch);
    assert.doesNotMatch(currentSortMatch[1], /'exposure'/);
    assert.doesNotMatch(contents, /headers="wowy-column-exposure"/);
    assert.doesNotMatch(contents, /Exposure is shown without a cutoff/);
});

test('unavailable ?season=YYYY shows an accessible fallback notice with a Current link for future seasons', async () => {
    const contents = await read(WOWY_PAGE);

    assert.match(contents, /isAllTimeView && Number\.isInteger\(data\.unavailableSeason\)/);
    assert.match(contents, /const isFutureUnavailableSeason = \$derived/);
    assert.match(contents, /const isPreFloorUnavailableSeason = \$derived/);
    assert.match(contents, /<div class="wowy-season-notice" role="status">/);
    assert.match(contents, /Season ratings for <strong>\{unavailableSeasonLabel\}<\/strong> aren’t published yet — showing All time instead\./);
    assert.match(contents, /<a href=\{seasonHref\('current'\)\}>View Current daily ratings/);
    assert.match(contents, /Season ratings begin in \{earliestPublishedSeasonLabel\}, so <strong>\{unavailableSeasonLabel\}<\/strong> isn’t available as a season table — showing All time instead\./);
});

test('WOWY leaderboard supports sorting, filtering, loaded CSV export, and mobile table access', async () => {
    const contents = await read(WOWY_PAGE);
    const desktopColumnsStart = contents.indexOf('@media (hover: hover) and (pointer: fine) and (max-width: 980px)');
    const touchStart = contents.indexOf('/* Touch/mobile scroll mode */');
    const touchEnd = contents.indexOf('/* End touch/mobile scroll mode */');

    assert.match(contents, /getNextSortState/);
    assert.match(contents, /getSortedRows/);
    assert.equal(
        (contents.match(/aria-sort=\{getSortAriaValue\(sortColumn, sortDirection, column\.key\)\}/g) ?? []).length,
        2
    );
    assert.match(contents, /const seasonSortColumns = new Set/);
    assert.match(contents, /const allTimeSortColumns = new Set\(\[\.\.\.seasonSortColumns, 'season'\]\)/);
    assert.match(contents, /const currentSortColumns = new Set/);
    assert.match(contents, /const supportedSortColumns = view === 'all-time'/);
    assert.match(contents, /if \(!supportedSortColumns\.has\(sortColumn\)\)/);
    assert.match(contents, /sortColumn = 'wowy_rapm';/);
    assert.match(contents, /sortDirection = 'desc';/);
    assert.match(contents, /setTeamFilter/);
    assert.match(contents, /const positionOptions = \[/);
    assert.match(contents, /\{ value: 'G', label: 'Guards' \}/);
    assert.match(contents, /\{ value: 'F', label: 'Forwards' \}/);
    assert.match(contents, /\{ value: 'C', label: 'Centers' \}/);
    assert.match(contents, /let positionFilter = \$state\('all'\);/);
    assert.match(contents, /const activePositionFilter = \$derived/);
    assert.match(contents, /function playerFilterPosition\(player\)/);
    assert.match(contents, /player\?\.filter_position \?\? player\?\.position/);
    assert.match(contents, /function playerMatchesPosition\(player, positionGroup\)/);
    assert.match(contents, /split\('-'\)\.includes\(positionGroup\)/);
    assert.match(contents, /setPositionFilter/);
    assert.match(contents, /id="wowy-position-filter"/);
    assert.match(contents, /<option value="all">All positions<\/option>/);
    assert.match(contents, /let minHeight = \$state\(''\);/);
    assert.match(contents, /let maxHeight = \$state\(''\);/);
    assert.match(contents, /const heightOptions = \$derived\.by/);
    assert.match(contents, /function playerHeightInches\(player\)/);
    assert.match(contents, /player\?\.height_inches \?\? player\?\.height/);
    assert.match(contents, /height !== null && height > 0/);
    assert.match(contents, /function matchesHeightRange\(player, minimum, maximum\)/);
    assert.match(contents, /if \(minimum === null && maximum === null\) return true;/);
    assert.match(contents, /if \(height === null\) return false;/);
    assert.match(contents, /function formatHeightLabel\(value\)/);
    assert.match(contents, /function setHeightFilter\(bound, value\)/);
    assert.match(contents, /function clearHeightFilters\(\)/);
    assert.match(contents, /let minPossessions = \$state\(''\);/);
    assert.match(contents, /let maxPossessions = \$state\(''\);/);
    assert.match(contents, /function playerSeasonPossessions\(player\)/);
    assert.match(contents, /function matchesPossessionRange\(player, minimum, maximum\)/);
    assert.match(contents, /function setPossessionFilter\(bound, value\)/);
    assert.match(contents, /function clearPossessionFilters\(\)/);
    assert.match(contents, /<details class="wowy-advanced-filters">/);
    assert.match(contents, /<summary>[\s\S]*Advanced filters/);
    assert.match(contents, /id="wowy-min-height-filter"/);
    assert.match(contents, /id="wowy-max-height-filter"/);
    assert.match(contents, /id="wowy-min-possessions-filter"/);
    assert.match(contents, /id="wowy-max-possessions-filter"/);
    assert.match(contents, /Includes regular-season and playoff possessions/);
    assert.match(contents, /<option value="">No minimum<\/option>/);
    assert.match(contents, /<option value="">No maximum<\/option>/);
    assert.match(contents, /Players without a recorded height are excluded only when a bound is set/);
    assert.match(contents, /const filters = readWowyFilters\(params\);[\s\S]*positionFilter = filters\.pos;[\s\S]*minHeight = filters\.min_height;[\s\S]*maxHeight = filters\.max_height;/);
    assert.match(contents, /setSearchQuery/);
    assert.match(contents, /const ALL_TIME_BATCH_SIZE = 100;/);
    assert.match(contents, /function loadAllTimePage/);
    assert.match(contents, /fetch\(buildAllTimeRequestUrl\(offset\)\)/);
    assert.match(contents, /Load \$\{ALL_TIME_BATCH_SIZE\} more/);
    assert.match(contents, /allTimePlayers\.length\.toLocaleString/);
    assert.match(contents, /allTimeTotal\.toLocaleString/);
    assert.match(contents, /sortedPlayers\.map\(\(player, index\) => \(\{/);
    assert.match(contents, /rank: isAllTimeView \? allTimeRank\(player, index \+ 1\) : index \+ 1/);
    assert.match(contents, /wowyAdjustedAllTimeLeaderboardCsvColumns/);
    assert.match(contents, /wowyAdjustedHistoricalLeaderboardCsvColumns/);
    assert.match(contents, /wowyLeaderboardCsvColumns/);
    assert.match(contents, /isAllTimeView[\s\S]*wowyAdjustedAllTimeLeaderboardCsvColumns[\s\S]*isCurrentView[\s\S]*wowyLeaderboardCsvColumns[\s\S]*wowyAdjustedHistoricalLeaderboardCsvColumns/);
    assert.match(contents, /'all-time-loaded'/);
    assert.match(contents, /\?\? activeSeason\}-season`;/);
    assert.match(contents, /class:wowy-table--all-time=\{isAllTimeView\}/);
    assert.match(contents, /setupWideStickyTable/);
    assert.match(contents, /class="sticky-header-shell"/);
    assert.match(contents, /class="table-header-scroll"/);
    assert.match(contents, /class="table-body-scroll"/);
    assert.match(contents, /id=\{`wowy-column-\$\{column\.key\}`\}/);
    assert.match(contents, /class="table-semantic-row sr-only"/);
    assert.match(contents, /role="presentation"/);
    assert.match(contents, /headers="wowy-column-player_name"/);
    assert.match(contents, /headers=\{`wowy-column-\$\{teamColumnKey\}`\}/);
    assert.match(contents, /getMetricHeatVariables\('dpm', player\.wowy_rapm, heatScales\)/);
    assert.match(contents, /getMetricHeatVariables\('o_dpm', player\.wowy_orapm, heatScales\)/);
    assert.match(contents, /getMetricHeatVariables\('d_dpm', player\.wowy_drapm, heatScales\)/);
    assert.match(contents, /buildPresetHeatScales\(players, 'wowy'\)/);
    assert.doesNotMatch(contents, /buildPresetHeatScales\((?:sortedPlayers|filteredPlayers), 'wowy'\)/);
    assert.ok(desktopColumnsStart >= 0 && touchStart > desktopColumnsStart, 'page should define desktop column priorities');
    assert.ok(touchStart >= 0 && touchEnd > touchStart, 'page should define a touch-table mode');

    // Narrow windows scroll the table under its pinned header; no column is hidden to fit.
    const desktopColumnsBlock = contents.slice(desktopColumnsStart, touchStart);
    assert.match(desktopColumnsBlock, /\.wowy-table\s*\{\s*min-width: 900px;/);
    assert.doesNotMatch(desktopColumnsBlock, /nth-child[\s\S]*display:\s*none/);

    const touchBlock = contents.slice(touchStart, touchEnd);
    assert.match(touchBlock, /hover:\s*none/);
    assert.match(touchBlock, /pointer:\s*coarse/);
    assert.match(touchBlock, /any-hover:\s*none/);
    assert.match(touchBlock, /any-pointer:\s*coarse/);
    assert.match(touchBlock, /max-width:\s*1024px/);
    assert.match(touchBlock, /\.table-body-scroll\s*\{[\s\S]*-webkit-overflow-scrolling:\s*touch;/);
    assert.match(touchBlock, /\.wowy-table\s*\{[\s\S]*width:\s*max-content;[\s\S]*min-width:\s*900px;/);
    assert.match(contents, /\.sticky-header-shell\s*\{[\s\S]*position:\s*sticky;[\s\S]*top:\s*var\(--nav-sticky-offset\);/);
    assert.match(contents, /\.table-body-scroll\s*\{[\s\S]*overflow-x:\s*auto;/);
    assert.match(contents, /\.wowy-table-shell\s*\{[\s\S]*overflow:\s*visible;/);
    assert.match(contents, /@media \(max-width: 840px\)\s*\{[\s\S]*?\.table-body-scroll\s*\{[\s\S]*?-webkit-overflow-scrolling:\s*touch;/);
});

test('the WOWY explainer starts folded so the table shows above the fold', async () => {
    const contents = await read(WOWY_PAGE);
    const explainer = contents.match(/<details class="wowy-method"[^>]*>([\s\S]*?)<\/details>/);

    // Closed by default at every width: no `open` attribute and no separate phone-only toggle.
    assert.ok(explainer, 'the explainer should be a <details> disclosure');
    assert.doesNotMatch(explainer[0], /<details class="wowy-method"[^>]*\bopen\b/);
    assert.match(explainer[1], /<summary>How to read the table<\/summary>/);
    assert.doesNotMatch(contents, /wowy-method-toggle|methodOpen/);
    // Its text and both links stay inside the fold.
    // The summary names it, so no label repeats "Reading the table" inside.
    assert.doesNotMatch(explainer[1], /wowy-method-label/);
    const allTimeBranch = explainer[1].match(/\{#if isAllTimeView\}([\s\S]*?)\{:else if isCurrentView\}/);
    const currentBranch = explainer[1].match(/\{:else if isCurrentView\}([\s\S]*?)\{:else\}/);
    const seasonBranch = explainer[1].match(/\{:else\}([\s\S]*?)\{\/if\}/);
    assert.ok(allTimeBranch && currentBranch && seasonBranch, 'explainer should cover all-time, current, and single-season views');
    // Only the Current view opens with the Daily metric definition; Season views lead with Season copy.
    assert.match(currentBranch[1], /getMetricDefinition\('wowy_rapm'\)/);
    assert.doesNotMatch(allTimeBranch[1], /getMetricDefinition\('wowy_rapm'\)/);
    assert.doesNotMatch(seasonBranch[1], /getMetricDefinition\('wowy_rapm'\)/);
    const seasonVsChartNote = /Season ratings estimate a player’s impact over a completed season\. Career charts show a smoothed game-by-game estimate, so their values can differ\./;
    assert.match(allTimeBranch[1], seasonVsChartNote);
    assert.match(seasonBranch[1], seasonVsChartNote);
    assert.doesNotMatch(currentBranch[1], seasonVsChartNote);
    assert.match(allTimeBranch[1], /BPM is the ordinary box-score baseline; Season WOWY combines game, quarter, box-score, and team evidence\./);
    assert.doesNotMatch(explainer[1], /non-box evidence/i);
    assert.match(seasonBranch[1], /O-RAPM, D-RAPM, and WOWY RAPM for \{activeSeasonLabel\}/);
    assert.doesNotMatch(explainer[1], /total RAPM/i);
    assert.match(allTimeBranch[1], /Click a season to open it, or a team to see that team’s season\./);
    assert.match(currentBranch[1], /Click a team to filter the current roster\./);
    assert.doesNotMatch(currentBranch[1], /Click a season/i);
    assert.match(seasonBranch[1], /Click a team to see that team’s season\./);
    assert.doesNotMatch(seasonBranch[1], /Click a season/i);
    assert.match(explainer[1], /<a href="\/wowy\/about">About WOWY RAPM/);
    assert.match(explainer[1], /<a href="\/trajectories\?metric=wowy_rapm">Explore career trajectories/);
    // Folded, the panel sits at the top of its column instead of stretching to the header's height.
    assert.match(contents, /\.wowy-method\s*\{[\s\S]*?align-self:\s*start;/);
    assert.doesNotMatch(contents, /\.wowy-method\s*\{[^}]*align-self:\s*stretch;/);
});

test('all-time WOWY API forwards complete filters into bounded server pages', async () => {
    const contents = await read(WOWY_ALL_TIME_API);

    assert.match(contents, /WOWY_ALL_TIME_PAGE_SIZE/);
    assert.match(contents, /getWowyAllTimePage/);
    assert.match(contents, /getWowyAdjustedAllTimePage/);
    // Season-Adjusted unless a caller asks for the retired average.
    assert.match(contents, /get\('rating'\) === 'average'\s*\? 'average'\s*: 'adjusted';/);
    assert.match(contents, /minPossessions: numericParam\(url, 'min_possessions'\)/);
    assert.match(contents, /maxPossessions: numericParam\(url, 'max_possessions'\)/);
    assert.match(contents, /offset: numericParam\(url, 'offset'\) \?\? 0/);
    assert.match(contents, /sortColumn: textParam\(url, 'sort'\)/);
    assert.match(contents, /sortDirection: textParam\(url, 'direction'\)/);
    assert.match(contents, /setEdgeCache\(setHeaders, DAILY_EDGE_CACHE\);/);
    assert.match(contents, /return json\(\{ error: error\.message \}, \{ status: 400 \}\)/);
});

test('WOWY season selector caps seasons at wowy_season_adjusted_publication.season_through', () => {
    const publishedSeasons = [2027, 2026, 2025, 1979, 1978, 1977, 1957];
    const publication = { season_from: 1957, season_through: 2027, season_adjusted_from: 1978 };
    const adjustedPublication = { season_from: 1978, season_through: 2026 };

    assert.deepEqual(resolveWowyAdjustedSeasonBounds(publication, adjustedPublication), {
        seasonFrom: 1978,
        seasonThrough: 2026
    });
    const seasons = filterWowyAdjustedSeasons(publishedSeasons, publication, adjustedPublication);
    assert.deepEqual(seasons, [2026, 2025, 1979, 1978]);
    assert.equal(seasons.includes(2027), false);

    // Once Season-Adjusted advances to 2027, the selector includes 2027 automatically.
    assert.deepEqual(
        filterWowyAdjustedSeasons(publishedSeasons, publication, {
            season_from: 1978,
            season_through: 2027
        }),
        [2027, 2026, 2025, 1979, 1978]
    );

    // Missing or invalid adjustedPublication metadata falls back to the floor without dropping seasons.
    assert.deepEqual(resolveWowyAdjustedSeasonBounds(publication, null), {
        seasonFrom: 1978,
        seasonThrough: null
    });
    assert.deepEqual(
        filterWowyAdjustedSeasons(publishedSeasons, publication, null),
        [2027, 2026, 2025, 1979, 1978]
    );
    assert.deepEqual(
        resolveWowyAdjustedSeasonBounds({ season_adjusted_from: 1980 }, { season_from: 1978, season_through: 1979 }),
        { seasonFrom: 1980, seasonThrough: null }
    );
});
