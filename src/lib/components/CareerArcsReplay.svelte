<script>
	import { releaseCareerArcsReplay } from '$lib/release/client.js';
	import { CAREER_TIERS, filterCareerArcsRows, OUT_TIER, tierAt } from '$lib/utils/careerArcs.js';
	import { lastName } from '$lib/utils/daily.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';
	import CareerArcsPlayback from './CareerArcsPlayback.svelte';

	let { league, rows, metadata, onSelect, simulation = $bindable(), season = $bindable(), following = $bindable() } = $props();

	const replays = $derived(league.replays);
	const last = $derived(metadata.horizons - 1);
	const tiers = CAREER_TIERS.map((tier, index) => index === OUT_TIER ? 'No games' : tier.name);
	let playback = $state(null);
	let filter = $state(null);
	let search = $state('');
	let width = $state(0);
	let attempt = $state(0);
	let paths = $state.raw(null);
	let failed = $state(false);
	const team = $derived(following.map((key) => rows.find((row) => row.player_key === key)));
	const matches = $derived(search.trim() ? filterCareerArcsRows(rows, search).filter((row) => !following.includes(row.player_key)).slice(0, 8) : []);

	$effect(() => {
		attempt;
		let current = true;
		paths = null;
		failed = false;
		releaseCareerArcsReplay(replays, simulation).then((file) => {
			if (current) paths = file;
		}, () => {
			if (current) failed = true;
		});
		return () => { current = false; };
	});

	const groups = $derived.by(() => {
		const byLevel = tiers.map(() => []);
		if (paths) {
			for (const row of rows) byLevel[tierAt(paths[row.player_key], season + 1)].push(row);
		}
		return byLevel;
	});
	const shown = $derived(width < 460 ? 1 : width < 650 ? 2 : 3);

	function choose(draw) {
		playback?.stop();
		simulation = draw;
		season = 0;
		filter = null;
	}

	function pin(key) {
		following = [key, ...following.filter((id) => id !== key)];
		search = '';
	}

	function openPlayer(key) {
		playback?.stop();
		onSelect(key);
	}
</script>

<div class="controls" data-shiny-surface="controls">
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
		<span>of {replays.count.toLocaleString('en-US')}</span>
		<button type="button" class="btn btn-sm" onclick={() => choose(1 + Math.floor(Math.random() * replays.count))}>Shuffle</button>
	</div>
	<CareerArcsPlayback bind:this={playback} firstSeason={league.firstSeason} {last} bind:time={season} discrete />
</div>

