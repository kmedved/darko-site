<script>
	import * as d3 from 'd3';
	import { onDestroy } from 'svelte';
	import { flip } from 'svelte/animate';
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';
	import { formatArcOdds, formatArcSigned, leagueFrame } from '$lib/utils/careerArcs.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	/** The whole league aging together: every player by age and rating, one season at a time. */
	let { league, rows, selectedKey = null, onSelect = () => {} } = $props();

	const M = { top: 22, right: 18, bottom: 38, left: 40 };
	const SEASON_MS = 1100;
	const LISTED = 10;

	// Seasons past the first forecast one. Whole at rest, in between while playing.
	let time = $state(0);
	let playing = $state(false);
	let width = $state(0);
	let screenHeight = $state(800);
	$effect(() => {
		if (width) screenHeight = window.innerHeight;
	});
	let hovered = $state(null);
	let raf = 0;

	const seasons = $derived(Math.max(...Object.values(league.players).map((player) => player.total.length)));
	const last = $derived(seasons - 1);
	const season = $derived(league.firstSeason + Math.round(time));
	const frame = $derived(leagueFrame(league, rows, time));
	const top = $derived(frame.slice(0, LISTED));
	// The list turns over once a season; following every step between would shuffle it faster than it reads.
	const listed = $derived(leagueFrame(league, rows, season - league.firstSeason).slice(0, LISTED));
	const topKeys = $derived(new Set(top.map((player) => player.key)));
	const chosen = $derived(frame.find((player) => player.key === selectedKey) ?? null);
	const faces = $derived(chosen && !topKeys.has(chosen.key) ? [...top, chosen] : top);
	// Where the chosen player goes, all fifteen seasons at once.
	const chosenPath = $derived.by(() => {
		const row = rows.find((item) => item.player_key === selectedKey);
		const entry = league.players[selectedKey];
		if (!row || !entry) return null;
		const points = entry.total.flatMap((rating, index) => (rating === null || entry.play[index] < 0.05 ? [] : [{ age: row.age_at_first_season + index, rating }]));
		return d3.line().x((point) => x(point.age)).y((point) => y(point.rating)).curve(d3.curveMonotoneX)(points);
	});

	const face = $derived(width < 520 ? 26 : 34);
	const height = $derived(Math.round(Math.max(240, Math.min(width * 0.72, screenHeight * 0.6, 440))));
	// One scale for every season, so movement on the chart is the players' and not the axes'.
	const x = $derived(d3.scaleLinear().domain([18.5, 44]).range([M.left, width - M.right]).clamp(true));
	const y = $derived.by(() => {
		const ratings = Object.values(league.players).flatMap((player) => player.total.filter((rating, index) => rating !== null && player.play[index] >= 0.25));
		return d3.scaleLinear().domain(d3.extent(ratings)).nice().range([height - M.bottom, M.top]).clamp(true);
	});

	const labels = $derived.by(() => {
		const placed = [];
		for (const player of chosen ? [chosen, ...top.filter((other) => other !== chosen)] : top) {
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

	function stop() {
		playing = false;
		cancelAnimationFrame(raf);
	}

	function play() {
		if (playing) {
			stop();
			time = Math.round(time);
			return;
		}
		if (time >= last) time = 0;
		playing = true;
		const from = time;
		const started = performance.now();
		const tick = (now) => {
			const elapsed = from + (now - started) / SEASON_MS;
			// Reduced motion steps a season at a time instead of gliding.
			time = Math.min(last, prefersReducedMotion.current ? Math.floor(elapsed) : elapsed);
			if (time >= last) stop();
			else raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
	}

	onDestroy(() => {
		if (playing) stop();
	});

	function nearest(event) {
		const box = event.currentTarget.getBoundingClientRect();
		const [px, py] = [event.clientX - box.left, event.clientY - box.top];
		let best = null;
		let gap = 24;
		for (const player of frame) {
			if (player.play < 0.05) continue;
			const distance = Math.hypot(x(player.age) - px, y(player.rating) - py);
			if (distance < gap) [best, gap] = [player, distance];
		}
		return best;
	}
</script>

<div class="league">
	<div class="league-controls" data-shiny-surface="controls">
		<button type="button" class="btn btn-primary" onclick={play}>{playing ? 'Pause' : time >= last ? 'Replay' : 'Play'}</button>
		<input
			type="range"
			min="0"
			max={last}
			step={playing ? 'any' : 1}
			value={time}
			style:--played="{(time / last) * 100}%"
			aria-label="Season"
			aria-valuetext={seasonLabelFromEndYear(season)}
			oninput={(event) => {
				stop();
				time = Math.round(event.currentTarget.value);
			}}
		/>
	</div>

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
					{#each [20, 25, 30, 35, 40] as tick (tick)}
						<text class="tick" x={x(tick)} y={height - M.bottom + 17} text-anchor="middle">{tick}</text>
					{/each}
					<text class="tick" x={(M.left + width - M.right) / 2} y={height - 4} text-anchor="middle">Age</text>

					{#each frame as player (player.key)}
						{#if !topKeys.has(player.key) && player.key !== selectedKey}
							<circle class="player" cx={x(player.age)} cy={y(player.rating)} r="3.5" opacity={player.play * 0.6} />
						{/if}
					{/each}
					{#if chosenPath}<path class="chosen-path" d={chosenPath} />{/if}
					{#each labels as label (label.key)}
						<text class="label" x={label.x} y={label.y} text-anchor="middle">{label.text}</text>
					{/each}
					{#if pointed}
						<circle class="halo" cx={x(pointed.age)} cy={y(pointed.rating)} r={topKeys.has(pointed.key) || pointed.key === selectedKey ? face / 2 + 3 : 8} />
					{/if}
				</svg>
				{#each faces as player (player.key)}
					<span
						class="face"
						class:selected={player.key === selectedKey}
						style:transform="translate({x(player.age) - face / 2}px, {y(player.rating) - face / 2}px)"
						style:width="{face}px"
						style:height="{face}px"
						style:opacity={0.25 + 0.75 * player.play}
						transition:fade={{ duration: prefersReducedMotion.current ? 0 : 200 }}
					>
						{#if nbaHeadshotUrl(player.key)}<img src={nbaHeadshotUrl(player.key)} alt="" draggable="false" />{/if}
					</span>
				{/each}
				{#if pointed}
					<div class="tip" style:left="{Math.max(84, Math.min(width - 84, x(pointed.age)))}px" style:top="{y(pointed.rating) + (y(pointed.rating) > 90 ? -16 : 78)}px">
						<strong>{pointed.name}</strong>
						<span>{Math.floor(pointed.age)} years old, {formatArcSigned(pointed.rating)}</span>
						<span>{formatArcOdds(pointed.play)} still playing</span>
					</div>
				{/if}
			{/if}
		</div>

		<div class="league-list">
			<h3>Most valuable in {seasonLabelFromEndYear(season)}</h3>
			<p class="heads"><span>Rating</span><span title="Points above average, counting the chance he plays">Value</span></p>
			<ol>
				{#each listed as player, index (player.key)}
					<li animate:flip={{ duration: prefersReducedMotion.current ? 0 : 350 }}>
						<button type="button" class:selected={player.key === selectedKey} onclick={() => onSelect(player.key)}>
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
	.league-controls {
		display: flex;
		align-items: center;
		gap: 14px;
		margin-bottom: 10px;
	}

	.league-controls .btn {
		min-width: 76px;
	}

	.league-controls input {
		flex: 1;
		min-width: 0;
		height: 24px;
		appearance: none;
		background: linear-gradient(to right, var(--accent) var(--played), var(--border) var(--played)) center / 100% 6px no-repeat;
		border-radius: 3px;
		cursor: pointer;
	}

	.league-controls input::-webkit-slider-thumb {
		width: 20px;
		height: 20px;
		appearance: none;
		border: 3px solid var(--bg-surface);
		border-radius: 50%;
		background: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}

	.league-controls input::-moz-range-thumb {
		width: 14px;
		height: 14px;
		border: 3px solid var(--bg-surface);
		border-radius: 50%;
		background: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}

	.league-controls input:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 3px;
	}

	.watermark {
		fill: color-mix(in srgb, var(--bg-hover) 65%, var(--bg-surface));
		font-family: var(--font-display);
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.03em;
	}

	.league-body {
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
		fill: var(--graphic-muted);
	}

	.chosen-path {
		fill: none;
		stroke: var(--accent);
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

	.face.selected {
		z-index: 1;
		border-color: var(--accent);
		box-shadow: 0 0 0 2px var(--accent);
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
