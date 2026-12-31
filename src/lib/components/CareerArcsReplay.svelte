<script>
	import { releaseCareerArcsReplay } from '$lib/release/client.js';
	import { CAREER_TIERS, filterCareerArcsRows, formatArcSigned, replayLeague, replayMoments } from '$lib/utils/careerArcs.js';
	import { getSeriesColor } from '$lib/utils/chartTheme.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';
	import CareerArcsLeague from './CareerArcsLeague.svelte';
	import CareerArcsPlayback from './CareerArcsPlayback.svelte';

	let { league, rows, onSelect, simulation = $bindable(), season = $bindable(), following = $bindable() } = $props();

	const replays = $derived(league.replays);
	const byKey = $derived(new Map(rows.map((row) => [row.player_key, row])));
	let playback = $state(null);
	let toolbar;
	let search = $state('');
	let attempt = $state(0);
	let draw = $state.raw(null);
	let failed = $state(false);
	let spotlight = $state(null);
	let chosenMoment = $state.raw(null);
	const matches = $derived(search.trim() ? filterCareerArcsRows(rows, search).filter((row) => !following.includes(row.player_key)).slice(0, 7) : []);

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

	const single = $derived(draw && replayLeague(league.firstSeason, draw));
	const tick = $derived(Math.round(season));
	const paths = $derived(draw ? Object.values(draw) : []);
	const playing = $derived(paths.filter(path => path[tick] != null).length);
	const lastGame = $derived(Math.max(...paths.map(path => path.length)) - 1);
	// A player link can point to a later season with no games.
	const last = $derived(Math.max(lastGame, tick));
	const moments = $derived(draw ? replayMoments(rows, draw) : []);
	const current = $derived(chosenMoment?.season === tick ? chosenMoment : null);
	const focus = $derived(spotlight ?? current?.row.player_key ?? following[0] ?? null);

	// An added or removed player shouldn't change the colours of the other lines.
	const colours = new Map();
	const team = $derived.by(() => {
		for (const key of colours.keys()) if (!following.includes(key)) colours.delete(key);
		return following.map((key) => {
			if (!colours.has(key)) {
				const used = new Set(colours.values());
				let index = 0;
				while (used.has(index)) index++;
				colours.set(key, index);
			}
			return { row: byKey.get(key), colour: getSeriesColor(colours.get(key)) };
		});
	});

	function choose(number) {
		playback?.stop();
		season = 0;
		chosenMoment = null;
		simulation = number;
	}

	function toggle(key) {
		following = following.includes(key) ? following.filter((id) => id !== key) : [key, ...following];
		chosenMoment = null;
		spotlight = null;
		search = '';
	}

	function jumpTo(moment) {
		playback.stop();
		season = moment.season;
		if (!following.includes(moment.row.player_key)) toggle(moment.row.player_key);
		chosenMoment = moment;
		toolbar.scrollIntoView({ block: 'nearest' });
	}

	function openPlayer(key) {
		playback.stop();
		season = tick;
		spotlight = null;
		onSelect(key);
	}
</script>