{#if failed}
	<p role="alert">This simulation didn’t load. <button type="button" class="btn btn-sm" onclick={() => attempt++}>Try again</button></p>
{:else if !paths}
	<p class="loading" role="status">Loading simulation {simulation}…</p>
{:else}
	<div class="replay">
		<div class="board" bind:clientWidth={width}>
			<h3>{rows.length} players in {seasonLabelFromEndYear(league.firstSeason + season)}</h3>
			{#each groups as group, tier (tier)}
				<div class="lane" class:active={filter === tier}>
					<button type="button" class="level" aria-expanded={filter === tier}
						onclick={() => { playback.stop(); filter = filter === tier ? null : tier; }}>
						<span>{tiers[tier]}</span>
						<strong>{group.length}</strong>
						<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
					</button>
					{#each group.slice(0, shown) as row (row.player_key)}
						<button type="button" class="athlete" title={row.player_name} onclick={() => openPlayer(row.player_key)}>
							{#if row.nba_id}<img src={nbaHeadshotUrl(row.nba_id)} alt="" />{/if}
							<span>{lastName(row.player_name)}</span>
						</button>
					{/each}
				</div>
				{#if filter === tier}
					<div class="roster">
						{#each group as row (row.player_key)}
							<button type="button" onclick={() => pin(row.player_key)} disabled={following.includes(row.player_key)}>
								{following.includes(row.player_key) ? '✓' : '+'} {row.player_name}
							</button>
						{:else}
							<span>No one at this level this season.</span>
						{/each}
					</div>
				{/if}
			{/each}
			<p>Choose a level to see everyone in it and follow a player.</p>
		</div>

		<div class="watch">
			<div class="watch-heading">
				<h3>Following</h3>
				<div class="search">
					<input type="search" aria-label="Follow a player" placeholder="Follow a player" bind:value={search}
						onkeydown={(event) => {
							if (event.key === 'Enter' && matches.length) pin(matches[0].player_key);
							if (event.key === 'Escape') search = '';
						}} />
					{#if search.trim()}
						<div class="results">
							{#each matches as row (row.player_key)}
								<button type="button" onclick={() => pin(row.player_key)}>+ {row.player_name}</button>
							{:else}
								<span>No other matches</span>
							{/each}
						</div>
					{/if}
				</div>
			</div>
			<div class="pinned">
				{#each team as row (row.player_key)}
					{@const path = paths[row.player_key]}
					{@const tier = tierAt(path, season + 1)}
					<div class="tracked">
						<button type="button" class="watch-name" onclick={() => openPlayer(row.player_key)}>
							{#if row.nba_id}<img src={nbaHeadshotUrl(row.nba_id)} alt="" />{/if}
							<span>{row.player_name}</span>
						</button>
						<strong class:star={tier <= 2}>{tiers[tier]}</strong>
						<button type="button" class="remove" aria-label="Stop following {row.player_name}" onclick={() => (following = following.filter((key) => key !== row.player_key))}>×</button>
						<svg class="trace" viewBox="0 0 300 29" preserveAspectRatio="none" aria-hidden="true">
							{#each Array(last + 1) as _, i (i)}
								{@const level = tierAt(path, i + 1)}
								{@const height = 3 + (OUT_TIER - level) * 4}
								<rect x={i * 300 / (last + 1)} y={28 - height} width={300 / (last + 1) - 1} {height}
									class:empty={level === OUT_TIER} class:current={i === season} rx="1" />
							{/each}
							<line x1={(season + 0.5) * 300 / (last + 1)} x2={(season + 0.5) * 300 / (last + 1)} y1="0" y2="28" />
						</svg>
					</div>
				{:else}
					<p>Search for a player to follow his career as you play.</p>
				{/each}
			</div>
			<p>Taller bars mean a higher level. The marker follows the selected season.</p>
		</div>
	</div>
{/if}

<p class="caption">Simulation {simulation} pairs each player’s own forecast with the same number. The model doesn’t simulate shared rosters, future draft classes or awards.</p>

<style>
	.controls, .draw, label, .watch-heading, .athlete, .level, .watch-name {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.controls {
		margin-block: 14px;
		gap: 24px;
	}

	label { font-weight: 650; }
	.draw { font-size: 14px; }
	.draw span { font-size: 13px; color: var(--text-muted); }
	.draw .btn { margin-left: 4px; }

	input {
		min-width: 0;
		padding: 6px 8px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border);
		background: var(--bg-surface);
		color: var(--text);
		font: inherit;
	}

	input[type='number'] { width: 78px; font-size: 16px; font-variant-numeric: tabular-nums; }
	.loading { min-height: 290px; }
	.replay { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 28px; }
	h3 { font-size: 15px; margin: 0; }
	.board, .watch { min-width: 0; }
	.board h3, .watch-heading { min-height: 42px; display: flex; align-items: center; justify-content: space-between; }
	.lane { display: grid; grid-auto-flow: column; grid-template-columns: 173px; grid-auto-columns: minmax(0, 1fr); min-height: 43px; border-bottom: 1px solid var(--border-subtle); }
	.lane.active { background: var(--bg-hover); }

	button:not(.btn) {
		font: inherit;
		font-size: 13px;
		color: var(--text);
		background: none;
		border: none;
		text-align: left;
		padding: 0;
		cursor: pointer;
	}

	button:not(.btn):hover { color: var(--accent); }
	button.level { padding-right: 12px; font-weight: 600; }
	.level strong { margin-left: auto; font-variant-numeric: tabular-nums; font-size: 16px; }
	.level svg { stroke: currentColor; fill: none; stroke-width: 1.6; }
	.level[aria-expanded='true'] svg { transform: rotate(180deg); }
	.athlete, .watch-name { min-width: 0; gap: 4px; }
	.athlete span, .watch-name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	img { width: 35px; height: 28px; object-fit: cover; object-position: top; }

	.roster, .results { display: flex; flex-wrap: wrap; gap: 3px 12px; padding: 8px; font-size: 13px; }
	.roster { max-height: 162px; overflow: auto; background: var(--bg-elevated); }
	.roster button, .results button { min-height: 32px; }
	.roster button:disabled { color: var(--text-muted); cursor: default; }
	.watch-heading { gap: 12px; }
	.search { position: relative; width: min(200px, 65%); font-size: 13px; }
	.search input { width: 100%; }
	.results { position: absolute; inset: 100% 0 auto auto; width: 100%; z-index: 2; background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--radius-sm); }
	.results button { flex-basis: 100%; }
	.pinned { max-height: 305px; overflow-y: auto; }

	.tracked {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto 30px;
		align-items: center;
		padding: 6px 0;
		border-bottom: 1px solid var(--border-subtle);
		column-gap: 7px;
	}

	.tracked strong { font-size: 13px; }
	.star { color: var(--accent); }
	button.watch-name { font-weight: 650; }
	button.remove { font-size: 19px; text-align: center; color: var(--text-muted); min-height: 32px; }
	.trace { width: 100%; height: 29px; grid-column: 1 / -1; }
	.trace rect { fill: color-mix(in srgb, var(--accent) 38%, var(--bg-surface)); }
	.trace rect.empty { fill: var(--border); }
	.trace rect.current { fill: var(--accent); }
	.trace line { stroke: var(--text); stroke-width: 1.5; }
	p { color: var(--text-secondary); font-size: 13px; line-height: 1.45; margin: 9px 0 0; }
	.caption { font-size: 13px; color: var(--text-muted); }

	@media (max-width: 860px) {
		.replay { grid-template-columns: 1fr; gap: 10px; }
		/* Keep the season visible while reading the full list of levels below the watchlist. */
		.controls {
			position: sticky;
			top: var(--nav-sticky-offset, 64px);
			z-index: 3;
			background: var(--bg);
			display: grid;
			grid-template-columns: minmax(0, 1fr);
			gap: 9px;
			margin-block: 4px;
			padding-block: 8px;
			border-bottom: 1px solid var(--border-subtle);
		}
		.draw .btn { margin-left: auto; }
		.board { order: 1; }
		.search input { font-size: 16px; }
		.lane { grid-template-columns: 156px; }
	}
</style>
