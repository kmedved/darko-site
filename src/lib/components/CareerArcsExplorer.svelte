<script>
	import CareerArcChart from './CareerArcChart.svelte';
	import CareerArcsFaceoff from './CareerArcsFaceoff.svelte';
	import CareerArcsFlow from './CareerArcsFlow.svelte';
	import CareerArcsSeasons from './CareerArcsSeasons.svelte';
	import OffenseDefenseSplit from './OffenseDefenseSplit.svelte';
	import { formatMillions } from '$lib/utils/csvPresets.js';
	import StatTile from './StatTile.svelte';
	import {
		ARC_SIDES,
		CAREER_TIERS,
		OUT_TIER,
		arcHeadline,
		bestAheadAge,
		bestTierOdds,
		careerPaths,
		careerPoints,
		careerShareBehind,
		describePath,
		extremePaths,
		formatArcInt,
		formatArcOdds,
		formatArcSigned,
		lastSeasonOdds,
		likelyEnding,
		likelyTier,
		tierOdds,
		unbroken
	} from '$lib/utils/careerArcs.js';
	import { getSeriesColor } from '$lib/utils/chartTheme.js';
	import { nbaHeadshotUrl } from '$lib/utils/headshots.js';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	/**
	 * One player’s career, past and possible, or a group selected in the explorer. The page owns who is
	 * shown (`player`, `rivals`); this owns how: which side of the ball, which view, which season.
	 */
	let {
		player,
		rivals = [],
		levels = [],
		ranks = [],
		loading = false,
		wantedView = $bindable('range'),
		onProfile = false,
		onReplay = null
	} = $props();

	let side = $state('total');
	let bySeason = $state(true);
	// The reader's own pick; until then the chart rests on his typical peak or next season.
	let pickedAge = $state(null);
	let focus = $state(null);

	let simulationKey = $state(null);
	const everyone = $derived([player, ...rivals]);
	const subject = $derived((wantedView === 'careers' && everyone.find((item) => item.meta.player_key === simulationKey)) || player);
	const meta = $derived(subject.meta);
	const color = $derived(ARC_SIDES[side].color);
	const arcs = $derived(everyone.map((item, index) => ({
		key: item.meta.player_key,
		name: item.meta.player_name,
		color: rivals.length ? getSeriesColor(index) : color,
		points: careerPoints(item, side),
		paths: item === subject ? careerPaths(item, side) : []
	})));
	const primary = $derived(arcs.find((arc) => arc.key === meta.player_key));
	const points = $derived(primary.points);
	const paths = $derived(primary.paths);
	const view = $derived(paths.length ? wantedView : 'range');
	// Keep the other players selected while inspecting the main player's simulations.
	const compareByAge = $derived(rivals.length > 0 && view === 'range');
	// Center every player's season on the same integer age during a comparison.
	const shownArcs = $derived(compareByAge ? arcs.map((arc) => ({
		...arc, points: arc.points.map((point) => ({ ...point, age: Math.floor(point.age) + 0.5 }))
	})) : [primary]);
	const next = $derived(points.find((point) => point.kind === 'future') ?? null);
	const bestAge = $derived(bestAheadAge(meta));
	// The chart marks his best season ahead only when his line climbs to it. On a falling line it can sit
	// partway down, because it's the middle of careers that peak early and late.
	const climbsTo = $derived.by(() => {
		if (side !== 'total' || bestAge === null || !(next?.play >= 0.5)) return null;
		const best = closest(points.filter((point) => point.kind === 'future'), bestAge);
		const now = points.find((point) => point.kind === 'now');
		return best.value > Math.max(next.value, now?.value ?? -Infinity) ? best.age : null;
	});

	const shownAge = $derived(pickedAge ?? climbsTo ?? next?.age ?? points.at(-1)?.age ?? null);
	const season = $derived(closest(points, shownAge));
	const cursor = $derived(compareByAge ? Math.floor(shownAge) + 0.5 : shownAge);
	const compared = $derived(shownArcs.map((arc) => ({ ...arc, point: arc.points.find((point) => point.age === cursor) })));

	// A new player starts from his own best season ahead, with no career played out.
	let shownKey = null;
	$effect.pre(() => {
		if (meta.player_key === shownKey) return;
		shownKey = meta.player_key;
		pickedAge = null;
		focus = null;
	});

	function closest(list, age, within = Infinity) {
		const best = list.reduce((top, point) => (top && Math.abs(top.age - age) <= Math.abs(point.age - age) ? top : point), null);
		return best && Math.abs(best.age - age) <= within ? best : null;
	}

	const extremes = $derived(extremePaths(paths, subject.careerSalaries));
	const outcome = $derived(focus === null ? null : describePath(paths[focus]));
	const simulationValue = $derived(focus === null ? null : subject.careerSalaries?.[focus]);
	const outcomeName = $derived(`Simulation ${focus + 1}`);
	const outcomeText = $derived.by(() => {
		if (!outcome) return 'Select a line to follow one simulated career. Each dot marks a last rated season.';
		const { last, best } = outcome;
		if (!last) return `${outcomeName}: he never plays again.`;
		const ending = `his last season is ${last.seasonLabel}, at ${age(last.age)}.`;
		if (!best) return `${outcomeName}: ${ending}`;
		return `${outcomeName}: he peaks in ${best.seasonLabel} (${formatArcSigned(best.value)}) and ${ending}`;
	});
	const over = $derived(paths.filter((path) => !path.length || path.at(-1).age < (season?.age ?? 0) - 0.5).length);

	function playOne() {
		const others = paths.flatMap((path, index) => (path.length && index !== focus ? [index] : []));
		focus = others[Math.floor(Math.random() * others.length)] ?? null;
	}

	const age = (value) => Math.floor(value);
	const bestRange = $derived.by(() => {
		if (meta.peak_h_p25 == null) return '';
		const [low, high] = [meta.peak_h_p25, meta.peak_h_p75].map((h) => age(meta.age_at_first_season + Math.round(h) - 1));
		return low === high ? '' : `Usually between ${low} and ${high}`;
	});

	const lastSeasons = $derived(lastSeasonOdds(player.careerTiers, player.years[0].target_season));
	const tallest = $derived(Math.max(...lastSeasons.map((bar) => bar.odds)));
	const ending = $derived(likelyEnding(lastSeasons));
	const endingText = $derived.by(() => {
		if (!ending) return '';
		const [first, last] = [lastSeasons[ending.from], lastSeasons[ending.to]];
		if (last.orLater) return `Most likely in ${first.season} or later.`;
		if (ending.to === 0) return 'Most likely after this season.';
		if (first === last) return `Most likely in ${first.season}.`;
		return `Most likely ${ending.to - ending.from === 1 ? `in ${first.season} or` : `between ${first.season} and`} ${last.season}.`;
	});
	// A year is wider than a bar, so only as many are named as fit: the ends of that stretch, then the
	// last bar and back from it.
	const named = $derived.by(() => {
		if (!ending) return [];
		const apart = Math.ceil(lastSeasons.length / 7);
		const picks = [ending.from, ending.to];
		for (let index = lastSeasons.length - 1; index >= 0; index -= apart) picks.push(index);
		return picks.reduce((kept, index) => (kept.some((other) => Math.abs(other - index) < apart) ? kept : [...kept, index]), []);
	});
	const hasPlayed = $derived(points[0]?.kind !== 'future');
	const behind = $derived(careerShareBehind(player));

	// The best level he'll probably reach, and his chance of being there in the season shown.
	const reach = $derived.by(() => {
		if (season?.kind !== 'future' || !subject.careerTiers.length) return null;
		const tier = Math.min(likelyTier(bestTierOdds(subject.careerTiers)), OUT_TIER - 2);
		const odds = tierOdds(subject.careerTiers, season.h).slice(0, tier + 1).reduce((sum, share) => sum + share, 0);
		return { name: `${CAREER_TIERS[tier].name}${tier === 0 ? '' : ' or better'}`, odds };
	});

	// When players are being compared, whose levels the chart below shows.
	let flowKey = $state(null);
	const flowPlayer = $derived(everyone.find((item) => item.meta.player_key === flowKey) ?? player);

	const profileHref = $derived(onProfile || meta.nba_id == null ? null : `/player/${meta.nba_id}`);
	const photo = $derived(nbaHeadshotUrl(meta.nba_id));

	// Folding, opening or turning a phone reflows everything on the page. Whichever chart was most on
	// screen before still is afterwards.
	const charts = [];
	function stayInView(node) {
		const chart = { shown: 0 };
		charts.push(chart);
		let width = window.innerWidth;
		const seen = new IntersectionObserver(([entry]) => (chart.shown = entry.intersectionRatio), { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] });
		seen.observe(node);
		const onResize = () => {
			if (window.innerWidth === width) return;
			width = window.innerWidth;
			if (chart.shown < 0.4 || charts.some((other) => other.shown > chart.shown)) return;
			// Two frames: the chart measures its new width, then draws at its new height.
			requestAnimationFrame(() => requestAnimationFrame(() => {
				node.scrollIntoView({ block: node.offsetHeight > window.innerHeight * 0.8 ? 'start' : 'nearest' });
			}));
		};
		window.addEventListener('resize', onResize);
		return {
			destroy() {
				charts.splice(charts.indexOf(chart), 1);
				seen.disconnect();
				window.removeEventListener('resize', onResize);
			}
		};
	}

	function hideBrokenImage(event) {
		event.currentTarget.hidden = true;
	}
