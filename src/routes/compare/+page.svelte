<script>
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { apiPlayerHistory, apiPlayerSeasons } from '$lib/api.js';
	import { loadComparePageData, parseCompareIds } from '$lib/utils/comparePage.js';
	import { buildComparePlayer, getComparePlayerColors } from '$lib/utils/compareUtils.js';
	import { createRequestSequencer } from '$lib/utils/requestSequencer.js';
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

	// The players load in the browser from the cached per-player endpoints, never on the server
	// (#945): a /compare URL costs no database reads, and players shared by many comparisons are
	// fetched once from the CDN.
	const requestedKey = $derived(parseCompareIds($page.url.searchParams.get('ids')).join(','));

	let selectedPlayers = $state([]);
	let loading = $state(parseCompareIds($page.url.searchParams.get('ids')).length > 0);
	let error = $state(null);
	const requests = createRequestSequencer();

	$effect(() => {
		const rawIds = requestedKey;
		const requestId = requests.next();
		if (!rawIds) {
			selectedPlayers = [];
			error = null;
			loading = false;
			return;
		}

		loading = true;
		error = null;
		loadComparePageData({
			rawIds,
			loadFullHistory: (nbaId) => apiPlayerHistory(nbaId, { full: true }),
			buildComparePlayer,
			getComparePlayerColors,
			loadSeasons: apiPlayerSeasons
		})
			.then((result) => {
				if (!requests.isCurrent(requestId)) return;
				selectedPlayers = result.preloadedPlayers;
				error = result.notice;
			})
			.catch((err) => {
				if (!requests.isCurrent(requestId)) return;
				error = err?.message || 'Failed to load compare players';
			})
			.finally(() => {
				if (requests.isCurrent(requestId)) loading = false;
			});
	});

	function normalizeIds(ids = []) {
		return [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 4);
	}

	const sameIds = (a, b) => a.length === b.length && a.every((id, index) => id === b[index]);

	async function syncCompareUrl(ids) {
		const nextIds = normalizeIds(ids);
		const currentIds = selectedPlayers.map((player) => player.nba_id);
		const requestedIds = requestedKey ? requestedKey.split(',').map(Number) : [];

		if (sameIds(nextIds, currentIds) || sameIds(nextIds, requestedIds)) {
			return;
		}

		const suffix = nextIds.length > 0 ? `?ids=${nextIds.join(',')}` : '';
		loading = true;
		error = null;

		try {
			await goto(`/compare${suffix}`, {
				replaceState: true,
				noScroll: true,
				keepFocus: true
			});
		} catch (err) {
			loading = false;
			error = err?.message || 'Failed to update compare players';
		}
	}

	function addPlayer(player) {
		if (loading) return;

		const id = Number.parseInt(player?.nba_id, 10);
		if (!Number.isInteger(id) || id <= 0) return;
		if (selectedPlayers.some((current) => current.nba_id === id)) return;
		if (selectedPlayers.length >= 4) return;

		syncCompareUrl([...selectedPlayers.map((current) => current.nba_id), id]);
	}

	function removePlayer(nbaId) {
		if (loading) return;

		syncCompareUrl(
			selectedPlayers.map((player) => player.nba_id).filter((id) => id !== nbaId)
		);
	}

	const excludeIds = $derived(selectedPlayers.map((player) => player.nba_id));
	// The same players' careers on one chart.
	const careersHref = $derived(`/trajectories?ids=${excludeIds.join(',')}`);

	const gridCols = $derived(
		selectedPlayers.length <= 1
			? '1fr'
			: selectedPlayers.length === 2
				? '1fr 1fr'
				: selectedPlayers.length === 3
					? '1fr 1fr 1fr'
					: '1fr 1fr 1fr 1fr'
	);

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
</svelte:head>

<div class="container compare-page" data-shiny-page>
	<PageHeader title="Compare Players" lede="Side-by-side DPM ratings and history for up to 4 players.">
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
		<AllPlayerSearch onSelect={addPlayer} exclude={excludeIds} />
		{#if selectedPlayers.length > 0}
			<!-- The players, each removable here, above the tables and cards however long they run. -->
			<ul class="compare-chips" aria-label="Players compared">
				{#each selectedPlayers as player, index (player.nba_id)}
					<li style:--player-color={getSeriesColor(index, displayMode?.view)}>
						<span class="compare-chip-dot" aria-hidden="true"></span>
						{player.player_name}
						<button
							type="button"
							onclick={() => removePlayer(player.nba_id)}
							disabled={loading}
							aria-label={`Remove ${player.player_name}`}
						>
							×
						</button>
					</li>
				{/each}
			</ul>
			<div class="compare-count">
				{selectedPlayers.length}/4 players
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
			colors={[getSeriesColor(0, displayMode?.view), getSeriesColor(1, displayMode?.view)]}
		/>
	{/if}

	{#if selectedPlayers.length > 0}
		<div class="compare-grid" style="grid-template-columns: {gridCols};">
			{#each selectedPlayers as player, index (player.nba_id)}
				<PlayerCard
					{player}
					historyRows={player.rows}
					color={getSeriesColor(index, displayMode?.view)}
					onRemove={() => removePlayer(player.nba_id)}
				/>
			{/each}
		</div>
	{:else if !loading}
		<div class="compare-empty-state">
			<div class="empty-state">
				<strong>Start with a player search or a ready-made comparison.</strong>
				<span>Pick up to four players to see DPM, component ratings, and career history side by side.</span>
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
