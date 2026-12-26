<script>
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { untrack } from 'svelte';
	import { apiPlayerCompare } from '$lib/api.js';
	import { compareFailureNotice, parseCompareIds } from '$lib/utils/comparePage.js';
	import { MAX_COMPARE_PLAYERS } from '$lib/utils/compareTransport.js';
	import { wowyChartHref } from '$lib/utils/earlierPlayers.js';
	import { HISTORY_FETCH_CONCURRENCY, settleWithConcurrency } from '$lib/utils/settleWithConcurrency.js';
	import AllPlayerSearch from '$lib/components/AllPlayerSearch.svelte';
	import PlayerCard from '$lib/components/PlayerCard.svelte';
	import HeadToHead from '$lib/components/HeadToHead.svelte';
	import { exportCsvRows, compareCsvColumns } from '$lib/utils/csvPresets.js';
	import { getContext } from 'svelte';
	import { DISPLAY_VIEW_CONTEXT } from '$lib/displayMode.js';
	import { getSeriesColor } from '$lib/utils/chartTheme.js';

	const displayMode = getContext(DISPLAY_VIEW_CONTEXT);

	const STARTER_COMPARISONS = [
		{
			label: 'Jokic vs Wembanyama',
			detail: 'Current top bigs',
			href: '/compare?ids=203999,1641705'
		},
		{
			label: 'Shai vs Luka',
			detail: 'Primary creators',
			href: '/compare?ids=1628983,1629029'
		},
		{
			label: 'LeBron vs Durant',
			detail: 'Long career arcs',
			href: '/compare?ids=2544,201142'
		}
	];

	// The players load in the browser, one compact cached request each (/api/player/[id]/compare),
	// never on the server (#945): a /compare URL costs no database reads, and players shared by many
	// comparisons are fetched once from the CDN.
	const requestedIds = $derived(parseCompareIds($page.url.searchParams.get('ids')));

	// Each player is loaded once and kept while others are added or removed, so a change loads only
	// the new players, a few at a time. A player whose load failed is tried again when chosen again.
	let loaded = $state({});
	let pending = $state({});
	let failed = $state({});
	let retries = $state(0);
	let urlError = $state(null);

	const without = (map, id) => {
		const { [id]: _, ...rest } = map;
		return rest;
	};

	$effect(() => {
		const ids = requestedIds;
		void retries;
		untrack(() => loadMissing(ids));
	});

	function loadMissing(ids) {
		const toLoad = ids.filter((id) => !loaded[id] && !pending[id] && !failed[id]);
		if (toLoad.length === 0) return;
		pending = { ...pending, ...Object.fromEntries(toLoad.map((id) => [id, true])) };
		void settleWithConcurrency(toLoad, HISTORY_FETCH_CONCURRENCY, async (id) => {
			try {
				const player = await apiPlayerCompare(id);
				loaded = { ...loaded, [id]: player };
			} catch {
				failed = { ...failed, [id]: true };
			} finally {
				pending = without(pending, id);
			}
		});
	}

	const selectedPlayers = $derived(requestedIds.filter((id) => loaded[id]).map((id) => loaded[id]));
	// Still to arrive: requested, not loaded and not failed (true on the server for a shared link).
	const loading = $derived(requestedIds.some((id) => !loaded[id] && !failed[id]));
	const error = $derived(urlError ?? compareFailureNotice(requestedIds.filter((id) => failed[id])));
	// Colours follow the URL's order among the players that can show, so they don't shift as
	// players arrive.
	const shownIds = $derived(requestedIds.filter((id) => !failed[id]));
	const colorFor = (player) => getSeriesColor(Math.max(0, shownIds.indexOf(player.nba_id)), displayMode?.view);

	async function syncCompareUrl(ids) {
		const suffix = ids.length > 0 ? `?ids=${ids.join(',')}` : '';
		urlError = null;
		try {
			await goto(`/compare${suffix}`, {
				replaceState: true,
				noScroll: true,
				keepFocus: true
			});
		} catch (err) {
			urlError = err?.message || 'Failed to update compare players';
		}
	}

	function addPlayer(player) {
		const id = Number.parseInt(player?.nba_id, 10);
		if (!Number.isInteger(id) || id <= 0) return;
		if (requestedIds.includes(id)) {
			// Chosen again after its load failed: try it again.
			if (failed[id]) {
				failed = without(failed, id);
				retries += 1;
			}
			return;
		}
		// Players that failed to load leave the URL with the next change, so a dead id never holds
		// one of the six places.
		const kept = shownIds;
		if (kept.length >= MAX_COMPARE_PLAYERS) return;

		syncCompareUrl([...kept, id]);
	}

	function removePlayer(nbaId) {
		failed = without(failed, nbaId);
		syncCompareUrl(shownIds.filter((id) => id !== nbaId));
	}

	// A player who failed to load stays searchable, so choosing him again retries.
	const excludeIds = $derived(shownIds);
	// The same players' careers on one chart.
	const careersHref = $derived(`/trajectories?ids=${selectedPlayers.map((player) => player.nba_id).join(',')}`);

	// A column per player for one to four players; five or six sit three to a row.
	const gridCols = $derived(`repeat(${selectedPlayers.length <= 4 ? Math.max(1, selectedPlayers.length) : 3}, minmax(0, 1fr))`);

	function exportCompareCsv() {
		exportCsvRows({
			rows: selectedPlayers,
			columns: compareCsvColumns,
			filename: 'darko-compare.csv'
		});
	}
</script>

