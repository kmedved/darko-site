<script>
    import { onMount, tick } from 'svelte';
    import { apiCareerProjection } from '$lib/api.js';
    import { replaceState } from '$app/navigation';
    import CareerArcsDirectory from '$lib/components/CareerArcsDirectory.svelte';
    import CareerArcsExplorer from '$lib/components/CareerArcsExplorer.svelte';
    import CareerArcsOverview from '$lib/components/CareerArcsOverview.svelte';
    import CareerArcsMatchups from '$lib/components/CareerArcsMatchups.svelte';
    import PageHeader from '$lib/components/PageHeader.svelte';
    import PlayerSearchField from '$lib/components/PlayerSearchField.svelte';
    import { pinnedRelease, releaseCareerArcsLeague } from '$lib/release/client.js';
    import { bestAheadAge, filterCareerArcsRows, parseCareerArcsPlayerKey, similarArcs, unpackCareerArcsPlayer } from '$lib/utils/careerArcs.js';
    import { unpackRows } from '$lib/utils/columnar.js';
    import { lastName } from '$lib/utils/daily.js';
    import { getSeriesColor } from '$lib/utils/chartTheme.js';
    import { MAX_CHART_PLAYERS } from '$lib/utils/careerChartSpec.js';
    import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
    import { teamAbbr } from '$lib/utils/teamAbbreviations.js';
    import { formatAsOfDate, seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

    let { data } = $props();

    const metadata = $derived(data.metadata ?? null);
    const levels = $derived(metadata?.levels ?? []);
    const ranks = $derived(metadata?.tierRanks ?? []);
    const rows = $derived(
        (data.players?.keys ? unpackRows(data.players) : []).map((row) => ({
            ...row,
            team_abbr: teamAbbr(row.team_name),
            rating_now: row.o_now == null || row.d_now == null ? null : row.o_now + row.d_now,
            best_age: bestAheadAge(row),
            best_season: row.best_h == null ? null : seasonLabelFromEndYear(metadata.firstSeason + row.best_h - 1),
            mvp_odds: row.tier_odds?.[0] ?? null,
            all_star: row.tier_odds?.[2] ?? null
        })).sort((a, b) => (b.future_fair_salary ?? b.future_value) - (a.future_fair_salary ?? a.future_value))
    );
    // Pairs whose answer depends on how long you keep them, picked when the release was built.
    const matchups = $derived.by(() => {
        const byKey = new Map(rows.map((row) => [String(row.player_key), row]));
        return (data.matchups ?? [])
            .map((matchup) => ({ ...matchup, rows: matchup.keys.map((key) => byKey.get(key)) }))
            .filter((matchup) => matchup.rows.every(Boolean));
    });
    // The three biggest futures, and the best players today who are past 30.
    const picks = $derived.by(() => {
        const futures = rows.slice(0, 3);
        const veterans = rows
            .filter((row) => row.o_now != null && row.age_at_first_season >= 31 && !futures.includes(row))
            .sort((a, b) => b.o_now + b.d_now - a.o_now - a.d_now)
            .slice(0, 2);
        return [...futures, ...veterans];
    });
    const issued = $derived(metadata?.issueDate ? formatAsOfDate(metadata.issueDate, { short: true }) : null);

    // A choice on the page replaces the player it was served with, until the page is served again.
    let displayed = $derived(data.initialPlayer ? [unpackCareerArcsPlayer(data.initialPlayer)] : []);
    const player = $derived(displayed[0]);
    const rivals = $derived(displayed.slice(1));
    let explorerView = $state('range');
    let leagueSelection = $derived(data.requestedPlayerKey);
    let league = $state(null);
    let initialDraw = $state(null);
    let initialBest = $state(null);
    let playerQuery = $state('');
    let leagueLoading = $state(true);
    let pending = $state.raw(null);
    let failed = $state(false);
    let stage = $state(null);
    let charts = $state(null);
    let overview = $state(null);

    const selectedKey = $derived(player?.meta.player_key ?? null);
    const shownKeys = $derived(displayed.map((item) => String(item.meta.player_key)));
    const requestedKeys = $derived(pending?.keys ?? shownKeys);
    const full = $derived(requestedKeys.length >= MAX_CHART_PLAYERS);
    const suggestions = $derived.by(() => {
        const candidates = league && player ? similarArcs(league, rows, selectedKey, 9) : picks;
        return candidates.filter((row) => !requestedKeys.includes(row.player_key)).slice(0, 4);
    });

    onMount(() => {
        if (!data.available) return;
        const params = new URL(window.location.href).searchParams;
        const vs = params.get('vs') ?? '';
        const wanted = vs.split(',').map(parseCareerArcsPlayerKey).filter((key) => rows.some((row) => row.player_key === key));
        // Let the charts and the table take their places before jumping to a linked player.
        const initial = leagueSelection;
        const loadLeague = pinnedRelease() ? releaseCareerArcsLeague() : Promise.resolve(null);
        loadLeague.then((file) => {
            const draw = Number(params.get('replay'));
            if (Number.isInteger(draw) && draw >= 1 && draw <= file?.replays?.count) initialDraw = draw;
            const best = rows.find((row) => row.player_key === params.get('best'));
            if (best?.best_draw && best.best_draw <= file?.replays?.count && (!initialDraw || initialDraw === best.best_draw)) {
                initialDraw = best.best_draw;
                initialBest = best;
            }
            league = file;
        }).catch(() => {}).finally(async () => {
            leagueLoading = false;
            if (window.location.hash) return;
            if (initialDraw) {
                await tick();
                charts?.scrollIntoView({ behavior: 'instant', block: 'start' });
            } else if (initial && initial === selectedKey) {
                await showPlayer('instant');
            }
        });
        if (initial && wanted.length) void choose([initial, ...wanted], { linked: true });
    });

    function replay(key, draw, horizon, best = false) {
        overview.replay(key, draw, horizon, best);
    }

    async function showPlayer(behavior = 'smooth') {
        await tick();
        // The directory's sparklines and the league chart measure their containers on mount.
        requestAnimationFrame(() => {
            stage?.focus({ preventScroll: true });
            stage?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : behavior, block: 'start' });
        });
    }

    function searchPlayers(text) {
        if (!text.trim()) return [];
        return filterCareerArcsRows(rows, text).filter((row) => !requestedKeys.includes(row.player_key)).slice(0, 12).map((row) => ({
            nba_id: row.player_key,
            player_name: row.player_name,
            team_name: row.nba_id == null ? `${row.draft_year} draft` : `Age ${Math.floor(row.age_at_first_season)}`,
            dpm: row.y1_total
        }));
    }

    async function loadPlayer(key) {
        return unpackCareerArcsPlayer(await apiCareerProjection(key));
    }

    function syncAddress() {
        leagueSelection = selectedKey;
        const url = new URL(window.location.href);
        url.hash = '';
        url.searchParams.delete('replay');
        url.searchParams.delete('best');
        if (player) url.searchParams.set('player', player.meta.player_key);
        else url.searchParams.delete('player');
        if (rivals.length) url.searchParams.set('vs', rivals.map((rival) => rival.meta.player_key).join(','));
        else url.searchParams.delete('vs');
        replaceState(url, {});
    }

    // Resolve a group together so a shared comparison keeps the same order and colors.
    async function choose(keys, { jump = false, linked = false } = {}) {
        const request = { keys: [...new Set(keys)].slice(0, MAX_CHART_PLAYERS) };
        pending = request;
        failed = false;
        try {
            const group = await Promise.all(request.keys.map((key) =>
                displayed.find((item) => item.meta.player_key === key) ?? loadPlayer(key)
            ));
            if (pending !== request) return;
            displayed = group;
            explorerView = 'range';
            if (!linked) syncAddress();
        } catch {
            if (pending === request) failed = true;
        } finally {
            if (pending === request) {
                pending = null;
                if (jump) await showPlayer();
            }
        }
    }

    function select(key, vs = null) {
        return choose(vs ? [key, vs] : [key], { jump: true });
    }

    function add(key) {
        return choose([...requestedKeys, key]);
    }

    function remove(key) {
        return choose(requestedKeys.filter((id) => id !== key));
    }

    function surprise() {
        const others = rows.filter((row) => !requestedKeys.includes(row.player_key) && row.s1 >= 0.9);
        if (others.length) void add(others[Math.floor(Math.random() * others.length)].player_key);
    }
