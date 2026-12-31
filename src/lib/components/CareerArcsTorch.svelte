<script>
	import * as d3 from 'd3';
	import { cubicInOut } from 'svelte/easing';
	import { prefersReducedMotion, Tween } from 'svelte/motion';
	import { biggestCareers, formatArcSigned } from '$lib/utils/careerArcs.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	/** One ridge per career, oldest at the top: how far above average each season was, or could be. */
	let { league, rows, selectedKey = null, onSelect = () => {} } = $props();

	const PLAYERS = 26;
	const ROW = 28;
	const TALLEST = 112;
	const M = { top: 118, right: 10, bottom: 26, left: 10 };
	const uid = $props.id();

	let width = $state(0);
	let hovered = $state(null);
	const reveal = new Tween(0, { duration: 1800, easing: cubicInOut });

	const now = $derived(league.firstSeason - 1);
	const careers = $derived(biggestCareers(league, rows, PLAYERS, selectedKey));
	const height = $derived(M.top + careers.length * ROW + M.bottom);
	const narrow = $derived(width < 620);

	const x = $derived.by(() => {
		const points = careers.flatMap((career) => career.points.filter((point) => point.play >= 0.05));
		return d3.scaleLinear().domain(d3.extent(points, (point) => point.season)).range([M.left, width - M.right]);
	});
	const lift = $derived(d3.scaleLinear().domain([0, d3.max(careers, (career) => d3.max(career.points, (point) => point.rating))]).range([0, TALLEST]));
	const ticks = $derived(x.ticks(narrow ? 4 : 8).filter((season) => Number.isInteger(season) && Math.abs(x(season) - x(now)) > 34));

	const ridges = $derived.by(() => {
		if (!width) return [];
		return careers.map((career, index) => {
			const base = M.top + (index + 1) * ROW;
			const points = career.points.filter((point) => point.play >= 0.04 && point.season <= x.domain()[1]);
			const y = (point) => base - lift(Math.max(0, point.rating));
			const area = d3.area().x((point) => x(point.season)).y0(base).y1(y).curve(d3.curveMonotoneX);
			const line = d3.line().x((point) => x(point.season)).y(y).curve(d3.curveMonotoneX);
			const past = points.filter((point) => point.season <= now);
			const future = points.filter((point) => point.season >= now);
			const best = points.reduce((top, point) => (point.play >= 0.5 && point.rating > (top?.rating ?? -Infinity) ? point : top), null);
			const from = x(points[0].season);
			const to = x(points.at(-1).season);
			// His name goes where his career isn't: before it starts, or after it ends.
			const name = narrow ? career.name.split(' ').slice(1).join(' ') || career.name : career.name;
			const room = name.length * 6.8 + 10;
			const before = from > room;
			return {
				...career,
				name,
				base,
				best: best && { ...best, x: x(best.season), y: y(best) },
				all: area(points),
				past: { area: area(past), line: line(past) },
				future: {
					area: area(future),
					line: line(future),
					from: x(future[0]?.season ?? now),
					to: x(future.at(-1)?.season ?? now) + 0.01,
					fade: future.map((point) => ({ at: future.length > 1 ? (point.season - future[0].season) / (future.at(-1).season - future[0].season) : 0, play: point.play }))
				},
				label: before ? { x: from - 8, anchor: 'end' } : { x: Math.min(to + 6, width - room), anchor: 'start' }
			};
		});
	});
	const active = $derived(hovered ?? selectedKey);

	// The careers unroll the first time they're on screen.
	function unroll(node) {
		if (prefersReducedMotion.current) {
			reveal.set(1, { duration: 0 });
			return;
		}
		const seen = new IntersectionObserver((entries) => {
			if (!entries.some((entry) => entry.isIntersecting)) return;
			seen.disconnect();
			reveal.set(1);
		}, { threshold: 0.15 });
		seen.observe(node);
		return { destroy: () => seen.disconnect() };
	}

	function onkeydown(event, key) {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		onSelect(key);
	}
</script>

