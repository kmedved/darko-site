<script>
	import { leagueCareer } from '$lib/utils/careerArcs.js';

	/** A career in one table cell: past seasons in ink, then the forecast, thinning with the chance he plays. */
	let { league, playerKey } = $props();

	const WIDTH = 150;
	const HEIGHT = 34;
	// One scale for every row, so the lines compare down the column: the same ratings, and a season
	// always the same width, with "now" in the same place.
	const LOW = -5;
	const HIGH = 12;
	const BEFORE = 14;
	const AFTER = 13;
	const uid = $props.id();

	const y = (rating) => HEIGHT - 2 - ((Math.max(LOW, Math.min(HIGH, rating)) - LOW) / (HIGH - LOW)) * (HEIGHT - 4);
	const now = $derived(league.firstSeason - 1);
	const x = $derived((season) => 2 + ((season - now + BEFORE) / (BEFORE + AFTER)) * (WIDTH - 4));
	const points = $derived(leagueCareer(league, playerKey).filter((point) => point.season >= now - BEFORE && point.season <= now + AFTER));
	const past = $derived(points.filter((point) => point.season <= now));
	const future = $derived(points.filter((point) => point.season >= now));
	const draw = (line) => line.map((point) => `${x(point.season).toFixed(1)},${y(point.rating).toFixed(1)}`).join(' ');
</script>

<svg width={WIDTH} height={HEIGHT} viewBox="0 0 {WIDTH} {HEIGHT}" aria-hidden="true">
	<line class="zero" x1="0" x2={WIDTH} y1={y(0)} y2={y(0)} />
	<linearGradient id="{uid}-fade" gradientUnits="userSpaceOnUse" x1={x(future[0]?.season ?? now)} x2={x(future.at(-1)?.season ?? now) + 0.01} y1="0" y2="0">
		{#each future as point, index (point.season)}
			<stop offset={future.length > 1 ? index / (future.length - 1) : 0} stop-color="var(--accent)" stop-opacity={point.play} />
		{/each}
	</linearGradient>
	<polyline class="past" points={draw(past)} />
	<polyline points={draw(future)} stroke="url(#{uid}-fade)" />
	{#if past.length}<circle cx={x(past.at(-1).season)} cy={y(past.at(-1).rating)} r="2.5" />{/if}
</svg>

<style>
	svg {
		display: block;
	}

	.zero {
		stroke: var(--border);
	}

	polyline {
		fill: none;
		stroke-width: 2;
		stroke-linejoin: round;
	}

	.past {
		stroke: var(--text);
		stroke-width: 1.5;
	}

	circle {
		fill: var(--text);
	}
</style>
