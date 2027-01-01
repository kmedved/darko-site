<script>
	import { formatMillions } from '$lib/utils/csvPresets.js';
	import { untrack } from 'svelte';
	import { cubicOut } from 'svelte/easing';
	import { prefersReducedMotion } from 'svelte/motion';
	import { CAREER_TIERS, OUT_TIER, careerFlow, flowStops, formatArcOdds, likelyTier, outcomeValue, tierAt, tierOdds, unbroken } from '$lib/utils/careerArcs.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	/**
	 * Every simulated career at once, season by season: a lane for each level of play, bands as wide as
	 * the share of careers making each move. Picking a level in a season keeps only the careers that
	 * pass through it. `ranks` says where each level sits in today's league (top 5, top 15…).
	 */
	let { player, ranks = [], onReplay = null } = $props();

	const uid = $props.id();
	const TOP = 44;
	const GAP = 7;
	const NODE = 9;
	const DOTS = 260;
	// How long a dot takes from one season drawn to the next, and how far apart the dots set off.
	const STEP_MS = 620;
	const SPREAD_MS = 900;

	let width = $state(0);
	let screenHeight = $state(800);
	$effect(() => {
		if (width) screenHeight = window.innerHeight;
	});
	let picked = $state(null);
	let hovered = $state(null);
	let canvas = $state(null);
	// How far across the bands have been drawn, 0 to 1.
	let drawn = $state(1);

	const meta = $derived(player.meta);
	const careers = $derived(player.careerTiers);
	const narrow = $derived(width < 560);
	const left = $derived(narrow ? 64 : 124);
	const right = $derived(narrow ? 44 : 48);
	// All of it, under its heading, on whatever screen there is.
	const height = $derived(TOP + Math.max(270, Math.min(440, screenHeight - 250)));

	// Overview uses the original career-spanning stops. Annual windows show each intervening season.
	let annual = $state(false);
	let start = $state(0);
	const capacity = $derived(narrow ? (width < 365 ? 4 : 5) : width < 820 ? 7 : 9);
	const first = $derived(meta.tier_now == null ? 1 : 0);
	const final = $derived(Math.max(1, ...careers.map((career) => career.length)));
	const lastStart = $derived(Math.max(first, final - capacity + 1));
	const from = $derived.by(() => {
		// Keep a pinned season on screen when a phone folds into a shorter window.
		const firstVisible = picked ? Math.min(picked.h, Math.max(start, picked.h - capacity + 1)) : start;
		return Math.max(first, Math.min(firstVisible, lastStart));
	});
	const stops = $derived.by(() => {
		if (annual) return Array.from({ length: Math.min(capacity, final - from + 1) }, (_, i) => from + i);
		const overview = flowStops(careers, meta.tier_now, capacity, narrow ? 0.8 : 0.9);
		if (picked && !overview.includes(picked.h)) {
			// Preserve the exact calendar year when moving from annual detail to the overview.
			const nearest = overview.reduce((best, h, i) => i && Math.abs(h - picked.h) < Math.abs(overview[best] - picked.h) ? i : best, 1);
			overview[nearest] = picked.h;
		}
		return overview;
	});

	function changeWindow(next, offset = 0) {
		start = next && picked && !annual ? picked.h - Math.floor(capacity / 2) : from + offset;
		annual = next;
		if (offset) picked = null;
		hovered = null;
		stop();
	}

	function replayOne() {
		const { h, tier } = picked;
		const matching = careers.flatMap((career, index) => tierAt(career, h) === tier ? [index + 1] : []);
		stop();
		onReplay(meta.player_key, matching[Math.floor(Math.random() * matching.length)], h);
	}

	const firstSeason = $derived(player.years[0].target_season);
	const seasonAt = (stop) => seasonLabelFromEndYear(firstSeason - 1 + stops[stop]);
	const ageAt = (stop) => Math.floor(meta.age_at_first_season - 1 + stops[stop]);

	const all = $derived(careerFlow(careers, stops, meta.tier_now));
	// Never substitute another year for the season the reader picked.
	const through = $derived.by(() => {
		const choice = picked ?? hovered;
		if (!choice) return null;
		const nearest = stops.indexOf(choice.h);
		return all.nodes[nearest]?.[choice.tier] ? { stop: nearest, tier: choice.tier } : null;
	});
	const traced = $derived(through ? careerFlow(careers, stops, meta.tier_now, through) : null);
	const flow = $derived(traced ?? all);
	const salary = $derived(through && stops[through.stop] > 0
		? outcomeValue(player, (career) => tierAt(career, stops[through.stop]) === through.tier)
		: meta.future_fair_salary);

	$effect.pre(() => {
		meta.player_key;
		picked = null;
		hovered = null;
		start = 0;
	});

	const layout = $derived.by(() => {
		if (!(width > 0)) return null;
		const x = (stop) => left + ((width - right - left - NODE) * stop) / Math.max(1, stops.length - 1);
		// Each lane is as tall as its busiest season needs, and never too thin for its name.
		const least = narrow || height < 390 ? 24 : 30;
		const busiest = CAREER_TIERS.map((_, tier) => Math.max(...all.nodes.map((node) => node[tier])) / all.total);
		const room = height - TOP - GAP * (CAREER_TIERS.length - 1);
		let scale = room;
		for (let pass = 0; pass < CAREER_TIERS.length; pass += 1) {
			const thin = busiest.filter((share) => share * scale < least);
			scale = (room - thin.length * least) / Math.max(0.01, busiest.reduce((sum, share) => sum + (share * scale < least ? 0 : share), 0));
		}
		const unit = scale / all.total;
		let y = TOP;
		const lanes = busiest.map((share, tier) => {
			const size = Math.max(least, share * scale);
			const lane = { tier, y, size, middle: y + size / 2 };
			y += size + GAP;
			return lane;
		});
		const top = (stop, tier) => lanes[tier].middle - (all.nodes[stop][tier] * unit) / 2;
		// Bands leave a level in the order of where they go, and arrive in the order of where they're from.
		const bands = all.links.map((matrix, stop) => {
			const leaving = CAREER_TIERS.map((_, tier) => top(stop, tier));
			const arriving = CAREER_TIERS.map((_, tier) => top(stop + 1, tier));
			return matrix.map((row, from) => row.map((count, to) => {
				const band = { stop, from, to, count, y0: leaving[from], y1: arriving[to] };
				leaving[from] += count * unit;
				arriving[to] += count * unit;
				return band;
			}));
		});
		return { x, unit, lanes, top, bands };
	});

	const ranked = (lane) => !narrow && lane.size >= 30 && ranks[lane.tier];

	function ribbon(band, count) {
		const [x0, x1] = [layout.x(band.stop) + NODE, layout.x(band.stop + 1)];
		const middle = (x0 + x1) / 2;
		const thick = Math.max(count * layout.unit, 0.35);
		return `M${x0},${band.y0}C${middle},${band.y0} ${middle},${band.y1} ${x1},${band.y1}V${band.y1 + thick}C${middle},${band.y1 + thick} ${middle},${band.y0 + thick} ${x0},${band.y0 + thick}Z`;
	}

	const nodes = $derived(layout ? stops.flatMap((_, stop) => CAREER_TIERS.map((__, tier) => ({
		stop,
		tier,
		all: all.nodes[stop][tier],
		count: flow.nodes[stop][tier],
		x: layout.x(stop),
		y: layout.top(stop, tier)
	}))).filter((node) => node.all > 0) : []);

	const percent = (count) => formatArcOdds(count / flow.total);
	// The level picked shows its own chance; every other one, its share of the careers left.
	const label = (node) => (stops[node.stop] === 0 ? 'Now' : isAt(node, through) ? formatArcOdds(node.all / all.total) : percent(node.count));
	const isAt = (node, spot) => spot !== null && node.stop === spot.stop && node.tier === spot.tier;

	// The best level he'll probably hold next season, and the last season he probably still does.
	const summary = $derived.by(() => {
		const tier = likelyTier(tierOdds(careers, 1));
		if (tier === OUT_TIER) return `More likely than not, he isn’t in the league in ${seasonLabelFromEndYear(firstSeason)}.`;
		const holds = (h) => tierOdds(careers, h).slice(0, tier + 1).reduce((sum, share) => sum + share, 0) >= 0.5;
		let h = 1;
		while (holds(h + 1)) h += 1;
		const level = `${tier === OUT_TIER - 1 ? 'in the league' : CAREER_TIERS[tier].is}${tier === 0 || tier === OUT_TIER - 1 ? '' : ' or better'}`;
		return `More likely than not, he’s ${level} ${h === 1 ? 'in' : 'through'} ${seasonLabelFromEndYear(firstSeason + h - 1)}.`;
	});
	const story = $derived.by(() => {
		if (!traced) return null;
		const { stop, tier } = through;
		const chance = formatArcOdds(all.nodes[stop][tier] / all.total);
		const now = stops[stop] === 0;
		const lead = now ? `He’s ${CAREER_TIERS[tier].is} now.` : `${chance} chance he’s ${CAREER_TIERS[tier].is} in ${seasonAt(stop)}.`;
		if (tier === OUT_TIER) {
			const back = careers.filter((career) => tierAt(career, stops[stop]) === OUT_TIER && career.length > stops[stop]).length / traced.total;
			return back >= 0.01 ? `${lead} In ${formatArcOdds(back)} of those careers he’s back later.` : lead;
		}
		if (stop === stops.length - 1) return lead;
		const after = traced.nodes[stop + 1]
			.map((count, to) => ({ to, count }))
			.filter(({ count }) => count / traced.total >= 0.1)
			.sort((a, b) => b.count - a.count)
			.slice(0, 3)
			.map(({ to, count }) => `${formatArcOdds(count / traced.total)} ${CAREER_TIERS[to].name.replace(/^(?!MVP|All-Star)./, (letter) => letter.toLowerCase())}`);
		return `${lead} ${now ? 'By' : 'If so, by'} ${seasonAt(stop + 1)} — ${after.join(', ')}.`;
	});

	// Dots ride the bands, one simulated career each, from the first season drawn to his last.
	let frame = 0;
	let seen = $state(false);

	function stop() {
		cancelAnimationFrame(frame);
		drawn = 1;
		// Also wipes it, so no dots are left where they stopped.
		if (canvas) canvas.width = 0;
	}

	function play({ unroll = false } = {}) {
		stop();
		if (!layout || !canvas || stops.length < 2 || prefersReducedMotion.current) return;
		const { x, unit, bands } = layout;
		const { routes } = flow;
		const every = Math.max(1, Math.floor(routes.length / DOTS));
		const filled = bands.map((matrix) => matrix.map((row) => row.map(() => 0)));
		const dots = [];
		routes.forEach((route, index) => {
			const legs = route.slice(1).map((to, stop) => {
				const from = route[stop];
				const slot = (filled[stop][from][to]++ + 0.5) * unit;
				return { from, to, y0: bands[stop][from][to].y0 + slot, y1: bands[stop][from][to].y1 + slot };
			});
			if (index % every) return;
			const end = legs.findIndex((leg, stop) => leg.from === OUT_TIER && legs.slice(stop).every(({ to }) => to === OUT_TIER));
			dots.push({ legs: end === -1 ? legs : legs.slice(0, end), wait: Math.random() * SPREAD_MS });
		});
		const context = canvas.getContext('2d');
		const ratio = window.devicePixelRatio || 1;
		canvas.width = width * ratio;
		canvas.height = height * ratio;
		context.scale(ratio, ratio);
		const ink = getComputedStyle(canvas).color;
		const length = (stops.length - 1) * STEP_MS + SPREAD_MS;
		const start = performance.now();
		drawn = unroll ? 0 : 1;
		const tick = (now) => {
			const time = now - start;
			if (unroll) drawn = cubicOut(Math.min(1, time / (length - SPREAD_MS)));
			context.clearRect(0, 0, width, height);
			context.fillStyle = ink;
			for (const { legs, wait } of dots) {
				const along = (time - wait) / STEP_MS;
				const leg = legs[Math.floor(along)];
				if (along < 0 || !leg) continue;
				const stop = Math.floor(along);
				const part = along - stop;
				const eased = part * part * (3 - 2 * part);
				context.beginPath();
				context.arc(x(stop) + NODE + (x(stop + 1) - x(stop)) * part, leg.y0 + (leg.y1 - leg.y0) * eased, 1.9, 0, 7);
				context.fill();
			}
			if (time < length) frame = requestAnimationFrame(tick);
			else stop();
		};
		frame = requestAnimationFrame(tick);
	}

	// It plays by itself the first time it scrolls into view, and for each new player after that.
	function whenSeen(node) {
		const watcher = new IntersectionObserver(([entry]) => {
			if (!entry.isIntersecting) return;
			seen = true;
			watcher.disconnect();
		}, { threshold: 0.35 });
		watcher.observe(node);
		return { destroy: () => watcher.disconnect() };
	}

	$effect(() => {
		meta.player_key;
		if (seen && canvas) untrack(() => play({ unroll: true }));
	});
	$effect(() => {
		if (picked) untrack(() => play());
	});
	// A new width moves every band, so dots under way have nothing to ride.
	$effect(() => {
		width;
		return stop;
	});

	function pick(node) {
		stop();
		picked = picked && isAt(node, through) ? null : { h: stops[node.stop], tier: node.tier };
		hovered = null;
	}

	function onkeydown(event, node) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			pick(node);
			return;
		}
		const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
		if (!move) return;
		event.preventDefault();
		const [across, down] = move;
		const next = nodes
			.filter((other) => (across ? (other.stop - node.stop) * across > 0 && Math.abs(other.stop - node.stop) === 1 : other.stop === node.stop && (other.tier - node.tier) * down > 0))
			.sort((a, b) => Math.abs(a.tier - node.tier) - Math.abs(b.tier - node.tier))[0];
		if (next) document.getElementById(`${uid}-at-${next.stop}-${next.tier}`)?.focus();
	}
