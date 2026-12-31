<script>
	import * as d3 from 'd3';
	import { flip } from 'svelte/animate';
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';
	import { formatArcSigned } from '$lib/utils/careerArcs.js';
	import { getSeriesColor } from '$lib/utils/chartTheme.js';
	import { lastName } from '$lib/utils/daily.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	// A rolling season window, like the WOWY history film. Each line ends at the playhead.
	let { seasons, firstSeason, time } = $props();
	const uid = $props.id();
	const TRAIL = 6;
	// Spread neighbouring lines across the site palette. A draw can use more than
	// ten colours when a player drops out of the top ten and then comes back.
	const palette = [0, 1, 6, 4, 2, 10, 5, 3, 7, 17, 20, 11, 18, 25, 15].map((i) => getSeriesColor(i));
	const colour = (player) => palette[player.slot] ?? getSeriesColor(player.slot + 11);
	let width = $state(0);
	let height = $state(0);
	let hovered = $state(null);
	let held = $state(null);

	const tick = $derived(Math.round(time));
	const board = $derived(seasons[tick]?.board ?? []);
	const active = $derived(board.some(({ player }) => player.key === hovered) ? hovered : held?.season === tick ? held.key : null);
	const compact = $derived(width < 520);
	const left = $derived(compact ? 28 : 34);
	const edge = $derived(width - (compact ? 145 : 194));
	const labelX = $derived(edge + (compact ? 17 : 32));
	const span = $derived(compact ? 4 : TRAIL);
	const step = $derived((edge - left) / span);
	const bottom = $derived(height - 33);
	const start = $derived(Math.floor(time));
	const mix = $derived(d3.easeSinInOut(time - start));
	const clock = $derived(start + mix);
	const x = (h) => edge - (clock - h) * step;
	const year = (h) => seasonLabelFromEndYear(firstSeason + h);

	// Use the same rating scale throughout the draw, including the history visible in frame one.
	const extent = $derived.by(() => {
		const values = [0];
		seasons.forEach(({ board }, h) => {
			for (const { player } of board) {
				const i = player.offset + h;
				values.push(...player.ratings.slice(Math.max(i - TRAIL, 0), i + 1));
			}
		});
		return d3.extent(values);
	});
	const y = $derived(d3.scaleLinear().domain(extent).nice(7).range([bottom - 4, 16]));
	// One monotone cubic per pair of adjacent seasons. A level tangent at turns
	// and gaps prevents overshoot. Keep the curves still as the window scrolls.
	function curve(player) {
		const values = player.ratings.map((v) => v == null ? null : y(v));
		const slopes = values.map((v, i) => {
			if (v == null || values[i - 1] == null || values[i + 1] == null) return 0;
			const a = v - values[i - 1], b = values[i + 1] - v;
			return a * b > 0 ? 2 * a * b / (a + b) : 0;
		});
		const path = d3.pathRound(2);
		for (let i = 0; i < values.length; i++) {
			const at = (i - player.offset) * step;
			if (values[i] == null) continue;
			if (values[i - 1] == null) path.moveTo(at, values[i]);
			else path.bezierCurveTo(at - 2 * step / 3, values[i - 1] + slopes[i - 1] / 3,
				at - step / 3, values[i] - slopes[i] / 3, at, values[i]);
		}
		return { path: path.toString(), values, slopes };
	}
	const curves = $derived.by(() => {
		const all = new Set(seasons.flatMap((s) => s.contenders));
		return new Map([...all].map((player) => [player, curve(player)]));
	});

	// Evaluate the very same cubic at the playhead. No horizontal extension
	// through a season without a rating. A return starts with a fresh dot.
	function endpoint(player) {
		const { values, slopes } = curves.get(player);
		const i = player.offset + start;
		const a = values[i], b = values[i + 1];
		if (b == null) return { x: x(start), y: a };
		if (a == null) return { x: edge, y: b };
		const t = mix, u = 1 - t;
		const ratingY = a * u * u * (1 + 2 * t) + b * t * t * (1 + 2 * u)
			+ u * t * (u * slopes[i] - t * slopes[i + 1]);
		return { x: edge, y: ratingY };
	}

	const context = $derived.by(() => {
		const recent = seasons.slice(Math.max(0, tick - span), tick + 1);
		const players = new Set(recent.flatMap((s) => s.contenders));
		for (const entry of board) players.delete(entry.player);
		return [...players];
	});

	// Spread neighbouring end labels around their common centre, preserving vertical order.
	const traces = $derived.by(() => {
		const entries = board.map(({ player, rating }, i) => {
			const surname = lastName(player.name);
			const matches = board.filter((p) => lastName(p.player.name) === surname);
			const name = matches.length > 1 ? player.name : surname;
			return { ...endpoint(player), player, name, rating, colour: colour(player), rank: i + 1, label: 0 };
		}).sort((a, b) => a.y - b.y);
		const gap = compact ? 21 : 26;
		const groups = [];
		for (let i = 0; i < entries.length; i++) {
			const group = { first: i, size: 1, top: entries[i].y };
			while (groups.length && groups.at(-1).top + groups.at(-1).size * gap > group.top) {
				const prev = groups.pop();
				group.top = (prev.top * prev.size + (group.top - prev.size * gap) * group.size) / (prev.size + group.size);
				group.first = prev.first;
				group.size += prev.size;
			}
			groups.push(group);
		}
		for (const group of groups) {
			const top = Math.max(12 + group.first * gap, Math.min(bottom - 6 - (entries.length - group.first - 1) * gap, group.top));
			for (let i = 0; i < group.size; i++) entries[group.first + i].label = top + i * gap;
		}
		return entries;
	});

	// Explain an interruption in the leading line (or a line the reader points at).
	const gapNote = $derived.by(() => {
		const player = board.find(({ player }) => player.key === active)?.player ?? board[0]?.player;
		if (!player) return null;
		const { values } = curves.get(player);
		for (let h = tick - 1; h >= 0 && x(h) > left + 34; h--) {
			const i = player.offset + h;
			if (values[i] == null && values[i - 1] != null && values[i + 1] != null && x(h) < edge - 34) {
				return { x: x(h), y: (values[i - 1] + values[i + 1]) / 2, text: player.path[h] ? 'Unrated' : 'No games' };
			}
		}
		return null;
	});

	function highlight(key) {
		held = held?.key === key && held.season === tick ? null : { key, season: tick };
	}
