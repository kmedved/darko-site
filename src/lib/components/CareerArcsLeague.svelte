<script>
	import * as d3 from 'd3';
	import CareerArcsPlayback from './CareerArcsPlayback.svelte';
	import { flip } from 'svelte/animate';
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';
	import { formatArcOdds, formatArcSigned, leagueFrame } from '$lib/utils/careerArcs.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	/** The whole league aging together: every player by age and rating, one season at a time. */
	let {
		league, rows, selectedKey = null, onSelect = () => {},
		replay = false, following = [], time = $bindable(0)
	} = $props();

	const M = { top: 22, right: 18, bottom: 38, left: 40 };
	const LISTED = 10;

	// Seasons past the first forecast one. Whole at rest, in between while playing.
	let width = $state(0);
	let screenHeight = $state(800);
	$effect(() => {
		if (width) screenHeight = window.innerHeight;
	});
	let hovered = $state(null);
	let inspected = $state(null);

	const seasons = $derived(Math.max(...Object.values(league.players).map((player) => player.total.length)));
	const last = $derived(seasons - 1);
	const season = $derived(league.firstSeason + Math.round(time));
	const frame = $derived(leagueFrame(league, rows, time));
	const top = $derived(frame.slice(0, LISTED));
	// The list turns over once a season; following every step between would shuffle it faster than it reads.
	const listed = $derived(leagueFrame(league, rows, season - league.firstSeason).slice(0, LISTED));
	const colours = $derived(new Map(following.map(({ row, colour }) => [row.player_key, colour])));
	const focusKey = $derived(inspected ?? selectedKey);
	const chosen = $derived(frame.find((player) => player.key === focusKey) ?? null);
	// Keep exact age and rating coordinates in crowded simulations. A covered
	// portrait becomes a dot, with priority for the player the reader is following.
	const faces = $derived.by(() => {
		if (!replay) return chosen && !top.includes(chosen) ? [...top, chosen] : top;
		const placed = chosen ? [chosen] : [];
		for (const player of [...frame.filter((p) => colours.has(p.key)), ...top]) {
			if (placed.some((p) => Math.hypot(x(p.age) - x(player.age), y(p.rating) - y(player.rating)) < face + 2)) continue;
			placed.push(player);
		}
		return placed;
	});
	const faceKeys = $derived(new Set(faces.map((player) => player.key)));
	// Leave gaps where a player misses a season.
	const chosenPath = $derived.by(() => {
		const row = rows.find((item) => item.player_key === focusKey);
		const entry = league.players[focusKey];
		if (!row || !entry) return null;
		return d3.line()
			.defined((rating, index) => rating !== null && entry.play[index] >= 0.05)
			.x((_, index) => x(row.age_at_first_season + index))
			.y((rating) => y(rating))
			.curve(d3.curveMonotoneX)(entry.total);
	});

	const face = $derived(width < 520 ? 26 : 34);
	const height = $derived(Math.round(Math.max(240, Math.min(width * 0.72, screenHeight * 0.6, 440))));
	// One scale for every season, so movement on the chart is the players' and not the axes'.
	const oldest = $derived(replay ? Math.max(44, ...rows.map(row =>
		row.age_at_first_season + (league.players[row.player_key]?.total.length ?? 0) - 1)) : 44);
	const x = $derived(d3.scaleLinear().domain([18.5, oldest]).range([M.left, width - M.right]).clamp(true));
	const y = $derived.by(() => {
		const ratings = Object.values(league.players).flatMap((player) => player.total.filter((rating, index) => rating !== null && player.play[index] >= 0.25));
		return d3.scaleLinear().domain(d3.extent(ratings)).nice().range([height - M.bottom, M.top]).clamp(true);
	});

	const labels = $derived.by(() => {
		const placed = [];
		for (const player of chosen ? [chosen, ...faces.filter((other) => other !== chosen)] : faces) {
			const text = player.name.split(' ').slice(1).join(' ') || player.name;
			const half = text.length * 3.6;
			const at = Math.max(M.left + half, Math.min(width - M.right - half, x(player.age)));
			const clear = (label) =>
				!faces.some((other) => other !== player && Math.abs(x(other.age) - at) < half + face / 2 - 4 && Math.abs(y(other.rating) - label.y + 4) < face / 2 + 5) &&
				!placed.some((other) => Math.abs(other.x - at) < half + other.half + 4 && Math.abs(other.y - label.y) < 14);
			// Under his face, or over it when that's taken.
			const label = [face / 2 + 13, -face / 2 - 6].map((offset) => ({ key: player.key, text, half, x: at, y: y(player.rating) + offset })).find(clear);
			if (label) placed.push(label);
		}
		return placed;
	});

	const pointed = $derived(hovered ? frame.find((player) => player.key === hovered) : null);

	function nearest(event) {
		const box = event.currentTarget.getBoundingClientRect();
		const [px, py] = [event.clientX - box.left, event.clientY - box.top];
		let best = null;
		let gap = 24;
		for (const player of faces) {
			if (Math.hypot(x(player.age) - px, y(player.rating) - py) <= face / 2) return player;
		}
		for (const player of frame) {
			if (player.play < 0.05) continue;
			const distance = Math.hypot(x(player.age) - px, y(player.rating) - py);
			if (distance < gap) [best, gap] = [player, distance];
		}
		return best;
	}
