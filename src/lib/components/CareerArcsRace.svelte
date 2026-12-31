<script>
	import { line, curveBumpX } from 'd3';
	import { cubicInOut } from 'svelte/easing';
	import { prefersReducedMotion, Tween } from 'svelte/motion';
	import { CAREER_TIERS, OUT_TIER, tierAt } from '$lib/utils/careerArcs.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	let { paths, team, tiers, groups, level, showLevel, season, last, spotlight, highlight, firstSeason, seek, openPlayer, transport } = $props();

	let width = $state(0);
	const small = $derived(width < 520);
	const rowHeight = $derived(small ? 33 : Math.min(44, Math.max(36, Math.round(width / 30))));
	const height = $derived(rowHeight * tiers.length);
	const radius = $derived(small ? 13 : 16);
	const edge = $derived(small ? 16 : 24);
	const x = (index) => edge + (width - 2 * edge) * index / last;
	const y = (tier) => (tier + 0.5) * rowHeight;
	const ticks = $derived.by(() => {
		// Label evenly spaced seasons and reserve room for the final season at the right.
		const space = Math.max(1, width - 2 * edge);
		const step = Math.max(1, Math.ceil(last * (small ? 64 : 82) / space));
		const labels = [0];
		const end = last - Math.ceil(last * 62 / space);
		for (let t = step; t <= end; t += step) labels.push(t);
		return [...labels, last];
	});
	// Keep the year legible while scrubbing, even with the scoreboard scrolled off a short screen.
	const labelX = (t) => Math.max(24, Math.min(width - 24, x(t)));
	const calendar = (t) => seasonLabelFromEndYear(firstSeason + t);

	// All paths share the same scale. End each after the first season beyond the last
	// appearance, keeping a missed season followed by a return visible.
	const draw = line().curve(curveBumpX).x((_, i) => x(i)).y((v) => v);
	const field = $derived.by(() => {
		if (!width) return [];
		return Object.values(paths).map((path, index) => {
			// A small, fixed separation within each level makes overlapping strands visible.
			const offset = ((index % 17) - 8) * rowHeight / 32;
			return draw(Array.from({ length: Math.min(last, path.length) + 1 }, (_, t) => y(tierAt(path, t + 1)) + offset));
		});
	});
	const lines = $derived.by(() => {
		const series = team.map(({ row, colour }) => ({ row, colour, key: row.player_key, points: [] }));
		for (let t = 0; t <= last; t++) {
			const lanes = tiers.map(() => []);
			for (const item of series) lanes[tierAt(paths[item.key], t + 1)].push(item);
			for (const [tier, lane] of lanes.entries()) {
				const step = Math.min(6, rowHeight * 0.6 / Math.max(1, lane.length - 1));
				lane.forEach((item, i) => item.points.push({ tier, order: i, count: lane.length, y: y(tier) + (i - (lane.length - 1) / 2) * step }));
			}
		}
		return series.map(item => {
			const points = item.points.slice(0, paths[item.key].length + 1);
			return { ...item, path: draw(points.map(point => point.y)), dots: points };
		});
	});

	const clock = new Tween(0, { easing: cubicInOut });
	$effect(() => {
		const step = season;
		clock.set(step, { duration: (a, b) => !prefersReducedMotion.current && Math.abs(a - b) <= 1 ? 520 : 0 });
	});

	// Fan out tied headshots on the same horizontal level without moving their data points.
	function marker(item, t) {
		const a = Math.min(Math.floor(t), last);
		const b = Math.min(a + 1, last);
		const k = t - a;
		const at = (i) => {
			const { order, count } = item.points[i];
			const gap = Math.min(radius * 2 + 3, (width - edge * 2) / Math.max(1, count - 1));
			const span = (count - 1) * gap;
			return Math.max(edge, Math.min(x(i) - span / 2, width - edge - span)) + order * gap;
		};
		const start = item.points[a];
		const end = item.points[b];
		return {
			x: at(a) + (at(b) - at(a)) * (k * k * k + 1.5 * k * (1 - k)),
			y: y(start.tier) + (end.tier - start.tier) * rowHeight * k * k * (3 - 2 * k)
		};
	}
</script>