<div class="torch" bind:clientWidth={width} style:height="{height}px" use:unroll>
	{#if width > 0}
		<svg {width} {height} role="group" aria-label="The biggest careers in the league, past and projected">
			<defs>
				<clipPath id="{uid}-reveal"><rect x="0" y="0" width={width * reveal.current} {height} /></clipPath>
				{#each ridges as ridge, index (ridge.key)}
					<linearGradient id="{uid}-{index}" gradientUnits="userSpaceOnUse" x1={ridge.future.from} x2={ridge.future.to} y1="0" y2="0">
						{#each ridge.future.fade as stop}<stop offset={stop.at} stop-color="var(--accent)" stop-opacity={stop.play} />{/each}
					</linearGradient>
				{/each}
			</defs>

			{#each ticks as season (season)}
				<line class="grid" x1={x(season)} x2={x(season)} y1={48} y2={height - M.bottom + 4} />
				<text class="tick" x={x(season)} y={height - 6} text-anchor="middle">{narrow ? season : seasonLabelFromEndYear(season)}</text>
			{/each}

			<g clip-path="url(#{uid}-reveal)">
				{#each ridges as ridge, index (ridge.key)}
					<g
						class="ridge"
						class:active={ridge.key === active}
						class:quiet={hovered && ridge.key !== hovered}
						role="button"
						tabindex="0"
						aria-label="{ridge.name}{ridge.best ? `, best season ${seasonLabelFromEndYear(ridge.best.season)} at ${formatArcSigned(ridge.best.rating)}` : ''}"
						onclick={() => onSelect(ridge.key)}
						onkeydown={(event) => onkeydown(event, ridge.key)}
						onpointerenter={(event) => event.pointerType !== 'touch' && (hovered = ridge.key)}
						onpointerleave={() => (hovered = null)}
						onfocus={() => (hovered = ridge.key)}
						onblur={() => (hovered = null)}
					>
						<rect class="hit" x="0" y={ridge.base - ROW + 3} {width} height={ROW} />
						<path class="cover" d={ridge.all} />
						<path class="past" d={ridge.past.area} />
						<path d={ridge.future.area} fill="url(#{uid}-{index})" fill-opacity="0.3" />
						<path class="line past-line" d={ridge.past.line} />
						<path class="line" d={ridge.future.line} stroke="url(#{uid}-{index})" />
					</g>
				{/each}
				<!-- Over every ridge, so a tall career never covers the name above it. -->
				{#each ridges as ridge (ridge.key)}
					<text class="name" class:active={ridge.key === active} x={ridge.label.x} y={ridge.base - 5} text-anchor={ridge.label.anchor}>{ridge.name}</text>
				{/each}
			</g>

			<line class="now" x1={x(now)} x2={x(now)} y1="22" y2={height - M.bottom + 4} />
			<text class="now-label" x={x(now)} y="14" text-anchor="middle">Now</text>
			<text class="tick" x={x(now) - 12} y="36" text-anchor="end">Already happened</text>
			<text class="tick" x={x(now) + 12} y="36">Still to come</text>

			{#each ridges as ridge (ridge.key)}
				{#if ridge.key === active && ridge.best && reveal.current === 1}
					<g class="best">
						<circle cx={ridge.best.x} cy={ridge.best.y} r="4.5" />
						<text x={Math.max(70, Math.min(width - 70, ridge.best.x))} y={ridge.best.y - 10} text-anchor="middle">{formatArcSigned(ridge.best.rating)} in {seasonLabelFromEndYear(ridge.best.season)}</text>
					</g>
				{/if}
			{/each}
		</svg>
	{/if}
</div>

<style>
	svg {
		display: block;
	}

	.grid {
		stroke: var(--border-subtle);
	}

	.tick,
	.name,
	.now-label,
	.best text {
		fill: var(--text-muted);
		font-family: var(--font-sans);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	.ridge {
		cursor: pointer;
		outline: none;
		transition: opacity 0.15s;
	}

	.ridge.quiet {
		opacity: 0.45;
	}

	.hit {
		fill: transparent;
	}

	/* Each career hides the ones behind it, so the ridges read as a range and not a tangle. */
	.cover {
		fill: var(--bg-surface);
	}

	.past {
		fill: var(--text);
		fill-opacity: 0.13;
	}

	.line {
		fill: none;
		stroke-width: 1.75;
		stroke-linejoin: round;
	}

	.past-line {
		stroke: var(--text);
	}

	.name {
		fill: var(--text-secondary);
		font-weight: 600;
		stroke: var(--bg-surface);
		stroke-width: 3;
		stroke-linejoin: round;
		paint-order: stroke;
		pointer-events: none;
	}

	.name.active {
		fill: var(--text);
		font-weight: 800;
	}

	.active .line {
		stroke-width: 3;
	}

	.active .past {
		fill-opacity: 0.24;
	}

	.now {
		stroke: var(--text);
		stroke-dasharray: 2 4;
		pointer-events: none;
	}

	.now-label {
		fill: var(--text);
		font-size: 13px;
		font-weight: 700;
	}

	.best {
		pointer-events: none;
	}

	.best circle {
		fill: var(--text);
		stroke: var(--bg-surface);
		stroke-width: 2;
	}

	.best text {
		fill: var(--text);
		font-weight: 700;
		stroke: var(--bg-surface);
		stroke-width: 4;
		stroke-linejoin: round;
		paint-order: stroke;
	}
</style>
