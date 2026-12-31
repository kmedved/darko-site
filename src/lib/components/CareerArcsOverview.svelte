<script>
	import { tick } from 'svelte';
	import { replaceState } from '$app/navigation';
	import CareerArcsLeague from './CareerArcsLeague.svelte';
	import CareerArcsTorch from './CareerArcsTorch.svelte';
	import CareerArcsReplay from './CareerArcsReplay.svelte';

	let { league, rows, selectedKey, onSelect, initialDraw, initialBest } = $props();

	const views = $derived([
		...(Object.values(league.players).some((entry) => entry.past.length)
			? [{ key: 'torch', title: 'Passing the torch', short: 'Passing the torch' }] : []),
		{ key: 'league', title: 'Fast-forward the league', short: 'Fast-forward' },
		...(league.replays ? [{ key: 'replay', title: 'Replay a simulation', short: 'Replay' }] : [])
	]);
	let chosen = $derived(initialDraw ? 'replay' : null);
	const view = $derived(chosen ?? views[0].key);
	let expanded = $state(false);
	let simulation = $derived(initialDraw ?? 1);
	let replayRequest = $state(0);
	let linkedPlayer = $derived(initialBest?.player_key ?? null);
	let bestKey = $derived(initialBest?.player_key ?? null);
	let season = $derived(initialBest ? initialBest.best_h - 1 : 0);
	let speed = $state(1);
	let metric = $state('rating');
	let panel = $state(null);

	// A numbered replay can be opened directly. Playing and scrubbing don't change the URL.
	$effect(() => {
		replayRequest;
		const draw = view === 'replay' ? String(simulation) : null;
		const best = draw && linkedPlayer === bestKey ? bestKey : null;
		const url = new URL(window.location.href);
		if (url.searchParams.get('replay') === draw && url.searchParams.get('best') === best) return;
		if (draw) {
			url.hash = '';
			url.searchParams.set('replay', draw);
		} else url.searchParams.delete('replay');
		if (best) url.searchParams.set('best', best);
		else url.searchParams.delete('best');
		replaceState(url, {});
	});

	// A line in the rating chart and a path through the Sankey share the same draw number.
	export async function replay(key, draw, horizon = 1, best = false) {
		// Stop any previous playback and reset the chart to the requested season.
		replayRequest++;
		chosen = 'replay';
		simulation = draw;
		season = horizon - 1;
		linkedPlayer = key;
		bestKey = best ? key : null;
		if (best) metric = 'rating';
		await tick();
		panel.focus({ preventScroll: true });
		panel.scrollIntoView({ block: 'start' });
	}
</script>

<section class="overview" bind:this={panel} tabindex="-1" aria-label="League projections" data-shiny-surface="panel">
	<div class="views" role="group" aria-label="League view">
		{#each views as item (item.key)}
			<button type="button" aria-pressed={view === item.key} onclick={() => (chosen = item.key)}>
				<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
					{#if item.key === 'torch'}
						<path d="M2 18c5 0 5-7 10-7s5 7 10 7M2 13c5 0 5-7 10-7s5 7 10 7M2 21h20" />
					{:else if item.key === 'league'}
						<path d="M3 5l9 7-9 7zM12 5l9 7-9 7z" />
					{:else}
						<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6M11 9l4 3-4 3z" />
					{/if}
				</svg>
				<span class="long">{item.title}</span><span class="short">{item.short}</span>
			</button>
		{/each}
	</div>
	{#if view === 'torch'}
		<div class="intro">
			<p>Higher peaks mean more impact above average per 100 possessions. Pick a player to see his forecast.</p>
			<button type="button" class="btn btn-sm" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
				{expanded ? 'Show fewer' : 'More players'}
			</button>
		</div>
		<CareerArcsTorch {league} {rows} {selectedKey} {onSelect} {expanded} />
	{:else if view === 'league'}
		<div class="intro">
			<p>Watch today’s players age together. Dots fade as their chances of playing fall. Future draft classes aren’t included.</p>
		</div>
		<CareerArcsLeague {league} {rows} {selectedKey} {onSelect} />
	{:else}
		{#key replayRequest}
			<CareerArcsReplay {league} {rows} bind:simulation bind:season bind:speed bind:metric bind:linkedPlayer />
		{/key}
	{/if}
</section>

<style>
	.overview {
		min-width: 0;
		scroll-margin-top: var(--nav-sticky-offset, 64px);
		border-block: 1px solid var(--border);
		padding: 0 0 12px;
	}

	.overview:focus { outline: none; }

	.views {
		display: flex;
		gap: clamp(20px, 3vw, 42px);
		border-bottom: 1px solid var(--border-subtle);
	}

	.views button {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 14px 0 12px;
		margin-bottom: -1px;
		border: none;
		border-bottom: 3px solid transparent;
		background: none;
		color: var(--text-secondary);
		font: inherit;
		font-size: 16px;
		font-weight: 650;
		cursor: pointer;
	}

	.views button:hover, .views button[aria-pressed='true'] {
		color: var(--text);
	}

	.views button[aria-pressed='true'] {
		border-color: var(--accent);
	}

	.views svg {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linejoin: round;
		stroke-linecap: round;
	}

	.views button[aria-pressed='true'] svg {
		color: var(--accent);
	}

	.short { display: none; }

	.intro {
		display: flex;
		align-items: center;
		gap: 12px;
		justify-content: space-between;
		margin: 10px 0 6px;
	}

	.intro p {
		color: var(--text-secondary);
		font-size: 14px;
		line-height: 1.4;
		margin: 0;
	}

	.intro .btn { flex: none; }

	@media (max-width: 760px) {
		.views { gap: 0; justify-content: space-between; }
		.views button { gap: 5px; font-size: 14px; }
		.intro p { font-size: 13px; }
		.long { display: none; }
		.short { display: inline; }
	}
	@media (max-width: 480px) {
		.views svg { display: none; }
		.views button { font-size: 13px; min-height: 44px; }
		.intro { gap: 6px; }
		.intro .btn { font-size: 12px; padding-inline: 8px; }
	}
</style>
