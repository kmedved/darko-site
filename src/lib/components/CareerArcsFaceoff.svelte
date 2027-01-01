<script>
	import { formatDollarsMillions, formatMillions } from '$lib/utils/csvPresets.js';
	import * as d3 from 'd3';
	import {
		bestAheadAge,
		CAREER_TIERS,
		cumulativeValue,
		formatArcOdds,
		formatArcSigned,
		ratherHave,
		unbroken,
		valueLeaders
	} from '$lib/utils/careerArcs.js';
	import { scrub } from '$lib/utils/scrub.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	/** Selected players side by side: what each adds up to over the next few seasons, then the facts. */
	let { players, colors } = $props();

	const HEIGHT = 230;
	const dollars = $derived(players[0].meta.future_fair_salary != null);
	const formatValue = (value) => dollars ? formatMillions(value) : formatArcSigned(value, 0);
	const M = $derived({ top: 18, right: 28, bottom: 30, left: dollars ? 66 : 52 });

	let width = $state(0);
	let picked = $state(null);

	const names = $derived(players.map((player) => player.meta.player_name));
	const series = $derived(players.map((player) => cumulativeValue(player)));
	const seasons = $derived(series[0].length);
	const leaders = $derived(valueLeaders(series));
	// Rests where the lead last changes hands, or five seasons out when it never does.
	const span = $derived(picked ?? (leaders.length > 1 ? leaders.at(-1).from : 5));

	const firstSeason = $derived(players[0].years[0].target_season);
	// The last of `count` seasons kept, by name.
	const until = (count) => seasonLabelFromEndYear(firstSeason + count - 1);
	const ticks = $derived(d3.range(1, seasons + 1, Math.max(1, Math.ceil(seasons * 70 / Math.max(1, width - M.left - M.right)))));

	const x = $derived(d3.scaleLinear().domain([0, seasons]).range([M.left, width - M.right]));
	const y = $derived(d3.scaleLinear().domain(d3.extent([0, ...series.flat()])).nice(4).range([HEIGHT - M.bottom, M.top]));
	const line = $derived(d3.line().x((_, index) => x(index)).y((value) => y(value)).curve(d3.curveMonotoneX));

	const ranked = $derived(series.map((values, index) => ({ index, value: values[span - 1] })).sort((a, b) => b.value - a.value));

	const facts = $derived([
		...(players.some(({ meta }) => meta.peak_h != null) ? [
			{ label: 'Best season ahead', value: ({ meta }) => (meta.peak_h == null ? '—' : `Age ${Math.floor(bestAheadAge(meta))}`) },
			{ label: 'Chance it’s a new best', value: ({ meta }) => formatArcOdds(meta.p_best_ahead) }
		] : []),
		{ label: 'Seasons left', value: ({ meta }) => meta.remaining_qual_seasons.toFixed(1) },
		...(players.every(({ meta }) => meta.tier_odds) ? [0, 2] : []).map((tier) => ({
			label: `${CAREER_TIERS[tier].name}${tier === 0 ? '' : ' or better'} odds`,
			value: ({ meta }) => formatArcOdds(meta.tier_odds[tier])
		})),
		{ label: 'Career value ahead', value: ({ meta }) => formatValue(meta.future_fair_salary ?? meta.future_value) }
	]);

	function pick(event) {
		const at = x.invert(event.clientX - event.currentTarget.getBoundingClientRect().left);
		picked = Math.max(1, Math.min(seasons, Math.round(at)));
	}

	function onkeydown(event) {
		const move = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
		if (!move) return;
		event.preventDefault();
		picked = Math.max(1, Math.min(seasons, span + move));
	}
</script>