<div class="race" style:--row="{rowHeight}px" style:--edge="{edge}px">
	<div class="axis">
		<div class="transport">{@render transport()}</div>
		{#each tiers as label, i (label)}
			<button type="button" class:active={level === i} onclick={() => showLevel(i)}
				aria-label="Show {label}, {groups[i].length} players in {calendar(season)}" aria-pressed={level === i}>
				<span>{width < 605 && i !== OUT_TIER ? CAREER_TIERS[i].short : label}</span>
				<strong>{groups[i].length}</strong>
			</button>
		{/each}
	</div>
	<div class="track" bind:clientWidth={width}>
		<div class="ruler">
			{#each ticks as t (t)}
				{#if Math.abs(labelX(t) - labelX(clock.current)) >= 56}
					<span style:left="{labelX(t)}px">{calendar(t)}</span>
				{/if}
			{/each}
			<span class="now" style:left="{labelX(clock.current)}px">{calendar(season)}</span>
			<div class="rail"><div style:width="{clock.current / last * 100}%"></div></div>
			<input type="range" aria-label="Season" aria-valuetext={calendar(season)} min="0" max={last} step="1" value={season}
				oninput={(event) => seek(event.currentTarget.valueAsNumber)} />
		</div>

		<div class="plot" style:height="{height}px">
			{#if width > 0}
				<!-- Tapping a season here is an additional pointer target for the slider above. -->
				<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
				<svg {width} {height} aria-hidden="true" onclick={(event) => {
					const at = (event.clientX - event.currentTarget.getBoundingClientRect().left - edge) / (width - 2 * edge);
					seek(Math.min(last, Math.max(0, Math.round(at * last))));
				}}>
					<rect class="selected" x="0" y={rowHeight * level} {width} height={rowHeight} rx="4" />
					{#each tiers as _, i (i)}<line class="guide" x1="0" x2={width} y1={y(i)} y2={y(i)} />{/each}
					{#each ticks as t (t)}<line class="tick" x1={x(t)} x2={x(t)} y1="0" y2={height} />{/each}
					<g class="field" fill="none">
						{#each field as d, i (i)}<path {d} />{/each}
					</g>
					{#each lines as item (item.key)}
						<g class="career" class:faded={highlight && !spotlight && highlight !== item.key} class:dim={spotlight && spotlight !== item.key} style:--player={item.colour}>
							<path class="edge" d={item.path} />
							<path d={item.path} />
							{#each item.dots as point, i (i)}
								<circle cx={x(i)} cy={point.y} r={small ? 2.25 : 3.1} class:missed={point.tier === OUT_TIER} />
							{/each}
						</g>
					{/each}
				</svg>
				<div class="cursor" style:left="{x(clock.current)}px"></div>
				{#each lines as item (item.key)}
					{@const pos = marker(item, clock.current)}
					{@const status = item.row.player_name + ' · ' + tiers[item.points[season].tier] + ' · ' + calendar(season)}
					<button type="button" class="face" class:idle={item.points[season].tier === OUT_TIER} class:dim={spotlight && spotlight !== item.key}
						style:--player={item.colour} style:--size="{radius * 2}px" style:left="{pos.x}px" style:top="{pos.y}px"
						aria-label={status} title={status} onclick={() => openPlayer(item.key)}>
						{#if item.row.nba_id}<img src={nbaHeadshotUrl(item.row.nba_id)} alt="" />
						{:else}{item.row.player_name[0]}{/if}
					</button>
				{/each}
			{/if}
		</div>
	</div>
</div>

<style>
	.race {
		display: grid;
		grid-template-columns: 154px minmax(0, 1fr);
		gap: 14px;
		margin-block: 5px 7px;
		--ruler: 54px;
	}

	.axis { display: grid; grid-template-rows: var(--ruler); grid-auto-rows: var(--row); }
	.transport { display: grid; align-items: center; padding-inline: 4px; }
	.axis button {
		background: none; color: var(--text-secondary); border: 0;
		display: flex; align-items: center; justify-content: space-between;
		font: 550 13px var(--font-sans); padding: 0 8px; border-radius: 4px;
		cursor: pointer; text-align: left;
	}
	.axis button:hover { background: var(--bg-hover); }
	.axis button.active { color: var(--text); background: color-mix(in srgb, var(--accent) 9%, transparent); font-weight: 700; }
	.axis strong { font: var(--figure-weight-strong) 14px var(--font-mono); }
	.track { min-width: 0; }
	.ruler { position: relative; height: var(--ruler); }
	.ruler span {
		position: absolute; transform: translateX(-50%); top: 6px;
		font: var(--figure-weight) 11px var(--font-mono); color: var(--text-muted); white-space: nowrap;
	}
	.ruler span.now { color: var(--accent); font-weight: 600; }
	.rail {
		position: absolute; left: var(--edge); right: var(--edge); height: 4px;
		bottom: 15px; border-radius: 3px; background: var(--border);
	}
	.rail div { position: relative; height: 100%; background: var(--accent); border-radius: 3px; }
	.rail div::after {
		content: '';
		position: absolute; right: 0; top: 50%; transform: translate(50%, -50%);
		box-sizing: border-box; width: 18px; height: 18px; border-radius: 50%;
		background: var(--accent); border: 3px solid var(--bg-surface); box-shadow: 0 0 0 1px var(--accent);
	}
	.ruler:has(input:focus-visible) .rail div::after { outline: 2px solid var(--text); outline-offset: 3px; }
	.ruler input {
		appearance: none; position: absolute; left: calc(var(--edge) - 9px);
		width: calc(100% - var(--edge) * 2 + 18px); min-width: 0;
		height: 34px; bottom: 0; border: 0; opacity: 0; padding: 0; margin: 0; background: none; cursor: ew-resize;
	}
	.ruler input::-webkit-slider-thumb { appearance: none; width: 18px; height: 18px; }
	.ruler input::-moz-range-thumb { width: 18px; height: 18px; border: none; }
	.plot { position: relative; }
	svg { display: block; cursor: crosshair; }
	.selected { fill: color-mix(in srgb, var(--accent) 6%, transparent); }
	.guide, .tick { stroke: var(--border-subtle); }
	.tick { stroke-dasharray: 2 4; }
	.field { stroke: var(--graphic-muted); stroke-width: 0.9; stroke-opacity: 0.11; opacity: 0.43; }
	.cursor { position: absolute; inset-block: -10px 0; width: 1.5px; transform: translateX(-50%); background: var(--accent); pointer-events: none; }
	.career { fill: none; stroke: var(--player); stroke-linecap: round; stroke-width: 3.1; transition: opacity 140ms; }
	.career path.edge { stroke: var(--bg-surface); stroke-width: 5.8; }
	.career circle { fill: var(--player); stroke: var(--bg-surface); stroke-width: 1.2; }
	.career circle.missed { fill: var(--bg-surface); stroke: var(--player); stroke-width: 2; }
	button.face {
		position: absolute; transform: translate(-50%, -50%); display: grid; place-items: center;
		width: var(--size); height: var(--size); padding: 0; border-radius: 50%; overflow: hidden;
		border: 2.5px solid var(--player); background: color-mix(in srgb, var(--player) 14%, var(--bg-surface));
		box-shadow: 0 0 0 2px var(--bg-surface); cursor: pointer; color: var(--text); font-weight: 700;
	}
	.face img { width: 100%; height: 100%; object-fit: cover; object-position: top; min-height: 0; }
	.face.idle img { filter: grayscale(1); opacity: 0.72; }
	.face:hover, .face:focus-visible { z-index: 1; transform: translate(-50%, -50%) scale(1.15); }
	.faded { opacity: 0.42; }
	.dim { opacity: 0.15; }

	@container (max-width: 720px) {
		.race { grid-template-columns: 112px minmax(0, 1fr); gap: 9px; }
		.axis button { padding: 0 3px; font-size: 12px; }
		.axis strong { font-size: 12px; }
		.transport { padding: 0; }
	}
	@container (max-width: 619px) {
		.race { grid-template-columns: 90px minmax(0, 1fr); gap: 8px; margin-top: 3px; }
		.axis button, .axis strong { font-size: 11px; }
		.career { stroke-width: 2.3; }
		.career path.edge { stroke-width: 4; }
		.field { opacity: 0.24; }
	}
	@media (prefers-reduced-motion: reduce) {
		.career { transition: none; }
	}
</style>
