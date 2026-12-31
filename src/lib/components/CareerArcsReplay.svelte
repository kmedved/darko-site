<script>
	import { releaseCareerArcsReplay } from '$lib/release/client.js';
	import { CAREER_TIERS, filterCareerArcsRows, OUT_TIER, replayMoments, tierAt } from '$lib/utils/careerArcs.js';
	import { getSeriesColor } from '$lib/utils/chartTheme.js';
	import { lastName } from '$lib/utils/daily.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';
	import CareerArcsPlayback from './CareerArcsPlayback.svelte';
	import CareerArcsRace from './CareerArcsRace.svelte';

	let { league, rows, metadata, onSelect, simulation = $bindable(), season = $bindable(), following = $bindable() } = $props();

	const replays = $derived(league.replays);
	const tiers = CAREER_TIERS.map((tier, index) => index === OUT_TIER ? 'No games' : tier.name);
	const headings = ['MVP candidates', 'Max players', 'All-Stars', 'Starters', 'Rotation players', 'Bench players', 'No games'];
	const calendar = $derived(seasonLabelFromEndYear(league.firstSeason + season));
	const byKey = $derived(new Map(rows.map((row) => [row.player_key, row])));
	let playback = $state(null);
	let banner;
	let chosenMoment = $state.raw(null);
	let filter = $state(null);
	let expanded = $state(false);
	let search = $state('');
	let width = $state(0);
	let attempt = $state(0);
	let paths = $state.raw(null);
	let failed = $state(false);
	let spotlight = $state(null);
	const matches = $derived(search.trim() ? filterCareerArcsRows(rows, search).filter((row) => !following.includes(row.player_key)).slice(0, 7) : []);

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

	// End the race once the last player has played. A link from a later "No games"
	// season on the Sankey still opens on the season the reader picked.
	const finish = $derived(paths ? Math.max(...Object.values(paths).map(path => path.length)) - 1 : 0);
	const last = $derived(Math.min(metadata.horizons - 1, Math.max(season, finish)));
	const leaders = $derived(groups.findIndex(group => group.length));
	const moments = $derived(paths ? replayMoments(rows, paths) : []);
	const current = $derived(chosenMoment?.season === season ? chosenMoment : null);
	const level = $derived(filter ?? current?.tier ?? leaders);
	const active = $derived(rows.length - groups[OUT_TIER].length);
	const places = $derived(Math.max(3, Math.min(7, Math.floor((width - (width < 620 ? 0 : 245)) / (width < 620 ? 88 : 120)))));
	const featured = $derived.by(() => {
		const group = groups[level] ?? [];
		const focus = current?.row;
		if (focus) return [focus, ...group.filter(row => row !== focus)].slice(0, places);
		return group.slice(0, places);
	});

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

	function seek(index) {
		playback?.stop();
		chosenMoment = null;
		season = index;
	}

	function choose(draw) {
		seek(0);
		simulation = draw;
		filter = null;
		expanded = false;
	}

	function jumpTo(moment) {
		seek(moment.season);
		filter = null;
		expanded = false;
		if (!following.includes(moment.row.player_key)) toggle(moment.row.player_key);
		chosenMoment = moment;
		banner.scrollIntoView({ block: 'nearest' });
	}

	function showLevel(index) {
		playback?.stop();
		chosenMoment = null;
		filter = index === filter ? null : index;
		expanded = false;
	}

	function toggle(key) {
		following = following.includes(key) ? following.filter((id) => id !== key) : [key, ...following];
		chosenMoment = null;
		spotlight = null;
		search = '';
	}

	function openPlayer(key) {
		playback?.stop();
		spotlight = null;
		onSelect(key);
	}
</script>

