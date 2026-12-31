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
    import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
    import { formatAsOfDate } from '$lib/utils/timeMachine.js';

    let { data } = $props();

    // Other players drawn beside the first, from the address (?vs=) or the Compare box.
    const MAX_RIVALS = 2;

    const metadata = $derived(data.metadata ?? null);
    const levels = $derived(metadata?.levels ?? []);
    const ranks = $derived(metadata?.tierRanks ?? []);
    const rows = $derived(
        (data.players?.keys ? unpackRows(data.players) : []).map((row) => ({
            ...row,
            peak_h: row.peak_h ?? null,
            best_age: bestAheadAge(row),
            all_star: row.tier_odds?.[2] ?? null
        }))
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
    let player = $derived(data.initialPlayer ? unpackCareerArcsPlayer(data.initialPlayer) : null);
    let rivals = $state([]);
    let league = $state(null);
    let initialDraw = $state(null);
    let playerQuery = $state('');
    let leagueLoading = $state(true);
    let pending = $state.raw(null);
    let failed = $state(false);
    let stage = $state(null);
    let overview = $state(null);

    const selectedKey = $derived(player?.meta.player_key ?? null);
    const shownKeys = $derived(player ? [player, ...rivals].map((shown) => String(shown.meta.player_key)) : []);
    const featured = $derived(matchups[0] ?? null);
    const suggestions = $derived.by(() => {
        if (!league || !player) return [];
        const shown = new Set(rivals.map((rival) => rival.meta.player_key));
        return similarArcs(league, rows, selectedKey, 6).filter((row) => !shown.has(row.player_key)).slice(0, 4);
    });

    onMount(() => {
        if (!data.available) return;
        const params = new URL(window.location.href).searchParams;
        const vs = params.get('vs') ?? '';
        const wanted = player ? vs.split(',').map(parseCareerArcsPlayerKey).filter(Boolean).slice(0, MAX_RIVALS) : [];
        // Let the charts and the table take their places before jumping to a linked player.
        const initial = selectedKey;
        const loadLeague = pinnedRelease() ? releaseCareerArcsLeague() : Promise.resolve(null);
        loadLeague.then((file) => {
            const draw = Number(params.get('replay'));
            if (Number.isInteger(draw) && draw >= 1 && draw <= file?.replays?.count) initialDraw = draw;
            league = file;
        }).catch(() => {}).finally(async () => {
            leagueLoading = false;
            if (initial && initial === selectedKey && !window.location.hash && !initialDraw) {
                await showPlayer('instant');
            }
        });
        for (const key of wanted) void addRival(key);
    });

    function replay(key, draw, horizon) {
        overview.replay(key, draw, horizon);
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
        return filterCareerArcsRows(rows, text).slice(0, 12).map((row) => ({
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
        const url = new URL(window.location.href);
        url.hash = '';
        url.searchParams.delete('replay');
        if (player) url.searchParams.set('player', player.meta.player_key);
        else url.searchParams.delete('player');
        if (rivals.length) url.searchParams.set('vs', rivals.map((rival) => rival.meta.player_key).join(','));
        else url.searchParams.delete('vs');
        replaceState(url, {});
    }

    async function select(key, vs = null) {
        const request = { key, vs };
        pending = request;
        failed = false;
        try {
            const [next, rival] = await Promise.all([key === selectedKey ? player : loadPlayer(key), vs && loadPlayer(vs)]);
            if (pending !== request) return;
            player = next;
            rivals = rival ? [rival] : [];
            syncAddress();
            await showPlayer();
        } catch {
            if (pending === request) {
                failed = true;
                await showPlayer();
            }
        } finally {
            if (pending === request) pending = null;
        }
    }

    function closePlayer() {
        pending = null;
        failed = false;
        player = null;
        rivals = [];
        syncAddress();
    }

    async function addRival(key) {
        failed = false;
        const initial = selectedKey;
        try {
            const rival = await loadPlayer(key);
            if (!initial || initial !== selectedKey || rivals.length >= MAX_RIVALS || [player, ...rivals].some((shown) => shown.meta.player_key === key)) return;
            rivals = [...rivals, rival];
            syncAddress();
        } catch {
            failed = true;
        }
    }

    function removeRival(key) {
        rivals = rivals.filter((rival) => rival.meta.player_key !== key);
        syncAddress();
    }

    function surprise() {
        // Someone likely to be in the league next season, so there's a career to look at.
        const others = rows.filter((row) => row.player_key !== selectedKey && row.s1 >= 0.9);
        if (others.length) void select(others[Math.floor(Math.random() * others.length)].player_key);
    }
</script>

<svelte:head>
    <title>{player ? `${player.meta.player_name} · ` : ''}Career Projections — DARKO</title>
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
                <a class="jump" href="#all-players"><span class="long">All {rows.length} players</span><span class="short">Table</span> ↓</a>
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

        {#if league}
            <CareerArcsOverview bind:this={overview} {initialDraw} {league} {rows} {metadata} {selectedKey} onSelect={select} />
        {:else if leagueLoading}
            <div class="arc-loading" role="status">Loading league projections…</div>
        {/if}

        <section class="arc-section" id="all-players" aria-labelledby="arc-directory-title">
            <CareerArcsDirectory {rows} {league} {metadata} {selectedKey} onSelect={select} />
        </section>

        <section id="player-explorer" class="arc-section" aria-labelledby="player-explorer-title">
            <div class="explorer-head">
                <h2 id="player-explorer-title">Player explorer</h2>
                <a class="jump" href="#all-players">Back to table ↑</a>
                <div class="arc-search">
                    <PlayerSearchField bind:query={playerQuery} results={searchPlayers(playerQuery)} placeholder="Choose a player" onSelect={(choice) => void select(String(choice.nba_id))} />
                </div>
            </div>

            <div class="arc-picks" data-shiny-surface="controls">
                {#if featured}
                    <button type="button" class="arc-pick" aria-pressed={featured.keys.join() === shownKeys.join()} onclick={() => void select(...featured.keys)}>
                        <span class="arc-pick-pair">{#each featured.rows as row (row.player_key)}<img src={nbaHeadshotUrl(row.nba_id)} alt="" />{/each}</span>
                        {featured.rows.map((row) => lastName(row.player_name)).join(' vs. ')}
                    </button>
                {/if}
                {#each picks as row (row.player_key)}
                    <button type="button" class="arc-pick" aria-pressed={row.player_key === selectedKey && !rivals.length} onclick={() => void select(row.player_key)}>
                        <img src={nbaHeadshotUrl(row.nba_id)} alt="" loading="lazy" />{row.player_name}
                    </button>
                {/each}
                <button type="button" class="arc-pick arc-pick--any" onclick={surprise}>Surprise me</button>
            </div>

            <div class="arc-stage-top" bind:this={stage} tabindex="-1">
                {#if failed}
                    <p class="arc-notice" role="alert">That player didn’t load. Please try again.</p>
                {/if}
                {#if player}
                    {#key selectedKey}
                        <CareerArcsExplorer {player} {rivals} {levels} {ranks} {suggestions} loading={pending !== null} {searchPlayers} onCompare={(key) => void addRival(key)} onRemove={removeRival} onClose={closePlayer} onReplay={league?.replays ? replay : null} />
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
                <li>His best season ahead is the middle of the ages at which those careers hit the best season he has left. The chance of a new best is how many of them have a season rated above today’s rating and every past season’s average. It’s about his rating alone, so more minutes don’t count.</li>
                <li>“Today’s No. 25” is the rating of the 25th-best player in the league right now, by this measure.</li>
                <li>Career value adds up the points he’d be worth above an average player, counting the chance that he’s no longer playing.</li>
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

    .arc-search {
        width: 245px;
        max-width: 100%;
    }

    .arc-picks {
        display: flex;
        gap: 8px;
        margin-bottom: 12px;
        overflow-x: auto;
        scrollbar-width: none;
    }

    .arc-pick {
        display: inline-flex;
        flex: none;
        align-items: center;
        gap: 8px;
        height: 40px;
        padding: 0 14px 0 4px;
        border: 1px solid var(--border);
        border-radius: 999px;
        background: var(--bg-surface);
        color: var(--text);
        font: inherit;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
    }

    .arc-pick:hover {
        border-color: var(--graphic-muted);
    }

    .arc-pick[aria-pressed='true'] {
        border-color: var(--accent);
        box-shadow: inset 0 0 0 1px var(--accent);
    }

    .arc-pick:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: -2px;
    }

    .arc-pick img {
        width: 32px;
        height: 32px;
        border-radius: 50%;
        background: var(--bg-elevated);
        object-fit: cover;
        object-position: top;
    }

    .arc-pick-pair {
        display: flex;
    }

    .arc-pick-pair img + img {
        margin-left: -10px;
        box-shadow: 0 0 0 2px var(--bg-surface);
    }

    .arc-pick--any {
        padding: 0 14px;
        border-style: dashed;
    }

    .arc-notice {
        margin: 0 0 12px;
        color: var(--text-secondary);
        font-size: 14px;
    }

    .arc-stage-top:focus {
        outline: none;
    }

    .arc-stage-top, .arc-section {
        scroll-margin-top: calc(var(--nav-sticky-offset) + 12px);
    }

    .arc-section {
        margin-top: 24px;
    }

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
        .arc-search {
            width: 100%;
        }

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

        #all-players { margin-top: 16px; }
    }

    @media (max-width: 500px) {
        .long { display: none; }
        .short { display: inline; }
        .arc-beta, .arc-issued { font-size: 12px; }
    }
</style>
