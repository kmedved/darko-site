<script>
	import * as d3 from 'd3';
	import { untrack } from 'svelte';
	import { cubicOut, linear } from 'svelte/easing';
	import { prefersReducedMotion, Tween } from 'svelte/motion';
	import { evenOddsPoint, formatArcSigned } from '$lib/utils/careerArcs.js';
	import { scrub } from '$lib/utils/scrub.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	/**
	 * Careers by age: past seasons, the rating now, then the forecast. Everything after "now" fades
	 * with the chance he's still playing, so a season few simulated careers reach is never drawn as
	 * firmly as next year. The strip underneath is that chance.
	 *
	 * `arcs` holds one career per player ({ key, name, color, points, paths }), the page's player
	 * first. `view` is 'range' (the likely range) or 'careers' (his simulated careers, one line
	 * each, with `focus` naming the one being played out). `levels` are ratings to measure him
	 * against: { rank, rating }, the league's Nth-best player today.
	 */
	let { arcs = [], view = 'range', selectedAge = null, focus = null, bestAge = null, levels = [], onselect = () => {}, onfollow = () => {} } = $props();

	const uid = $props.id();
	const M = { top: 26, right: 14, left: 42 };
	const STRIP_LABEL = 22;
	const STRIP = 34;

	let width = $state(0);
	// Read with the width, not live: a phone's address bar hiding mid-scroll shouldn't resize the chart.
	let screenHeight = $state(800);
	$effect(() => {
		if (width) screenHeight = window.innerHeight;
	});

	const main = $derived(arcs[0]);
	const single = $derived(arcs.length === 1);
	const narrow = $derived(width < 520);
	// Tall enough to read, short enough that a small or folded screen shows all of it.
	const plotHeight = $derived(Math.round(Math.max(180, Math.min(width * (narrow ? 0.7 : 0.46), screenHeight * 0.5, 380))));
	const plotBottom = $derived(M.top + plotHeight);
	// One career reads by season, with his age underneath; several line up by age alone.
	const axis = $derived(single ? 40 : 24);
	const stripTop = $derived(plotBottom + axis + STRIP_LABEL);
	const height = $derived(stripTop + STRIP + 4);

	// A new player's future unrolls from "now".
	const reveal = Tween.of(() => 1, { duration: 900, easing: cubicOut });
	let shownKey = null;
	$effect.pre(() => {
		const key = `${main?.key}|${view}`;
		if (key === shownKey) return;
		const first = shownKey === null;
		shownKey = key;
		if (first || prefersReducedMotion.current) return;
		reveal.set(0, { duration: 0 });
		reveal.set(1);
	});

	const chart = $derived.by(() => {
		if (!(width > 0) || !main?.points.length) return null;
		const ages = arcs.flatMap((arc) => arc.points.filter((point) => point.kind !== 'future').map((point) => point.age));
		const starts = arcs.map((arc) => arc.points.find((point) => point.kind === 'future')?.age ?? 0);
		// The axis runs until about one simulated career in a hundred is left; the marks have faded by then.
		const reached = arcs.flatMap((arc) => arc.points.filter((point) => point.play >= 0.01).map((point) => point.age));
		// One of the sampled careers can outlast the 1% cutoff used for the forecast band.
		if (single && view === 'careers') {
			for (const path of main.paths) if (path.length) reached.push(path.at(-1).age);
		}
		const x = d3.scaleLinear()
			.domain([Math.min(...ages, ...starts) - 0.5, Math.max(...reached, Math.max(...starts) + 4) + 0.4])
			.range([M.left, width - M.right]);

		const values = [0];
		for (const arc of arcs) {
			// The scale covers the bands until they've nearly faded out.
			const chance = arc.points.find((point) => point.kind === 'future')?.play ?? 1;
			for (const point of arc.points) {
				values.push(point.value);
				if (point.kind === 'future' && point.play >= 0.2 * chance) values.push(point.low, point.high);
			}
			if (single && view === 'careers') values.push(...d3.extent(arc.paths.flat().map((point) => point.value).filter((value) => value !== null)));
		}
		// A little room at each end keeps the marks and the "Avg" label off the frame.
		const [low, high] = d3.extent(values.filter(Number.isFinite));
		const room = Math.max(high - low, 4) * 0.06;
		const y = d3.scaleLinear().domain([low - room, high + room]).range([plotBottom, M.top]);
		const strip = d3.scaleLinear().domain([0, 1]).range([stripTop + STRIP, stripTop]);

		const step = [1, 2, 3, 4, 5, 10].find((size) => (x(size) - x(0)) >= (single ? 64 : 34)) ?? 10;
		// One player's labels sit under his own seasons, counted out from next season. Several players'
		// birthdays differ, so theirs sit mid-year: a season just left of "33" is one he plays at 32.
		const next = main.points.find((point) => point.kind === 'future') ?? main.points.at(-1);
		const ticks = single
			? d3.range(-60, 60)
				.map((count) => ({ season: next.season + count * step, at: x(next.age + count * step) }))
				.map(({ season, at }) => ({ season: seasonLabelFromEndYear(season), label: Math.floor(next.age + season - next.season), at }))
			: d3.range(Math.ceil(x.domain()[0] / step) * step, x.domain()[1], step).map((age) => ({ label: age, at: x(age + 0.5) }));

		const line = d3.line().x((point) => x(point.age)).curve(d3.curveMonotoneX);
		const area = d3.area().x((point) => x(point.age)).curve(d3.curveMonotoneX);
		const drawn = arcs.map((arc, index) => {
			const past = arc.points.filter((point) => point.kind !== 'future');
			const now = past.at(-1)?.kind === 'now' ? past.at(-1) : null;
			const future = arc.points.filter((point) => point.kind === 'future' && point.age <= x.domain()[1]);
			const ahead = now ? [now, ...future] : future;
			// A season he missed breaks the line.
			const runs = [];
			for (const point of past) {
				const run = runs.at(-1);
				if (run && point.season - run.at(-1).season === 1) run.push(point);
				else runs.push([point]);
			}
			const band = (low, high) => area.y0((point) => y(point[low] ?? point.value)).y1((point) => y(point[high] ?? point.value))(ahead);
			const [from, to] = [ahead[0], ahead.at(-1)].map((point) => x(point.age));
			return {
				...arc,
				index,
				now,
				past: past.filter((point) => point.kind === 'past'),
				pastPath: runs.filter((run) => run.length > 1).map((run) => line.y((point) => y(point.value))(run)).join(''),
				futurePath: line.y((point) => y(point.value))(ahead),
				wide: band('low', 'high'),
				mid: band('midLow', 'midHigh'),
				playArea: area.y0(strip(0)).y1((point) => strip(point.play))(ahead),
				playPath: line.y((point) => strip(point.play))(ahead),
				from,
				to: Math.max(to, from + 1),
				// Eased so an even chance still reads clearly and a 1% one is a trace.
				fade: ahead.map((point) => ({ offset: to > from ? (x(point.age) - from) / (to - from) : 0, opacity: point.play ** 0.7 }))
			};
		});

		const paths = single && view === 'careers'
			? main.paths.map((path, index) => {
				// A season he misses is bridged, so one career stays one line.
				const played = path.filter((point) => point.value !== null);
				const end = played.at(-1);
				if (!end) return null;
				const lead = drawn[0].now ? [drawn[0].now] : [];
				return {
					index,
					line: [...lead, ...played],
					d: d3.line().x((point) => x(point.age)).y((point) => y(point.value))([...lead, ...played]),
					end: { x: x(end.age), y: y(end.value) }
				};
			}).filter(Boolean)
			: [];

		return { x, y, strip, ticks: ticks.filter((tick) => tick.at >= M.left + (single ? 18 : 0) && tick.at <= width - M.right - (single ? 14 : 0)), yTicks: y.ticks(5).filter(Number.isInteger), drawn, paths };
	});

	// What the numbers mean: how good the league's Nth-best player is today.
	const shownLevels = $derived.by(() => {
		if (!chart) return [];
		const shown = [];
		for (const level of levels) {
			const at = chart.y(level.rating);
			if (at < M.top + 8 || at > plotBottom - 4 || shown.some((other) => Math.abs(chart.y(other.rating) - at) < 26)) continue;
			shown.push(level);
		}
		return shown;
	});

	const evenOdds = $derived(single && main?.points.find((point) => point.kind === 'future')?.play >= 0.5 ? evenOddsPoint(main.points) : null);
	const selected = $derived(selectedAge === null ? [] : arcs.map((arc) => nearest(arc.points, selectedAge)));
	const cursorAge = $derived(single ? selected[0]?.age ?? null : selectedAge);
	const peak = $derived(single && bestAge !== null ? nearest(main.points.filter((point) => point.kind === 'future'), bestAge) : null);
	const focused = $derived(chart?.paths.find((path) => path.index === focus) ?? null);

	// The best season behind him, named when it's far enough from "Now" to read apart.
	const bestPast = $derived.by(() => {
		if (!single || !chart) return null;
		const { past, now } = chart.drawn[0];
		const best = past.reduce((top, point) => (point.value > (top?.value ?? -Infinity) ? point : top), null);
		if (!best || (now && (best.value <= now.value || chart.x(now.age) - chart.x(best.age) < 96))) return null;
		return best;
	});

	// How many seasons of the chosen career have been played out.
	const played = new Tween(0, { easing: linear });
	const playedOut = $derived(focused ? focused.line.length - 1 : 0);
	const playedBy = $derived(`${main?.key}|${focus}`);
	$effect(() => {
		playedBy;
		const seasons = playedOut;
		untrack(() => {
			void played.set(0, { duration: 0 });
			void played.set(seasons, { duration: prefersReducedMotion.current ? 0 : Math.min(3600, 420 + seasons * 210) });
		});
	});
	const playhead = $derived.by(() => {
		if (!focused || !focused.line.length) return null;
		const { line } = focused;
		const at = Math.min(played.current, line.length - 1);
		const from = Math.floor(at);
		const mix = at - from;
		const [a, b] = [line[from], line[Math.min(from + 1, line.length - 1)]];
		const tip = { age: a.age + (b.age - a.age) * mix, value: a.value + (b.value - a.value) * mix };
		const seen = line.slice(1, from + 1);
		const best = seen.reduce((top, point) => (point.value > (top?.value ?? -Infinity) ? point : top), null);
		const place = (point) => ({ ...point, x: chart.x(point.age), y: chart.y(point.value) });
		return {
			d: d3.line().x((point) => chart.x(point.age)).y((point) => chart.y(point.value))([...line.slice(0, from + 1), tip]),
			tip: place(tip),
			season: line[Math.round(at)],
			best: best && place(best),
			started: at >= 0.5,
			done: at >= line.length - 1
		};
	});

	function nearest(points, age) {
		let best = null;
		for (const point of points) {
			const gap = Math.abs(point.age - age);
			if (gap < 0.75 && (!best || gap < Math.abs(best.age - age))) best = point;
		}
		return best;
	}

	function pick(event) {
		if (!chart) return;
		const age = chart.x.invert(event.clientX - event.currentTarget.getBoundingClientRect().left);
		const points = arcs.flatMap((arc) => arc.points).filter((point) => point.age <= chart.x.domain()[1]);
		const point = points.reduce((best, item) => (Math.abs(item.age - age) < Math.abs(best.age - age) ? item : best));
		if (point.age !== selectedAge) onselect(point.age);
	}

	const reading = scrub(pick);

	// In the careers view, the line under the pointer.
	let hovered = $state(null);

	function pathAt(event) {
		if (view !== 'careers' || !chart) return null;
		const box = event.currentTarget.getBoundingClientRect();
		const age = chart.x.invert(event.clientX - box.left);
		const at = event.clientY - box.top;
		let best = null;
		let gap = 18;
		for (const path of chart.paths) {
			const next = path.line.findIndex((point) => point.age >= age);
			if (next < 1) continue;
			const [a, b] = [path.line[next - 1], path.line[next]];
			const value = a.value + ((b.value - a.value) * (age - a.age)) / (b.age - a.age);
			const distance = Math.abs(chart.y(value) - at);
			if (distance < gap) [best, gap] = [path.index, distance];
		}
		return best;
	}

	function follow(event) {
		const index = pathAt(event);
		if (index !== null) onfollow(index);
	}

	function onkeydown(event) {
		const move = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
		if (!move) return;
		event.preventDefault();
		const ages = [...new Set(arcs.flatMap((arc) => arc.points.map((point) => point.age)))]
			.filter((age) => age <= chart.x.domain()[1]).sort((a, b) => a - b);
		const index = d3.bisectCenter(ages, selectedAge ?? ages[0]);
		onselect(ages[Math.max(0, Math.min(ages.length - 1, index + move))]);
	}

	const spoken = $derived.by(() => {
		if (!single) return selected.flatMap((point, i) => point ? [`${arcs[i].name} ${formatArcSigned(point.value)}`] : []).join(', ');
		const point = selected[0];
		if (!point) return '';
		const chance = point.kind === 'future' ? `, ${Math.round(point.play * 100)}% chance he plays` : '';
		return `${point.seasonLabel}, age ${Math.floor(point.age)}: ${formatArcSigned(point.value)}${chance}`;
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="arc-chart"
	bind:clientWidth={width}
	style:min-height={width ? `${height}px` : undefined}
	role="slider"
	tabindex="0"
	aria-label={single ? 'Season' : 'Age'}
	aria-valuemin={Math.floor(d3.min(arcs, (arc) => arc.points[0]?.age) ?? 0)}
	aria-valuemax={Math.floor(chart?.x.domain()[1] ?? 0)}
	aria-valuenow={Math.floor(cursorAge ?? 0)}
	aria-valuetext={spoken}
	{onkeydown}
	onpointerdown={reading.onpointerdown}
	onpointermove={(event) => {
		reading.onpointermove(event);
		hovered = event.pointerType === 'mouse' ? pathAt(event) : null;
	}}
	onpointerleave={() => (hovered = null)}
	onclick={(event) => {
		reading.onclick(event);
		follow(event);
	}}
>
	{#if chart}
		<svg {width} {height} viewBox="0 0 {width} {height}" aria-hidden="true">
			<defs>
				<clipPath id="{uid}-plot">
					<rect x={M.left} y={M.top - 8} width={Math.max(0, width - M.left)} height={plotHeight + 8} />
				</clipPath>
				{#each chart.drawn as arc (arc.key)}
					<clipPath id="{uid}-reveal-{arc.index}">
						<rect x={arc.from - 4} y="0" width={(width - arc.from + 4) * reveal.current} {height} />
					</clipPath>
					<linearGradient id="{uid}-fade-{arc.index}" gradientUnits="userSpaceOnUse" x1={arc.from} x2={arc.to} y1="0" y2="0">
						{#each arc.fade as stop}
							<stop offset={stop.offset} style:stop-color={arc.color} stop-opacity={stop.opacity} />
						{/each}
					</linearGradient>
				{/each}
			</defs>

			{#each chart.yTicks as tick (tick)}
				<line class="grid" class:zero={tick === 0} x1={M.left} x2={width - M.right} y1={chart.y(tick)} y2={chart.y(tick)} />
				<text class="tick" x={M.left - 8} y={chart.y(tick) + 4} text-anchor="end">{tick === 0 ? 'Avg' : formatArcSigned(tick, 0)}</text>
			{/each}
			{#each shownLevels as level (level.rank)}
				<line class="level" x1={M.left} x2={width - M.right} y1={chart.y(level.rating)} y2={chart.y(level.rating)} />
				<text class="tick level-label" x={width - M.right} y={chart.y(level.rating) - 5} text-anchor="end">{narrow ? `No. ${level.rank}` : `Today’s No. ${level.rank}`}</text>
			{/each}
			<text class="tick" x={M.left - 8} y={plotBottom + axis - 7} text-anchor="end">Age</text>
			{#each chart.ticks as tick (tick.label)}
				{#if tick.season}<text class="tick season" x={tick.at} y={plotBottom + 17} text-anchor="middle">{tick.season}</text>{/if}
				<text class="tick" x={tick.at} y={plotBottom + axis - 7} text-anchor="middle">{tick.label}</text>
			{/each}

			{#if cursorAge !== null}
				<line class="cursor" x1={chart.x(cursorAge)} x2={chart.x(cursorAge)} y1={M.top - 6} y2={plotBottom} />
				<line class="cursor" x1={chart.x(cursorAge)} x2={chart.x(cursorAge)} y1={stripTop} y2={stripTop + STRIP} />
			{/if}

			<g clip-path="url(#{uid}-plot)">
				{#each chart.drawn as arc (arc.key)}
					<g clip-path="url(#{uid}-reveal-{arc.index})">
						{#if view === 'careers' && single}
							{#each chart.paths as path (path.index)}
								<path class="career" class:quiet={focused} class:hovered={path.index === hovered && path.index !== focus} d={path.d} style:stroke={arc.color} />
								<circle class="career-end" class:quiet={focused} cx={path.end.x} cy={path.end.y} r="2.5" style:fill={arc.color} />
							{/each}
						{:else}
							{#if single}<path d={arc.wide} fill="url(#{uid}-fade-{arc.index})" opacity="0.16" />{/if}
							<path d={arc.mid} fill="url(#{uid}-fade-{arc.index})" opacity={single ? 0.26 : 0.16} />
							<path class="line" d={arc.futurePath} stroke="url(#{uid}-fade-{arc.index})" />
						{/if}
					</g>
					<path class="line past" d={arc.pastPath} style:stroke={single ? 'var(--text)' : arc.color} />
					{#each arc.past as point (point.season)}
						<circle class="past-dot" cx={chart.x(point.age)} cy={chart.y(point.value)} r={narrow ? 2 : 2.75} style:fill={single ? 'var(--text)' : arc.color} />
					{/each}
				{/each}
				{#if playhead}<path class="focus" d={playhead.d} style:stroke={main.color} />{/if}
			</g>

			{#each chart.drawn as arc (arc.key)}
				{#if arc.now}
					<circle class="mark" cx={chart.x(arc.now.age)} cy={chart.y(arc.now.value)} r="5" style:fill={single ? 'var(--text)' : arc.color} />
					{#if single}
						{@const left = chart.x(arc.now.age) > M.left + 78}
						<!-- Clear of the line it sits beside: the seasons behind him, or on a tight chart the ones ahead. -->
						{@const beside = left ? arc.past.at(-1)?.value : arc.points.find((point) => point.h === 3)?.value}
						<text class="note strong" x={chart.x(arc.now.age) + (left ? -9 : 7)} y={chart.y(arc.now.value) + (beside > arc.now.value ? 20 : -9)} text-anchor={left ? 'end' : 'start'}>Now {formatArcSigned(arc.now.value)}</text>
					{/if}
				{/if}
			{/each}

			{#if bestPast}
				<text class="note" x={Math.max(M.left + 44, chart.x(bestPast.age))} y={Math.max(M.top + 2, chart.y(bestPast.value) - 11)} text-anchor="middle">Best yet {formatArcSigned(bestPast.value)}</text>
			{/if}

			{#if playhead}
				{#if playhead.best && playhead.done}
					<circle class="peak" cx={playhead.best.x} cy={playhead.best.y} r="5" style:stroke={main.color} />
					<text class="note strong" x={playhead.best.x} y={playhead.best.y - 12} text-anchor="middle">Peak {formatArcSigned(playhead.best.value)}</text>
				{/if}
				<circle class="mark" cx={playhead.tip.x} cy={playhead.tip.y} r="6.5" style:fill={main.color} />
				{#if playhead.started}
					{@const flip = playhead.tip.x > width - 140}
					{@const crowded = playhead.done && playhead.best && Math.abs(playhead.best.x - playhead.tip.x) < 84 && Math.abs(playhead.best.y - playhead.tip.y) < 28}
					<text class="note strong" x={playhead.tip.x + (flip ? -11 : 11)} y={playhead.tip.y + (crowded ? 22 : 5)} text-anchor={flip ? 'end' : 'start'}>
						{playhead.done ? `Done after ${playhead.season.seasonLabel}` : `${playhead.season.seasonLabel}: ${formatArcSigned(playhead.season.value)}`}
					</text>
				{/if}
			{/if}

			{#if peak && view === 'range' && reveal.current > 0.9}
				<circle class="peak" cx={chart.x(peak.age)} cy={chart.y(peak.value)} r="5" style:stroke={main.color} />
				<text class="note" x={chart.x(peak.age)} y={Math.max(M.top + 4, chart.y(peak.high) - 9)} text-anchor="middle">Best season ahead, {peak.seasonLabel}</text>
			{/if}

			{#each selected as point, index (index)}
				{#if point?.kind === 'future' && view === 'range'}
					<circle class="mark" cx={chart.x(point.age)} cy={chart.y(point.value)} r="5.5" style:fill={arcs[index]?.color} />
				{/if}
			{/each}

			<text class="tick" x={M.left} y={stripTop - 8}>Chance he’s still playing</text>
			<line class="grid" x1={M.left} x2={width - M.right} y1={stripTop + STRIP} y2={stripTop + STRIP} />
			{#each chart.drawn as arc (arc.key)}
				<g clip-path="url(#{uid}-reveal-{arc.index})">
					{#if single}<path d={arc.playArea} style:fill={arc.color} opacity="0.2" />{/if}
					<path class="line thin" d={arc.playPath} style:stroke={arc.color} />
				</g>
			{/each}
			{#if evenOdds && evenOdds.age <= chart.x.domain()[1]}
				{@const at = chart.x(evenOdds.age)}
				{@const flip = at > width - 150}
				<circle class="mark" cx={at} cy={chart.strip(evenOdds.play)} r="4" style:fill={main.color} />
				<text class="note" x={at + (flip ? -10 : 9)} y={chart.strip(evenOdds.play) + (flip ? 14 : -4)} text-anchor={flip ? 'end' : 'start'}>Even odds by {evenOdds.seasonLabel}</text>
			{/if}
		</svg>
	{/if}
</div>

<style>
	.arc-chart {
		position: relative;
		width: 100%;
		min-width: 0;
		/* About its drawn height, so the page doesn't jump when the chart measures itself. */
		min-height: calc(126px + clamp(180px, min(35vw, 50vh), 380px));
		cursor: crosshair;
		touch-action: pan-y;
		-webkit-user-select: none;
		user-select: none;
	}

	@media (max-width: 600px) {
		.arc-chart {
			min-height: calc(126px + clamp(180px, 70vw - 38px, 380px));
		}
	}

	.arc-chart:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 4px;
		border-radius: var(--radius-sm);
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
	.note {
		fill: var(--text-muted);
		font-family: var(--font-sans);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	/* Labels sit over the bands, so they carry a halo of the surface. */
	.note {
		fill: var(--text-secondary);
		font-weight: 600;
		stroke: var(--bg-surface);
		stroke-width: 4;
		stroke-linejoin: round;
		paint-order: stroke;
	}

	.note.strong {
		fill: var(--text);
		font-weight: 700;
	}

	.tick.season {
		fill: var(--text-secondary);
	}

	.level {
		stroke: var(--graphic-muted);
		stroke-dasharray: 2 4;
		stroke-opacity: 0.75;
	}

	.level-label {
		stroke: var(--bg-surface);
		stroke-width: 3;
		stroke-linejoin: round;
		paint-order: stroke;
	}

	.cursor {
		stroke: var(--graphic-muted);
		stroke-opacity: 0.6;
	}

	.line {
		fill: none;
		stroke-width: 2.75;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.line.past {
		stroke-width: 2;
	}

	.line.thin {
		stroke-width: 1.75;
	}

	.mark {
		stroke: var(--bg-surface);
		stroke-width: 2;
	}

	.peak {
		fill: var(--bg-surface);
		stroke-width: 2.5;
	}

	.career {
		fill: none;
		stroke-width: 1.4;
		stroke-opacity: 0.38;
		stroke-linejoin: round;
	}

	.career-end {
		fill-opacity: 0.75;
	}

	.career.quiet {
		stroke-opacity: 0.18;
	}

	.career-end.quiet {
		fill-opacity: 0.3;
	}

	.career.hovered {
		stroke-opacity: 1;
		stroke-width: 2.25;
	}

	.focus {
		fill: none;
		stroke-width: 3.25;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