<svelte:head>
	<title>Compare Players — DARKO DPM</title>
	<meta name="description" content="Side-by-side DARKO ratings and history for up to {MAX_COMPARE_PLAYERS} NBA players." />
</svelte:head>

<div class="container compare-page" data-shiny-page>
	<PageHeader title="Compare Players" lede="Side-by-side DPM ratings and history for up to {MAX_COMPARE_PLAYERS} players.">
		{#snippet actions()}
			<button
				class="btn"
				type="button"
				onclick={exportCompareCsv}
				disabled={selectedPlayers.length === 0}
				title={selectedPlayers.length === 0 ? 'Add a player to enable CSV export' : 'Download selected players as CSV'}
			>
				Download CSV
			</button>
		{/snippet}
	</PageHeader>

	<div class="compare-search-panel" data-shiny-surface="well">
		<!-- Anyone DARKO has rated, current or retired, as profiles and links allow. -->
		<!-- A player from before 1996-97 has no DPM to compare, so he opens beside these on a WOWY chart. -->
		<AllPlayerSearch
			onSelect={addPlayer}
			onSelectEarlier={(player) => goto(wowyChartHref([...shownIds, player.nba_id]))}
			exclude={excludeIds}
		/>
		{#if selectedPlayers.length > 0}
			<!-- The players, each removable here, above the tables and cards however long they run. -->
			<ul class="compare-chips" aria-label="Players compared">
				{#each selectedPlayers as player (player.nba_id)}
					<li style:--player-color={colorFor(player)}>
						<span class="compare-chip-dot" aria-hidden="true"></span>
						{player.player_name}
						<button
							type="button"
							onclick={() => removePlayer(player.nba_id)}
							aria-label={`Remove ${player.player_name}`}
						>
							×
						</button>
					</li>
				{/each}
			</ul>
			<div class="compare-count">
				{selectedPlayers.length}/{MAX_COMPARE_PLAYERS} players
				<a class="compare-careers" href={careersHref}>Open in Career Trajectories →</a>
			</div>
			<!-- What the figures are, for any number of players, as a table or as cards. -->
			<p class="compare-note">
				Each player's latest available DARKO projections. Games are counted from 1996-97, when
				DARKO's data begins.
			</p>
		{/if}
	</div>

	{#if error}
		<div class="error-msg" style="margin-bottom: 20px;">{error}</div>
	{/if}

	{#if loading && selectedPlayers.length === 0}
		<div class="loading">Loading...</div>
	{/if}

	{#if loading && selectedPlayers.length > 0}
		<div class="loading" style="margin-bottom: 16px;">Updating compare list...</div>
	{/if}

	{#if selectedPlayers.length === 2}
		<HeadToHead
			players={selectedPlayers}
			colors={selectedPlayers.map(colorFor)}
		/>
	{/if}

	{#if selectedPlayers.length > 0}
		<div class="compare-grid" style="grid-template-columns: {gridCols};">
			{#each selectedPlayers as player (player.nba_id)}
				<PlayerCard
					{player}
					historyRows={player.rows}
					color={colorFor(player)}
					onRemove={() => removePlayer(player.nba_id)}
				/>
			{/each}
		</div>
	{:else if !loading}
		<div class="compare-empty-state">
			<div class="empty-state">
				<strong>Start with a player search or a ready-made comparison.</strong>
				<span>Pick up to six players to see DPM, component ratings, and career history side by side.</span>
			</div>
			<div class="starter-comparison-grid" aria-label="Starter comparisons">
				{#each STARTER_COMPARISONS as starter (starter.href)}
					<a class="starter-comparison" href={starter.href}>
						<strong>{starter.label}</strong>
						<span>{starter.detail}</span>
					</a>
				{/each}
			</div>
		</div>
	{/if}
</div>

<style>
	.compare-search-panel {
		display: grid;
		gap: 6px;
		max-width: 420px;
		margin-bottom: 28px;
	}

	.compare-count {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		color: var(--text-muted);
		font-size: 12px;
	}

	.compare-careers {
		color: var(--accent);
		font-weight: 700;
	}

	.compare-note {
		margin: 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.compare-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 4px 0 0;
		padding: 0;
		list-style: none;
	}

	.compare-chips li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 30px;
		padding: 0 4px 0 10px;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--bg-surface);
		color: var(--text);
		font-size: 12px;
		font-weight: 650;
	}

	.compare-chip-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--player-color);
	}

	.compare-chips button {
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

	.compare-chips button:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--text);
	}

	.compare-careers:hover {
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.compare-empty-state {
		display: grid;
		gap: 14px;
		max-width: 720px;
		margin: 0 auto;
	}

	.compare-empty-state .empty-state {
		display: grid;
		gap: 8px;
		margin: 0;
	}

	.compare-empty-state .empty-state strong {
		color: var(--text);
		font-size: 16px;
	}

	.compare-empty-state .empty-state span {
		color: var(--text-secondary);
	}

	.starter-comparison-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 10px;
	}

	.starter-comparison {
		display: grid;
		gap: 4px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--text);
		padding: 12px 14px;
		transition: border-color 0.15s, background-color 0.15s;
	}

	.starter-comparison:hover {
		border-color: var(--accent);
		background: var(--bg-elevated);
		color: var(--text);
	}

	.starter-comparison strong {
		font-size: 13px;
		font-weight: 850;
	}

	.starter-comparison span {
		color: var(--text-secondary);
		font-size: 12px;
	}

	@media (max-width: 720px) {
		.starter-comparison-grid {
			grid-template-columns: 1fr;
		}
	}
</style>