</script>

{#snippet flow()}
	{#if flowPlayer.careerTiers.length}
		<section class="arc-flow" aria-labelledby="arc-flow-title" data-shiny-surface="panel" use:stayInView>
			<div class="arc-flow-head">
				<h3 id="arc-flow-title">What could he become?</h3>
				<div class="arc-segmented" role="group" aria-label="Career outcomes">
					<button type="button" class:active={bySeason} aria-pressed={bySeason} onclick={() => (bySeason = true)}>Season by season</button>
					<button type="button" class:active={!bySeason} aria-pressed={!bySeason} onclick={() => (bySeason = false)}>Snapshot</button>
				</div>
				{#if rivals.length}
					<select aria-label="Player shown in outcome chart" value={flowPlayer.meta.player_key} onchange={(event) => (flowKey = event.currentTarget.value)}>
						{#each everyone as item (item.meta.player_key)}
							<option value={item.meta.player_key}>{item.meta.player_name}</option>
						{/each}
					</select>
				{/if}
			</div>
			{#if bySeason}
				<CareerArcsSeasons player={flowPlayer} {ranks} {onReplay} />
			{:else}
				<CareerArcsFlow player={flowPlayer} {ranks} />
			{/if}
		</section>
	{/if}
{/snippet}

<section class="arc" class:is-loading={loading} aria-busy={loading} aria-labelledby="arc-player-name" data-shiny-surface="panel">
	<header class="arc-head" class:comparison={compareByAge}>
		{#if compareByAge}
			<div class="arc-title">
				<h2 id="arc-player-name">Career ratings by age</h2>
				<p class="arc-headline">Move along the chart to compare the same age for all {everyone.length} players.</p>
			</div>
		{:else if rivals.length}
			<label class="simulation-player" id="arc-player-name">Simulations for
				<select value={meta.player_key} onchange={(event) => (simulationKey = event.currentTarget.value)}>
					{#each everyone as item (item.meta.player_key)}
						<option value={item.meta.player_key}>{item.meta.player_name}</option>
					{/each}
				</select>
			</label>
		{:else}
			{#key photo}
				{#if photo}<img class="arc-photo" src={photo} alt="" onerror={hideBrokenImage} />{/if}
			{/key}
			<div class="arc-title">
				<h2 id="arc-player-name">
					{#if onProfile}Career outlook{:else if profileHref}<a href={profileHref}>{meta.player_name}</a>{:else}{meta.player_name}{/if}
				</h2>
				<p class="arc-headline">{unbroken(arcHeadline(subject))}{#if profileHref}{' '}<a href={profileHref}>Player page</a>{/if}</p>
				{#if onProfile}
					<p class="arc-measure">These projections use NPI-RAPM, measured in points above average per 100 possessions.</p>
				{/if}
			</div>
		{/if}
	</header>
	<div class="arc-controls" data-shiny-surface="controls">
		<div class="arc-segmented" role="group" aria-label="Rating shown">
			{#each Object.entries(ARC_SIDES) as [key, config] (key)}
				<button type="button" class:active={side === key} aria-pressed={side === key} onclick={() => (side = key)}>{config.label}</button>
			{/each}
		</div>
		{#if paths.length}
			<div class="arc-segmented" role="group" aria-label="How the future is drawn">
				<button type="button" class:active={view === 'range'} aria-pressed={view === 'range'} onclick={() => (wantedView = 'range')}>{rivals.length ? 'Compare by age' : 'Likely range'}</button>
				<button type="button" class:active={view === 'careers'} aria-pressed={view === 'careers'} onclick={() => (wantedView = 'careers')}>Simulations ({paths.length})</button>
			</div>
		{/if}
	</div>

	<div class="arc-stage" use:stayInView>
		<div class="arc-season">
			{#if season}
				<p class="arc-season-when">
					{#if compareByAge}
						<strong>At age {age(cursor)}</strong>
					{:else}
						<strong>{season.kind === 'now' ? 'Right now' : season.seasonLabel}</strong>
						<span>Age {age(season.age)}</span>
					{/if}
				</p>
				{#if compareByAge}
					<ul class="arc-season-rivals">
						{#each compared as arc (arc.key)}
							<li>
								<span class="arc-dot" style:background={arc.color}></span>
								<span class="arc-rival-name">{arc.name}</span>
								<strong>{formatArcSigned(arc.point?.value)}</strong>
								<small>{!arc.point ? 'No rating' : arc.point.kind === 'future' ? `${unbroken(arc.point.seasonLabel)}, ${formatArcOdds(arc.point.play)} plays` : unbroken(arc.point.seasonLabel)}</small>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="arc-season-rating">
						<strong>{formatArcSigned(season.value)}</strong>
						<span>
							{#if season.kind === 'future' && season.low != null}
								likely {formatArcSigned(season.low)} to {formatArcSigned(season.high)}
							{:else}
								{ARC_SIDES[side].label.toLowerCase()} rating
							{/if}
						</span>
					</p>
					<dl>
						{#if season.kind === 'future'}
							<div><dt>Chance he plays</dt><dd>{formatArcOdds(season.play)}</dd></div>
							{#if reach}<div><dt>{reach.name}</dt><dd>{formatArcOdds(reach.odds)}</dd></div>{/if}
							{#if season.fairSalary != null}
								<div><dt>Expected fair salary</dt><dd>{formatMillions(season.fairSalary)}</dd></div>
							{/if}
							<div><dt>Minutes if he plays</dt><dd>{formatArcInt(season.minutes)}</dd></div>
						{:else if season.kind === 'past'}
							<div><dt>Games</dt><dd>{formatArcInt(season.games)}</dd></div>
							<div><dt>Minutes</dt><dd>{formatArcInt(season.minutes)}</dd></div>
						{/if}
						{#if season.sparse}
							<div class="arc-season-note"><dt class="sr-only">Note</dt><dd>A rough guess: few last this long</dd></div>
						{:else if side === 'total'}
							<div class="arc-season-split"><dt class="sr-only">Offense and defense</dt><dd><OffenseDefenseSplit offense={season.o} defense={season.d} /></dd></div>
						{/if}
					</dl>
				{/if}
			{/if}
		</div>

		<div class="arc-plot">
			<CareerArcChart arcs={shownArcs} {view} bestAge={climbsTo} {focus} levels={side === 'total' ? levels : []} selectedAge={cursor} onselect={(value) => (pickedAge = value)} onfollow={(index) => (focus = index)} />
		</div>
	</div>

	{#if view === 'careers'}
		<div class="arc-careers">
			<div class="arc-careers-play">
				<button type="button" class="btn btn-primary" onclick={playOne}>{focus === null ? 'Play one out' : 'Play another'}</button>
				<button type="button" class="btn" aria-pressed={focus !== null && focus === extremes.best} onclick={() => (focus = extremes.best)}>Best of {paths.length}</button>
				<button type="button" class="btn" aria-pressed={focus !== null && focus === extremes.worst} onclick={() => (focus = extremes.worst)}>Worst of {paths.length}</button>
			</div>
			<p aria-live="polite">
				{#if rivals.length}<strong>{meta.player_name}</strong>{' · '}{/if}{unbroken(outcomeText)}
				{#if simulationValue != null}{' '}<strong>{formatMillions(simulationValue)} in career value.</strong>{/if}
				<span>By {unbroken(season?.seasonLabel ?? '')}, {over} of these {paths.length} {over === 1 ? 'is' : 'are'} over.</span>
				{#if onReplay && focus !== null}
					<button type="button" class="arc-replay-link" onclick={() => onReplay(meta.player_key, focus + 1)}>Replay #{focus + 1} across the league ↑</button>
				{/if}
			</p>
		</div>
	{/if}
</section>

{#if rivals.length}
	<CareerArcsFaceoff players={everyone} colors={arcs.map((arc) => arc.color)} />
	{@render flow()}
{:else}
	<div class="stat-strip arc-tiles">
		{#if bestAge !== null}
			<StatTile label="Best season ahead" value="Age {age(bestAge)}" detail={bestRange} />
		{/if}
		{#if behind !== null}
			<StatTile label="Career so far" value="{Math.round(behind * 100)}%" detail="of his minutes are behind him">
				<span class="arc-clock" aria-hidden="true"><span style:width="{behind * 100}%"></span></span>
			</StatTile>
		{/if}
		<StatTile label="Seasons left" value={formatArcInt(meta.remaining_qual_seasons * 10) === '—' ? '—' : meta.remaining_qual_seasons.toFixed(1)} detail="On average, after this season" />
		<StatTile label="Playing in {player.years[4].seasonLabel}" value={formatArcOdds(player.years[4].p_play)} detail={player.years[9]?.p_play >= 0.05 ? `${formatArcOdds(player.years[9].p_play)} in ${player.years[9].seasonLabel}` : ''} />
		{#if meta.future_fair_salary != null}
			<StatTile label="Career value ahead" value={formatMillions(meta.future_fair_salary)} detail="Total fair salary in 2026–27 dollars" />
		{:else}
			<StatTile label="Career value ahead" value={formatArcSigned(meta.future_value, 0)} detail="Points above average still to come" />
		{/if}
	</div>

	{@render flow()}

	{#if lastSeasons.length && hasPlayed}
		<figure class="arc-mini" data-shiny-surface="panel">
			<figcaption>When does he retire? <small>Chance each season is his last</small></figcaption>
			<p class="arc-ending"><strong>{endingText}</strong> {formatArcOdds(ending.odds)} of his simulated careers end {ending.from === ending.to ? 'then' : 'in that stretch'}.</p>
			<div class="bars" role="img" aria-label="Chance each season is his last. {endingText}">
				{#each lastSeasons as bar, index (bar.season)}
					{@const likely = index >= ending.from && index <= ending.to}
					<div class="bar" class:likely title="{seasonLabelFromEndYear(bar.season)}{bar.orLater ? ' or later' : ''}: {formatArcOdds(bar.odds)}">
						<span class="bar-fill" style:height="{(bar.odds / tallest) * 100}px"></span>
						<span class="bar-label" class:edge={index === ending.from || index === ending.to}>{named.includes(index) ? `${bar.season}${bar.orLater ? '+' : ''}` : ''}</span>
					</div>
				{/each}
			</div>
		</figure>
	{/if}
{/if}

<style>
	.arc {
		container: arc / inline-size;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: 14px;
		margin-bottom: 12px;
		padding: 18px 20px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--bg-surface);
		transition: opacity 0.15s;
	}

	.is-loading {
		opacity: 0.55;
	}

	.arc-head {
		display: flex;
		flex: 1 1 420px;
		align-items: center;
		gap: 14px;
		min-width: 0;
	}

	.arc-stage,
	.arc-careers {
		flex: 0 0 100%;
		min-width: 0;
	}

	.arc-photo {
		width: 88px;
		height: 64px;
		object-fit: cover;
		object-position: top;
	}

	.arc-title {
		flex: 1;
		min-width: 0;
	}

	.arc-title h2 {
		margin: 0;
		font-size: 24px;
		line-height: 1.15;
	}

	.arc-title h2 a {
		color: var(--text);
	}

	.arc-title h2 a:hover {
		color: var(--accent);
	}

	.arc-headline a {
		white-space: nowrap;
	}

	.arc-headline {
		margin: 3px 0 0;
		color: var(--text-secondary);
		font-size: 15px;
		line-height: 1.4;
	}

	.arc-measure {
		margin: 4px 0 0;
		color: var(--text-muted);
		font-size: 13px;
	}

	.arc-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: stretch;
		gap: 8px;
		margin-top: 8px;
	}

	:global(.arc-segmented) {
		display: inline-flex;
		padding: 2px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
	}

	:global(.arc-segmented button) {
		min-height: 30px;
		padding: 0 11px;
		border: 0;
		border-radius: 4px;
		background: none;
		color: var(--text-secondary);
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}

	:global(.arc-segmented button:hover) {
		color: var(--text);
	}

	:global(.arc-segmented button.active) {
		background: var(--text);
		color: var(--bg-surface);
	}

	:global(.arc-segmented button:focus-visible),
	select:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}

	.simulation-player { font-size: 14px; font-weight: 600; }
	select {
		max-width: 100%;
		min-height: 36px;
		padding: 5px 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--text);
		font: 600 14px var(--font-sans);
	}

	.arc-dot {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 50%;
	}

	.arc-stage {
		display: grid;
	}

	.arc-stage,
	.arc-flow {
		scroll-margin: calc(var(--nav-sticky-offset) + 8px) 0 12px;
	}

	.arc-plot {
		min-width: 0;
	}

	/* Show the chart immediately under the controls, with its readout beside it or below. */
	.arc-season {
		order: 1;
		display: grid;
		grid-template-columns: auto auto 1fr;
		align-content: start;
		align-items: center;
		gap: 2px 22px;
		min-height: 52px;
		margin-top: 14px;
	}

	.arc-season p,
	.arc-season dl {
		margin: 0;
	}

	.arc-season-when,
	.arc-season-rating {
		display: grid;
		gap: 1px;
	}

	.arc-season-when strong {
		font-size: 15px;
	}

	.arc-season span,
	.arc-season small,
	.arc-season dt {
		color: var(--text-secondary);
		font-size: 13px;
	}

	.arc-season-rating strong {
		font-family: var(--font-display);
		font-size: 26px;
		font-variant-numeric: tabular-nums;
		line-height: 1.1;
	}

	.arc-season dl {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 20px;
	}

	.arc-season dl > div {
		display: flex;
		align-items: baseline;
		gap: 6px;
	}

	.arc-season dd {
		margin: 0;
		font-size: 13px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.arc-season-note dd {
		color: var(--text-secondary);
		font-weight: 400;
	}

	.arc-season-rivals {
		display: grid;
		grid-column: 2 / -1;
		gap: 5px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.arc-season-rivals li {
		display: grid;
		grid-template-columns: 10px minmax(0, 1fr) 48px 95px;
		align-items: baseline;
		gap: 8px;
		max-width: 420px;
		font-variant-numeric: tabular-nums;
	}

	/* Beside his name, even when the line runs to two. */
	.arc-season-rivals .arc-dot {
		align-self: start;
		margin-top: 6px;
	}

	.arc-rival-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.arc-season-rivals strong {
		text-align: right;
	}

	.arc-clock {
		display: block;
		height: 6px;
		margin-top: 7px;
		overflow: hidden;
		border-radius: 3px;
		background: color-mix(in srgb, var(--accent) 30%, var(--bg-surface));
	}

	.arc-clock span {
		display: block;
		height: 100%;
		background: var(--text);
	}

	:global(.arc-replay-link) {
		border: 0;
		background: none;
		color: var(--accent);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
		padding: 0;
	}

	:global(.arc-replay-link:hover) { text-decoration: underline; }

	.arc-careers-play {
		display: flex;
		flex: none;
		gap: 8px;
	}

	.arc-careers {
		display: flex;
		align-items: center;
		gap: 14px;
		margin-top: 12px;
		padding-top: 14px;
		border-top: 1px solid var(--border-subtle);
	}

	.arc-careers p {
		margin: 0;
		font-size: 14px;
		line-height: 1.45;
	}

	.arc-careers span {
		color: var(--text-secondary);
	}

	.arc-tiles {
		margin-bottom: 12px;
	}

	.arc-flow {
		margin-bottom: 12px;
		padding: 18px 20px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--bg-surface);
	}

	.arc-flow-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 14px;
		margin-bottom: 12px;
	}

	.arc-flow :global(.arc-segmented) {
		max-width: 100%;
	}

	.arc-flow :global(.arc-segmented button) {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.arc-flow h3 {
		margin: 0;
		font-size: 18px;
	}

	.arc-mini {
		min-width: 0;
		margin: 0;
		padding: 18px 20px 14px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--bg-surface);
	}

	.arc-mini figcaption {
		font-size: 18px;
		font-weight: 700;
	}

	.arc-mini small {
		color: var(--text-muted);
		font-size: 13px;
		font-weight: 400;
	}

	.arc-ending {
		margin: 4px 0 0;
		color: var(--text-secondary);
		font-size: 15px;
		line-height: 1.4;
	}

	.arc-ending strong {
		color: var(--text);
	}

	.bars {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 1fr);
		align-items: end;
		gap: 3px;
		height: 122px;
		margin-top: 14px;
	}

	.bar {
		display: grid;
		grid-template-columns: 100%;
		justify-items: center;
		min-width: 0;
	}

	.bar-fill {
		width: 100%;
		max-width: 44px;
		min-height: 1px;
		border-radius: 3px 3px 0 0;
		background: color-mix(in srgb, var(--accent) 45%, var(--bg-surface));
	}

	.likely .bar-fill,
	.bar:hover .bar-fill {
		background: var(--accent);
	}

	.bar-label {
		height: 20px;
		padding-top: 4px;
		white-space: nowrap;
		color: var(--text-muted);
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}

	.bar-label.edge {
		color: var(--text);
		font-weight: 700;
	}

	/* Beside the chart when there's width for both: a desktop, or a small screen on its side. */
	@container arc (min-width: 860px) {
		.arc-stage {
			grid-template-columns: minmax(0, 1fr) 246px;
			align-items: center;
			gap: 12px;
		}

		.arc-season {
			grid-template-columns: minmax(0, 1fr);
			gap: 10px;
			min-height: 232px;
			margin-top: 0;
			padding-left: 20px;
			border-left: 1px solid var(--border-subtle);
		}

		.arc-season-rating strong {
			font-size: 34px;
		}

		.arc-season dl {
			display: grid;
			gap: 6px;
		}

		.arc-season dl > div {
			justify-content: space-between;
		}

		.arc-season-rivals {
			grid-column: auto;
			gap: 12px;
		}

		.arc-season-rivals li {
			grid-template-columns: 10px minmax(0, 1fr) auto;
			gap: 2px 8px;
		}

		.arc-season-rivals small {
			grid-column: 2 / -1;
		}
	}

	@media (max-width: 640px) {
		.arc {
			margin-inline: -4px;
			padding: 14px 12px;
		}

		.arc-flow,
		.arc-mini {
			margin-inline: -4px;
			padding: 14px 12px;
		}

		.arc-mini small {
			display: block;
		}

		.bar:last-child .bar-label {
			justify-self: end;
		}

		.arc-photo {
			width: 66px;
			height: 48px;
		}

		.arc-head {
			flex-basis: 100%;
		}

		.arc-controls {
			margin-top: 12px;
		}

		.arc-controls .arc-segmented {
			flex: 1 0 auto;
		}

		.arc-controls .arc-segmented button {
			flex-grow: 1;
		}

		.arc-title h2 {
			font-size: 20px;
		}

		.arc-headline {
			font-size: 14px;
		}

		.comparison .arc-headline { display: none; }
		.arc-season-rivals li { grid-template-columns: 10px minmax(0, 1fr) 40px 94px; gap: 6px; }


		/* His name above is the same link. */
		.arc-headline a {
			display: none;
		}

		:global(.arc-segmented button) {
			min-height: 36px;
			padding: 0 9px;
		}

		.arc-season {
			grid-template-columns: auto 1fr;
			min-height: 96px;
		}

		.arc-season dl {
			grid-column: 1 / -1;
			margin-top: 4px;
		}

		.arc-season-rivals {
			grid-column: 1 / -1;
			margin-top: 6px;
		}

		.arc-careers {
			align-items: flex-start;
			flex-direction: column;
			gap: 10px;
		}

		.arc-careers-play {
			width: 100%;
			flex-wrap: wrap;
		}

		.arc-careers .btn {
			flex: 1 1 auto;
			min-height: 40px;
			padding-inline: 8px;
		}
	}
</style>