<div class="replay" bind:clientWidth={width}>
	<header class="scoreboard" bind:this={banner}>
		<svg class="court" viewBox="0 0 760 250" aria-hidden="true">
			<circle cx="250" cy="125" r="218" />
			<path d="M0 -70h250a195 195 0 0 1 0 390H0M0 45h250v160H0M638 -90v430" />
			<circle cx="250" cy="125" r="60" />
			<circle cx="638" cy="125" r="68" />
		</svg>
		<div class="slate">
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
			<strong class="calendar">{calendar}</strong>
			<span class="playing">{paths ? active + ' of ' + rows.length + ' playing' : 'Loading…'}</span>
		</div>

		{#if paths}
			<div class="cast">
				<div class="cast-title">
					<h3>
						{#if level === 0}
							<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v5c0 4-2 7-5 7S7 13 7 9ZM7 6H3v2a5 5 0 0 0 5 5m9-7h4v2a5 5 0 0 1-5 5m-4 3v4m-4 0h8"/></svg>
						{/if}
						{groups[level].length === 1 && level !== OUT_TIER ? tiers[level] : headings[level]} <span>{groups[level].length}</span>
					</h3>
					{#if filter !== null || level !== leaders}
						<button type="button" onclick={() => showLevel(null)}>Show leaders</button>
					{/if}
					{#if groups[level].length > featured.length || expanded}
						<button type="button" aria-expanded={expanded} onclick={() => { playback.stop(); expanded = !expanded; }}>
							{expanded ? 'Close roster' : 'See all ' + groups[level].length}
						</button>
					{/if}
				</div>
				<div class="portraits" class:roomy={featured.length <= 3 && width >= 810}>
					{#each featured as row (row.player_key)}
						{@const tracked = team.find((item) => item.row.player_key === row.player_key)}
						<button type="button" class="portrait" style:--player={tracked?.colour}
							aria-pressed={!!tracked} aria-label="{tracked ? 'Stop following' : 'Follow'} {row.player_name}"
							title="{tracked ? 'Stop following' : 'Follow'} {row.player_name}" onclick={() => toggle(row.player_key)}>
							<span class="photo">
								{#if row.nba_id}<img src={nbaHeadshotUrl(row.nba_id)} alt="" />{/if}
								<span class="badge" aria-hidden="true">{tracked ? '✓' : '+'}</span>
							</span>
							<span class="name">
								{#if featured.length <= 3 && width >= 810}<small>{row.player_name.split(' ')[0]}</small>{/if}
								{lastName(row.player_name)}
							</span>
						</button>
					{:else}
						<p>Nobody at this level in {calendar}.</p>
					{/each}
				</div>
			</div>
		{/if}
	</header>

	{#if failed}
		<p role="alert">This simulation didn’t load. <button type="button" class="btn btn-sm" onclick={() => attempt++}>Try again</button></p>
	{:else if !paths}
		<p class="loading" role="status">Loading simulation {simulation}…</p>
	{:else}
		{#if expanded}
			<div class="roster">
				{#each groups[level] as row (row.player_key)}
					{@const pinned = following.includes(row.player_key)}
					<button type="button" aria-pressed={pinned} onclick={() => toggle(row.player_key)}>
						{pinned ? '✓' : '+'} {row.player_name}
					</button>
				{/each}
			</div>
		{/if}

		<CareerArcsRace {paths} {team} {tiers} {groups} {level} {showLevel} {season} {last} {spotlight}
			highlight={current?.row.player_key} firstSeason={league.firstSeason} {seek} {openPlayer}>
			{#snippet transport()}
				<CareerArcsPlayback bind:this={playback} firstSeason={league.firstSeason} {last} bind:time={season} discrete>
					{#snippet controls(playing, play)}
						<div class="transport">
							<button type="button" aria-label="Previous season" disabled={!season} onclick={() => seek(season - 1)}>
								<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
							</button>
							<button class="play" type="button" aria-label={playing ? 'Pause' : season >= last ? 'Replay' : 'Play'} onclick={() => { chosenMoment = null; play(); }}>
								<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
									{#if playing}<path d="M6 4h4v16H6zm8 0h4v16h-4z" />
									{:else if season >= last}<path fill="none" d="M3 10a9 9 0 1 1 1 7M3 4v6h6" />
									{:else}<path d="M7 4 20 12 7 20Z" />{/if}
								</svg>
							</button>
							<button type="button" aria-label="Next season" disabled={season >= last} onclick={() => seek(season + 1)}>
								<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
							</button>
						</div>
					{/snippet}
				</CareerArcsPlayback>
			{/snippet}
		</CareerArcsRace>

		<div class="watch">
			<div class="key">
				{#each team as item (item.row.player_key)}
					{@const row = item.row}
					{@const tier = tierAt(paths[row.player_key], season + 1)}
					<div class="tracked" class:here={current?.row === row} style:--player={item.colour}>
						<button type="button" class="watch-name" onclick={() => openPlayer(row.player_key)}
							onpointerenter={() => (spotlight = row.player_key)} onpointerleave={() => (spotlight = null)}
							onfocus={() => (spotlight = row.player_key)} onblur={() => (spotlight = null)}>
							<span class="swatch"></span>
							<span class="player-title"><strong>{row.player_name}</strong><span>{tiers[tier]}</span></span>
						</button>
						<button type="button" class="remove" aria-label="Stop following {row.player_name} on the chart" onclick={() => toggle(row.player_key)}>×</button>
					</div>
				{:else}
					<p>Pick a player above or search for someone to trace a career.</p>
				{/each}
			</div>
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
		</div>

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

	<p class="caption">Pick a level to see its players. This replay pairs simulation {simulation} of {replays.count.toLocaleString('en-US')} from each player’s independent forecast. It excludes future draft classes, rosters and awards.</p>
</div>

<style>
	.replay {
		container-type: inline-size;
		--white-ink: var(--theme-swatch-white);
		margin-top: 16px;
	}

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

	svg:not(.court) {
		flex: none;
		stroke: currentColor;
		stroke-linecap: round;
		stroke-linejoin: round;
		stroke-width: 1.9;
		fill: none;
	}

	.scoreboard {
		display: grid;
		grid-template-columns: minmax(234px, 23%) minmax(0, 1fr);
		position: relative;
		isolation: isolate;
		overflow: hidden;
		scroll-margin-top: calc(var(--nav-sticky-offset, 64px) + 10px);
		border-radius: var(--radius);
		background:
			radial-gradient(ellipse 90% 190% at 76% 132%, color-mix(in srgb, var(--accent) 90%, transparent), transparent 80%),
			linear-gradient(103deg, var(--theme-swatch-dark), color-mix(in srgb, var(--theme-swatch-dark) 69%, var(--accent)));
		color: var(--white-ink);
	}

	.scoreboard :is(button, input):focus-visible { outline-color: currentColor; }

	.court {
		position: absolute;
		z-index: -1;
		pointer-events: none;
		height: 180%;
		width: auto;
		top: -19%;
		right: -6%;
		fill: none;
		stroke: currentColor;
		stroke-width: 1;
		opacity: 0.105;
		transform: rotate(-12deg);
	}

	.slate {
		display: flex;
		flex-direction: column;
		justify-content: center;
		align-items: flex-start;
		padding: 16px 0 17px clamp(16px, 2cqw, 32px);
	}

	.draw, label, .cast-title, h3, .transport, .watch, .key, .tracked, .watch-name {
		display: flex;
		align-items: center;
	}

	.draw, label { gap: 7px; }
	label {
		font-size: 12px;
		letter-spacing: 0.04em;
		font-weight: 600;
	}

	input[type="number"] {
		appearance: textfield;
		color: inherit;
		font: 600 16px/1.3 var(--font-mono);
		text-align: center;
		background: color-mix(in srgb, var(--white-ink) 9%, transparent);
		border-radius: 5px;
		border: 1px solid color-mix(in srgb, var(--white-ink) 26%, transparent);
		padding: 3px 0;
		width: 58px;
	}

	input::-webkit-outer-spin-button, input::-webkit-inner-spin-button { appearance: none; margin: 0; }

	.shuffle, .transport button, .remove {
		display: grid;
		place-items: center;
		border-radius: 50%;
		width: 32px;
		height: 32px;
	}

	.shuffle:hover { background: color-mix(in srgb, var(--white-ink) 15%, transparent); }

	.calendar {
		font: 800 clamp(36px, 3.65cqw, 54px)/1.06 var(--font-display);
		letter-spacing: -0.045em;
		font-variant-numeric: tabular-nums;
		margin: 5px 0;
	}

	.playing { font-size: 13px; color: color-mix(in srgb, var(--white-ink) 78%, transparent); }

	.cast {
		position: relative;
		display: grid;
		grid-template-rows: 23px 1fr;
		min-width: 0;
		padding: 11px 14px 12px 22px;
	}

	.cast::before {
		position: absolute;
		content: '';
		inset: 17px auto 17px 0;
		border-left: 1px solid color-mix(in srgb, var(--white-ink) 20%, transparent);
	}

	.cast-title { gap: 16px; }
	h3 {
		margin: 0 auto 0 0;
		color: inherit;
		gap: 7px;
		font: 700 14px/1.25 var(--font-display);
	}

	h3 span { opacity: 0.75; font-family: var(--font-mono); font-weight: 500; }
	.cast-title button { font-size: 12px; font-weight: 550; }
	.cast-title button:hover { text-decoration: underline; }

	.portraits {
		display: flex;
		justify-content: space-around;
		align-items: center;
		min-height: 97px;
	}

	button.portrait {
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 5px;
		max-width: 100%;
		flex: 1;
	}

	.photo {
		display: block;
		position: relative;
		height: 72px;
		width: 96px;
		max-width: 100%;
		border-bottom: 1px solid color-mix(in srgb, var(--white-ink) 33%, transparent);
	}

	.photo img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: center top;
		transition: transform 180ms;
		filter: drop-shadow(0 3px 7px color-mix(in srgb, var(--theme-swatch-black) 15%, transparent));
	}

	.portrait:hover img { transform: translateY(-3px); }

	@media (prefers-reduced-motion: no-preference) {
		.portrait { animation: appear 320ms ease-out; }
		@keyframes appear {
			from { opacity: 0; transform: translateY(7px); }
		}
	}

	.badge {
		position: absolute;
		bottom: 3px;
		right: 0;
		display: grid;
		place-items: center;
		border-radius: 50%;
		height: 19px;
		width: 19px;
		background: var(--player, var(--white-ink));
		color: var(--theme-swatch-dark);
		font-size: 16px;
		font-weight: 600;
		line-height: 1;
	}

	.portrait[aria-pressed="true"] .badge {
		color: var(--white-ink);
		font-size: 12px;
		border: 1.5px solid currentColor;
	}

	.name {
		display: block;
		max-width: 100%;
		font: 650 13px/1.2 var(--font-display);
		padding-inline: 3px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.roomy .portrait {
		flex-direction: row;
		text-align: left;
		justify-content: center;
		gap: 8px;
	}
	.roomy .name { font-size: clamp(15px, 1.5cqw, 24px); }
	.roomy .name small { display: block; font-size: 14px; opacity: 0.8; font-weight: 500; margin-bottom: 3px; }
	.roomy .photo { flex: none; height: 92px; width: min(10cqw, 126px); }

	.transport { justify-content: space-between; }
	.transport button:disabled { opacity: 0.3; cursor: default; }
	.transport button:not(.play):not(:disabled):hover, .remove:hover { background: var(--bg-hover); }
	.transport button.play { width: 38px; height: 38px; color: var(--white-ink); background: var(--accent); }
	.transport button.play:hover { background: var(--accent-hover); }
	.play svg { fill: currentColor; }

	.roster, .results {
		background: var(--bg-surface);
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
		padding: 8px;
		gap: 3px 10px;
		max-height: 188px;
		overflow-y: auto;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		font-size: 13px;
	}

	.roster button, .results button {
		min-height: 34px;
		padding-inline: 6px;
		text-align: left;
		border-radius: 4px;
	}

	.roster button[aria-pressed="true"] { color: var(--accent); font-weight: 700; }
	.roster button:hover, .results button:hover { background: var(--bg-hover); }

	.watch {
		border-top: 1px solid var(--border);
		gap: 16px;
		justify-content: space-between;
		padding: 10px 0;
	}

	.key { flex-wrap: wrap; flex: 1; gap: 10px 24px; }
	.tracked { min-width: 0; gap: 4px; }
	button.remove { flex: none; font-size: 18px; width: 26px; height: 28px; color: var(--text-muted); }
	button.watch-name { min-width: 0; text-align: left; gap: 9px; }
	.tracked.here strong { color: var(--accent); }
	.watch-name:hover strong { text-decoration: underline; }
	.swatch { flex: none; width: 19px; height: 4px; border-radius: 4px; background: var(--player); }
	.player-title { display: grid; gap: 2px; min-width: 0; line-height: 1.25; }
	.player-title strong { font-size: 14px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
	.player-title span { font-size: 12px; color: var(--text-secondary); }
	.search { position: relative; width: 196px; }
	.search svg { position: absolute; top: 10px; left: 10px; color: var(--text-muted); pointer-events: none; }
	.search input {
		width: 100%;
		padding: 7px 8px 7px 34px;
		height: 38px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border);
		background: var(--bg-surface);
		color: var(--text);
		font: 14px var(--font-sans);
	}
	.results { position: absolute; inset: auto 0 calc(100% + 4px) auto; z-index: 3; width: max(100%, 225px); max-height: 268px; }
	.results button { display: flex; align-items: center; gap: 6px; }
	.results img { height: 29px; width: 36px; object-fit: cover; object-position: top; }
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
	.caption, .key p { font-size: 12px; color: var(--text-muted); line-height: 1.45; margin: 6px 0 0; }
	.loading { min-height: 350px; }

	@container (max-width: 1050px) {
		.moment img { display: none; }
		h4 { margin-right: 12px; }
		button.moment { gap: 5px; padding: 10px 8px; }
	}

	@container (max-width: 935px) {
		.watch { flex-wrap: wrap; gap: 12px; }
		.key { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); flex: 1 1 100%; gap: 10px 25px; }
		.tracked { justify-content: space-between; gap: 0; }
		.player-title strong { font-size: 13px; }
		.search { width: 100%; }
		.search input { font-size: 16px; }
	}

	@container (max-width: 815px) {
		.moments { display: grid; }
		h4 { padding-top: 10px; }
		.moment img { display: block; }
		button.moment { padding: 8px 0; gap: 10px; }
		.moment + .moment { border-left: none; border-top: 1px solid var(--border-subtle); }
	}

	@container (max-width: 619px) {
		.scoreboard { display: block; }
		.slate {
			display: grid;
			grid-template-columns: auto 1fr;
			gap: 3px 10px;
			align-items: center;
			padding: 9px 12px 4px;
		}
		.calendar { font-size: clamp(25px, 7.8cqw, 36px); grid-column: 1; grid-row: 1; margin: 0; }
		.draw { justify-self: end; gap: 3px; }
		label { font-size: 11px; gap: 5px; }
		.playing { display: none; }
		.cast { padding: 3px 9px 8px; }
		.cast::before { display: none; }
		.cast-title { gap: 9px; padding: 0 4px; }
		.cast-title button { min-height: 30px; }
		.portraits { min-height: 75px; }
		.photo { width: 72px; height: 54px; }
		.badge { height: 17px; width: 17px; }
		.name, h3 { font-size: 12px; }
		.transport button { width: 27px; }
		.transport button.play { width: 34px; height: 34px; }
		.key { column-gap: 10px; }
		.swatch { width: 8px; height: 22px; }
		.player-title strong { font-size: 12px; }
		.player-title span { font-size: 11px; }
		.search { flex: 1 1 100%; }
	}

	@media (prefers-reduced-motion: reduce) {
		.photo img { transition: none; }
	}
</style>