</script>

<div class="race">
	<div class="plot">
		<div class="heading">
			<h3>{board.length < 10 ? 'Highest rated' : 'Top 10 by rating'}</h3>
			<span>Points above average per 100 possessions</span>
		</div>
		<div class="canvas" bind:clientWidth={width} bind:clientHeight={height}>
			{#if width && height}
				<svg {width} {height} role="img" aria-label="Highest-rated players through {year(tick)} in this simulation">
					<defs>
						<clipPath id="{uid}-plot"><rect x={left} y="0" width={edge - left + 1} height={bottom} /></clipPath>
					</defs>
					{#each y.ticks(7) as rating (rating)}
						<line class="grid" class:average={rating === 0} x1={left} x2={edge} y1={y(rating)} y2={y(rating)} />
						<text class="axis" x={left - 8} y={y(rating) + 4} text-anchor="end">{formatArcSigned(rating, 0)}</text>
					{/each}
					{#each d3.range(Math.ceil(clock - span), Math.floor(clock) + 1) as h (h)}
						{#if step >= (compact ? 35 : 62) || (firstSeason + h) % 2 === 0}
							<text class="axis" class:latest={h === tick} x={x(h)} y={height - 9} text-anchor="middle">{compact ? firstSeason + h : year(h)}</text>
						{/if}
					{/each}
					<g clip-path="url(#{uid}-plot)">
						{#if clock < span - 1}
							<rect class="forecast" x={x(-1)} width={edge - x(-1)} y="0" height={bottom} />
							<line class="boundary" x1={x(-1)} x2={x(-1)} y1="0" y2={bottom} />
						{/if}
						<g transform="translate({x(0)},0)">
							{#each context as player (player.key)}
								<path class="context" d={curves.get(player).path} />
							{/each}
						</g>
					</g>
					{#each traces as entry (entry.player.key)}
						{@const key = entry.player.key}
						{@const strong = entry.rank === 1 || key === active}
						{@const path = curves.get(entry.player).path}
						<!-- The ranked list provides the same interaction by keyboard. -->
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<g class="trail" class:quiet={active && active !== key} class:strong style:--series={entry.colour}
							in:fade={{ duration: prefersReducedMotion.current ? 0 : 230 }}
							onpointermove={(event) => { if (event.pointerType === 'mouse') hovered = key; }}
							onpointerleave={() => (hovered = null)}
							onclick={() => highlight(key)}>
							<g clip-path="url(#{uid}-plot)">
								<g transform="translate({x(0)},0)">
									{#if strong}<path class="glow" d={path} />{/if}
									<path class="line" d={path} />
									<path class="hit" d={path} />
								</g>
							</g>
							<path class="connector" d="M{entry.x},{entry.y} C{labelX - 14},{entry.y} {edge + 11},{entry.label} {labelX - 4},{entry.label}" />
							<circle cx={entry.x} cy={entry.y} r={strong ? 4.8 : 3.8} />
							<rect class="hit" x={labelX - 4} y={entry.label - 10} width={width - labelX + 4} height="21" />
							<text class="name" x={labelX} y={entry.label + 4}
								textLength={entry.name.length > (compact ? 13 : 16) ? (compact ? 88 : 113) : undefined}
								lengthAdjust="spacingAndGlyphs">{entry.name}</text>
							<text class="score" x={width - 2} y={entry.label + 4} text-anchor="end">{formatArcSigned(entry.rating)}</text>
						</g>
					{/each}
					{#if gapNote}
						<text class="gap-note" text-anchor="middle" x={gapNote.x} y={gapNote.y + 4}>{gapNote.text}</text>
					{/if}
				</svg>
			{/if}
		</div>
		<div class="legend">
			{#if clock < span - 1}<span class="divide">Simulation begins in {year(0)}</span>{/if}
			<span class="other">Other contenders</span>
		</div>
	</div>
	<div class="standings">
		<div class="heading"><h3>{year(tick)} leaders</h3><span>Rank change</span></div>
		<ol>
			{#each board as entry, i (entry.player.key)}
				{@const player = entry.player}
				{@const photo = nbaHeadshotUrl(player.key)}
				<li animate:flip={{ duration: prefersReducedMotion.current ? 0 : 400 }} in:fade={{ duration: prefersReducedMotion.current ? 0 : 250 }}>
					<button type="button" class:show={active === player.key} style:--series={colour(player)}
						onpointermove={(event) => { if (event.pointerType === 'mouse') hovered = player.key; }}
						onpointerleave={() => (hovered = null)}
						onfocus={(event) => { if (event.currentTarget.matches(':focus-visible')) hovered = player.key; }}
						onblur={() => (hovered = null)}
						aria-pressed={held?.season === tick && held?.key === player.key}
						onclick={() => highlight(player.key)}>
						<span class="rank">{i + 1}</span>
						<span class="portrait">{#if photo}<img src={photo} alt="" />{/if}</span>
						<span class="full-name">{player.name}</span>
						<strong>{formatArcSigned(entry.rating)}</strong>
						{#if typeof entry.change === 'string'}
							<span class="entrant">{entry.change}</span>
						{:else if entry.change}
							<span class="delta" class:up={entry.change > 0} aria-label="{entry.change > 0 ? 'Up' : 'Down'} {Math.abs(entry.change)} places">
								{entry.change > 0 ? '↑' : '↓'}{Math.abs(entry.change)}
							</span>
						{:else}
							<span class="same">–</span>
						{/if}
					</button>
				</li>
			{/each}
		</ol>
		{#if board.length < 10}
			<p>{board.length === 1 ? 'One player has a rating' : board.length + ' players have ratings'} in {year(tick)}.</p>
		{/if}
	</div>
</div>

<style>
	.race {
		display: grid;
		grid-template-columns: minmax(0, 1fr) clamp(356px, 29cqi, 400px);
		gap: 26px;
		margin-top: 20px;
		--row: clamp(38px, 5.2dvh, 52px);
	}
	.heading, .legend {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 12px;
		font-size: 12px;
		line-height: 1.35;
		color: var(--text-muted);
	}
	.heading { min-height: 28px; }
	h3 { color: var(--text); margin: 0; font: 650 16px var(--font-sans); }
	.canvas { height: calc(10 * var(--row)); }
	svg { display: block; overflow: visible; }
	path { fill: none; stroke-linejoin: round; stroke-linecap: round; }
	.grid { stroke: var(--border-subtle); }
	.grid.average { stroke: var(--border); stroke-width: 1.5; }
	.axis { font-size: 12px; fill: var(--text-muted); font-variant-numeric: tabular-nums; }
	.axis.latest { fill: var(--text); font-weight: 650; }
	.gap-note {
		fill: var(--text-secondary);
		font-size: 11px;
		stroke: var(--bg-surface);
		stroke-width: 4px;
		paint-order: stroke;
		pointer-events: none;
	}
	.forecast { fill: var(--accent); opacity: 0.035; }
	.boundary { stroke: var(--graphic-muted); stroke-dasharray: 4 4; }
	.context { stroke: var(--graphic-muted); stroke-opacity: 0.31; stroke-width: 1.15; }
	.trail { cursor: pointer; --ink: color-mix(in srgb, var(--series) 82%, var(--text)); }
	.trail.quiet { opacity: 0.42; }
	.line, .glow, .connector { stroke: var(--ink); }
	.line { stroke-width: 2.5; }
	.strong .line { stroke-width: 3.5; }
	.glow { opacity: 0.14; stroke-width: 9; }
	.connector { stroke-width: 1.3; opacity: 0.8; }
	.trail circle { fill: var(--ink); stroke: var(--bg-surface); stroke-width: 1.4; }
	.hit { fill: transparent; }
	path.hit { fill: none; stroke: transparent; stroke-width: 12; }
	.name, .score { font-size: 13px; font-weight: 650; fill: color-mix(in srgb, var(--series) 66%, var(--text)); }
	.score { text-anchor: end; font-variant-numeric: tabular-nums; }
	.strong .name, .strong .score { font-weight: 780; }
	.legend { gap: 6px 18px; margin: 9px 0 0 4px; min-height: 17px; }
	.legend span { display: inline-flex; align-items: center; gap: 7px; }
	.divide::before { content: ''; border-left: 1.5px dashed var(--graphic-muted); height: 12px; }
	.other::before { content: ''; width: 18px; border-top: 2px solid var(--graphic-muted); opacity: 0.6; }
	.standings .heading { justify-content: space-between; }
	.standings p { font-size: 13px; color: var(--text-muted); }
	ol { margin: 0; list-style: none; padding: 0; }
	li { border-top: 1px solid var(--border-subtle); }
	button {
		display: grid;
		grid-template-columns: 20px 32px minmax(0, 1fr) 42px 40px;
		align-items: center;
		gap: 7px;
		background: none;
		border: none;
		height: calc(var(--row) - 1px);
		width: 100%;
		text-align: left;
		font: 500 14px var(--font-sans);
		font-variant-numeric: tabular-nums;
		padding: 0 4px 0 0;
		color: var(--text);
		cursor: pointer;
	}
	button.show, button:hover { background: color-mix(in srgb, var(--series) 9%, transparent); }
	button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
	.rank { text-align: center; font-size: 13px; color: var(--text-muted); }
	.portrait {
		border-radius: 50%;
		width: 32px;
		height: 32px;
		overflow: hidden;
		background: var(--bg-elevated);
		border: 2px solid color-mix(in srgb, var(--series) 82%, var(--text));
	}
	.portrait img { width: 100%; height: 100%; object-fit: cover; object-position: top; }
	.full-name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	strong { text-align: right; font-weight: 700; }
	.delta, .same, .entrant { font-size: 13px; text-align: right; }
	.delta { color: var(--negative); }
	.delta.up { color: var(--positive); }
	.entrant { color: var(--accent); font-size: 12px; font-weight: 650; }
	.same { color: var(--text-muted); }
	@container (max-width: 930px) {
		.race { grid-template-columns: minmax(0,1fr); gap: 18px; --row: 44px; }
		.canvas { height: clamp(310px, 52dvh, 405px); }
	}
	@container (max-width: 519px) {
		.race { margin-top: 14px; }
		.heading { font-size: 11px; margin-bottom: 4px; gap: 4px 8px; }
		h3 { font-size: 14px; }
		.canvas { height: clamp(282px, 48dvh, 362px); }
		.name, .score, .axis { font-size: 11px; }
		.legend { margin-left: 0; font-size: 11px; gap: 6px 12px; }
		button { gap: 6px; }
	}
</style>
