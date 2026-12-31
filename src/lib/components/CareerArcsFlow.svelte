<script>
	import { formatMillions } from '$lib/utils/csvPresets.js';
	import { untrack } from 'svelte';
	import { cubicInOut, cubicOut } from 'svelte/easing';
	import { prefersReducedMotion, Tween } from 'svelte/motion';
	import { CAREER_TIERS, OUT_TIER, becomes, bestTier, bestTierOdds, careerPoints, formatArcOdds, formatArcSigned, outcomeDetail, outcomeSeasons, outcomeValue, tierAt, tierOdds, unbroken } from '$lib/utils/careerArcs.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	/**
	 * Where he is now, and what he could become: one band to each level of play, as wide as the share
	 * of his simulated careers that get there. It opens on the best level he still reaches; the other
	 * choices are his level in one season. Picking a level lights every band that gets there or better,
	 * and says what they add up to. `ranks` says where each level sits in today's league.
	 */
	let { player, ranks = [] } = $props();

	const uid = $props.id();
	const NODE = 10;

	let width = $state(0);
	let screenHeight = $state(800);
	$effect(() => {
		if (width) screenHeight = window.innerHeight;
	});
	// How many seasons ahead to look, or null for the best he reaches in any of them.
	let ahead = $state(null);
	// The level picked, and the one a mouse is over, which shows without being picked.
	let picked = $state(null);
	let over = $state(null);

	const meta = $derived(player.meta);
	const careers = $derived(player.careerTiers);
	const now = $derived(careerPoints(player).find((point) => point.kind === 'now') ?? null);
	const photo = $derived(nbaHeadshotUrl(meta.nba_id));
	const firstSeason = $derived(player.years[0].target_season);
	const seasonAt = (h) => seasonLabelFromEndYear(firstSeason - 1 + h);

	const seasons = $derived(outcomeSeasons(careers));
	const h = $derived(seasons.includes(ahead) ? ahead : null);
	const odds = $derived(h === null ? bestTierOdds(careers) : tierOdds(careers, h));
	const season = $derived(h === null ? null : seasonAt(h));
	const lit = $derived(over ?? picked);
	const story = $derived(becomes(odds, meta.tier_now, season, lit));
	const detail = $derived(lit === null ? h === null ? 'Each band shows his highest level. Pick one to include better outcomes.' : 'Each band shows one level that season. Pick one to include better outcomes.' : outcomeDetail(odds, lit, season, ranks));
	// Reaching a level counts everything better too, but being out of the league is only itself.
	const isLit = (tier) => lit === null || (lit === OUT_TIER ? tier === lit : tier <= lit);

	const salary = $derived(lit === null ? meta.future_fair_salary
		: outcomeValue(player, (career) => isLit(h === null ? bestTier(career) : tierAt(career, h))));

	const narrow = $derived(width > 0 && width < 560);
	const left = $derived(narrow ? 82 : 196);
	const right = $derived(!narrow ? 250 : width < 460 ? 146 : 190);
	const least = $derived(height < 370 ? 28 : 38);
	// All of it, under its heading, on whatever screen there is.
	const height = $derived(Math.max(290, Math.min(430, screenHeight - 232)));

	// Bands slide from one answer to the next.
	const shares = Tween.of(() => odds, { duration: () => (prefersReducedMotion.current ? 0 : 550), easing: cubicInOut });
	const drawn = new Tween(1, { duration: 1100, easing: cubicOut });

	const layout = $derived.by(() => {
		// The room left once every level has space for its name: his whole career, as a band.
		const whole = height - least * (CAREER_TIERS.length - 1);
		const sizes = shares.current.map((share) => Math.max(least, share * whole));
		const gap = (height - sizes.reduce((sum, size) => sum + size, 0)) / (CAREER_TIERS.length - 1);
		// He starts level with where he is now, so a band that climbs is a player getting better.
		const from = (height - whole) * ((meta.tier_now ?? CAREER_TIERS.length - 2) / (CAREER_TIERS.length - 1));
		let y = 0;
		let leaving = from;
		const outcomes = sizes.map((size, tier) => {
			const thick = shares.current[tier] * whole;
			const outcome = { tier, y, size, thick, from: leaving, to: y + (size - thick) / 2 };
			y += size + gap;
			leaving += thick;
			return outcome;
		});
		return { whole, from, outcomes };
	});

	function band({ from, to, thick }) {
		const [x0, x1] = [left + NODE, width - right];
		const middle = (x0 + x1) / 2;
		const drawnThick = Math.max(thick, 0.75);
		return `M${x0},${from}C${middle},${from} ${middle},${to} ${x1},${to}V${to + drawnThick}C${middle},${to + drawnThick} ${middle},${from + drawnThick} ${x0},${from + drawnThick}Z`;
	}

	const choose = (tier) => (picked = picked === tier ? null : tier);
	const hover = (event, tier) => {
		if (event.pointerType === 'mouse') over = tier;
	};

	// It draws itself the first time it scrolls into view.
	function whenSeen(node) {
		if (prefersReducedMotion.current) return;
		drawn.set(0, { duration: 0 });
		const watcher = new IntersectionObserver(([entry]) => {
			if (!entry.isIntersecting) return;
			watcher.disconnect();
			untrack(() => drawn.set(1));
		}, { threshold: 0.3 });
		watcher.observe(node);
		return { destroy: () => watcher.disconnect() };
	}

	function hideBrokenImage(event) {
		event.currentTarget.hidden = true;
	}