</script>

<svelte:head>
    <title>{leagueSelection && player ? `${player.meta.player_name} · ` : ''}Career Projections — DARKO</title>
    <meta
        name="description"
        content="Where every NBA player's career could go from here: how good he gets, when he peaks and how long he lasts."
    />
</svelte:head>

<div class="container career-arcs-page" data-shiny-page="career-arcs" data-shiny-surface="page">
    <PageHeader title="Career Projections">
        <p class="arc-lede">
            {#if metadata}<span class="arc-beta">Beta {metadata.modelVersion}</span>{/if}
            {#if issued}<span class="arc-issued"><span class="long">Updated{' '}</span>{issued}</span>{/if}
        </p>
        {#snippet actions()}
            {#if data.available}
                {#if league || leagueLoading}
                    <a class="jump" href="#league-charts"><span class="long">League charts</span><span class="short">Charts</span> ↓</a>
                {/if}
                <a class="jump" href="#player-explorer">Player<span class="long">{' '}explorer</span> ↓</a>
            {/if}
        {/snippet}
    </PageHeader>

    {#if !data.available}
        <div class="arc-panel" data-shiny-surface="panel">
            <p>Career Projections isn’t available right now.</p>
        </div>
    {:else}
        {#if data.asOfDate}
            <p class="arc-notice" role="status">Career Projections always looks ahead from the latest update, so the Time Machine date doesn’t change it.</p>
        {/if}

        <section class="arc-section" id="all-players" aria-labelledby="arc-directory-title">
            <CareerArcsDirectory {rows} {league} {metadata} selectedKey={leagueSelection} onSelect={select} onBest={(row) => replay(row.player_key, row.best_draw, row.best_h, true)} />
        </section>

        {#if league || leagueLoading}
            <div class="arc-section" id="league-charts" bind:this={charts}>
                {#if league}
                    <CareerArcsOverview bind:this={overview} {initialDraw} {initialBest} {league} {rows} selectedKey={leagueSelection} onSelect={select} />
                {:else}
                    <div class="arc-loading" role="status">Loading league projections…</div>
                {/if}
            </div>
        {/if}

        <section id="player-explorer" class="arc-section" aria-labelledby="player-explorer-title" bind:this={stage} tabindex="-1">
            <div class="explorer-head">
                <h2 id="player-explorer-title">Player explorer</h2>
                <a class="jump" href="#all-players">Back to table ↑</a>
            </div>
            <div class="player-picker" data-shiny-surface="controls">
                <div class="arc-search">
                    <span class="picker-title">Select players to compare</span>
                    <PlayerSearchField bind:query={playerQuery} results={searchPlayers(playerQuery)}
                        disabled={full} placeholder={full ? 'Remove a player to add another' : 'Search for a player…'}
                        onSelect={(choice) => void add(String(choice.nba_id))} />
                </div>
                <div class="picker-choices">
                    {#if displayed.length}
                        <div class="player-chip-list" class:many={displayed.length > 2} role="group" aria-label="Selected players">
                            {#each displayed as item, i (item.meta.player_key)}
                                {@const meta = item.meta}
                                <span class="player-chip" style:--player-color={displayed.length === 1 ? 'var(--accent)' : getSeriesColor(i)}>
                                    {#if meta.nba_id}<img src={nbaHeadshotUrl(meta.nba_id)} alt="" loading="lazy" />{/if}
                                    <strong title={meta.player_name}>
                                        <span class="full-name">{meta.player_name}</span>
                                        <span class="short-name">{meta.player_name[0]}. {lastName(meta.player_name)}</span>
                                    </strong>
                                    <button type="button" class="chip-remove" aria-label="Remove {meta.player_name}" onclick={() => void remove(meta.player_key)}>×</button>
                                </span>
                            {/each}
                        </div>
                    {/if}
                    {#if !full}
                        <div class="suggestions">
                            <span>{player && league ? 'Similar futures' : 'Add'}</span>
                            {#each suggestions as row (row.player_key)}
                                <button type="button" onclick={() => void add(row.player_key)}>{row.player_name}</button>
                            {/each}
                            <button type="button" onclick={surprise}>Surprise me</button>
                        </div>
                    {/if}
                </div>
            </div>

            <div>
                {#if failed}
                    <p class="arc-notice" role="alert">That player didn’t load. Please try again.</p>
                {/if}
                {#if player}
                    {#key selectedKey}
                        <CareerArcsExplorer {player} {rivals} {levels} {ranks} loading={pending !== null} bind:wantedView={explorerView} onReplay={league?.replays ? replay : null} />
                    {/key}
                {:else if pending}
                    <p role="status">Loading career…</p>
                {/if}
            </div>
        </section>

        {#if matchups.length}
            <section class="arc-section" aria-labelledby="arc-matchups-title">
                <h2 id="arc-matchups-title">{rivals.length ? 'More matchups' : 'Who would you rather have?'}</h2>
                <p class="arc-sub">Each line shows impact in that season. Pick a pair to compare their careers by age and total value from today.</p>
                <CareerArcsMatchups {matchups} firstSeason={metadata.firstSeason} selectedKeys={shownKeys} onSelect={([key, vs]) => void select(key, vs)} />
            </section>
        {/if}

        <details class="arc-how arc-panel">
            <summary>How this works</summary>
            <ul>
                <li>We play out the rest of each player’s career {metadata.draws.toLocaleString('en-US')} times. His rating, his minutes and the season he’s done differ every time.</li>
                <li>League replay uses the same simulation number for each of today’s players. Their careers are drawn separately. Future draft picks, rosters and award voting are outside this forecast.</li>
                <li>Ratings are points per 100 possessions compared with an average player, judged only by how his teams score with him on and off the court, adjusted for everyone else out there. It’s called NPI-RAPM, and it isn’t the DPM you see elsewhere on this site.</li>
                <li>The shaded range covers 80% of the careers where he’s still playing that season, and the darker part covers the middle half.</li>
                <li>Late in the chart, only his better careers are still going, so the line can level off or rise even as he ages. It fades to show how few are left.</li>
                {#if ranks.length}<li>The levels describe how he plays, not awards or contracts. An MVP candidate, a max player and an All-Star are as valuable per game as today’s top {ranks[0]}, {ranks[1]} and {ranks[2]} players. Starters and rotation players are in the top {ranks[3]} and {ranks[4]} for value or for minutes per game.</li>{/if}
                <li>For each simulated career with a rated season, we find the highest remaining season rating and the age when he reaches it. Peak rating and peak age are the medians of those two sets of numbers.</li>
                {#if rows[0]?.best_rating != null}
                    <li>Best sim is the highest single-season rating in any of the {metadata.draws.toLocaleString('en-US')} simulations. It’s an extreme outcome that can change with the number of simulations. Select the rating to replay that season.</li>
                {/if}
                <li>MVP odds are the share of all simulations in which he reaches MVP candidate level at least once. We don’t simulate award voting.</li>
                <li>“Today’s No. 25” is the rating of the 25th-best player in the league right now, by this measure.</li>
                {#if metadata.fairSalary}
                    <li>Career value is the sum of his future <a href="/about/fair-salary">fair salaries</a> in 2026–27 dollars. In each simulation we take his season rating plus 2, multiply by his minutes divided by 48, then apply DARKO’s 2026–27 dollar rate. We use NPI-RAPM here in place of DPM. Missed seasons add nothing and unrated appearances are left out.</li>
                    <li>Career value averages all {metadata.draws.toLocaleString('en-US')} simulations, including careers with no more games. Below-replacement play can have negative value. These estimates measure on-court value, with no contract minimums, maximums or future cap growth.</li>
                {:else}
                    <li>Career value adds up the points he’d be worth above an average player, counting the chance that he’s no longer playing.</li>
                {/if}
            </ul>
        </details>
    {/if}
</div>

<style>
    .career-arcs-page :global(.page-header) {
        align-items: center;
        gap: 6px 12px;
        padding: 24px 0 18px;
    }

    .career-arcs-page :global(.page-header-main) {
        flex: 1 1 auto;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 16px;
    }

    .career-arcs-page :global(.page-header-actions) {
        width: auto;
    }

    .arc-lede {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 0;
        color: var(--text-secondary);
    }

    .short { display: none; }

    .arc-issued {
        color: var(--text-muted);
        font-size: 13px;
    }

    .arc-beta {
        padding: 2px 8px;
        border: 1px solid var(--border);
        border-radius: 999px;
        font-size: 13px;
        font-weight: 600;
    }

    .explorer-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px 16px;
        margin-bottom: 12px;
    }

    .arc-section .explorer-head h2 {
        margin: 0 auto 0 0;
    }

    .jump {
        padding: 8px 4px;
        font-size: 13px;
        color: var(--text-secondary);
        font-weight: 600;
        white-space: nowrap;
    }

    .jump:hover {
        color: var(--accent);
    }

    .arc-loading {
        display: grid;
        place-items: center;
        min-height: 370px;
        color: var(--text-muted);
    }

    .player-picker {
        display: grid;
        grid-template-columns: minmax(230px, 270px) minmax(0, 1fr);
        gap: 12px 22px;
        align-items: center;
        margin-bottom: 14px;
    }

    .picker-title {
        display: block;
        margin: 0 0 6px;
        font-weight: 650;
        font-size: 14px;
    }

    .player-chip-list, .suggestions, .player-chip {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: center;
    }

    .player-chip {
        flex-wrap: nowrap;
        gap: 8px;
        padding: 3px 5px 3px 8px;
        border: 1px solid color-mix(in srgb, var(--player-color) 65%, var(--border));
        border-radius: var(--radius-sm);
        background: color-mix(in srgb, var(--player-color) 12%, var(--bg-surface));
        font-size: 13px;
        line-height: 1.2;
    }

    .short-name { display: none; }

    .player-chip img {
        width: 30px;
        height: 30px;
        object-fit: cover;
        object-position: top;
        border-bottom: 3px solid var(--player-color);
        border-radius: 50%;
        background: var(--bg-surface);
    }

    .player-picker button {
        border: none;
        font: inherit;
        color: var(--text-secondary);
        background: transparent;
        cursor: pointer;
    }

    .player-picker .chip-remove {
        display: grid;
        place-items: center;
        width: 28px;
        height: 28px;
        padding: 0;
        border-radius: 50%;
        font-size: 19px;
        line-height: 1;
    }

    .chip-remove:hover { color: var(--negative); background: var(--negative-bg); }
    .suggestions { gap: 2px 14px; color: var(--text-muted); font-size: 13px; }
    .player-chip-list + .suggestions { margin-top: 5px; }
    .suggestions button { padding: 5px 0; font-weight: 600; }
    .suggestions button:hover { text-decoration: underline; color: var(--accent); }
    .player-picker button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

    .arc-notice {
        margin: 0 0 12px;
        color: var(--text-secondary);
        font-size: 14px;
    }

    #player-explorer:focus {
        outline: none;
    }

    .arc-section {
        scroll-margin-top: calc(var(--nav-sticky-offset) + 12px);
        margin-top: 24px;
    }

    #all-players { margin-top: 0; }

    .arc-section h2 {
        margin: 0 0 10px;
        font-size: 21px;
    }

    .arc-panel {
        padding: 18px 20px;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg-surface);
    }

    .arc-sub {
        max-width: 68ch;
        margin: 0 0 14px;
        color: var(--text-secondary);
        font-size: 14px;
        line-height: 1.45;
    }

    .arc-how {
        margin-top: 32px;
        padding-block: 14px;
    }

    .arc-how summary {
        font-weight: 700;
        cursor: pointer;
    }

    .arc-how ul {
        display: grid;
        gap: 8px;
        max-width: 76ch;
        margin: 12px 0 4px;
        padding-left: 18px;
        color: var(--text-secondary);
        font-size: 14px;
        line-height: 1.5;
    }

    @media (max-width: 768px) {
        .player-picker { grid-template-columns: minmax(0, 1fr); gap: 9px; }
        .suggestions { flex-wrap: nowrap; overflow-x: auto; white-space: nowrap; scrollbar-width: none; }
        .player-chip { padding-left: 5px; gap: 4px; }
        .player-chip img { width: 24px; height: 24px; }
        .chip-remove { min-height: 30px; }

        .arc-panel {
            margin-inline: -4px;
            padding: 14px 12px;
        }
    }

    /* In the compact navigation the top bar already names this page. */
    @media (max-width: 720px) {
        .career-arcs-page :global(.page-header) {
            padding: 6px 0;
        }

        .career-arcs-page :global(.page-header h1) {
            position: absolute;
            width: 1px;
            height: 1px;
            overflow: hidden;
            clip-path: inset(50%);
        }

        #all-players { margin-top: 8px; }
    }

    @media (max-width: 500px) {
        .many { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .many .full-name { display: none; }
        .many .short-name { display: inline; }
        .many strong { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .many .chip-remove { flex-shrink: 0; margin-left: auto; }
        .long { display: none; }
        .short { display: inline; }
        .arc-beta, .arc-issued { font-size: 12px; }
    }
</style>