<div class="replay">
	<div class="toolbar" bind:this={toolbar}>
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
			<CareerArcsPlayback bind:this={playback} firstSeason={league.firstSeason} {last} bind:time={season} />
			<div class="search">
				<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
				<input type="search" aria-label="Follow a player" placeholder="Follow a player" bind:value={search}
					onkeydown={(event) => {
						if (event.key === 'Enter' && matches.length) toggle(matches[0].player_key);
						if (event.key === 'Escape') search = '';
					}} />
				{#if search.trim()}
					<div class="results">
						{#each matches as row (row.player_key)}
							<button type="button" onclick={() => toggle(row.player_key)}>
								{#if row.nba_id}<img src={nbaHeadshotUrl(row.nba_id)} alt="" />{/if}
								{row.player_name}
							</button>
						{:else}
							<span>No other matches</span>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</div>

	{#if failed}
		<p role="alert">This simulation didn’t load. <button type="button" class="btn btn-sm" onclick={() => attempt++}>Try again</button></p>
	{:else if !draw}
		<p class="loading" role="status">Loading simulation {simulation}…</p>
	{:else}
		<div class="followers">
			<span class="count">{playing} of {rows.length} playing</span>
			{#each team as item (item.row.player_key)}
				{@const row = item.row}
				{@const point = draw[row.player_key]?.[tick]}
				<div class="tracked" style:--player={item.colour}>
					<button type="button" class="watch-name" onclick={() => openPlayer(row.player_key)}
						onpointerenter={() => (spotlight = row.player_key)} onpointerleave={() => (spotlight = null)}
						onfocus={() => (spotlight = row.player_key)} onblur={() => (spotlight = null)}>
						<span class="swatch"></span>
						<strong>{row.player_name}</strong>
						<span>{!point ? 'No games' : point[0] == null ? 'Unrated' : formatArcSigned(point[0])}</span>
					</button>
					<button type="button" class="remove" aria-label="Stop following {row.player_name}" onclick={() => toggle(row.player_key)}>×</button>
				</div>
			{:else}
				<span>Pick a dot or a name to follow a player.</span>
			{/each}
		</div>

		<CareerArcsLeague league={single} {rows} time={season} replay following={team} selectedKey={focus} onSelect={toggle} />

		{#if moments.length}
			<div class="moments" role="group" aria-label="Jump to a highlight">
				<h4>Jump to</h4>
				{#each moments as moment (moment.kind)}
					{@const row = moment.row}
					<button type="button" class="moment" class:here={current === moment} onclick={() => jumpTo(moment)}>
						{#if row.nba_id}<img src={nbaHeadshotUrl(row.nba_id)} alt="" />{/if}
						<span>
							<strong>{row.player_name}</strong>
							<span class="year">{seasonLabelFromEndYear(league.firstSeason + moment.season)}</span>
							<span class="detail">
								{#if moment.kind === 'streak'}
									{moment.length} straight seasons at MVP level
								{:else if moment.kind === 'return'}
									Back after {moment.missed === 1 ? 'one season' : moment.missed + ' seasons'} out
								{:else}
									{moment.tier === 0 ? 'MVP level' : CAREER_TIERS[moment.tier].name + ' or better'} in {Math.round(moment.chance * replays.count)} of {replays.count.toLocaleString('en-US')} careers
								{/if}
							</span>
						</span>
						<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
					</button>
				{/each}
			</div>
		{/if}
	{/if}

	<p class="caption">This replay pairs simulation {simulation} of {replays.count.toLocaleString('en-US')} from each player’s independent forecast. It excludes future draft classes, rosters and awards.</p>
</div>

<style>
	.replay { container-type: inline-size; padding-top: 12px; }

	button:not(.btn) {
		background: none;
		border: 0;
		padding: 0;
		cursor: pointer;
		font: inherit;
		color: inherit;
	}

	button:focus-visible, input:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	svg {
		flex: none;
		stroke: currentColor;
		stroke-linecap: round;
		stroke-linejoin: round;
		stroke-width: 1.9;
		fill: none;
	}

	.toolbar, .draw, label, .followers, .tracked, .watch-name {
		display: flex;
		align-items: center;
	}

	.toolbar { gap: 20px; scroll-margin-top: calc(var(--nav-sticky-offset, 64px) + 12px); }
	.draw, label { gap: 8px; }
	label { font-size: 14px; font-weight: 600; }

	input {
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--text);
		padding: 7px;
		height: 36px;
	}

	input[type="number"] {
		appearance: textfield;
		font: 500 16px var(--font-mono);
		text-align: center;
		width: 64px;
	}

	input::-webkit-outer-spin-button, input::-webkit-inner-spin-button { appearance: none; margin: 0; }
	button.shuffle, button.remove {
		display: grid;
		place-items: center;
		border-radius: 50%;
		width: 32px;
		height: 32px;
		color: var(--text-secondary);
	}
	button.shuffle:hover, button.remove:hover { background: var(--bg-hover); color: var(--accent); }

	.search { position: relative; width: 196px; }
	.search svg { position: absolute; top: 9px; left: 10px; color: var(--text-muted); pointer-events: none; }
	.search input { width: 100%; padding-left: 34px; font: 14px var(--font-sans); }
	.results {
		position: absolute; top: calc(100% + 4px); right: 0; z-index: 4;
		width: max(100%, 225px); max-height: 268px; overflow-y: auto;
		background: var(--bg-surface); border: 1px solid var(--border);
		border-radius: var(--radius-sm); box-shadow: 0 4px 14px color-mix(in srgb, var(--text) 12%, transparent);
		padding: 4px; font-size: 13px;
	}
	.results button { display: flex; align-items: center; gap: 6px; width: 100%; min-height: 36px; padding-inline: 4px; }
	.results button:hover { background: var(--bg-hover); }
	.results img { height: 29px; width: 36px; object-fit: cover; object-position: top; }

	.followers {
		flex-wrap: wrap;
		gap: 2px 18px;
		min-height: 32px;
		margin-top: 5px;
		font-size: 13px;
		color: var(--text-secondary);
		font-variant-numeric: tabular-nums;
	}
	.count { color: var(--text); font-weight: 600; }
	button.watch-name { gap: 7px; text-align: left; }
	.swatch { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--player); }
	.watch-name strong { color: var(--text); }
	.watch-name:hover strong { text-decoration: underline; }
	button.remove { width: 26px; height: 28px; font-size: 18px; }
	.moments {
		display: flex;
		align-items: center;
		margin-bottom: 8px;
		border-block: 1px solid var(--border);
	}

	h4 { font: 650 13px var(--font-sans); margin: 0 22px 0 0; }
	button.moment {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 10px;
		text-align: left;
		padding: 8px 12px;
		min-width: 0;
		font-size: 13px;
		line-height: 1.4;
	}

	.moment + .moment { border-left: 1px solid var(--border-subtle); }
	.moment:hover { background: var(--bg-hover); }
	.moment.here { background: color-mix(in srgb, var(--accent) 8%, transparent); }
	.moment:hover strong, .moment.here strong, .moment svg { color: var(--accent); }
	.moment img { width: 42px; height: 40px; object-fit: cover; object-position: top; }
	.moment svg { margin-left: auto; }
	.year { font: var(--figure-weight) 11px var(--font-mono); margin-left: 6px; white-space: nowrap; }
	.detail { display: block; font-size: 12px; color: var(--text-secondary); }
	.caption { font-size: 12px; color: var(--text-muted); line-height: 1.45; margin: 6px 0 0; }
	.loading { min-height: 350px; }

	@container (max-width: 1050px) {
		.moment img { display: none; }
		h4 { margin-right: 12px; }
		button.moment { gap: 5px; padding: 10px 8px; }
	}


	@container (max-width: 815px) {
		.toolbar { flex-wrap: wrap; gap: 10px; }
		.toolbar :global(.league-controls) { order: 3; flex-basis: 100%; }
		.search { flex: 1; min-width: 0; max-width: 260px; margin-left: auto; }
		.search input { font-size: 16px; }
		.moments { display: grid; }
		h4 { padding-top: 10px; }
		.moment img { display: block; }
		button.moment { padding: 8px 0; gap: 10px; }
		.moment + .moment { border-left: none; border-top: 1px solid var(--border-subtle); }
	}
	@container (max-width: 480px) {
		label, .draw { gap: 4px; font-size: 12px; }
		input[type="number"] { width: 54px; padding-inline: 2px; }
		.search input { padding-left: 28px; }
		.search svg { left: 6px; }
		.followers { gap: 2px 12px; font-size: 12px; }
	}
</style>