</script>

<div class="flow">
	<div class="flow-lead">
		<p aria-live="polite">
			{unbroken(story ?? summary)}
			{#if salary != null}
				<span>Average career value <strong>{formatMillions(salary)}</strong>{#if through}{' · '}{formatMillions(meta.future_fair_salary)} overall{/if}</span>
			{/if}
			<span>
				{through ? 'Other percentages are for these careers only.' : 'Pick a level to see how he gets there and what follows.'}
				{#if picked?.h && traced && onReplay}
					<button class="arc-replay-link" type="button" onclick={replayOne}>Replay {traced.total === 1 ? 'this path' : 'one of these ' + traced.total.toLocaleString('en-US')} across the league ↑</button>
				{/if}
			</span>
		</p>
		<div class="flow-tools">
			{#if picked}<button type="button" class="btn btn-sm" aria-label="Show all careers" onclick={() => { stop(); picked = null; }}>Clear</button>{/if}
			{#if annual && lastStart > first}
				<button type="button" class="btn btn-sm" aria-label="Earlier seasons" disabled={from === first} onclick={() => changeWindow(true, 1 - capacity)}>←</button>
				<button type="button" class="btn btn-sm" aria-label="Later seasons" disabled={from === lastStart} onclick={() => changeWindow(true, capacity - 1)}>→</button>
			{/if}
			{#if annual || final - first + 1 > stops.length}
				<button type="button" class="btn btn-sm" onclick={() => changeWindow(!annual)}>{annual ? 'Overview' : 'Every year'}</button>
			{/if}
			{#if !prefersReducedMotion.current && stops.length > 1}
				<button type="button" class="btn btn-sm btn-primary" aria-label="Play career paths" onclick={() => play()}>Play</button>
			{/if}
		</div>
	</div>

	<div class="flow-plot" bind:clientWidth={width} style:height="{height}px" use:whenSeen>
		{#if layout}
			<svg {width} {height} viewBox="0 0 {width} {height}" role="group" aria-label="Level of play by season">
				<defs>
					<clipPath id="{uid}-drawn"><rect x="0" y="0" width={left + NODE + (width - left) * drawn} {height} /></clipPath>
					{#each CAREER_TIERS as _, from}
						{#each CAREER_TIERS as __, to}
							<linearGradient id="{uid}-blend-{from}-{to}">
								<stop offset="0.1" class="tier-{from}" />
								<stop offset="0.9" class="tier-{to}" />
							</linearGradient>
						{/each}
					{/each}
				</defs>

				{#each layout.lanes as lane (lane.tier)}
					<rect class="lane" x={left} y={lane.y} width={width - left} height={lane.size} rx="4" />
					<text class="lane-name" x="0" y={lane.middle + (ranked(lane) ? -2 : 4)}>{narrow ? CAREER_TIERS[lane.tier].short : CAREER_TIERS[lane.tier].name}</text>
					{#if ranked(lane)}<text class="lane-rank" x="0" y={lane.middle + 13}>Top {ranks[lane.tier]}</text>{/if}
				{/each}
				{#each stops as _, stop}
					<text class="season" class:strong={through?.stop === stop} x={layout.x(stop) + NODE / 2} y="14" text-anchor="middle">{seasonAt(stop)}</text>
					<text class="age" x={layout.x(stop) + NODE / 2} y="30" text-anchor="middle">{stop === 0 ? `Age ${ageAt(stop)}` : ageAt(stop)}</text>
				{/each}

				<g clip-path="url(#{uid}-drawn)">
					<g class="bands" class:quiet={traced}>
						{#each layout.bands.flat(2) as band (`${band.stop}-${band.from}-${band.to}`)}
							{#if band.count}<path d={ribbon(band, band.count)} fill="url(#{uid}-blend-{band.from}-{band.to})" />{/if}
						{/each}
					</g>
					{#if traced}
						<g class="bands traced">
							{#each layout.bands.flat(2) as band (`${band.stop}-${band.from}-${band.to}`)}
								{@const count = traced.links[band.stop][band.from][band.to]}
								{#if count}<path d={ribbon(band, count)} fill="url(#{uid}-blend-{band.from}-{band.to})" />{/if}
							{/each}
						</g>
					{/if}
					{#each nodes as node (`${node.stop}-${node.tier}`)}
						<rect class="node node-{node.tier}" class:quiet={traced && !node.count} x={node.x} y={node.y} width={NODE} height={Math.max(1.5, node.all * layout.unit)} rx="2" />
					{/each}
				</g>
			</svg>
			<canvas bind:this={canvas} aria-hidden="true" style:width="{width}px" style:height="{height}px"></canvas>
			<svg class="flow-top" {width} {height} viewBox="0 0 {width} {height}" role="group" aria-label="Chance of each level, by season">
				{#each nodes as node, index (`${node.stop}-${node.tier}`)}
					{@const lane = layout.lanes[node.tier]}
					{@const reach = (layout.x(1) - layout.x(0)) / 2}
					<g
						id="{uid}-at-{node.stop}-{node.tier}"
						class="spot"
						class:picked={picked && isAt(node, through)}
						role="button"
						tabindex={(picked && through ? isAt(node, through) : index === 0) ? 0 : -1}
						aria-pressed={Boolean(picked) && isAt(node, through)}
						aria-label="{seasonAt(node.stop)}, {CAREER_TIERS[node.tier].name}: {label(node)}"
						onclick={() => pick(node)}
						onkeydown={(event) => onkeydown(event, node)}
						onpointerenter={(event) => event.pointerType === 'mouse' && (hovered = { h: stops[node.stop], tier: node.tier })}
						onpointerleave={() => (hovered = null)}
					>
						<rect class="target" x={Math.max(left - 14, node.x + NODE / 2 - reach)} y={lane.y - GAP / 2} width={Math.min(reach * 2, width - node.x + reach)} height={lane.size + GAP} />
						<rect class="ring" x={node.x - 3} y={node.y - 3} width={NODE + 6} height={Math.max(1.5, node.all * layout.unit) + 6} rx="4" />
						{#if drawn > (node.x - left) / (width - left) && (isAt(node, through) || node.count / flow.total >= (traced ? 0.02 : 0.045))}
							<text class="share" class:big={node.count / flow.total >= 0.2} x={node.x + NODE + 5} y={lane.middle + 4.5}>{label(node)}</text>
						{/if}
					</g>
				{/each}
			</svg>
		{/if}
	</div>
</div>

<style>
	/* Bright is great, dim is gone: one ramp from the accent down to the panel itself. */
	.flow {
		--tier-0: var(--accent);
		--tier-1: color-mix(in oklab, var(--accent) 78%, var(--bg-surface));
		--tier-2: color-mix(in oklab, var(--accent) 58%, var(--bg-surface));
		--tier-3: color-mix(in oklab, var(--accent) 24%, var(--graphic-muted));
		--tier-4: color-mix(in oklab, var(--graphic-muted) 88%, var(--bg-surface));
		--tier-5: color-mix(in oklab, var(--graphic-muted) 68%, var(--bg-surface));
		--tier-6: color-mix(in oklab, var(--graphic-muted) 46%, var(--bg-surface));
		min-width: 0;
	}

	/* Tall enough for the longest story, so picking a level never moves the chart under the pointer. */
	.flow-lead {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px 16px;
		min-height: 44px;
		margin-bottom: 16px;
	}

	.flow-lead p {
		margin: 0;
		font-size: 16px;
		font-weight: 600;
		line-height: 1.4;
	}

	.flow-lead span {
		display: block;
		color: var(--text-secondary);
		font-size: 13px;
		font-weight: 400;
	}

	.flow-lead strong { color: var(--text); font-variant-numeric: tabular-nums; }

	.flow-tools {
		display: flex;
		flex-shrink: 0;
		flex-wrap: wrap;
		gap: 6px;
	}

	.flow-plot {
		position: relative;
		min-width: 0;
	}

	svg,
	canvas {
		position: absolute;
		inset: 0;
		display: block;
	}

	canvas {
		color: var(--text);
		pointer-events: none;
	}

	.lane {
		fill: var(--bg-elevated);
		fill-opacity: 0.5;
	}

	.lane-name {
		fill: var(--text);
		font-size: 13px;
		font-weight: 650;
	}

	.lane-rank,
	.age {
		fill: var(--text-muted);
		font-size: 12px;
	}

	.season {
		fill: var(--text-secondary);
		font-size: 13px;
		font-weight: 650;
	}

	.season.strong {
		fill: var(--text);
	}

	text {
		font-family: var(--font-sans);
		font-variant-numeric: tabular-nums;
	}

	.bands {
		opacity: 0.55;
		transition: opacity 0.2s;
	}

	.bands.quiet {
		opacity: 0.12;
	}

	.bands.traced {
		opacity: 0.85;
	}

	.tier-0 { stop-color: var(--tier-0); }
	.tier-1 { stop-color: var(--tier-1); }
	.tier-2 { stop-color: var(--tier-2); }
	.tier-3 { stop-color: var(--tier-3); }
	.tier-4 { stop-color: var(--tier-4); }
	.tier-5 { stop-color: var(--tier-5); }
	.tier-6 { stop-color: var(--tier-6); }
	.node-0 { fill: var(--tier-0); }
	.node-1 { fill: var(--tier-1); }
	.node-2 { fill: var(--tier-2); }
	.node-3 { fill: var(--tier-3); }
	.node-4 { fill: var(--tier-4); }
	.node-5 { fill: var(--tier-5); }
	.node-6 { fill: var(--tier-6); }

	.node.quiet {
		opacity: 0.35;
	}

	.spot {
		cursor: pointer;
		outline: none;
	}

	.target {
		fill: transparent;
	}

	.ring {
		fill: none;
		stroke: none;
	}

	.spot.picked .ring {
		stroke: var(--text);
		stroke-width: 2;
	}

	@media (hover: hover) {
		.spot:hover .ring {
			stroke: var(--text);
			stroke-width: 2;
		}
	}

	.spot:focus-visible .ring {
		stroke: var(--accent);
		stroke-width: 2.5;
	}

	.share {
		fill: var(--text-secondary);
		stroke: var(--bg-surface);
		stroke-width: 3.5;
		stroke-linejoin: round;
		paint-order: stroke;
		font-size: 12px;
		font-weight: 600;
		pointer-events: none;
	}

	.share.big {
		fill: var(--text);
		font-size: 14px;
		font-weight: 750;
	}

	@media (max-width: 1000px) {
		.flow-lead {
			min-height: 66px;
		}

		.flow-lead p {
			font-size: 15px;
		}
	}

	@media (max-width: 760px) {
		.flow-lead {
			flex-direction: column;
			min-height: 98px;
			margin-bottom: 8px;
		}

		.flow-lead p {
			flex: 1;
		}

		.flow-tools .btn {
			min-height: 36px;
			padding-inline: 8px;
		}

		.season {
			font-size: 11.5px;
		}

		.share.big {
			font-size: 13px;
		}
	}
</style>