</script>

<div class="league">
	{#if !replay}
		<CareerArcsPlayback firstSeason={league.firstSeason} {last} bind:time />
	{/if}

	<div class="league-body">
		<!-- The list beside it reaches the same players by keyboard. -->
		<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
		<div
			class="league-plot"
			bind:clientWidth={width}
			style:height="{height}px"
			onpointermove={(event) => (hovered = nearest(event)?.key ?? null)}
			onpointerleave={() => (hovered = null)}
			onclick={(event) => {
				const player = nearest(event);
				if (player) onSelect(player.key);
			}}
		>
			{#if width > 0}
				<svg {width} {height} role="img" aria-label="Every player by age and rating in {seasonLabelFromEndYear(season)}">
					<text class="watermark" x={(M.left + width - M.right) / 2} y={height - M.bottom - 14} text-anchor="middle" font-size={Math.min(132, width * 0.19)}>{seasonLabelFromEndYear(season)}</text>
					{#each y.ticks(6) as tick (tick)}
						<line class="grid" class:zero={tick === 0} x1={M.left} x2={width - M.right} y1={y(tick)} y2={y(tick)} />
						<text class="tick" x={M.left - 8} y={y(tick) + 4} text-anchor="end">{tick === 0 ? 'Avg' : formatArcSigned(tick, 0)}</text>
					{/each}
					{#each d3.range(20, Math.floor(oldest) + 1, 5) as tick (tick)}
						<text class="tick" x={x(tick)} y={height - M.bottom + 17} text-anchor="middle">{tick}</text>
					{/each}
					<text class="tick" x={(M.left + width - M.right) / 2} y={height - 4} text-anchor="middle">Age</text>

					{#each frame as player (player.key)}
						{#if !faceKeys.has(player.key)}
							<circle class="player" style:--trace={colours.get(player.key)}
								cx={x(player.age)} cy={y(player.rating)} r={colours.has(player.key) ? 5 : 3.5}
								opacity={player.play * (colours.has(player.key) ? 1 : 0.6)} />
						{/if}
					{/each}
					{#if chosenPath}<path class="chosen-path" style:--trace={colours.get(focusKey)} d={chosenPath} />{/if}
					{#each labels as label (label.key)}
						<text class="label" x={label.x} y={label.y} text-anchor="middle">{label.text}</text>
					{/each}
					{#if pointed}
						<circle class="halo" cx={x(pointed.age)} cy={y(pointed.rating)} r={faceKeys.has(pointed.key) ? face / 2 + 3 : 8} />
					{/if}
				</svg>
				{#each faces as player (player.key)}
					<span
						class="face"
						class:selected={player.key === focusKey}
						class:followed={colours.has(player.key)}
						style:--trace={colours.get(player.key)}
						style:transform="translate({x(player.age) - face / 2}px, {y(player.rating) - face / 2}px)"
						style:width="{face}px"
						style:height="{face}px"
						style:opacity={replay ? player.play : 0.25 + 0.75 * player.play}
						transition:fade={{ duration: prefersReducedMotion.current ? 0 : 200 }}
					>
						{#if nbaHeadshotUrl(player.key)}<img src={nbaHeadshotUrl(player.key)} alt="" draggable="false" />{/if}
					</span>
				{/each}
				{#if pointed}
					<div class="tip" style:left="{Math.max(84, Math.min(width - 84, x(pointed.age)))}px" style:top="{y(pointed.rating) + (y(pointed.rating) > 90 ? -16 : 78)}px">
						<strong>{pointed.name}</strong>
						<span>{Math.floor(pointed.age)} years old, {formatArcSigned(pointed.rating)}</span>
						{#if replay}
							<span>{formatArcSigned(pointed.value, 0)} points above average</span>
						{:else}
							<span>{formatArcOdds(pointed.play)} still playing</span>
						{/if}
					</div>
				{/if}
			{/if}
		</div>

		<div class="league-list">
			<h3>Most valuable in {seasonLabelFromEndYear(season)}</h3>
			<p class="heads"><span>Rating</span><span title={replay ? "Points above average in this simulation" : "Points above average, counting the chance he plays"}>Value</span></p>
			<ol>
				{#each listed as player, index (player.key)}
					<li animate:flip={{ duration: prefersReducedMotion.current ? 0 : 350 }}>
						<button type="button" class:selected={player.key === focusKey}
							style:--trace={colours.get(player.key)} class:followed={colours.has(player.key)}
							aria-pressed={replay ? colours.has(player.key) : undefined}
							onpointerenter={(e) => { if (replay && e.pointerType === 'mouse') inspected = player.key; }}
							onpointerleave={() => (inspected = null)}
							onfocus={() => { if (replay) inspected = player.key; }}
							onblur={() => (inspected = null)}
							onclick={() => { inspected = null; onSelect(player.key); }}>
							<span class="rank">{index + 1}</span>
							<span class="name">{player.name}</span>
							<span class="rating">{formatArcSigned(player.rating)}</span>
							<strong>{formatArcSigned(player.value, 0)}</strong>
						</button>
					</li>
				{/each}
			</ol>
		</div>
	</div>
</div>

<style>
	.watermark {
		fill: color-mix(in srgb, var(--bg-hover) 65%, var(--bg-surface));
		font-family: var(--font-display);
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.03em;
	}

	.league-body {
		margin-top: 10px;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 296px;
		gap: 20px;
	}

	.league-plot {
		position: relative;
		min-width: 0;
		cursor: pointer;
	}

	svg {
		display: block;
	}

	.grid {
		stroke: var(--border-subtle);
	}

	.grid.zero {
		stroke: var(--border);
	}

	.tick,
	.label {
		fill: var(--text-muted);
		font-family: var(--font-sans);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	.label {
		fill: var(--text);
		font-weight: 650;
		stroke: var(--bg-surface);
		stroke-width: 3.5;
		stroke-linejoin: round;
		paint-order: stroke;
	}

	.player {
		fill: var(--trace, var(--graphic-muted));
	}

	.chosen-path {
		fill: none;
		stroke: var(--trace, var(--accent));
		stroke-width: 2;
		stroke-dasharray: 1 5;
		stroke-linecap: round;
	}

	.face {
		position: absolute;
		top: 0;
		left: 0;
		overflow: hidden;
		border: 2px solid var(--graphic-muted);
		border-radius: 50%;
		background: var(--bg-elevated);
		pointer-events: none;
		will-change: transform;
	}

	.face.followed { z-index: 1; border-color: var(--trace); }
	.face.selected {
		z-index: 2;
		border-color: var(--trace, var(--accent));
		box-shadow: 0 0 0 2px var(--trace, var(--accent));
	}

	.face img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: top;
	}

	.halo {
		fill: none;
		stroke: var(--text);
		stroke-width: 1.5;
	}

	.tip {
		z-index: 3;
		position: absolute;
		display: grid;
		padding: 7px 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		box-shadow: 0 6px 20px rgb(0 0 0 / 0.18);
		font-size: 12px;
		line-height: 1.4;
		white-space: nowrap;
		pointer-events: none;
		transform: translate(-50%, -100%);
	}

	.tip span {
		color: var(--text-secondary);
	}

	.league-list h3 {
		margin: 0 0 6px;
		font-size: 14px;
		font-variant-numeric: tabular-nums;
	}

	.league-list .heads {
		display: flex;
		justify-content: flex-end;
		gap: 5px;
		margin: 0;
		padding: 0 8px;
		color: var(--text-muted);
		font-size: 12px;
		text-align: right;
	}

	.league-list .heads span {
		width: 40px;
	}

	.league-list ol {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.league-list button {
		display: grid;
		grid-template-columns: 18px minmax(0, 1fr) 40px 38px;
		align-items: center;
		gap: 5px;
		width: 100%;
		min-height: 34px;
		padding: 0 8px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--text);
		font: inherit;
		font-size: 14px;
		font-variant-numeric: tabular-nums;
		text-align: left;
		cursor: pointer;
	}

	.league-list button.followed { box-shadow: inset 3px 0 var(--trace); }

	.league-list button:hover,
	.league-list button.selected {
		background: var(--bg-hover);
	}

	.league-list button:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}

	.league-list .name {
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.league-list .rank,
	.league-list .rating {
		color: var(--text-muted);
		font-size: 13px;
		text-align: right;
	}

	.league-list strong {
		text-align: right;
	}

	@media (max-width: 760px) {
		.league-body {
			grid-template-columns: minmax(0, 1fr);
			gap: 14px;
		}
	}
</style>