</script>

<div class="flow">
	<div class="flow-lead">
		<p aria-live="polite">
			{unbroken(story)}
			{#if salary != null}
				<small>Average career value <strong>{formatMillions(salary)}</strong>{#if lit !== null}{' · '}{formatMillions(meta.future_fair_salary)} overall{/if}</small>
			{/if}
			<small>{unbroken(detail)}</small>
		</p>
		<div class="arc-segmented" role="group" aria-label="When">
			<button type="button" class:active={h === null} aria-pressed={h === null} onclick={() => (ahead = null)}>Best from here</button>
			{#each seasons as choice (choice)}
				<button type="button" class:active={h === choice} aria-pressed={h === choice} onclick={() => (ahead = choice)}>{unbroken(seasonAt(choice))}</button>
			{/each}
		</div>
	</div>

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="flow-plot" class:narrow onpointerleave={() => (over = null)} bind:clientWidth={width} style:height="{height}px" use:whenSeen>
		{#if width}
			<svg {width} {height} viewBox="0 0 {width} {height}" aria-hidden="true">
				<defs>
					<clipPath id="{uid}-drawn"><rect x="0" y="0" width={left + NODE + (width - left - NODE) * drawn.current} {height} /></clipPath>
					{#each CAREER_TIERS as _, tier (tier)}
						<linearGradient id="{uid}-to-{tier}" gradientUnits="userSpaceOnUse" x1={left} x2={width - right} y1="0" y2="0">
							<stop offset="0" class="tier-{meta.tier_now ?? 5}" />
							<stop offset="0.85" class="tier-{tier}" />
						</linearGradient>
					{/each}
				</defs>
				<g clip-path="url(#{uid}-drawn)">
					{#each layout.outcomes as outcome (outcome.tier)}
						<!-- The buttons beside the bands do the same for a keyboard. -->
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<path
							class="band"
							class:faint={outcome.thick < 1}
							class:lit={lit !== null && isLit(outcome.tier)}
							class:dim={!isLit(outcome.tier)}
							d={band(outcome)}
							fill="url(#{uid}-to-{outcome.tier})"
							onclick={() => choose(outcome.tier)}
							onpointerenter={(event) => hover(event, outcome.tier)}
						/>
						<rect class="node-{outcome.tier}" class:dim={!isLit(outcome.tier)} x={width - right} y={outcome.to} width={NODE} height={Math.max(1.5, outcome.thick)} rx="2" />
					{/each}
				</g>
				<rect class="node-{meta.tier_now ?? 5}" class:dim={lit !== null} x={left} y={layout.from} width={NODE} height={layout.whole} rx="3" />
				{#if lit !== null}
					{@const share = layout.outcomes.filter((outcome) => isLit(outcome.tier))}
					<rect class="node-{meta.tier_now ?? 5}" x={left} y={share[0].from} width={NODE} height={share.reduce((sum, outcome) => sum + outcome.thick, 0)} rx="3" />
				{/if}
			</svg>
		{/if}

		<div class="now" style:top="{layout.from}px" style:height="{layout.whole}px" style:width="{left - 14}px">
			{#key photo}
				{#if photo}<img src={photo} alt="" onerror={hideBrokenImage} />{/if}
			{/key}
			<small>Right now</small>
			<strong>{meta.tier_now == null ? 'Yet to play this season' : CAREER_TIERS[meta.tier_now].name}</strong>
			{#if now}<span>{formatArcSigned(now.value)} at {narrow ? '' : 'age '}{Math.floor(now.age)}</span>{/if}
		</div>

		<ol class="outcomes" style:width="{right - NODE - 10}px" aria-label={season ? `His level in ${season}` : 'The best level he reaches from here'}>
			{#each layout.outcomes as outcome (outcome.tier)}
				{@const share = odds[outcome.tier]}
				<li class:unlikely={share < 0.01} class:dim={!isLit(outcome.tier)} style:top="{outcome.y}px" style:height="{outcome.size}px">
					<button type="button" aria-pressed={picked === outcome.tier} onclick={() => choose(outcome.tier)} onpointerenter={(event) => hover(event, outcome.tier)}>
						<span class="level">{CAREER_TIERS[outcome.tier].name}{#if ranks[outcome.tier] && !narrow}<small>Top {ranks[outcome.tier]}</small>{/if}</span>
						<strong style:font-size="{(narrow ? 15 : 17) + (narrow ? 8 : 15) * Math.sqrt(share)}px">{formatArcOdds(share)}</strong>
					</button>
				</li>
			{/each}
		</ol>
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

	.flow-lead {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 16px;
		margin-bottom: 20px;
	}

	.flow-lead p {
		margin: 0;
		font-size: 16px;
		font-weight: 600;
		line-height: 1.4;
	}

	.flow-lead small {
		display: block;
		color: var(--text-secondary);
		font-size: 14px;
		font-weight: 400;
	}

	.flow-lead strong { color: var(--text); font-variant-numeric: tabular-nums; }

	.flow-plot {
		position: relative;
		min-width: 0;
	}

	svg {
		position: absolute;
		inset: 0;
		display: block;
	}

	.band {
		opacity: 0.62;
		cursor: pointer;
	}

	.band.faint {
		opacity: 0.3;
	}

	.band.lit {
		opacity: 0.85;
	}

	.band.dim {
		opacity: 0.1;
	}

	rect.dim,
	li.dim {
		opacity: 0.4;
	}

	.band,
	rect,
	li {
		transition: opacity 0.18s;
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

	.now {
		position: absolute;
		left: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		line-height: 1.3;
	}

	.now img {
		width: min(100%, 132px);
		aspect-ratio: 1040 / 760;
		margin-bottom: 8px;
		border-bottom: 1px solid var(--border);
		object-fit: cover;
	}

	.now small,
	.now span,
	.level small {
		color: var(--text-muted);
		font-size: 12.5px;
		font-weight: 400;
	}

	.now strong {
		font-size: 18px;
		font-weight: 750;
	}

	.now span {
		color: var(--text-secondary);
		font-variant-numeric: tabular-nums;
	}

	.outcomes {
		position: absolute;
		top: 0;
		right: 0;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.outcomes li {
		position: absolute;
		inset-inline: 0;
	}

	.outcomes button {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		width: calc(100% + 12px);
		height: 100%;
		margin-inline: -6px;
		padding: 0 6px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.outcomes button[aria-pressed='true'] {
		background: var(--bg-hover);
	}

	.outcomes button:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}

	.level {
		font-size: 15px;
		font-weight: 650;
		line-height: 1.2;
	}

	.level small {
		display: block;
	}

	.outcomes strong {
		font-weight: 750;
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}

	.unlikely .level,
	.unlikely strong {
		color: var(--text-muted);
		font-weight: 500;
	}

	.narrow .now img {
		margin-bottom: 6px;
	}

	.narrow .level {
		font-size: 13.5px;
	}

	.narrow .now strong {
		font-size: 13px;
		line-height: 1.2;
	}

	.narrow .now small,
	.narrow .now span {
		font-size: 12px;
	}

	@media (max-width: 640px) {
		.flow-lead {
			margin: 10px 0 14px;
		}

		/* Four choices on one line, down to the narrowest phone. */
		.flow-lead button {
			padding: 0 5px;
		}

		.flow-lead p {
			/* Under the buttons, and three lines tall, so nothing moves when the sentence changes. */
			order: 1;
			min-height: 62px;
			font-size: 15px;
		}
	}
</style>