<section class="faceoff" aria-labelledby="arc-faceoff-title" data-shiny-surface="panel">
	<h3 id="arc-faceoff-title">Who would you rather have?</h3>
	<p class="answer">{unbroken(ratherHave(names, series, firstSeason, dollars))}</p>

	<div class="faceoff-body">
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="plot"
			bind:clientWidth={width}
			style:height="{HEIGHT}px"
			role="slider"
			tabindex="0"
			aria-label="Last season kept"
			aria-valuemin="1"
			aria-valuemax={seasons}
			aria-valuenow={span}
			aria-valuetext="Through {until(span)}: {ranked.map((entry) => `${names[entry.index]} ${formatValue(entry.value)}`).join(', ')}"
			{onkeydown}
			{...scrub(pick)}
		>
			{#if width > 0}
				<svg {width} height={HEIGHT} aria-hidden="true">
					{#each y.ticks(4) as tick (tick)}
						<line class="grid" x1={M.left} x2={width - M.right} y1={y(tick)} y2={y(tick)} />
						<text class="tick" x={M.left - 8} y={y(tick) + 4} text-anchor="end">{dollars ? formatDollarsMillions(tick, 0) : formatArcSigned(tick, 0)}</text>
					{/each}
					{#each ticks as tick (tick)}
						<text class="tick" x={x(tick)} y={HEIGHT - 9} text-anchor="middle">{until(tick)}</text>
					{/each}
					<line class="cursor" x1={x(span)} x2={x(span)} y1={M.top - 8} y2={HEIGHT - M.bottom} />
					{#each series as values, index (players[index].meta.player_key)}
						<path d={line([0, ...values])} style:stroke={colors[index]} />
						<circle cx={x(span)} cy={y(values[span - 1])} r="5" style:fill={colors[index]} />
					{/each}
				</svg>
			{/if}
		</div>

		<div class="tally">
			<p>Through {until(span)}</p>
			<ol>
				{#each ranked as entry (entry.index)}
					<li>
						<span class="dot" style:background={colors[entry.index]}></span>
						<span class="name">{names[entry.index]}</span>
						<strong>{formatValue(entry.value)}</strong>
					</li>
				{/each}
			</ol>
			<small>{dollars ? 'Total fair salary in 2026–27 dollars, including the chance he stops playing' : 'Points above average, counting the chance he’s done'}</small>
		</div>
	</div>

	<div class="facts" data-shiny-table>
		<table>
			<thead>
				<tr>
					<td></td>
					{#each names as name, index (players[index].meta.player_key)}
						<th scope="col"><span class="dot" style:background={colors[index]}></span>{name}</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each facts as fact (fact.label)}
					<tr>
						<th scope="row">{fact.label}</th>
						{#each players as player (player.meta.player_key)}
							<td>{fact.value(player)}</td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</section>

<style>
	.faceoff {
		margin-bottom: 12px;
		padding: 18px 20px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--bg-surface);
	}

	h3 {
		margin: 0;
		font-size: 18px;
	}

	.answer {
		margin: 3px 0 10px;
		color: var(--text-secondary);
		font-size: 15px;
		line-height: 1.4;
	}

	.faceoff-body {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 278px;
		align-items: center;
		gap: 20px;
	}

	.plot {
		min-width: 0;
		cursor: crosshair;
		touch-action: pan-y;
		-webkit-user-select: none;
		user-select: none;
	}

	.plot:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
		border-radius: var(--radius-sm);
	}

	svg {
		display: block;
	}

	.grid {
		stroke: var(--border-subtle);
	}

	.cursor {
		stroke: var(--graphic-muted);
		stroke-opacity: 0.6;
	}

	.tick {
		fill: var(--text-muted);
		font-family: var(--font-sans);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	path {
		fill: none;
		stroke-width: 2.75;
		stroke-linecap: round;
	}

	circle {
		stroke: var(--bg-surface);
		stroke-width: 2;
	}

	.tally p {
		margin: 0 0 8px;
		font-size: 15px;
		font-weight: 700;
	}

	.tally ol {
		display: grid;
		gap: 8px;
		margin: 0 0 10px;
		padding: 0;
		list-style: none;
	}

	.tally li {
		display: grid;
		grid-template-columns: 10px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		font-size: 14px;
		font-variant-numeric: tabular-nums;
	}

	.tally li:first-child strong {
		font-size: 19px;
	}

	.tally .name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tally small {
		color: var(--text-muted);
		font-size: 12px;
	}

	.dot {
		display: inline-block;
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 50%;
	}

	.facts {
		overflow-x: auto;
		margin-top: 12px;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 13px;
		font-variant-numeric: tabular-nums;
	}

	th,
	td {
		padding: 9px 10px;
		border-top: 1px solid var(--border-subtle);
		text-align: right;
	}

	thead th,
	thead td {
		border-top: 0;
	}

	thead th .dot {
		margin-right: 7px;
	}

	tbody th {
		position: sticky;
		left: 0;
		background: var(--bg-surface);
		min-width: 106px;
		padding-left: 0;
		color: var(--text-secondary);
		font-weight: 400;
		text-align: left;
	}

	tbody td {
		white-space: nowrap;
		min-width: 98px;
		font-weight: 650;
	}

	@media (max-width: 700px) {
		.faceoff {
			margin-inline: -4px;
			padding: 14px 12px;
		}

		.faceoff-body {
			grid-template-columns: minmax(0, 1fr);
			gap: 10px;
		}

		th,
		td {
			padding: 8px 4px;
		}

		thead th {
			vertical-align: bottom;
		}

		thead th .dot {
			display: block;
			margin: 0 0 4px auto;
		}
	}
</style>
