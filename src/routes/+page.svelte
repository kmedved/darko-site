<script>
    import OffBoardMatches from '$lib/components/OffBoardMatches.svelte';
    import { teamLogoUrl as logoUrlForTeam } from '$lib/utils/teamLogos.js';
    import { MAX_COMPARE_PLAYERS } from '$lib/utils/compareTransport.js';
    import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
    import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
    import { page } from '$app/stores';
    import {
        exportCsvRows,
        leaderboardCsvColumns,
        formatFixed,
        formatPercent,
        formatSignedMetric
    } from '$lib/utils/csvPresets.js';
    import {
        buildPlayerTableSortConfig,
        columnGroupCells,
        columnSetsFor,
        formatLeaderboardCell,
        getLeaderboardCellValue,
        leaderboardTableColumns
    } from '$lib/utils/leaderboardColumns.js';
    import {
        AGE_GROUPS,
        EXPERIENCE_GROUPS,
        filterLeaderboardRows,
        leagueYear,
        podiumRule,
        matchesPosition,
        POSITION_GROUPS,
        trendSeason
    } from '$lib/utils/leaderboardViews.js';
    import {
        cleanRanges,
        filterChips,
        leaderboardSearchParams,
        matchesRanges,
        RANGE_FILTERS,
        readLeaderboardState,
        sameLeaderboardState
    } from '$lib/utils/leaderboardState.js';
    import { isIncomingNavigation, keepsPendingState, pathAndSearch } from '$lib/utils/urlSync.js';
    import { leaderCard } from '$lib/utils/leaderCards.js';
    import { startWatchlist, watchlist } from '$lib/utils/watchlist.js';
    import { dailyListed } from '$lib/utils/daily.js';
    import { filterPlayers } from '$lib/utils/playerTableFilters.js';
    import { getNextSortState, getSortAriaValue, getSortGlyph, getSortedRows } from '$lib/utils/sortableTable.js';
    import { buildLeaderboardCsvRows } from '$lib/utils/leaderboardCsv.js';
    import { getMetricDefinition } from '$lib/utils/metricDefinitions.js';
    import { describeMarket, latestMarketAsOf } from '$lib/utils/marketRating.js';
    import { isEstimatedSalary, salarySourceNote } from '$lib/utils/salarySource.js';
    import { formatSeasonEndYearLabel } from '$lib/utils/seasonUtils.js';
    import { BURN_IN_NOTE } from '$lib/utils/historyBurnIn.js';
    import { AS_OF_PARAM, formatAsOfDate } from '$lib/utils/timeMachine.js';
    import { unpackRows } from '$lib/utils/columnar.js';
    import { leaderboardDescription } from '$lib/utils/pageMeta.js';
    import { divergingTint, tintLimit } from '$lib/utils/divergingTint.js';
    import { timeMachine } from '$lib/timeMachineState.svelte.js';
    import { teamAbbr } from '$lib/utils/teamAbbreviations.js';
    import { setupWideStickyTable } from '$lib/utils/wideStickyTable.js';
    import {
        buildPresetHeatScales,
        getMetricHeatVariables
    } from '$lib/utils/metricHeatScales.js';
    import { DISPLAY_VIEW_CONTEXT } from '$lib/displayMode.js';
    import CountUp from '$lib/components/CountUp.svelte';
    import DotDistribution from '$lib/components/DotDistribution.svelte';
    import MetricTooltip from '$lib/components/MetricTooltip.svelte';
    import OffenseDefenseBar from '$lib/components/OffenseDefenseBar.svelte';
    import PageHeader from '$lib/components/PageHeader.svelte';
    import Sparkline from '$lib/components/Sparkline.svelte';
    import LeaderCards from '$lib/components/LeaderCards.svelte';
    import LeaderPodium from '$lib/components/LeaderPodium.svelte';
    import WatchStar from '$lib/components/WatchStar.svelte';
    import { getContext, onMount } from 'svelte';
    import { prefersReducedMotion } from 'svelte/motion';
    import { fly } from 'svelte/transition';

    let { data } = $props();

    let sortColumn = $state('dpm');
    let sortDirection = $state('desc');
    let searchQuery = $state('');
    let columnFilters = $state({});
    let teamFilter = $state('all');
    let positionFilter = $state('all');
    let ageFilter = $state('all');
    let watchOnly = $state(false);
    // The season sparklines are optional, and this browser remembers the choice.
    let showTrends = $state(false);
    // Sparkline values by board ("season:date"), then by player: { [key]: { [nba_id]: [dpm...] } }.
    let trendsByBoard = $state({});
    let leaderboardPage = $state(1);
    let positionView = $state('guards');
    let experienceView = $state('rookies');
    let distributionMetric = $state('dpm');
    // The Modern view's column set, stat ranges ({ dpm: { min, max } }) and picked players.
    let columnSet = $state('all');
    let ranges = $state({});
    let filtersOpen = $state(false);
    let filtersAnchor = $state(null);
    let picking = $state(false);
    let viewBar = $state(null);
    let picked = $state([]);
    let linkCopied = $state(false);
    let standardTableRoot = $state(null);
    let standardBodyScroller = $state(null);
    let standardBodyTable = $state(null);
    let standardSourceHead = $state(null);
    let standardHeaderScroller = $state(null);
    let standardHeaderTable = $state(null);
    const displayMode = getContext(DISPLAY_VIEW_CONTEXT) ?? { view: 'modern' };
    const isShinyView = $derived(displayMode.view === 'shiny');

    const LEADERBOARD_PAGE_SIZE = 50;
    const TRENDS_STORAGE_KEY = 'darko-leaderboard-trends';
    // Compare and Career Trajectories both take six; the Scatterplot highlights up to eight.
    const MAX_PICKS = MAX_COMPARE_PLAYERS;
    const players = $derived(Array.isArray(data.players) ? data.players : unpackRows(data.players));
    // The column sets this board can fill; a set it can't falls back to All stats.
    const columnSets = $derived(columnSetsFor(players));
    const activeColumnSet = $derived(columnSets.some((set) => set.key === columnSet) ? columnSet : 'all');
    // The split bar after Def, the optional sparkline, and with the Time Machine set Now and Since.
    // The Shiny view keeps every column, as the archived app did.
    const playerColumns = $derived(
        leaderboardTableColumns({
            trends: showTrends,
            asOf: Boolean(data.asOf),
            set: isShinyView ? 'all' : activeColumnSet
        })
    );
    // On a phone the tabs scroll under the Insights button; the chosen one is brought clear of it.
    $effect(() => {
        void activeColumnSet;
        const tab = viewBar?.querySelector('.column-tabs button.active');
        const jump = viewBar?.querySelector('.insights-jump');
        if (!tab || !jump || viewBar.scrollWidth <= viewBar.clientWidth) return;
        const covered = tab.getBoundingClientRect().right - (jump.getBoundingClientRect().left - 16);
        if (covered > 0) viewBar.scrollLeft += covered;
    });
    // A heading row names the column groups (Impact, Role, Per 100, Shooting, Value), Modern only.
    const columnGroups = $derived(isShinyView ? [] : columnGroupCells(playerColumns));
    // The note on $ Value, only while that column is on the board.
    const showsValueColumn = $derived(playerColumns.some((column) => column.key === 'sal_market_fixed'));
    const dataColumns = $derived(playerColumns.filter((column) => column.sortable !== false));
    // The Market column's hint names the day of the fit its numbers come from.
    const marketAsOf = $derived(latestMarketAsOf(players));
    const sortConfigs = $derived(buildPlayerTableSortConfig(dataColumns));
    // Sorting by a column that has gone (Since, after leaving the Time Machine) falls back to DPM.
    const activeSortColumn = $derived(sortConfigs[sortColumn] ? sortColumn : 'dpm');
    const watchSet = $derived(new Set($watchlist));
    const textSortColumns = new Set(['_rank', 'player_name', 'team_name', 'position']);
    // By position only: the leader cards already give the whole board's leaders.
    const positionTabs = [
        { key: 'guards', label: 'Guards' },
        { key: 'forwards', label: 'Forwards' },
        { key: 'centers', label: 'Centers' }
    ];
    const distributionMetrics = [
        { key: 'dpm', label: 'DPM', kind: 'signed' },
        { key: 'o_dpm', label: 'Offense', kind: 'signed' },
        { key: 'd_dpm', label: 'Defense', kind: 'signed' },
        { key: 'box_dpm', label: 'Box DPM', kind: 'signed' },
        { key: 'on_off_dpm', label: 'On/Off DPM', kind: 'signed' },
        { key: 'x_minutes', label: 'MPG', kind: 'fixed', decimals: 1 },
        { key: 'x_pace', label: 'Pace', kind: 'fixed', decimals: 1 },
        { key: 'x_pts_100', label: 'Pts/100', kind: 'fixed', decimals: 1 },
        { key: 'x_ast_100', label: 'Ast/100', kind: 'fixed', decimals: 1 },
        { key: 'x_fg_pct', label: 'FG%', kind: 'percent' },
        { key: 'x_fg3_pct', label: '3P%', kind: 'percent' },
        { key: 'x_ft_pct', label: 'FT%', kind: 'percent' }
    ];

    const seasonOptions = $derived(data.seasons || []);
    const asOf = $derived(data.asOf ?? null);
    const activeSeason = $derived(
        asOf
            ? 'asof'
            : data.selectedSeason === null || data.selectedSeason === undefined
              ? 'current'
              : String(data.selectedSeason)
    );
    const activeSeasonLabel = $derived(
        asOf
            ? `As of ${formatAsOfDate(asOf.date, { short: true })}`
            : activeSeason === 'current'
              ? 'Current'
              : formatSeasonLabel(activeSeason)
    );

    const teamOptions = $derived.by(() => {
        const teams = [];
        for (const player of players) {
            if (player?.team_name && !teams.includes(player.team_name)) {
                teams.push(player.team_name);
            }
        }
        return teams.sort((a, b) => teamAbbr(a).localeCompare(teamAbbr(b)));
    });

    const activeTeamFilter = $derived(
        teamFilter === 'all' || teamOptions.includes(teamFilter) ? teamFilter : 'all'
    );

    const teamScopedPlayers = $derived.by(() => {
        if (activeTeamFilter === 'all') return players;
        return players.filter((player) => player?.team_name === activeTeamFilter);
    });

    // The question the URL asks (leaderboardState.js): read as the page opens and whenever a
    // navigation brings another, and written back in place a moment after a control changes.
    applyUrlState($page.url.searchParams);

    function applyUrlState(params) {
        const incoming = readLeaderboardState(params, {
            teams: teamOptions,
            positions: POSITION_GROUPS.map((group) => group.key),
            ages: AGE_GROUPS.map((group) => group.key),
            dists: distributionMetrics.map((metric) => metric.key),
            columnSets: columnSets.map((set) => set.key)
        });
        const current = {
            team: teamFilter,
            position: positionFilter,
            age: ageFilter,
            watch: watchOnly,
            q: searchQuery,
            sort: sortColumn,
            dir: sortDirection,
            dist: distributionMetric,
            cols: columnSet,
            ranges
        };
        // The same question again (the Time Machine carries it along) keeps the reader's page.
        if (sameLeaderboardState(incoming, current)) return;
        teamFilter = incoming.team;
        positionFilter = incoming.position;
        ageFilter = incoming.age;
        watchOnly = incoming.watch;
        searchQuery = incoming.q;
        sortColumn = incoming.sort;
        sortDirection = incoming.dir;
        distributionMetric = incoming.dist;
        columnSet = incoming.cols;
        ranges = incoming.ranges;
        leaderboardPage = 1;
    }

    const urlState = $derived({
        team: activeTeamFilter,
        position: positionFilter,
        age: ageFilter,
        watch: watchOnly,
        q: searchQuery,
        sort: activeSortColumn,
        dir: sortDirection,
        dist: distributionMetric,
        cols: activeColumnSet,
        ranges
    });
    let urlSyncTimer = 0;
    // The address this page last wrote, so its own navigation isn't read back as an incoming one.
    let ownHref = null;
    // A change not yet written to the URL, and whether a navigation that started meanwhile should
    // leave it standing (see beforeNavigate).
    let writePending = false;
    let keepLocalQuestion = false;

    // In place rather than as a new history entry, so Back still leaves the board.
    $effect(() => {
        const current = $page.url;
        const next = leaderboardSearchParams(urlState, current.searchParams).toString();
        if (next === current.searchParams.toString()) {
            writePending = false;
            return;
        }
        const href = `${current.pathname}${next ? `?${next}` : ''}`;
        writePending = true;
        urlSyncTimer = setTimeout(() => {
            writePending = false;
            ownHref = href;
            goto(href, { replaceState: true, keepFocus: true, noScroll: true });
        }, 300);
        return () => clearTimeout(urlSyncTimer);
    });

    // Any other navigation drops a write still waiting, which was worked out from the address
    // before and would undo it. A Time Machine date change on the board was built from the URL
    // before the change, so the change stands over what it brings and the page writes it onto the
    // new date; a link (Active Leaderboard), Back/Forward or Ask DARKO brings its own question.
    beforeNavigate(({ type, to }) => {
        if (to?.url && pathAndSearch(to.url) === ownHref) return;
        clearTimeout(urlSyncTimer);
        keepLocalQuestion = keepsPendingState({ writePending, type, to, pathname: '/' });
        writePending = false;
    });

    // A link, Back/Forward, Ask DARKO or the Time Machine arriving here brings its own question.
    afterNavigate(({ type, to }) => {
        if (keepLocalQuestion) keepLocalQuestion = false;
        else if (isIncomingNavigation({ type, to, pathname: '/', ownHref })) applyUrlState(to.url.searchParams);
        ownHref = null;
    });

    // The stat ranges are the Modern view's; the Shiny view filters each column in its own row.
    const activeRanges = $derived(isShinyView ? {} : cleanRanges(ranges));
    const rangeCount = $derived(Object.keys(activeRanges).length);

    const filteredPlayers = $derived.by(() => {
        const grouped = filterLeaderboardRows(teamScopedPlayers, {
            position: positionFilter,
            age: ageFilter,
            watchlist: watchOnly ? watchSet : null
        });
        const ranged = rangeCount > 0 ? grouped.filter((player) => matchesRanges(player, activeRanges)) : grouped;
        const columnMatched = filterPlayers(ranged, dataColumns, columnFilters);
        if (!searchQuery.trim()) return columnMatched;
        return filterPlayers(columnMatched, dataColumns, { player_name: searchQuery });
    });

    const sortedPlayers = $derived.by(() =>
        getSortedRows(filteredPlayers, {
            sortColumn: activeSortColumn,
            sortDirection,
            sortConfigs
        })
    );
    const leaderboardPageCount = $derived(
        Math.max(1, Math.ceil(sortedPlayers.length / LEADERBOARD_PAGE_SIZE))
    );
    const activeLeaderboardPage = $derived(
        Math.min(leaderboardPage, leaderboardPageCount)
    );
    const visibleLeaderboardPlayers = $derived.by(() => {
        const start = (activeLeaderboardPage - 1) * LEADERBOARD_PAGE_SIZE;
        return sortedPlayers.slice(start, start + LEADERBOARD_PAGE_SIZE);
    });
    const leaderboardHeatScales = $derived.by(() =>
        buildPresetHeatScales(players, 'talent')
    );
    // The column the board is sorted by carries the tint (DPM when sorted by rank, name or team): signed ratings
    // diverge from zero, other numbers (minutes, percentages, salaries) from the board's median.
    const SIGNED_TINT_FORMATS = new Set(['signed', 'signedMillions']);
    const tintColumn = $derived.by(() => {
        const sorted = dataColumns.find((column) => column.key === activeSortColumn);
        if (sorted?.tinted === false) return null;
        return sorted?.alignClass === 'num' && !textSortColumns.has(sorted.key) ? sorted.key : 'dpm';
    });
    const tintScale = $derived.by(() => {
        const column = dataColumns.find((entry) => entry.key === tintColumn);
        const values = column
            ? players.map((player) => toNumber(getLeaderboardCellValue(player, column, 0))).filter((n) => n !== null)
            : [];
        const center = !column || SIGNED_TINT_FORMATS.has(column.format) ? 0 : median(values);
        return { center, limit: tintLimit(values.map((n) => n - center)) };
    });
    const leaderboardRangeStart = $derived(
        sortedPlayers.length === 0 ? 0 : (activeLeaderboardPage - 1) * LEADERBOARD_PAGE_SIZE + 1
    );
    const leaderboardRangeEnd = $derived(
        Math.min(activeLeaderboardPage * LEADERBOARD_PAGE_SIZE, sortedPlayers.length)
    );

    const leaderCards = $derived.by(() => [
        leaderCard(teamScopedPlayers, 'Top DPM', 'dpm'),
        leaderCard(teamScopedPlayers, 'Top offense', 'o_dpm'),
        leaderCard(teamScopedPlayers, 'Top defense', 'd_dpm'),
        leaderCard(teamScopedPlayers, 'Top 3PT%', 'x_fg3_pct', formatPercent),
        leaderCard(teamScopedPlayers, 'Top FT%', 'x_ft_pct', formatPercent)
    ]);

    const selectedDistributionMetric = $derived(
        distributionMetrics.find((metric) => metric.key === distributionMetric) ?? distributionMetrics[0]
    );
    const distribution = $derived(buildDistribution(filteredPlayers, selectedDistributionMetric));
    // Every player is a dot; the ones the table's filters keep are drawn in ink.
    const distributionPoints = $derived(
        players.map((player) => ({
            id: Number(player?.nba_id),
            name: player?.player_name ?? '',
            team: player?.team_name ? teamAbbr(player.team_name) : '',
            value: toNumber(player?.[selectedDistributionMetric.key])
        }))
    );
    const distributionHighlight = $derived(
        filteredPlayers.length === players.length
            ? null
            : new Set(filteredPlayers.map((player) => Number(player?.nba_id)))
    );

    // The rail's podium cards: the five best by DPM at a position and in a year in the league
    // (rookies, sophomores, third year), among the board's regulars (podiumRule).
    const podium = $derived(podiumRule(players));

    function topFiveByDpm(rows) {
        return rows
            .filter(podium.qualifies)
            .filter((player) => Number.isFinite(toNumber(player?.dpm)))
            .slice()
            .sort((a, b) => toNumber(b.dpm) - toNumber(a.dpm))
            .slice(0, 5);
    }

    const topPositionPlayers = $derived(
        topFiveByDpm(teamScopedPlayers.filter((player) => matchesPosition(player, positionView)))
    );
    const experienceYear = $derived(EXPERIENCE_GROUPS.find((group) => group.key === experienceView)?.year ?? 1);
    const topExperiencePlayers = $derived(
        topFiveByDpm(teamScopedPlayers.filter((player) => leagueYear(player) === experienceYear))
    );

    // With the Time Machine set, the export carries Now and Since after DDPM, like the table.
    const leaderboardCsvColumnsForExport = $derived(
        leaderboardCsvColumns
            .filter((col) => col.accessor !== 'bayes_rapm_total' && col.accessor !== 'tr_minutes')
            .filter((col) => !col.accessor.endsWith('pace_impact') || columnSets.some((set) => set.key === 'pace'))
            .flatMap((col) => {
                if (col.accessor === 'x_minutes') return [{ ...col, format: fmtMpg }];
                if (col.accessor !== 'd_dpm' || !data.asOf) return [col];
                return [
                    col,
                    { header: 'DPM now', accessor: 'now_dpm', format: formatSignedMetric },
                    { header: 'Since', accessor: 'since_dpm', format: formatSignedMetric }
                ];
            })
    );

    // The board the sparklines follow: its season, stopping at the Time Machine's date.
    const trendBoard = $derived.by(() => {
        const season = trendSeason({ asOf: data.asOf, selectedSeason: data.selectedSeason, players });
        const through = data.asOf?.date ?? null;
        return season ? { season, through, key: `${season}:${through ?? ''}` } : null;
    });
    const boardTrends = $derived(trendBoard ? (trendsByBoard[trendBoard.key] ?? {}) : {});

    onMount(() => {
        startWatchlist();
        try {
            showTrends = localStorage.getItem(TRENDS_STORAGE_KEY) === '1';
        } catch {
            // Storage can be unavailable; the sparklines just start hidden.
        }
    });

    function setShowTrends(value) {
        showTrends = value;
        try {
            localStorage.setItem(TRENDS_STORAGE_KEY, value ? '1' : '0');
        } catch {
            // The choice still holds until the page closes.
        }
    }

    // Sparklines load a page at a time, for the players on it that the board hasn't loaded yet.
    $effect(() => {
        if (!showTrends || !trendBoard) return;
        const board = trendBoard;
        const loaded = trendsByBoard[board.key] ?? {};
        const missing = visibleLeaderboardPlayers
            .map((player) => Number(player?.nba_id))
            .filter((id) => Number.isInteger(id) && id > 0 && !(id in loaded))
            .sort((a, b) => a - b);
        if (!missing.length) return;

        let cancelled = false;
        const params = new URLSearchParams({ ids: missing.join(','), season: String(board.season) });
        if (board.through) params.set('through', board.through);
        fetch(`/api/history/trends?${params}`)
            .then((response) => (response.ok ? response.json() : { trends: {} }))
            .catch(() => ({ trends: {} }))
            .then(({ trends = {} }) => {
                if (cancelled) return;
                // A player without a line that season counts as loaded, so it isn't requested again.
                const next = { ...(trendsByBoard[board.key] ?? {}) };
                for (const id of missing) next[id] = trends[id] ?? [];
                trendsByBoard = { ...trendsByBoard, [board.key]: next };
            });
        return () => {
            cancelled = true;
        };
    });

    $effect(() => {
        activeSortColumn;
        sortDirection;
        searchQuery;
        activeTeamFilter;
        activeSeason;
        playerColumns.length;
        sortedPlayers.length;
        standardTableRoot;
        standardBodyScroller;
        standardBodyTable;
        standardSourceHead;
        standardHeaderScroller;
        standardHeaderTable;
        return setupWideStickyTable({
            root: standardTableRoot,
            bodyScroller: standardBodyScroller,
            bodyTable: standardBodyTable,
            sourceHead: standardSourceHead,
            headerScroller: standardHeaderScroller,
            headerTable: standardHeaderTable,
            wheelTarget: standardHeaderScroller
        });
    });

    function toNumber(value) {
        const parsed = Number.parseFloat(value);
        return Number.isFinite(parsed) ? parsed : null;
    }

    function formatSeasonLabel(season) {
        const label = formatSeasonEndYearLabel(season);
        return label ? `${label} Season` : `${season} Season`;
    }

    function datedHref(path) {
        return asOf ? `${path}?${AS_OF_PARAM}=${asOf.date}` : path;
    }

    function selectSeason(event) {
        const season = event.currentTarget.value;
        if (season === 'asof') return;
        // A season pick leaves the Time Machine, which would otherwise override it, and keeps the
        // board's question (filters, sort, columns) for the new season.
        timeMachine.date = null;
        const params = leaderboardSearchParams(urlState);
        if (season !== 'current') params.set('season', season);
        const search = params.toString();
        goto(`/${search ? `?${search}` : ''}`, { keepFocus: true });
    }

    function toggleSort(column) {
        ({ sortColumn, sortDirection } = getNextSortState({
            sortColumn: activeSortColumn,
            sortDirection,
            column,
            defaultDirection: textSortColumns.has(column) ? 'asc' : 'desc'
        }));
        leaderboardPage = 1;
    }

    function updateColumnFilter(column, value) {
        columnFilters[column] = value;
        leaderboardPage = 1;
    }

    $effect(() => {
        if (!isShinyView && Object.keys(columnFilters).length > 0) {
            columnFilters = {};
            leaderboardPage = 1;
        }
    });

    // One chip per filter in force, each removable, so a missing player can be explained.
    const chips = $derived(
        filterChips(
            {
                team: activeTeamFilter,
                position: positionFilter,
                age: ageFilter,
                watch: watchOnly,
                q: searchQuery,
                ranges: activeRanges
            },
            { positions: POSITION_GROUPS, ages: AGE_GROUPS }
        )
    );

    function removeChip(key) {
        if (key === 'team') teamFilter = 'all';
        else if (key === 'position') positionFilter = 'all';
        else if (key === 'age') ageFilter = 'all';
        else if (key === 'watch') watchOnly = false;
        else if (key === 'q') searchQuery = '';
        else if (key.startsWith('range:')) {
            const next = { ...ranges };
            delete next[key.slice('range:'.length)];
            ranges = next;
        }
        leaderboardPage = 1;
    }

    // The Filters button counts what its panel holds: position, age group and each stat range.
    const filterCount = $derived(
        (positionFilter !== 'all' ? 1 : 0) + (ageFilter !== 'all' ? 1 : 0) + rangeCount
    );

    function clearPanelFilters() {
        positionFilter = 'all';
        ageFilter = 'all';
        ranges = {};
        leaderboardPage = 1;
    }

    // The panel closes on a press outside it or on Escape, which hands focus back to its button.
    function closeFiltersFromOutside(event) {
        if (filtersOpen && filtersAnchor && !filtersAnchor.contains(event.target)) filtersOpen = false;
    }

    function closeFiltersOnEscape(event) {
        if (!filtersOpen || event.key !== 'Escape') return;
        filtersOpen = false;
        filtersAnchor?.querySelector('button')?.focus();
    }

    function clearFilters() {
        teamFilter = 'all';
        positionFilter = 'all';
        ageFilter = 'all';
        watchOnly = false;
        searchQuery = '';
        ranges = {};
        leaderboardPage = 1;
    }

    /** A range's bound from its input: blank or unreadable clears it. */
    function setRange(key, bound, raw) {
        const value = String(raw).trim() === '' ? null : Number(raw);
        ranges = {
            ...ranges,
            [key]: { ...(ranges[key] ?? { min: null, max: null }), [bound]: Number.isFinite(value) ? value : null }
        };
        leaderboardPage = 1;
    }

    // The view's address, with the question as it stands, for pasting elsewhere.
    // Down to the insight cards where they sit under the table; focus follows for keyboards.
    function jumpToInsights() {
        const rail = document.getElementById('insights');
        if (!rail) return;
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
        rail.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
        rail.focus({ preventScroll: true });
    }

    async function copyViewLink() {
        const url = new URL($page.url);
        url.search = leaderboardSearchParams(urlState, $page.url.searchParams).toString();
        try {
            await navigator.clipboard.writeText(url.href);
            linkCopied = true;
            setTimeout(() => (linkCopied = false), 2000);
        } catch {
            window.prompt('Copy the link to this view:', url.href);
        }
    }

    // Up to four players, ticked in the rank column, go on to Compare, Career Trajectories or the
    // Scatterplot together.
    const pickedIds = $derived(picked.map((player) => player.nba_id).join(','));
    // A season's or the Time Machine's board, whose ratings Compare and the Scatterplot don't show.
    const pastBoard = $derived(activeSeason !== 'current');

    function isPicked(player) {
        return picked.some((entry) => entry.nba_id === Number(player?.nba_id));
    }

    function togglePick(player) {
        const id = Number(player?.nba_id);
        if (isPicked(player)) picked = picked.filter((entry) => entry.nba_id !== id);
        else if (picked.length < MAX_PICKS) picked = [...picked, { nba_id: id, player_name: player.player_name }];
    }

    function stopPicking() {
        picking = false;
        picked = [];
    }

    // Numbers stay in neutral ink; the column the board is sorted by carries a diverging tint (tintColumn).
    function statClass(column, value) {
        const n = toNumber(value);
        if (n === null) return 'metric-muted';
        return column === tintColumn ? 'tint-cell' : '';
    }

    function cellStyle(column, value) {
        const shinyHeat = getMetricHeatVariables(column.key, value, leaderboardHeatScales);
        return column.key === tintColumn
            ? `${shinyHeat} ${divergingTint(value, tintScale.limit, tintScale.center)}`
            : shinyHeat;
    }

    function median(values) {
        if (values.length === 0) return 0;
        const sorted = [...values].sort((a, b) => a - b);
        const middle = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    }

    function keyClass(key) {
        return String(key).replaceAll('_', '-');
    }

    // A column gets its own class only where a stylesheet singles it out; on every other column
    // it only added bytes to each of the board's rows (#945). Add a key here before styling it.
    const STYLED_COLUMN_KEYS = new Set(['dpm', 'market_rating']);

    function cellClass(column, value) {
        const classes = ['leaderboard-cell'];
        if (STYLED_COLUMN_KEYS.has(column.key)) classes.push(`leaderboard-cell--${keyClass(column.key)}`);
        if (column.key === '_rank') classes.push('leaderboard-cell--rank');
        if (column.key === 'player_name') classes.push('leaderboard-cell--player');
        if (column.key === 'team_name') classes.push('leaderboard-cell--team');
        if (column.alignClass === 'num') classes.push('leaderboard-cell--num', statClass(column.key, value));
        return classes.filter(Boolean).join(' ');
    }

    /** "C-F · 31": the position and whole-year age under a player's name. */
    function positionAndAge(player) {
        const age = toNumber(player?.age);
        return [player?.position, age === null ? null : String(Math.floor(age))].filter(Boolean).join(' · ');
    }

    /** "DPM this season, +5.2 to +7.4" for a sparkline's screen-reader label. */
    function trendLabel(values) {
        if (!values?.length) return '';
        const span = asOf ? 'this season to date' : 'this season';
        return `DPM ${span}, ${formatSignedMetric(values[0], 1)} to ${formatSignedMetric(values.at(-1), 1)}`;
    }

    // No projected minutes (DARKO publishes some below zero) reads as not projected, not 0.0.
    function fmtMpg(min) {
        if (min === null || min === undefined) return '—';
        const n = Number.parseFloat(min);
        if (!Number.isFinite(n) || n <= 0) return '—';
        return formatFixed(n, 1);
    }

    function exportPlayersCsv() {
        const rows = buildLeaderboardCsvRows(sortedPlayers);
        exportCsvRows({
            rows,
            columns: leaderboardCsvColumnsForExport,
            filename: 'darko-dpm-leaderboard.csv'
        });
    }

    function playerHeadshotUrl(player) {
        return nbaHeadshotUrl(player?.nba_id);
    }

    function teamLogoUrl(player) {
        const teamId = Number.parseInt(player?.tm_id, 10);
        return logoUrlForTeam(teamId);
    }

    function hideBrokenImage(event) {
        event.currentTarget.hidden = true;
    }

    function formatDistributionValue(value, metric, compact = false) {
        if (value === null || value === undefined) return '—';
        const n = Number.parseFloat(value);
        if (!Number.isFinite(n)) return '—';
        if (metric.kind === 'percent') return `${(n * 100).toFixed(compact ? 0 : 1)}%`;
        if (metric.kind === 'signed') return formatSignedMetric(n, compact ? 1 : 2);
        return formatFixed(n, compact ? 0 : (metric.decimals ?? 1));
    }

    /** A figure under the dot plot, in the selected stat's format. */
    function formatDistributionFigure(value) {
        return formatDistributionValue(value, selectedDistributionMetric);
    }

    /** Axis labels: "+2", "0", "-2"; "35%"; "12.5". */
    function formatDistributionTick(value, metric) {
        if (metric.kind === 'percent') return `${+(value * 100).toFixed(1)}%`;
        const n = +value.toFixed(2);
        return metric.kind === 'signed' && n > 0 ? `+${n}` : String(n);
    }

    /** The figures under the dot plot, for the players the table's filters keep. */
    function buildDistribution(rows, metric) {
        const values = rows
            .map((player) => toNumber(player?.[metric.key]))
            .filter((value) => value !== null)
            .sort((a, b) => a - b);

        if (values.length === 0) {
            return { meanValue: null, medianValue: null, topTenValue: null, players: 0 };
        }

        const meanValue = values.reduce((sum, value) => sum + value, 0) / values.length;
        const medianValue = values[Math.floor(values.length / 2)];
        const topCount = Math.max(1, Math.ceil(values.length * 0.1));
        const topValues = values.slice(-topCount);
        const topTenValue = topValues.reduce((sum, value) => sum + value, 0) / topValues.length;

        return { meanValue, medianValue, topTenValue, players: values.length };
    }

    function barWidth(value, rows) {
        const parsed = toNumber(value);
        if (parsed === null || rows.length === 0) return 0;
        const max = Math.max(...rows.map((player) => toNumber(player?.dpm) ?? 0), 1);
        return Math.max(8, Math.min(100, (parsed / max) * 100));
    }
