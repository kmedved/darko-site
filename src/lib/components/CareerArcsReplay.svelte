<script>
	import { formatMillions } from '$lib/utils/csvPresets.js';
	import { releaseCareerArcsReplay } from '$lib/release/client.js';
	import { formatArcSigned, replayStandings } from '$lib/utils/careerArcs.js';
	import CareerArcsPlayback from './CareerArcsPlayback.svelte';
	import CareerArcsReplayChart from './CareerArcsReplayChart.svelte';

	let { league, rows, simulation = $bindable(), season = $bindable(), speed = $bindable(), metric = $bindable(), linkedPlayer = $bindable() } = $props();

	const replays = $derived(league.replays);
	let playback = $state(null);
	let attempt = $state(0);
	let draw = $state.raw(null);
	let failed = $state(false);

	$effect(() => {
		attempt;
		let current = true;
		draw = null;
		failed = false;
		releaseCareerArcsReplay(replays, simulation).then((file) => {
			if (current) draw = file;
		}, () => {
			if (current) failed = true;
		});
		return () => { current = false; };
	});

	const standings = $derived(draw ? replayStandings(league, rows, draw, linkedPlayer) : null);
	const seasons = $derived(standings?.[metric] ?? []);
	const tick = $derived(Math.round(season));
	// The explorer can link to a specific season, even after a player's last game.
	const last = $derived(Math.max(seasons.length - 1, tick));
	const linked = $derived(linkedPlayer && rows.find((row) => row.player_key === linkedPlayer));
	const point = $derived(linked && draw?.[linkedPlayer]?.[tick]);
	const careerValue = $derived(linked && league.fairSalary
		? (draw?.[linkedPlayer] ?? []).reduce((sum, season) => sum + (season?.[3] ?? 0), 0) : null);

	function choose(number) {
		playback?.stop();
		season = 0;
		linkedPlayer = null;
		simulation = number;
	}
</script>

<div class="replay">
	<div class="toolbar">
		<div class="draw">
			<label>Simulation
				<input
					type="number" inputmode="numeric" min="1" max={replays.count} step="1" value={simulation}
					onkeydown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
					onchange={(event) => {
						const field = event.currentTarget;
						if (field.value && field.validity.valid) choose(field.valueAsNumber);
						else field.value = String(simulation);
					}}
				/>
			</label>
			<button class="shuffle" type="button" aria-label="Shuffle simulation" title="Shuffle simulation"
				onclick={() => choose(1 + Math.floor(Math.random() * replays.count))}>
				<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
					<path d="M3 6h2c5 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2.4 0 3.6-2 4.6-3.6M14.5 9C16 7 17 6 19 6h2m-3-3 3 3-3 3" />
				</svg>
			</button>
		</div>
		{#if draw}
			<label class="speed"><span>Speed</span>
				<select aria-label="Playback speed" bind:value={speed}>
					{#each [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as rate}
						<option value={rate}>{rate}×</option>
					{/each}
				</select>
			</label>
			<CareerArcsPlayback bind:this={playback} firstSeason={league.firstSeason} {last} bind:time={season} stepButtons seasonMs={2000 / speed} />
			<span class="count">{seasons[tick]?.playing ?? 0}<span>{' '}of {rows.length}</span> playing</span>
		{/if}
	</div>

	{#if failed}
		<p role="alert">This simulation didn’t load. <button type="button" class="btn btn-sm" onclick={() => attempt++}>Try again</button></p>
	{:else if !draw}
		<p class="loading" role="status">Loading simulation {simulation}…</p>
	{:else}
		{#if linked}
			<div class="linked">
				<strong>{linked.player_name}</strong>
				{#if linked.best_draw === simulation && linked.best_h === tick + 1}<span class="best">Best sim</span>{/if}
				<span>{!point ? 'No games' : point[0] == null ? 'Unrated' : formatArcSigned(point[0])}</span>
				{#if point?.[3] != null}<span>{formatMillions(point[3])} this season</span>{/if}
				{#if careerValue != null}<span>{formatMillions(careerValue)} career value</span>{/if}
				<a href="#all-players">Back to table ↑</a>
			</div>
		{/if}
		<CareerArcsReplayChart {seasons} {linkedPlayer} bind:metric dollars={league.fairSalary} time={season} firstSeason={league.firstSeason} />
	{/if}

	<p class="caption">{#if league.fairSalary}Fair salary uses each season’s minutes, in 2026–27 dollars.{' '}{/if}Simulation {simulation} pairs independent forecasts for today’s players. Future draft classes aren’t included.</p>
</div>

<style>
	.replay { container-type: inline-size; padding-top: 14px; }
	.toolbar, .draw, label { display: flex; align-items: center; }
	.toolbar { gap: 18px; }
	.draw, label { gap: 8px; }
	label { font-size: 14px; font-weight: 600; }
	input, select {
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--text);
		font: 500 16px var(--font-mono);
		padding: 6px;
		height: 36px;
	}
	input { appearance: textfield; text-align: center; width: 64px; }
	select { font: 550 14px var(--font-sans); cursor: pointer; min-width: 76px; }
	input::-webkit-outer-spin-button, input::-webkit-inner-spin-button { appearance: none; margin: 0; }
	button.shuffle {
		display: grid;
		place-items: center;
		border: 0;
		padding: 0;
		background: none;
		border-radius: 50%;
		width: 34px;
		height: 34px;
		color: var(--text-secondary);
		cursor: pointer;
	}
	button.shuffle:hover { background: var(--bg-hover); color: var(--accent); }
	svg { stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.9; fill: none; }
	button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
	.count, .linked { font-size: 13px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
	.linked { display: flex; gap: 5px 14px; align-items: center; flex-wrap: wrap; margin-top: 14px; }
	.linked strong { color: var(--text); font-size: 15px; }
	.best { color: var(--accent); font-weight: 650; }
	.linked a { margin-left: auto; font-weight: 600; }
	.caption { font-size: 12px; color: var(--text-muted); line-height: 1.45; margin: 12px 0 0; }
	.loading { min-height: 350px; }
	@container (max-width: 840px) {
		.toolbar { flex-wrap: wrap; gap: 10px; justify-content: space-between; }
		.toolbar :global(.league-controls) { order: 3; flex-basis: 100%; }
	}
	@container (max-width: 485px) {
		.speed span, .count span { display: none; }
	}
	@container (max-width: 420px) {
		.draw, label { gap: 4px; }
		label, .count { font-size: 12px; }
		input { width: 54px; padding-inline: 2px; }
		select { min-width: 68px; padding-inline: 4px; }
	}
</style>
