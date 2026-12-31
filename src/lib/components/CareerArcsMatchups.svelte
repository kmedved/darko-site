<script>
	import * as d3 from 'd3';
	import { ratherHave, unbroken } from '$lib/utils/careerArcs.js';
	import { getSeriesColor } from '$lib/utils/chartTheme.js';
	import { lastName } from '$lib/utils/daily.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';

	/**
	 * Two players and the answer, one card each: their careers season by season, one fading as the
	 * other rises, shrunk by the chance he's done. `matchups` come from careerMatchups, with each pair's directory rows.
	 */
	let { matchups, firstSeason, selectedKeys = [], onSelect = () => {} } = $props();

	const WIDTH = 300;
	const HEIGHT = 92;

	const cards = $derived(matchups.map(({ keys, rows, values, careers }) => {
		const x = d3.scaleLinear().domain(d3.extent(careers.flat(), ([season]) => season)).range([0, WIDTH]);
		const y = d3.scaleLinear().domain(d3.extent([0, ...careers.flat().map(([, rating]) => rating)])).range([HEIGHT - 2, 4]);
		const names = rows.map((row) => lastName(row.player_name));
		return {
			keys,
			rows,
			names,
			answer: ratherHave(names, values, firstSeason, rows[0].future_fair_salary != null),
			arcs: careers.map((career) => ({
				line: d3.line().x(([season]) => x(season)).y(([, rating]) => y(rating)).curve(d3.curveMonotoneX)(career),
				area: d3.area().x(([season]) => x(season)).y0(y(0)).y1(([, rating]) => y(Math.max(0, rating))).curve(d3.curveMonotoneX)(career)
			})),
			zero: y(0),
			from: x.domain()[0],
			to: x.domain()[1],
			now: (x(firstSeason - 1) / WIDTH) * 100,
			selected: keys.join() === selectedKeys.join()
		};
	}));

	function hideBrokenImage(event) {
		event.currentTarget.style.visibility = 'hidden';
	}
</script>

<div class="matchups">
	{#each cards as card (card.keys.join())}
		<button type="button" class="matchup" aria-pressed={card.selected} onclick={() => onSelect(card.keys)}>
			<span class="pair">
				{#each card.rows as row, index (row.player_key)}
					{#if index}<span class="versus">vs.</span>{/if}
					<img src={nbaHeadshotUrl(row.nba_id)} alt="" loading="lazy" onerror={hideBrokenImage} style:border-color={getSeriesColor(index)} />
				{/each}
				<strong>{card.names[0]}</strong>
				<strong>{card.names[1]}</strong>
			</span>
			<span class="careers" aria-hidden="true">
				<svg viewBox="0 0 {WIDTH} {HEIGHT}" preserveAspectRatio="none">
					<line x1="0" x2={WIDTH} y1={card.zero} y2={card.zero} />
					{#each [1, 0] as index (index)}
						<path d={card.arcs[index].area} style:fill={getSeriesColor(index)} fill-opacity="0.24" />
						<path class="line" d={card.arcs[index].line} style:stroke={getSeriesColor(index)} />
					{/each}
				</svg>
				<span class="now" style:left="{card.now}%"></span>
				<span class="years"><span>{card.from}</span><span style:left="{card.now}%">Now</span><span>{card.to}</span></span>
			</span>
			<span class="answer">{unbroken(card.answer)}</span>
		</button>
	{/each}
</div>

<style>
	.matchups {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 12px;
	}

	.matchup {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
		padding: 14px 16px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--bg-surface);
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.matchup:hover {
		border-color: var(--graphic-muted);
	}

	.matchup[aria-pressed='true'] {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}

	.matchup:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.pair {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: end;
		justify-items: center;
		gap: 6px 8px;
		text-align: center;
	}

	.pair img {
		width: min(100%, 104px);
		aspect-ratio: 1040 / 760;
		border-bottom: 3px solid;
		object-fit: cover;
	}

	.pair strong {
		align-self: start;
		font-size: 16px;
		line-height: 1.2;
	}

	.pair strong + strong {
		grid-column: 3;
	}

	.versus {
		align-self: center;
		color: var(--text-muted);
		font-size: 13px;
	}

	.careers {
		position: relative;
		display: block;
	}

	svg {
		display: block;
		width: 100%;
		height: 92px;
	}

	line {
		stroke: var(--border);
		vector-effect: non-scaling-stroke;
	}

	.line {
		fill: none;
		stroke-width: 2.5;
		stroke-linecap: round;
		vector-effect: non-scaling-stroke;
	}

	.now {
		position: absolute;
		top: 0;
		height: 92px;
		border-left: 1px dashed var(--graphic-muted);
	}

	.years {
		position: relative;
		display: flex;
		justify-content: space-between;
		margin-top: 3px;
		color: var(--text-muted);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	.years span:nth-child(2) {
		position: absolute;
		color: var(--text-secondary);
		font-weight: 600;
		transform: translateX(-50%);
	}

	.answer {
		color: var(--text-secondary);
		font-size: 14px;
		line-height: 1.45;
	}

	/* One under another on a phone: faces and names on the left, the race on the right. */
	@media (max-width: 640px) {
		.matchups {
			grid-template-columns: minmax(0, 1fr);
			gap: 10px;
			margin-inline: -4px;
		}

		.matchup {
			display: grid;
			grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
			align-items: center;
			gap: 8px 14px;
			padding: 12px;
		}

		.pair strong {
			font-size: 13px;
		}

		.answer {
			grid-column: 1 / -1;
		}
	}
</style>