</script>

<svelte:head>
    <title>DARKO DPM — NBA Player Projections</title>
    <meta name="description" content={leaderboardDescription(players, data.ratingsThrough)} />
</svelte:head>

<svelte:window onpointerdown={closeFiltersFromOutside} onkeydown={closeFiltersOnEscape} />

<div class="leaderboard-page" class:picking={picking && !isShinyView} data-shiny-page>
    <div class="container leaderboard-container">
        <PageHeader id="leaderboard-title" title="DPM Leaderboard">
            {#if asOf}
                <p class="page-lede page-asof">
                    DARKO as of {formatAsOfDate(asOf.date)}{asOf.season ? ` · ${formatSeasonEndYearLabel(asOf.season)} season` : ''}.
                    Each player's latest rating on that date.
                </p>
            {:else if data.selectedSeason != null}
                <p class="page-lede">{formatSeasonEndYearLabel(data.selectedSeason)} season: ratings for each team's opening game, not season averages.</p>
            {:else if data.ratingsThrough}
                <p class="page-lede">
                    DPM (Daily Plus Minus) is the points per 100 possessions a player adds over an average one, forecast for his next game. Zero is average.
                    Ratings through {formatAsOfDate(data.ratingsThrough)}.
                </p>
            {:else}
                <p class="page-lede">DPM (Daily Plus Minus) is the points per 100 possessions a player adds over an average one, forecast for his next game. Zero is average.</p>
            {/if}
            {#if Number(asOf?.season ?? data.selectedSeason) === 1997}
                <p class="page-lede">{BURN_IN_NOTE}</p>
            {/if}
        </PageHeader>

        <LeaderCards
            cards={leaderCards}
            href={(player) => datedHref(`/player/${player.nba_id}`)}
            photo={playerHeadshotUrl}
            logo={teamLogoUrl}
        />

        {#if players.length === 0}
            <div class="empty-state">No players are available for {activeSeasonLabel.toLowerCase()}.</div>
        {:else}
            <div class="leaderboard-workspace">
                <section class="leaderboard-table-panel" aria-label={`${activeSeasonLabel} player leaderboard`}>
                    <!-- One row: which board (season, team), who (search, Filters, the watchlist), and
                         quiet actions at the end. Position, age and the stat ranges live in the Filters
                         panel; the column sets and the season line sit on the table, as tabs. The Shiny
                         view keeps its archived row: position and age menus, the trend toggle, the CSV
                         button. -->
                    <div class="leaderboard-controls" data-shiny-surface="well">
                        <div class="control-field control-field--season">
                            <select
                                id="season-filter"
                                value={activeSeason}
                                onchange={selectSeason}
                                aria-label="Season"
                            >
                                {#if asOf}
                                    <option value="asof">{activeSeasonLabel}</option>
                                {/if}
                                <option value="current">Current</option>
                                {#each seasonOptions as season (season)}
                                    <option value={String(season)}>{formatSeasonLabel(season)}</option>
                                {/each}
                            </select>
                        </div>

                        <div class="control-field">
                            <select
                                id="team-filter"
                                value={activeTeamFilter}
                                onchange={(event) => {
                                    teamFilter = event.currentTarget.value;
                                    leaderboardPage = 1;
                                }}
                                aria-label="Team"
                            >
                                <option value="all">All Teams</option>
                                {#each teamOptions as team (team)}
                                    <option value={team}>{teamAbbr(team)}</option>
                                {/each}
                            </select>
                        </div>

                        <div class="control-field shiny-only">
                            <select
                                id="position-filter"
                                value={positionFilter}
                                onchange={(event) => {
                                    positionFilter = event.currentTarget.value;
                                    leaderboardPage = 1;
                                }}
                                aria-label="Position"
                            >
                                {#each POSITION_GROUPS as group (group.key)}
                                    <option value={group.key}>{group.label}</option>
                                {/each}
                            </select>
                        </div>

                        <div class="control-field shiny-only">
                            <select
                                id="age-filter"
                                value={ageFilter}
                                onchange={(event) => {
                                    ageFilter = event.currentTarget.value;
                                    leaderboardPage = 1;
                                }}
                                aria-label="Age"
                            >
                                {#each AGE_GROUPS as group (group.key)}
                                    <option value={group.key}>{group.label}</option>
                                {/each}
                            </select>
                        </div>

                        <div class="control-field control-field--search">
                            <div class="search-control">
                                <input
                                    id="player-search"
                                    type="search"
                                    value={searchQuery}
                                    oninput={(event) => {
                                        searchQuery = event.currentTarget.value;
                                        leaderboardPage = 1;
                                    }}
                                    placeholder="Search players..."
                                    aria-label="Search players"
                                />
                            </div>
                        </div>

                        <div class="control-toggles">
                            <div class="filters-anchor modern-only" bind:this={filtersAnchor}>
                                <button
                                    type="button"
                                    class="toggle-chip"
                                    class:active={filtersOpen || filterCount > 0}
                                    aria-expanded={filtersOpen}
                                    aria-controls="leaderboard-filters"
                                    onclick={() => (filtersOpen = !filtersOpen)}
                                >
                                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                                        <path d="M2 4h12M4.5 8h7M7 12h2" />
                                    </svg>
                                    Filters
                                    {#if filterCount > 0}<span class="toggle-count">{filterCount}</span>{/if}
                                </button>
                                {#if filtersOpen && !isShinyView}
                                    <div class="filters-panel" id="leaderboard-filters" role="dialog" aria-label="Filters">
                                        <div class="filters-head">
                                            <strong>Filters</strong>
                                            {#if filterCount > 0}
                                                <button type="button" class="filter-clear" onclick={clearPanelFilters}>Clear</button>
                                            {/if}
                                        </div>
                                        <p class="filters-label" id="filters-position">Position</p>
                                        <div class="segmented" role="group" aria-labelledby="filters-position">
                                            {#each POSITION_GROUPS as group (group.key)}
                                                <button
                                                    type="button"
                                                    class:active={positionFilter === group.key}
                                                    aria-pressed={positionFilter === group.key}
                                                    onclick={() => {
                                                        positionFilter = group.key;
                                                        leaderboardPage = 1;
                                                    }}
                                                >
                                                    {group.key === 'all' ? 'All' : group.label}
                                                </button>
                                            {/each}
                                        </div>
                                        <p class="filters-label" id="filters-age">Age</p>
                                        <div class="segmented" role="group" aria-labelledby="filters-age">
                                            {#each AGE_GROUPS as group (group.key)}
                                                <button
                                                    type="button"
                                                    class:active={ageFilter === group.key}
                                                    aria-pressed={ageFilter === group.key}
                                                    onclick={() => {
                                                        ageFilter = group.key;
                                                        leaderboardPage = 1;
                                                    }}
                                                >
                                                    {group.key === 'all' ? 'All' : group.key === '30+' ? '30+' : group.label}
                                                </button>
                                            {/each}
                                        </div>
                                        <p class="filters-label">Ranges</p>
                                        <div class="filters-ranges">
                                            {#each RANGE_FILTERS as filter (filter.key)}
                                                <div class="range-field">
                                                    <span class="range-label">{filter.label}</span>
                                                    <input
                                                        type="number"
                                                        inputmode="decimal"
                                                        step={filter.step}
                                                        placeholder="Min"
                                                        value={ranges[filter.key]?.min ?? ''}
                                                        oninput={(event) => setRange(filter.key, 'min', event.currentTarget.value)}
                                                        aria-label={`${filter.label} at least`}
                                                    />
                                                    <span class="range-dash" aria-hidden="true">–</span>
                                                    <input
                                                        type="number"
                                                        inputmode="decimal"
                                                        step={filter.step}
                                                        placeholder="Max"
                                                        value={ranges[filter.key]?.max ?? ''}
                                                        oninput={(event) => setRange(filter.key, 'max', event.currentTarget.value)}
                                                        aria-label={`${filter.label} at most`}
                                                    />
                                                </div>
                                            {/each}
                                        </div>
                                    </div>
                                {/if}
                            </div>
                            <button
                                type="button"
                                class="toggle-chip"
                                class:active={watchOnly}
                                aria-pressed={watchOnly}
                                title={`Only the players you follow. Star a player to follow them here${dailyListed() ? ' and in The Daily' : ''}.`}
                                onclick={() => {
                                    watchOnly = !watchOnly;
                                    leaderboardPage = 1;
                                }}
                            >
                                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                                    <path d="M8 1.6l1.9 4 4.4.5-3.3 3 .9 4.3L8 11.3l-3.9 2.1.9-4.3-3.3-3 4.4-.5z" />
                                </svg>
                                Watchlist
                                {#if watchSet.size > 0}<span class="toggle-count">{watchSet.size}</span>{/if}
                            </button>
                            <button
                                type="button"
                                class="toggle-chip shiny-only"
                                class:active={showTrends}
                                aria-pressed={showTrends}
                                title="A small line of each player's DPM through the season"
                                onclick={() => setShowTrends(!showTrends)}
                            >
                                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                                    <path class="toggle-line" d="M1.5 11.5l3.5-4 3 2.5 5.5-6.5" />
                                </svg>
                                Season trend
                            </button>
                        </div>

                        <div class="control-actions">
                            <button
                                type="button"
                                class="tool-action tool-action--compare modern-only"
                                class:active={picking}
                                aria-pressed={picking}
                                aria-label="Compare players"
                                title="Tick up to four players to open in Compare, Career Trajectories or the Scatterplot"
                                onclick={() => (picking ? stopPicking() : (picking = true))}
                            >
                                <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                                    <path d="M2.5 2.5h11v11h-11zM5 8l2 2 4-4.5" />
                                </svg>
                                <span class="tool-label">Compare</span>
                            </button>
                            <!-- Modern only: the link carries the Modern view's question, not the Shiny
                                 view's column filters. -->
                            <button
                                type="button"
                                class="tool-action modern-only"
                                aria-label="Copy a link to this view"
                                title="Copy a link to the board with these filters, this sort and these columns"
                                onclick={copyViewLink}
                            >
                                <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                                    <path d="M6.5 9.5l3-3M7 4.5l1.3-1.3a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2M9 11.5l-1.3 1.3a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8" />
                                </svg>
                                <span class="tool-label" aria-live="polite">{linkCopied ? 'Copied' : 'Share'}</span>
                            </button>
                            <button
                                type="button"
                                class="tool-action tool-action--csv modern-only"
                                aria-label="Download CSV"
                                title="Download the board as CSV"
                                onclick={exportPlayersCsv}
                                disabled={sortedPlayers.length === 0}
                            >
                                <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                                    <path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10" />
                                </svg>
                                <span class="tool-label">CSV</span>
                            </button>
                            <button
                                class="btn shiny-only"
                                type="button"
                                onclick={exportPlayersCsv}
                                disabled={sortedPlayers.length === 0}
                            >
                                Download CSV
                            </button>
                        </div>
                    </div>

                    {#if chips.length > 0}
                        <div class="active-filters modern-only" role="group" aria-label="Filters in force">
                            <span class="active-filters-count">{sortedPlayers.length} of {players.length} players</span>
                            {#each chips as chip (chip.key)}
                                <button
                                    type="button"
                                    class="filter-chip"
                                    onclick={() => removeChip(chip.key)}
                                    aria-label={`Remove the filter ${chip.label}`}
                                >
                                    {chip.label}<span aria-hidden="true">×</span>
                                </button>
                            {/each}
                            <button type="button" class="filter-clear" onclick={clearFilters}>Clear all</button>
                        </div>
                    {/if}

                    <!-- The table's own bar: its column sets as tabs, and the season line. -->
                    <div class="view-bar modern-only" bind:this={viewBar}>
                        <div class="column-tabs" role="group" aria-label="Columns">
                            {#each columnSets as set (set.key)}
                                <button
                                    type="button"
                                    class:active={activeColumnSet === set.key}
                                    aria-pressed={activeColumnSet === set.key}
                                    onclick={() => (columnSet = set.key)}
                                >
                                    {set.label}
                                </button>
                            {/each}
                        </div>
                        <button
                            type="button"
                            class="trend-toggle"
                            class:active={showTrends}
                            aria-pressed={showTrends}
                            title="A small line of each player's DPM through the season"
                            onclick={() => setShowTrends(!showTrends)}
                        >
                            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                                <path d="M1.5 11.5l3.5-4 3 2.5 5.5-6.5" />
                            </svg>
                            Season trend
                        </button>
                        <button type="button" class="insights-jump" onclick={jumpToInsights}>
                            Insights <span aria-hidden="true">↓</span>
                        </button>
                    </div>

                    <div
                        class="table-wrapper table-shell"
                        class:grouped={columnGroups.length > 0}
                        data-shiny-table
                        bind:this={standardTableRoot}
                    >
                        <div class="sticky-header-shell">
                            <div class="table-header-scroll" bind:this={standardHeaderScroller}>
                                <table class="sticky-header-table" role="presentation" bind:this={standardHeaderTable}>
                                    <thead>
                                        {@render standardHeaderRows()}
                                    </thead>
                                </table>
                            </div>
                        </div>

                        <div class="table-body-scroll" bind:this={standardBodyScroller}>
                            <table bind:this={standardBodyTable}>
                                <thead class="table-sizing-head" bind:this={standardSourceHead}>
                                    {@render standardSemanticHeaderRow()}
                                    {@render standardHeaderRows()}
                                </thead>
                                <tbody>
                                    {#if sortedPlayers.length === 0}
                                        <tr>
                                            <td class="empty-row" colspan={playerColumns.length}>
                                                {watchOnly && watchSet.size === 0
                                                    ? 'You aren’t following anyone yet. Star a player to follow them.'
                                                    : 'No matching players.'}
                                                {#if !watchOnly}<OffBoardMatches query={searchQuery} />{/if}
                                            </td>
                                        </tr>
                                    {:else}
                                        {#each visibleLeaderboardPlayers as player, index (player.nba_id)}
                                            <tr>
                                                {#each playerColumns as column (column.key)}
                                                    {@const globalIndex = (activeLeaderboardPage - 1) * LEADERBOARD_PAGE_SIZE + index}
                                                    {@const value = getLeaderboardCellValue(player, column, globalIndex)}
                                                    {#if column.key === '_rank' && picking && !isShinyView}
                                                        <td class={cellClass(column, value)}>
                                                            <input
                                                                type="checkbox"
                                                                class="pick-box"
                                                                checked={isPicked(player)}
                                                                disabled={!isPicked(player) && picked.length >= MAX_PICKS}
                                                                onchange={(event) => {
                                                                    togglePick(player);
                                                                    // A fifth pick is refused; the box shows that.
                                                                    event.currentTarget.checked = isPicked(player);
                                                                }}
                                                                aria-label={`Pick ${player.player_name}`}
                                                            />
                                                        </td>
                                                    {:else if column.key === 'dpm'}
                                                        <!-- The number, and under it how it splits into offense and defense. -->
                                                        <td class={cellClass(column, value)} style={cellStyle(column, value)}>
                                                            <span class="dpm-figure">{formatLeaderboardCell(column, value)}</span>
                                                            <span class="dpm-split">
                                                                <OffenseDefenseBar offense={player.o_dpm} defense={player.d_dpm} max={6} />
                                                            </span>
                                                        </td>
                                                    {:else if column.kind === 'trend'}
                                                        {@const trend = boardTrends[player.nba_id]}
                                                        <td class="leaderboard-cell leaderboard-cell--drawn leaderboard-cell--trend">
                                                            {#if trend === undefined}
                                                                <span class="trend-pending" aria-hidden="true"></span>
                                                            {:else if trend.length > 1}
                                                                <Sparkline values={trend} width={84} height={22} label={trendLabel(trend)} />
                                                            {:else}
                                                                <span class="cell-muted">—</span>
                                                            {/if}
                                                        </td>
                                                    {:else if column.key === 'player_name'}
                                                        <td class={cellClass(column, value)}>
                                                            <span class="player-cell">
                                                                <WatchStar nbaId={Number(player.nba_id)} name={player.player_name} compact />
                                                                <a class="player-link" href={datedHref(`/player/${player.nba_id}`)}>
                                                                    {#if isShinyView && playerHeadshotUrl(player)}
                                                                        <img
                                                                            src={playerHeadshotUrl(player)}
                                                                            alt=""
                                                                            width="20"
                                                                            height="20"
                                                                            class="leaderboard-headshot"
                                                                            loading="lazy"
                                                                            referrerpolicy="no-referrer"
                                                                            onerror={hideBrokenImage}
                                                                        />
                                                                    {/if}
                                                                    <!-- The name, and under it the position and age: "C-F · 31". On a
                                                                         phone the team leads that line, in place of the Team column. -->
                                                                    <span class="player-text">
                                                                        <span>{player.player_name}</span>
                                                                        {#if positionAndAge(player) || player.team_name}<small>{#if player.team_name}<span class="player-team-inline">{teamAbbr(player.team_name)}{positionAndAge(player) ? ' · ' : ''}</span>{/if}{positionAndAge(player)}</small>{/if}
                                                                    </span>
                                                                </a>
                                                            </span>
                                                        </td>
                                                    {:else if column.key === 'team_name'}
                                                        <td class={cellClass(column, value)}>
                                                            {#if player.team_name}
                                                                <a class="team-link" href="/team/{encodeURIComponent(player.team_name)}" title={player.team_name}>
                                                                    <span class="team-mark">
                                                                        {#if teamLogoUrl(player)}
                                                                            <img src={teamLogoUrl(player)} alt="" loading="lazy" onerror={hideBrokenImage} />
                                                                        {/if}
                                                                    </span>
                                                                    <span>{teamAbbr(player.team_name)}</span>
                                                                </a>
                                                            {:else}
                                                                <span class="cell-muted">—</span>
                                                            {/if}
                                                        </td>
                                                    {:else if column.key === 'actual_salary' || column.key === 'surplus_value'}
                                                        {@const formatted = formatLeaderboardCell(column, value)}
                                                        <td class={cellClass(column, value)} style={cellStyle(column, value)}>
                                                            {formatted}{#if formatted !== '—' && isEstimatedSalary(player)}<span class="cell-est" title={salarySourceNote(player)}> est.</span>{/if}
                                                        </td>
                                                    {:else}
                                                        <td class={cellClass(column, value)} style={cellStyle(column, value)}>
                                                            {column.key === 'x_minutes' ? fmtMpg(value) : formatLeaderboardCell(column, value)}
                                                        </td>
                                                    {/if}
                                                {/each}
                                            </tr>
                                        {/each}
                                    {/if}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    {#if sortedPlayers.length > LEADERBOARD_PAGE_SIZE}
                        <nav class="leaderboard-pagination" aria-label="Leaderboard pagination">
                            <button
                                type="button"
                                aria-label="Previous leaderboard page"
                                disabled={activeLeaderboardPage <= 1}
                                onclick={() => (leaderboardPage = Math.max(1, activeLeaderboardPage - 1))}
                            >
                                ‹
                            </button>
                            <span>
                                {leaderboardRangeStart}–{leaderboardRangeEnd} of {sortedPlayers.length}
                            </span>
                            <button
                                type="button"
                                aria-label="Next leaderboard page"
                                disabled={activeLeaderboardPage >= leaderboardPageCount}
                                onclick={() => (leaderboardPage = Math.min(leaderboardPageCount, activeLeaderboardPage + 1))}
                            >
                                ›
                            </button>
                        </nav>
                    {/if}
                    {#if showsValueColumn}
                        <p class="leaderboard-value-note">
                            <strong>$ Value</strong> is DARKO's fair-salary estimate. Salaries marked <strong>est.</strong> use minimum or two-way terms.
                            <a href="/about/fair-salary">See how it is calculated →</a>
                        </p>
                    {/if}
                </section>

                <aside class="insight-rail" id="insights" tabindex="-1" aria-label="Leaderboard insights">
                    <section class="insight-card insight-card--distribution" data-shiny-surface="panel">
                        <div class="insight-card-header insight-card-header--distribution">
                            <div class="distribution-title-control">
                                <h2>Distribution</h2>
                                <select
                                    class="distribution-select"
                                    value={distributionMetric}
                                    onchange={(event) => (distributionMetric = event.currentTarget.value)}
                                    aria-label="Distribution metric"
                                >
                                    {#each distributionMetrics as metric (metric.key)}
                                        <option value={metric.key}>{metric.label}</option>
                                    {/each}
                                </select>
                            </div>
                            <span class="insight-info" title={`${activeSeasonLabel}: one dot per player. Players the table's filters leave out are faint; the dashed mean and the figures below cover the rest. Hover a dot to see who it is, and click to open their page.`}>i</span>
                        </div>
                        <div class="distribution-chart">
                            <DotDistribution
                                points={distributionPoints}
                                highlight={distributionHighlight}
                                mean={distribution.meanValue}
                                formatValue={(value) => formatDistributionValue(value, selectedDistributionMetric)}
                                formatTick={(value) => formatDistributionTick(value, selectedDistributionMetric)}
                                label={`Distribution of ${activeSeasonLabel.toLowerCase()} player ${selectedDistributionMetric.label}, one dot per player`}
                            />
                        </div>
                        <!-- A filter runs each figure to its new value; a new stat brings in a new set,
                             rather than running a DPM through percentages on the way. -->
                        {#key selectedDistributionMetric.key}
                            <div class="distribution-stats" in:fly={{ y: 6, duration: prefersReducedMotion.current ? 0 : 260 }}>
                                <div>
                                    <span>Mean</span>
                                    <strong><CountUp value={distribution.meanValue} format={formatDistributionFigure} /></strong>
                                </div>
                                <div>
                                    <span>Median</span>
                                    <strong><CountUp value={distribution.medianValue} format={formatDistributionFigure} /></strong>
                                </div>
                                <div>
                                    <span>Top 10%</span>
                                    <strong><CountUp value={distribution.topTenValue} format={formatDistributionFigure} /></strong>
                                </div>
                                <div>
                                    <span>Players</span>
                                    <strong><CountUp value={distribution.players} format={(value) => Math.round(value ?? 0)} /></strong>
                                </div>
                            </div>
                        {/key}
                        <p class="shiny-plot-caption">@kmedved | www.darko.app | @anpatt7</p>
                    </section>

                    <!-- The podium cards: the five best by DPM for each tab, on a podium in the teams'
                         colours, and in the archived list in the Shiny view. -->
                    {#snippet podiumCard(card)}
                        <section class="insight-card" data-shiny-surface="panel">
                            <div class="insight-card-header">
                                <h2>{card.title}</h2>
                                <span class="insight-info" title={card.info}>i</span>
                            </div>
                            <div class="position-tabs" role="group" aria-label={card.label}>
                                {#each card.tabs as tab (tab.key)}
                                    <button type="button" class:active={card.view === tab.key} onclick={() => card.select(tab.key)}>
                                        {tab.label}
                                    </button>
                                {/each}
                            </div>
                            {#if card.players.length === 0}
                                <div class="empty-mini">No matching players.</div>
                            {:else}
                                <div class="modern-only">
                                    <LeaderPodium
                                        players={card.players}
                                        href={(player) => datedHref(`/player/${player.nba_id}`)}
                                        photo={playerHeadshotUrl}
                                    />
                                </div>
                                <div class="position-list shiny-only">
                                    <div class="position-table-head" aria-hidden="true">
                                        <span>#</span>
                                        <span>Player</span>
                                        <span>Pos</span>
                                        <span>DPM</span>
                                    </div>
                                    {#each card.players as player, index (player.nba_id)}
                                        <a class="position-player" href={datedHref(`/player/${player.nba_id}`)}>
                                            <span class="position-rank">{index + 1}</span>
                                            <span class="mini-headshot">
                                                {#if playerHeadshotUrl(player)}
                                                    <img src={playerHeadshotUrl(player)} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={hideBrokenImage} />
                                                {/if}
                                            </span>
                                            <span class="position-player-main">
                                                <span class="position-player-label">
                                                    <span class="position-player-name">{player.player_name}</span>
                                                    {#if player.position}<small class="position-player-position">{player.position}</small>{/if}
                                                </span>
                                                <span class="position-bar">
                                                    <span style={`width: ${barWidth(player.dpm, card.players)}%`}></span>
                                                </span>
                                            </span>
                                            <strong style={getMetricHeatVariables('dpm', player.dpm, leaderboardHeatScales)}>{formatSignedMetric(player.dpm)}</strong>
                                        </a>
                                    {/each}
                                </div>
                            {/if}
                            <p class="insight-note">{podium.note}</p>
                        </section>
                    {/snippet}

                    {@render podiumCard({
                        title: 'Top DPM by Position',
                        label: 'Position filter',
                        info: podium.note,
                        tabs: positionTabs,
                        view: positionView,
                        select: (key) => (positionView = key),
                        players: topPositionPlayers
                    })}
                    {@render podiumCard({
                        title: 'Top DPM by Experience',
                        label: 'Experience filter',
                        info: `Players in their first, second or third season, counted from the first season DARKO lists for each. ${podium.note}.`,
                        tabs: EXPERIENCE_GROUPS,
                        view: experienceView,
                        select: (key) => (experienceView = key),
                        players: topExperiencePlayers
                    })}
                </aside>
            </div>
        {/if}
    </div>

    {#if picking && !isShinyView}
        <div class="pick-tray" role="region" aria-label="Players picked to compare">
            <p class="pick-tray-title">
                {picked.length === 0 ? 'Tick up to six players in the rank column' : `${picked.length} of ${MAX_PICKS} picked`}
            </p>
            {#if picked.length > 0}
                <ul class="pick-list">
                    {#each picked as player (player.nba_id)}
                        <li>
                            <span>{player.player_name}</span>
                            <button type="button" onclick={() => togglePick(player)} aria-label={`Unpick ${player.player_name}`}>×</button>
                        </li>
                    {/each}
                </ul>
            {/if}
            <div class="pick-actions">
                {#if picked.length > 0}
                    <a class="pick-action pick-action--primary" href="/compare?ids={pickedIds}" rel="nofollow">Compare</a>
                    <a class="pick-action" href="/trajectories?ids={pickedIds}">Careers</a>
                    {#if pastBoard}
                        <button type="button" class="pick-action" disabled aria-describedby="pick-past-note">Scatterplot</button>
                    {:else}
                        <a class="pick-action" href="/scatterplot?ids={pickedIds}">Scatterplot</a>
                    {/if}
                {/if}
                <button type="button" class="pick-action" onclick={stopPicking}>Done</button>
            </div>
            <!-- Compare and the Scatterplot show today's data, not the board's date. -->
            {#if pastBoard && picked.length > 0}
                <p class="pick-tray-note" id="pick-past-note">
                    From a past board: Compare shows each player's latest ratings, and the Scatterplot only
                    current players.
                </p>
            {/if}
        </div>
    {/if}
</div>

<!-- The headers screen readers use. They carry the columns' classes, so a column hidden on a phone
     (Team) leaves this row too and the headers still match the cells. -->
{#snippet standardSemanticHeaderRow()}
    <tr class="table-semantic-row sr-only">
        {#each playerColumns as column (column.key)}
            {#if column.sortable === false}
                <th scope="col" class={column.alignClass}>{column.label}</th>
            {:else}
                <th scope="col" class={column.alignClass} aria-sort={getSortAriaValue(activeSortColumn, sortDirection, column.key)}>{column.name ?? column.label}</th>
            {/if}
        {/each}
    </tr>
{/snippet}

{#snippet standardHeaderRows()}
    <!-- The column groups, over the columns they cover. Each column outside a group has its own
         empty cell, with the column's class, so it hides and pins along with its column. -->
    {#if columnGroups.length > 0}
        <tr class="group-row table-sizing-row">
            {#each columnGroups as group (group.key)}
                {#if group.label}
                    <th class={group.alignClass} colspan={group.span} scope="colgroup">{group.label}</th>
                {:else}
                    <th class={group.alignClass}></th>
                {/if}
            {/each}
        </tr>
    {/if}
    <tr class="header-row table-sizing-row">
        {#each playerColumns as column (column.key)}
            {#if column.sortable === false}
                <th class={column.alignClass}>{column.label}</th>
            {:else}
                <th
                    class="{column.alignClass} sortable {activeSortColumn === column.key ? 'active' : ''} {column.metricKey ? 'has-tooltip' : ''}"
                    onclick={() => toggleSort(column.key)}
                    aria-sort={getSortAriaValue(activeSortColumn, sortDirection, column.key)}
                >
                    <span class="header-label-wrap">
                        {#if column.metricKey}
                            <MetricTooltip text={column.metricKey === 'market_rating' ? describeMarket(marketAsOf) : getMetricDefinition(column.metricKey)}>
                                <span>{column.label}</span>
                            </MetricTooltip>
                        {:else}
                            <span>{column.label}</span>
                        {/if}
                        <!-- The keyboard's way to sort; clicking anywhere else in the header works too. -->
                        <button
                            type="button"
                            class="sort-button"
                            aria-label={`Sort by ${column.name ?? column.label}`}
                            onclick={(event) => {
                                event.stopPropagation();
                                toggleSort(column.key);
                            }}
                        >
                            <span class="sort-indicator" aria-hidden="true">{getSortGlyph(activeSortColumn, sortDirection, column.key)}</span>
                        </button>
                    </span>
                </th>
            {/if}
        {/each}
    </tr>
    {#if isShinyView}
        <tr class="column-filter-row table-sizing-row">
            {#each playerColumns as column (column.key)}
                <th class={column.alignClass}>
                    {#if column.key !== '_rank' && column.sortable !== false}
                        <input
                            type="text"
                            value={columnFilters[column.key] || ''}
                            oninput={(event) => updateColumnFilter(column.key, event.currentTarget.value)}
                            placeholder="All"
                            aria-label={`Filter ${column.label}`}
                        />
                    {/if}
                </th>
            {/each}
        </tr>
    {/if}
{/snippet}

<style>
    .leaderboard-page {
        min-height: calc(100dvh - var(--nav-sticky-offset));
        background: var(--bg);
    }

    .leaderboard-container {
        max-width: 1880px;
        padding-bottom: 28px;
    }

    .leaderboard-workspace {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(320px, 390px);
        gap: 18px;
        align-items: start;
        margin-top: 18px;
    }

    .leaderboard-table-panel {
        min-width: 0;
    }

    /* Season, team, position and age, the search taking what's left, then the toggles and the
       export; the row wraps rather than squeezing. */
    .leaderboard-controls {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        align-items: center;
        margin-bottom: 14px;
    }

    .leaderboard-controls .control-field {
        flex: 0 1 150px;
        min-width: 120px;
    }

    .leaderboard-controls .control-field--season {
        flex-basis: 180px;
    }

    .leaderboard-controls .control-field--search {
        flex: 1 1 220px;
    }

    .control-toggles {
        display: flex;
        gap: 8px;
    }

    /* The column sets, the Filters panel, the chips, picking and sharing are the Modern view's;
       the Shiny view keeps the archived app's row, table and per-column filters. */
    :global(:root[data-view='shiny']) .modern-only {
        display: none;
    }

    :global(:root:not([data-view='shiny'])) .shiny-only {
        display: none;
    }

    /* Filters: a panel under its button, over the table, until a press outside or Escape. */
    .filters-anchor {
        position: relative;
    }

    .filters-panel {
        position: absolute;
        top: calc(100% + 8px);
        left: 0;
        z-index: 45;
        width: 400px;
        max-width: calc(100vw - 24px);
        padding: 14px 16px 16px;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg-elevated);
        box-shadow: 0 18px 44px color-mix(in srgb, var(--text) 16%, transparent);
    }

    .filters-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 6px;
        color: var(--text);
        font-size: 14px;
    }

    .filters-label {
        margin: 12px 0 6px;
        color: var(--text-muted);
        font-size: 11px;
        font-weight: 750;
        letter-spacing: 0.08em;
        text-transform: uppercase;
    }

    /* One choice among a few: joined buttons, the chosen one filled. */
    .segmented {
        display: flex;
        padding: 3px;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        background: var(--bg);
    }

    .segmented button {
        flex: 1 1 auto;
        height: 30px;
        padding: 0 10px;
        border: 0;
        border-radius: calc(var(--radius-sm) - 2px);
        background: none;
        color: var(--text-secondary);
        font-family: var(--font-sans);
        font-size: 13px;
        font-weight: 650;
        white-space: nowrap;
        cursor: pointer;
    }

    .segmented button:hover {
        color: var(--text);
    }

    .segmented button.active {
        background: var(--bg-surface);
        color: var(--text);
        box-shadow: 0 1px 3px color-mix(in srgb, var(--text) 18%, transparent);
    }

    .filters-ranges {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px 14px;
    }

    .range-field {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
    }

    .range-label {
        flex: none;
        width: 32px;
        color: var(--text);
        font-size: 12px;
        font-weight: 750;
    }

    .range-dash {
        color: var(--text-muted);
        font-size: 12px;
    }

    .range-field input {
        flex: 1 1 0;
        width: 100%;
        min-width: 0;
        height: 32px;
        padding: 0 8px;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        background: var(--bg);
        color: var(--text);
        font-family: var(--font-sans);
        font-size: 13px;
        font-variant-numeric: tabular-nums;
    }

    .range-field input:focus {
        outline: none;
        border-color: var(--accent);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
    }

    /* The row's actions, quiet: text and an icon, no box until hovered. */
    .control-actions {
        display: flex;
        gap: 2px;
        margin-left: auto;
    }

    .tool-action {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 42px;
        padding: 0 10px;
        border: 0;
        border-radius: var(--radius-sm);
        background: none;
        color: var(--text-secondary);
        font-family: var(--font-sans);
        font-size: 13px;
        font-weight: 700;
        white-space: nowrap;
        cursor: pointer;
    }

    .tool-action:hover:not(:disabled) {
        background: var(--bg-hover);
        color: var(--text);
    }

    .tool-action:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 1px;
    }

    .tool-action.active {
        background: color-mix(in srgb, var(--accent) 12%, transparent);
        color: var(--text);
    }

    .tool-action:disabled {
        cursor: not-allowed;
        opacity: 0.5;
    }

    .tool-action svg path,
    .trend-toggle svg path {
        fill: none;
        stroke: currentColor;
        stroke-width: 1.5;
        stroke-linejoin: round;
        stroke-linecap: round;
    }

    /* The table's bar: its column sets as tabs, the season line at the end. */
    .view-bar {
        display: flex;
        align-items: center;
        gap: 12px;
        margin: 0 0 10px;
        border-bottom: 1px solid var(--border-subtle);
    }

    .column-tabs {
        display: flex;
        gap: 2px;
    }

    .column-tabs button {
        height: 38px;
        padding: 0 12px;
        border: 0;
        background: none;
        color: var(--text-secondary);
        font-family: var(--font-sans);
        font-size: 13px;
        font-weight: 700;
        white-space: nowrap;
        cursor: pointer;
        box-shadow: inset 0 -2px 0 transparent;
    }

    .column-tabs button:hover {
        color: var(--text);
    }

    .column-tabs button.active {
        color: var(--text);
        box-shadow: inset 0 -2px 0 var(--accent);
    }

    .trend-toggle {
        display: inline-flex;
        flex: none;
        align-items: center;
        margin-left: auto;
        gap: 6px;
        height: 30px;
        padding: 0 11px;
        border: 1px solid var(--border);
        border-radius: 999px;
        background: none;
        color: var(--text-secondary);
        font-family: var(--font-sans);
        font-size: 12px;
        font-weight: 700;
        white-space: nowrap;
        cursor: pointer;
    }

    .trend-toggle:hover {
        color: var(--text);
    }

    /* Shown while the insight cards sit under the table (below 1840px). */
    .insights-jump {
        display: none;
        flex: none;
        align-items: center;
        gap: 4px;
        height: 30px;
        margin-left: -4px;
        padding: 0 10px;
        border: 0;
        border-radius: 999px;
        background: color-mix(in srgb, var(--accent) 10%, var(--bg));
        color: var(--accent);
        font-family: var(--font-sans);
        font-size: 12px;
        font-weight: 750;
        white-space: nowrap;
        cursor: pointer;
    }

    .insights-jump:hover {
        background: color-mix(in srgb, var(--accent) 18%, var(--bg));
    }

    .insight-rail {
        scroll-margin-top: calc(var(--nav-sticky-offset, 0px) + 12px);
    }

    .insight-rail:focus {
        outline: none;
    }

    .trend-toggle.active {
        border-color: var(--accent);
        background: color-mix(in srgb, var(--accent) 10%, transparent);
        color: var(--text);
    }

    .active-filters {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 8px;
        margin: -4px 0 12px;
        font-size: 12px;
    }

    .active-filters-count {
        margin-right: 4px;
        color: var(--text-secondary);
        font-weight: 650;
    }

    .filter-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 28px;
        padding: 0 8px 0 10px;
        border: 1px solid var(--border);
        border-radius: 999px;
        background: var(--bg-surface);
        color: var(--text);
        font-family: var(--font-sans);
        font-size: 12px;
        font-weight: 650;
        cursor: pointer;
    }

    .filter-chip span {
        color: var(--text-muted);
        font-size: 15px;
        line-height: 1;
    }

    .filter-chip:hover,
    .filter-chip:focus-visible {
        border-color: var(--accent);
    }

    .filter-clear {
        padding: 4px;
        border: 0;
        background: none;
        color: var(--accent);
        font-family: var(--font-sans);
        font-size: 12px;
        font-weight: 750;
        cursor: pointer;
    }

    .filter-clear:hover {
        text-decoration: underline;
        text-underline-offset: 2px;
    }

    /* Picking players: a checkbox in place of each rank, and a tray of the picks at the foot of
       the screen, clear of the last rows. */
    .leaderboard-page.picking {
        padding-bottom: 96px;
    }

    .pick-box {
        width: 16px;
        height: 16px;
        margin: 0;
        vertical-align: middle;
        accent-color: var(--accent);
        cursor: pointer;
    }

    .pick-tray {
        position: fixed;
        left: 50%;
        bottom: 16px;
        z-index: 60;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 12px;
        width: min(760px, calc(100vw - 32px));
        padding: 10px 12px;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg-elevated);
        box-shadow: 0 14px 36px color-mix(in srgb, var(--text) 18%, transparent);
        transform: translateX(-50%);
    }

    .pick-tray-title {
        margin: 0;
        color: var(--text-secondary);
        font-size: 12px;
        font-weight: 700;
    }

    .pick-tray-note {
        flex-basis: 100%;
        margin: 0;
        color: var(--text-secondary);
        font-size: 12px;
        line-height: 1.4;
    }

    .pick-list {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin: 0;
        padding: 0;
        list-style: none;
    }

    .pick-list li {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 28px;
        padding: 0 4px 0 10px;
        border: 1px solid var(--border);
        border-radius: 999px;
        background: var(--bg-surface);
        color: var(--text);
        font-size: 12px;
        font-weight: 650;
    }

    .pick-list button {
        width: 22px;
        height: 22px;
        border: 0;
        border-radius: 50%;
        background: none;
        color: var(--text-muted);
        font-size: 15px;
        line-height: 1;
        cursor: pointer;
    }

    .pick-list button:hover {
        background: var(--bg-hover);
        color: var(--text);
    }

    .pick-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-left: auto;
    }

    .pick-action {
        display: inline-flex;
        align-items: center;
        height: 32px;
        padding: 0 12px;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        background: var(--bg-surface);
        color: var(--text);
        font-family: var(--font-sans);
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
    }

    .pick-action:hover:not(:disabled) {
        border-color: var(--accent);
        color: var(--text);
    }

    .pick-action:disabled {
        cursor: not-allowed;
        opacity: 0.55;
    }

    /* Like the site's .btn-primary, which this page's touch layout hides. */
    .pick-action--primary,
    .pick-action--primary:hover {
        border-color: var(--accent);
        background: var(--accent);
        color: #fff;
    }

    .pick-action--primary:hover {
        border-color: var(--accent-hover);
        background: var(--accent-hover);
    }

    .toggle-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 42px;
        padding: 0 12px;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        background: var(--bg-surface);
        color: var(--text-secondary);
        font-family: var(--font-sans);
        font-size: 13px;
        font-weight: 700;
        white-space: nowrap;
        cursor: pointer;
    }

    .toggle-chip:hover {
        border-color: var(--text-muted);
        color: var(--text);
    }

    .toggle-chip:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 1px;
    }

    .toggle-chip.active {
        border-color: var(--accent);
        color: var(--text);
        background: color-mix(in srgb, var(--accent) 10%, var(--bg-surface));
    }

    .toggle-chip svg path {
        fill: none;
        stroke: currentColor;
        stroke-width: 1.4;
        stroke-linejoin: round;
        stroke-linecap: round;
    }

    .toggle-chip.active svg path {
        color: var(--accent);
    }

    .toggle-count {
        min-width: 18px;
        padding: 1px 5px;
        border-radius: 999px;
        background: var(--bg-hover);
        color: var(--text);
        font-family: var(--font-mono);
        font-size: 11px;
        text-align: center;
    }

    .leaderboard-value-note {
        margin: -2px 0 12px;
        color: var(--text-secondary);
        font-size: 12px;
        line-height: 1.5;
    }

    .leaderboard-value-note strong {
        color: var(--text);
    }

    .leaderboard-value-note a {
        color: var(--accent);
        font-weight: 750;
    }

    .leaderboard-value-note a:hover {
        text-decoration: underline;
        text-underline-offset: 2px;
    }

    .control-field {
        display: grid;
    }

    .control-field select,
    .search-control input {
        width: 100%;
        height: 42px;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        background: var(--bg-surface);
        color: var(--text);
        font-family: var(--font-sans);
        font-size: 13px;
        outline: none;
    }

    .control-field select {
        padding: 0 12px;
    }

    .search-control {
        position: relative;
    }

    .search-control::before {
        content: '';
        position: absolute;
        left: 14px;
        top: 50%;
        width: 11px;
        height: 11px;
        border: 1.6px solid var(--graphic-muted);
        border-radius: 50%;
        transform: translateY(-58%);
        pointer-events: none;
    }

    .search-control::after {
        content: '';
        position: absolute;
        left: 24px;
        top: 25px;
        width: 7px;
        height: 1.6px;
        background: var(--graphic-muted);
        transform: rotate(45deg);
        transform-origin: left center;
        pointer-events: none;
    }

    .search-control input {
        padding: 0 12px 0 40px;
    }

    .control-field select:focus,
    .search-control input:focus {
        border-color: var(--accent);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
    }

    /* The toolbar's button matches its 42px inputs. */
    .leaderboard-controls .btn {
        height: 42px;
    }

    .leaderboard-pagination {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 14px;
        margin-top: 12px;
        color: var(--text-secondary);
        font-size: 12px;
        font-weight: 750;
    }

    .leaderboard-pagination button {
        width: 34px;
        height: 34px;
        display: grid;
        place-items: center;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        background: var(--bg-surface);
        color: var(--text);
        font-size: 20px;
        line-height: 1;
    }

    .leaderboard-pagination button:hover:not(:disabled) {
        border-color: var(--accent);
        color: var(--accent);
    }

    .leaderboard-pagination button:disabled {
        opacity: 0.4;
        cursor: not-allowed;
    }

    .table-wrapper {
        --wide-sticky-header-height: 44px;
        --frozen-rank-width: 52px;
        --frozen-player-width: 216px;
        --pinned-width: calc(var(--frozen-rank-width) + var(--frozen-player-width));
        position: relative;
        border: 1px solid var(--border-subtle);
        border-radius: var(--radius-sm);
        background: var(--bg);
        overflow: visible;
        margin-bottom: 24px;
    }

    .table-shell {
        position: relative;
    }

    .sticky-header-shell {
        position: sticky;
        top: var(--nav-sticky-offset);
        z-index: 30;
        margin-bottom: calc(-1 * var(--wide-sticky-header-height));
        border-radius: var(--radius-sm) var(--radius-sm) 0 0;
        overflow: hidden;
    }

    .table-header-scroll {
        overflow: hidden;
    }

    .table-body-scroll {
        overflow-x: auto;
    }

    table {
        border-collapse: separate;
        border-spacing: 0;
        font-size: 13px;
        width: max-content;
        min-width: 100%;
    }

    th {
        height: var(--wide-sticky-header-height);
        background: color-mix(in srgb, var(--bg-elevated) 86%, var(--bg));
        box-shadow: inset 0 -1px 0 var(--border);
        border-bottom: 1px solid var(--border);
        padding: 0 7px;
        text-align: left;
        font-size: 11px;
        font-weight: 850;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-secondary);
        white-space: nowrap;
    }

    /* 7px a side keeps all eighteen columns on a 1440px screen. */
    td {
        height: 48px;
        padding: 7px;
        border-bottom: 1px solid color-mix(in srgb, var(--border-subtle) 72%, transparent);
        white-space: nowrap;
        background: var(--bg);
    }

    tbody tr:nth-child(even) td {
        background: color-mix(in srgb, var(--bg-surface) 42%, var(--bg));
    }

    th.sortable {
        cursor: pointer;
        user-select: none;
    }

    .header-label-wrap {
        display: inline-flex;
        align-items: center;
        gap: 4px;
    }

    th.sortable:hover {
        background: var(--bg-hover);
    }

    th.active {
        color: var(--text);
    }

    .sort-indicator {
        margin-left: 2px;
        opacity: 0.55;
        font-size: 11px;
        color: var(--text-muted);
    }

    th.active .sort-indicator {
        color: var(--accent);
        opacity: 1;
    }

    /* The group row and the column row have set heights: the sticky header sums the two, and a
       height taken from that sum would feed back into it. */
    .table-wrapper.grouped {
        --wide-sticky-header-height: 62px;
    }

    /* A group's name sits over its first column, so a phone shows it before any sideways scroll. */
    .grouped .group-row th {
        height: 22px;
        box-shadow: none;
        border-bottom: 0;
        color: var(--text-muted);
        font-size: 11px;
        letter-spacing: 0.08em;
        text-align: left;
    }

    .grouped .group-row th.group {
        position: relative;
        padding-bottom: 4px;
        vertical-align: bottom;
    }

    /* A rule under each group's name spans the columns it covers. */
    .grouped .group-row th.group::after {
        content: '';
        position: absolute;
        right: 7px;
        bottom: 2px;
        left: 7px;
        height: 2px;
        border-radius: 1px;
        background: var(--border);
    }

    .grouped .header-row th {
        height: 40px;
    }

    .leaderboard-cell--rank,
    .table-header-scroll :is(.group-row, .header-row, .column-filter-row) th:nth-child(1) {
        position: sticky;
        left: 0;
        z-index: 1;
        background: var(--bg);
    }

    .table-header-scroll :is(.group-row, .header-row, .column-filter-row) th:nth-child(1) {
        z-index: 22;
        background: color-mix(in srgb, var(--bg-elevated) 86%, var(--bg));
    }

    .leaderboard-cell--rank {
        width: var(--frozen-rank-width);
        min-width: var(--frozen-rank-width);
        max-width: var(--frozen-rank-width);
        color: var(--text-secondary);
        text-align: center;
        font-family: var(--font-mono);
        font-size: 13px;
        font-weight: var(--figure-weight);
    }

    .leaderboard-cell--player,
    .table-header-scroll :is(.group-row, .header-row, .column-filter-row) th:nth-child(2) {
        position: sticky;
        left: var(--frozen-rank-width);
        z-index: 1;
        min-width: var(--frozen-player-width);
        background: var(--bg);
        box-shadow: 1px 0 0 var(--border-subtle);
    }

    .table-header-scroll :is(.group-row, .header-row, .column-filter-row) th:nth-child(2) {
        z-index: 21;
        background: color-mix(in srgb, var(--bg-elevated) 86%, var(--bg));
    }

    tbody tr:nth-child(even) .leaderboard-cell--rank,
    tbody tr:nth-child(even) .leaderboard-cell--player {
        background: color-mix(in srgb, var(--bg-surface) 42%, var(--bg));
    }

    .table-body-scroll tr:hover td,
    .table-body-scroll tr:hover .leaderboard-cell--rank,
    .table-body-scroll tr:hover .leaderboard-cell--player {
        background: var(--bg-hover);
    }

    .leaderboard-cell--num {
        text-align: right;
        font-family: var(--font-mono);
        font-size: 13px;
        font-weight: 500;
    }

    .leaderboard-cell--dpm {
        font-weight: var(--figure-weight-strong);
    }

    /* Experimental, so it reads quieter than DARKO's own ratings. */
    .leaderboard-cell--market-rating {
        color: var(--text-secondary);
    }

    th.num {
        text-align: right;
    }

    .leaderboard-cell--team {
        min-width: 86px;
        color: var(--text-secondary);
    }

    .player-cell {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        margin-left: -4px;
    }

    /* Under each DPM, a small offense/defense split: offense orange, defense blue. */
    .dpm-figure,
    .dpm-split {
        display: block;
    }

    .leaderboard-cell--dpm {
        min-width: 68px;
    }

    .dpm-split :global(.od-bar) {
        width: 54px;
        height: 7px;
        margin: 3px 0 0 auto;
    }

    .dpm-split :global(.od-bar-half) {
        height: 5px;
        gap: 1px;
    }

    .dpm-split :global(.od-bar-zero) {
        height: 7px;
    }

    /* The season sparkline: drawn, so centred and unsorted. */
    th.drawn {
        text-align: center;
    }

    .leaderboard-cell--drawn {
        text-align: center;
    }

    .leaderboard-cell--trend :global(.sparkline) {
        margin: 0 auto;
    }

    .trend-pending {
        display: block;
        width: 84px;
        height: 2px;
        margin: 0 auto;
        border-radius: 1px;
        background: var(--border-subtle);
    }

    .player-link,
    .team-link {
        color: var(--text);
        display: inline-flex;
        align-items: center;
        gap: 6px;
    }

    .player-link {
        flex-direction: row;
        font-weight: 850;
    }

    .player-link small {
        color: var(--text-muted);
        font-size: 11px;
        font-weight: 700;
    }

    .player-text {
        display: grid;
        line-height: 1.25;
    }

    .player-text small {
        font-variant-numeric: tabular-nums;
    }

    /* The team under the name, shown only where the Team column is not. */
    .player-team-inline {
        display: none;
    }

    .player-link:hover,
    .team-link:hover {
        color: var(--accent);
    }

    .team-link {
        color: var(--text-secondary);
        font-weight: 800;
    }

    .team-mark {
        width: 22px;
        height: 22px;
        display: inline-grid;
        place-items: center;
        border-radius: 50%;
        background: var(--bg-elevated);
    }

    .team-mark img {
        width: 18px;
        height: 18px;
        object-fit: contain;
    }

    .metric-muted,
    .cell-muted {
        color: var(--text-muted);
    }

    .cell-est {
        color: var(--text-muted);
        font-size: 11px;
        font-weight: 400;
    }

    .empty-row,
    .empty-state,
    .empty-mini {
        padding: 22px;
        text-align: center;
        color: var(--text-muted);
        font-family: var(--font-sans);
        font-size: 13px;
    }

    /* Beside the table on the widest screens. Three cards stand taller than a screen, so the rail
       scrolls with the page rather than sticking, which would hide the last card's foot. */
    .insight-rail {
        display: grid;
        gap: 14px;
    }

    .insight-card {
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        background: color-mix(in srgb, var(--bg-elevated) 72%, var(--bg));
        color: var(--text);
        padding: 18px;
        box-shadow: 0 16px 36px color-mix(in srgb, var(--text) 13%, transparent);
    }

    .insight-card-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 14px;
    }

    .insight-card-header--distribution {
        align-items: flex-start;
    }

    .distribution-title-control {
        display: grid;
        gap: 8px;
        min-width: 0;
    }

    .insight-card h2 {
        font-size: 16px;
        line-height: 1.1;
        font-weight: 850;
        letter-spacing: 0;
    }

    .insight-info {
        width: 16px;
        height: 16px;
        border-radius: 50%;
        display: inline-grid;
        place-items: center;
        border: 1px solid var(--graphic-muted);
        color: var(--text-secondary);
        font-size: 11px;
        font-family: var(--font-mono);
    }

    .distribution-select {
        width: min(210px, 100%);
        min-height: 34px;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        background: var(--bg-surface);
        color: var(--text);
        font-family: var(--font-sans);
        font-size: 12px;
        font-weight: 700;
        padding: 0 28px 0 10px;
        outline: none;
    }

    .distribution-select:focus-visible {
        border-color: var(--accent);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
    }

    .distribution-chart {
        display: block;
        width: 100%;
        margin-top: 14px;
    }

    .distribution-stats {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 8px;
        margin-top: 8px;
    }

    .distribution-stats div {
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        padding: 9px 10px;
        background: color-mix(in srgb, var(--bg-surface) 45%, transparent);
    }

    .distribution-stats span {
        display: block;
        color: var(--text-secondary);
        font-size: 12px;
        margin-bottom: 4px;
    }

    .distribution-stats strong {
        display: block;
        color: var(--accent);
        font-family: var(--font-mono);
        font-size: 16px;
        font-weight: var(--figure-weight-strong);
    }

    .position-tabs {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 4px;
        border: 1px solid var(--border);
        background: var(--bg-surface);
        border-radius: var(--radius-sm);
        padding: 4px;
        margin-bottom: 16px;
    }

    .position-tabs button {
        border: none;
        border-radius: calc(var(--radius-sm) - 2px);
        background: transparent;
        color: var(--text-secondary);
        height: 34px;
        cursor: pointer;
        font-family: var(--font-sans);
        font-size: 12px;
        font-weight: 850;
    }

    .position-tabs button.active {
        background: color-mix(in srgb, var(--accent) 24%, var(--bg-surface));
        color: var(--text);
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 46%, transparent);
    }

    .position-list {
        display: grid;
        gap: 13px;
    }

    .position-table-head,
    .shiny-plot-caption {
        display: none;
    }

    .position-player {
        display: grid;
        grid-template-columns: 22px 34px minmax(0, 1fr) auto;
        align-items: center;
        gap: 10px;
        color: var(--text);
    }

    .position-player:hover {
        color: var(--accent);
    }

    .position-rank {
        color: var(--text-secondary);
        font-family: var(--font-mono);
        font-weight: var(--figure-weight-strong);
    }

    .mini-headshot {
        width: 34px;
        height: 34px;
        border-radius: 50%;
        display: grid;
        place-items: center;
        overflow: hidden;
        background: var(--bg-surface);
        color: var(--text-secondary);
        font-size: 11px;
        font-weight: 850;
    }

    .mini-headshot img {
        grid-area: 1 / 1;
        width: 42px;
        height: 34px;
        object-fit: cover;
        object-position: center top;
    }

    .position-player-main {
        display: grid;
        gap: 7px;
        min-width: 0;
    }

    .position-player-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 13px;
        font-weight: 850;
    }

    /* A bare <small> would shrink to 10.8px, under the 11px floor. */
    .position-player-position {
        font-size: 11px;
    }

    .position-player-main small {
        color: var(--text-secondary);
        margin-left: 3px;
        font-weight: 700;
    }

    .position-bar {
        height: 3px;
        border-radius: 999px;
        background: var(--border);
        overflow: hidden;
    }

    .position-bar span {
        display: block;
        height: 100%;
        border-radius: inherit;
        background: var(--accent);
    }

    .position-player strong {
        color: var(--accent);
        font-family: var(--font-mono);
        font-size: 14px;
        font-weight: var(--figure-weight-strong);
    }

    .insight-note {
        margin-top: 18px;
        color: var(--text-secondary);
        font-size: 12px;
    }

    /* The insight cards move under the table until the screen is wide enough for both (about
       1840px), so the table keeps its full width and every column: three a row, then two with the
       last across both once a third of the width is too narrow for a podium. */
    @media (max-width: 1839px) {
        .leaderboard-workspace {
            grid-template-columns: 1fr;
        }

        .insights-jump {
            display: inline-flex;
        }

        .insight-rail {
            grid-template-columns: repeat(3, minmax(0, 1fr));
        }
    }

    @media (max-width: 1099px) {
        .insight-rail {
            grid-template-columns: repeat(2, minmax(0, 1fr));
        }

        .insight-rail > :last-child {
            grid-column: 1 / -1;
        }
    }

    /* Two selects a row, then the search on its own. */
    @media (max-width: 920px) {
        .leaderboard-controls .control-field {
            flex: 1 1 calc(50% - 5px);
        }

        .leaderboard-controls .control-field--search {
            flex-basis: 100%;
        }

        .insight-rail {
            grid-template-columns: 1fr;
        }
    }

    /* Touch/mobile scroll mode */
    @media (hover: none) and (pointer: coarse) and (max-width: 1024px),
        (any-hover: none) and (any-pointer: coarse) and (max-width: 1024px) {
        .sticky-header-shell {
            display: none;
        }

        .table-body-scroll {
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
        }

        .table-semantic-row {
            display: none;
        }

        .table-sizing-head .table-sizing-row th {
            visibility: visible;
            pointer-events: auto;
        }

        th {
            position: static;
            left: auto;
            box-shadow: none;
        }

        /* The rank and the name stay put while the rest of the row scrolls sideways under them,
           and so do their header cells, which here are the table's own. */
        .table-sizing-head :is(.group-row, .header-row, .column-filter-row) th:nth-child(1),
        .table-sizing-head :is(.group-row, .header-row, .column-filter-row) th:nth-child(2) {
            position: sticky;
            z-index: 2;
            background: color-mix(in srgb, var(--bg-elevated) 86%, var(--bg));
        }

        .table-sizing-head :is(.group-row, .header-row, .column-filter-row) th:nth-child(1) {
            left: 0;
        }

        .table-sizing-head :is(.group-row, .header-row, .column-filter-row) th:nth-child(2) {
            left: var(--frozen-rank-width);
            box-shadow: 1px 0 0 var(--border-subtle);
        }

        table {
            width: max-content;
            min-width: 100%;
        }

        .btn,
        .tool-action--csv {
            display: none;
        }
    }
    /* End touch/mobile scroll mode */

    @media (max-width: 768px) {
        .leaderboard-container {
            padding: 0 12px 24px;
        }

        .leaderboard-page.picking {
            padding-bottom: 170px;
        }

        .pick-tray {
            bottom: 10px;
        }

        .pick-actions {
            margin-left: 0;
        }

        .pick-action {
            padding: 0 10px;
        }

        td {
            height: 42px;
            padding: 6px 9px;
        }

        th {
            padding: 0 9px;
        }

        .leaderboard-cell--player {
            min-width: 178px;
        }

        .distribution-stats {
            grid-template-columns: repeat(2, 1fr);
        }
    }

    /* A phone shows each player's DPM, offense and defense beside the name before any sideways
       scroll: the team moves under the name, and the rank and name columns narrow. */
    @media (max-width: 640px) {
        .table-wrapper {
            --frozen-rank-width: 32px;
            --frozen-player-width: 160px;
        }

        th.team,
        .leaderboard-cell--team {
            display: none;
        }

        .player-team-inline {
            display: inline;
        }

        td,
        th {
            padding-inline: 7px;
        }

        th.rank,
        .leaderboard-cell--rank {
            width: var(--frozen-rank-width);
            min-width: var(--frozen-rank-width);
            max-width: var(--frozen-rank-width);
            padding-inline: 2px;
        }

        .leaderboard-cell--player {
            min-width: var(--frozen-player-width);
            max-width: var(--frozen-player-width);
        }

        .player-cell,
        .player-link,
        .player-text {
            min-width: 0;
        }

        .player-text > span {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .leaderboard-cell--dpm {
            min-width: 56px;
        }

        .dpm-split :global(.od-bar) {
            width: 42px;
        }
    }

    /* A phone: season and team side by side, the search, then Filters and the watchlist with the
       actions as icons on one line; the column tabs scroll sideways. */
    @media (max-width: 640px) {
        .tool-label {
            display: none;
        }

        /* Compare keeps its word: the box alone reads as a checkbox. */
        .tool-action--compare {
            gap: 4px;
        }

        .tool-action--compare .tool-label {
            display: inline;
            font-size: 12px;
        }

        .tool-action {
            padding: 0 6px;
        }

        .view-bar {
            margin-right: -12px;
            padding-right: 12px;
            overflow-x: auto;
            scrollbar-width: none;
        }

        .view-bar::-webkit-scrollbar {
            display: none;
        }

        /* The way down stays at the bar's end while the tabs scroll under it. */
        .insights-jump {
            position: sticky;
            right: 0;
            box-shadow: -14px 0 10px -6px var(--bg);
        }

        .insights-jump::after {
            content: '';
            position: absolute;
            top: -4px;
            bottom: -4px;
            left: 100%;
            width: 12px;
            background: var(--bg);
        }

        .filters-ranges {
            gap: 8px 10px;
        }
    }
</style>
