<script>
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import SocialMetadata from '$lib/components/SocialMetadata.svelte';
	import CareerArcsProfile from '$lib/components/CareerArcsProfile.svelte';
	import AllPlayerSearch from '$lib/components/AllPlayerSearch.svelte';
	import CompsFutures from '$lib/components/CompsFutures.svelte';
	import CurrentPlayerComps from '$lib/components/CurrentPlayerComps.svelte';
	import ProjectedBoxScore from '$lib/components/ProjectedBoxScore.svelte';
	import LateClockStrip from '$lib/components/LateClockStrip.svelte';
	import SeasonBySeason from '$lib/components/SeasonBySeason.svelte';
	import LongevityCareerLengthChart from '$lib/components/LongevityCareerLengthChart.svelte';
	import MetricTooltip from '$lib/components/MetricTooltip.svelte';
	import OffenseDefenseBar from '$lib/components/OffenseDefenseBar.svelte';
	import OffenseDefenseGlyph from '$lib/components/OffenseDefenseGlyph.svelte';
	import OffenseDefenseSplit from '$lib/components/OffenseDefenseSplit.svelte';
	import TalentPercentilesChart from '$lib/components/TalentPercentilesChart.svelte';
	import TalentTrendChart from '$lib/components/TalentTrendChart.svelte';
	import WatchStar from '$lib/components/WatchStar.svelte';
	import { formatSigned, lastPlayedDate } from '$lib/utils/seismograph.js';
	import { careerArcsLongevityProfile } from '$lib/utils/careerArcs.js';
	import { teamAbbr } from '$lib/utils/teamAbbreviations.js';
	import { unpackRows } from '$lib/utils/columnar.js';
	import { pinnedRelease, releaseCareer } from '$lib/release/client.js';
	import { recoverFromStaleChunk } from '$lib/utils/staleChunk.js';
	import { normalizeComps } from '$lib/utils/comps.js';
	import { AS_OF_PARAM, formatAsOfDate, parseAsOfDate } from '$lib/utils/timeMachine.js';
	import { describeMarket, marketRating } from '$lib/utils/marketRating.js';
	import { playerDescription } from '$lib/utils/pageMeta.js';
	import { isPastPlayer, seasonRows, seasonUnderWay } from '$lib/utils/playerSeasons.js';
	import { wowyChartHref } from '$lib/utils/earlierPlayers.js';
	import { projectedBoxScore } from '$lib/utils/boxScore.js';
	import {
		careerGames,
		compsSummary,
		contractTiles,
		formatHeight,
		profileSections
	} from '$lib/utils/playerProfile.js';
	import { SKILL_LABELS, withSkillRates } from '$lib/utils/playerSkills.js';
	import { PERCENTILE_GROUPS, PERCENTILE_PRESETS, selectedPercentiles } from '$lib/utils/playerPercentiles.js';
	import { getPositionGroup, POSITION_GROUP_LABELS } from '$lib/utils/positionCategories.js';

	let { data } = $props();

	const TALENT_OPTIONS = [
		{ value: 'dpm', label: 'DPM' },
		{ value: 'o_dpm', label: 'Offense' },
		{ value: 'd_dpm', label: 'Defense' },
		{ value: 'box_dpm', label: 'Box DPM' },
		{ value: 'box_odpm', label: 'Box offense' },
		{ value: 'box_ddpm', label: 'Box defense' },
		{ value: 'on_off_dpm', label: 'On/Off DPM' },
		{ value: 'bayes_rapm_total', label: 'RAPM' },
		{ value: 'market_rating', label: 'Market' },
		{ value: 'x_pts_100', label: 'Pts per 100' },
		{ value: 'x_ast_100', label: 'Ast per 100' },
		{ value: 'x_minutes', label: 'MPG' },
		{ value: 'x_pace', label: 'Pace' },
		{ value: 'x_fg_pct', label: 'FG%' },
		{ value: 'x_fg3_pct', label: '3P%' },
		{ value: 'x_ft_pct', label: 'FT%' },
		{ value: 'sal_market_fixed', label: 'Fair Salary' }
	];

	let talentType = $state('dpm');
	let selectedPercentileMetrics = $state([...PERCENTILE_PRESETS.ratings]);
	let imgFailed = $state(false);

	const nbaId = $derived(data.nbaId ?? data.playerInfo?.nba_id ?? null);
	const playerInfo = $derived(data.playerInfo ?? null);
	// From the static release the page arrives with only the rows its first render reads
	// (historyComplete: false); the browser loads the full profile view from the release's career
	// file, shared with Compare and Trajectories (src/lib/release/client.js).
	let releaseHistory = $state(null);
	let releaseHistoryError = $state(null);
	let releaseHistoryAttempt = $state(0);
	// The loaded career counts only for this player from this page's release: the same player after a
	// deploy (a newer release) loads again, or reloads, never keeps the older career.
	const releaseHistoryCurrent = $derived(releaseHistory?.nbaId === data.nbaId && releaseHistory?.releaseId === data.releaseId);
	const historyRows = $derived(releaseHistoryCurrent ? releaseHistory.rows : data.history ? unpackRows(data.history) : (data.historyRows ?? []));
	// The shell's few rows are for the first render's values, never a chart: the trend chart waits
	// for the full career, or says it couldn't load and offers a retry.
	const awaitingHistory = $derived(data.historyComplete === false && !releaseHistoryCurrent);
	$effect(() => {
		const id = data.nbaId;
		void releaseHistoryAttempt;
		if (data.historyComplete !== false) return;
		releaseHistoryError = null;
		const pinned = pinnedRelease();
		// Data from a newer release than this tab reads (a client navigation after a deploy): never
		// pair its headline with the older career; reload onto the new release instead.
		if (!pinned || (data.releaseId && data.releaseId !== pinned.releaseId)) {
			if (!recoverFromStaleChunk()) releaseHistoryError = { message: 'DARKO has published new ratings. Reload the page to see this player’s career.', reload: true };
			return;
		}
		let current = true;
		releaseCareer(id)
			.then((career) => {
				if (!current) return;
				if (career?.profile.length) releaseHistory = { nbaId: id, releaseId: pinned.releaseId, rows: career.profile };
				else releaseHistoryError = { message: 'This player’s career history is unavailable.' };
			})
			.catch(() => {
				if (current) releaseHistoryError = { message: 'The career history could not be loaded.' };
			});
		return () => {
			current = false;
		};
	});
	const historyMeta = $derived(data.historyMeta ?? { truncated: false, maxRows: null });
	const comps = $derived(normalizeComps(data.comps));

	// With the Time Machine set, the sidebar rating follows that date.
	const asOfDate = $derived(parseAsOfDate($page.url.searchParams.get(AS_OF_PARAM)));
	// Season by season: in the Time Machine only seasons over by its date; in season, a current
	// player's current season (a recent next-game row with a real team) is marked "so far". A
	// retired player's last row also has a real team, which alone would mark their final season.
	const inProgressSeason = $derived.by(() => {
		const latest = historyRows.at(-1);
		return seasonUnderWay(latest) && !asOfDate && isCurrentPlayer ? Number(latest.season) : null;
	});
	// The player's last game played (not the next game's forecast row).
	const lastPlayed = $derived(lastPlayedDate(historyRows));
	const seasonsTable = $derived(seasonRows(data.seasons, { asOf: asOfDate, inProgress: inProgressSeason }));
	const currentComps = $derived(data.currentComps ?? []);
	const asOfRow = $derived.by(() => {
		if (!asOfDate) return null;
		let latest = null;
		for (const row of historyRows) {
			const date = typeof row?.date === 'string' ? row.date.slice(0, 10) : null;
			if (date && date <= asOfDate && Number(row.tm_id) > 0) latest = row;
		}
		return latest;
	});
	const ratingRow = $derived(asOfDate ? asOfRow : playerInfo);

	// The experimental market rating, today's only: the career history the Time Machine reads
	// doesn't carry it. A player without one shows nothing.
	const market = $derived(asOfDate ? null : marketRating(playerInfo));

	const playerRating = $derived.by(() => {
		const dpm = Number.parseFloat(ratingRow?.dpm);
		const offense = Number.parseFloat(ratingRow?.o_dpm);
		let defense = Number.parseFloat(ratingRow?.d_dpm);
		if (!Number.isFinite(defense)) defense = dpm - offense;
		return [dpm, offense, defense].every(Number.isFinite) ? { dpm, offense, defense } : null;
	});

	function getInitials(name) {
		if (!name) return '?';
		return name
			.split(/\s+/)
			.map((word) => word[0])
			.filter(Boolean)
			.slice(0, 2)
			.join('')
			.toUpperCase();
	}

	// Only current players have a projection worth showing: a retired player's last row still
	// carries the projections from his final season.
	const isCurrentPlayer = $derived(Boolean(playerInfo) && Number(playerInfo.active_roster) === 1);
	// A past player's last rating is his final one, so it carries that name and its date.
	const finalDate = $derived(!asOfDate && isPastPlayer(playerInfo) ? String(playerInfo.date).slice(0, 10) : null);
	// Ruled out of his next game by the official NBA injury report (the next-game availability flag).
	const outNextGame = $derived(
		Boolean(playerInfo) && !asOfDate && Number(playerInfo.future_game) === 1 && Number(playerInfo.available) === 0 &&
			Number(playerInfo.tm_id) > 0
	);
	const boxScore = $derived(
		playerInfo && !asOfDate && isCurrentPlayer ? projectedBoxScore(playerInfo) : null
	);

	// Today's rank on the board, and the team to open in the Roster Lab (current players only).
	const rankLabel = $derived(
		data.dpmRank && !asOfDate ? `#${data.dpmRank.rank} of ${data.dpmRank.of}` : null
	);
	const labTeam = $derived(isCurrentPlayer && !asOfDate ? teamAbbr(playerInfo.team_name) : null);

	// Contract & longevity: today's figures, so current players only and not in the Time Machine.
	// Between seasons (no season in progress) the placeholder row's WARP is left out.
	const contract = $derived(
		isCurrentPlayer && !asOfDate
			? contractTiles(playerInfo, { inSeason: inProgressSeason !== null, careerArc: data.careerArc ?? null })
			: []
	);
	// How the latest season ranks for its age, and the closest comp, over Comps & futures.
	const compsLine = $derived(asOfDate ? null : compsSummary(seasonsTable, comps));

	// The player's row with the two skill rates (true shooting, turnovers per play) added.
	const skillInfo = $derived(withSkillRates(playerInfo));

	// Peers are the player's group (guards, wings and forwards, or bigs), not his exact position:
	// a label like C-F holds about ten players, and the best of ten can't rank above the 90th.
	const peerGroup = $derived(getPositionGroup(skillInfo?.position));
	const peerLabel = $derived(peerGroup ? `Among ${POSITION_GROUP_LABELS[peerGroup].toLowerCase()}` : 'Among all players');

	// Worked out on the server against today's active players in the peer group (#945); null when
	// that list couldn't be read.
	const percentileValues = $derived(data.percentiles ?? null);
	const percentiles = $derived(selectedPercentiles(percentileValues, selectedPercentileMetrics));

	const currentDate = $derived.by(() => {
		if (!playerInfo?.date) return '';
		const dateOnly = playerInfo.date.includes('T')
			? playerInfo.date.split('T')[0]
			: playerInfo.date;
		const d = new Date(dateOnly + 'T00:00:00');
		return Number.isNaN(d.getTime())
			? dateOnly
			: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
	});

	// A current player's percentiles are today's, so they carry the leaderboard's "ratings through"
	// date (the last game in), not his row's date, which in season is his next game. The bare date
	// keeps the subtitle on one line on a phone.
	const percentileDate = $derived(
		isCurrentPlayer && data.ratingsThrough ? formatAsOfDate(data.ratingsThrough, { short: true }) : currentDate
	);

	$effect(() => {
		void playerInfo;
		imgFailed = false;
	});

	function normalizeProbability(value) {
		const parsed = Number.parseFloat(value);
		if (!Number.isFinite(parsed)) return null;
		return parsed <= 1 ? parsed * 100 : parsed;
	}

	const longevityPlayer = $derived.by(() => {
		if (!playerInfo) return null;
		const fromArc = careerArcsLongevityProfile(data.careerArc, data.careerArcMeta);
		if (fromArc) return { ...fromArc, player_name: playerInfo.player_name };
		return {
			player_name: playerInfo.player_name,
			p1: normalizeProbability(playerInfo.s1),
			p2: normalizeProbability(playerInfo.s2),
			p3: normalizeProbability(playerInfo.s3),
			p4: normalizeProbability(playerInfo.s4),
			p5: normalizeProbability(playerInfo.s5),
			p6: normalizeProbability(playerInfo.s6),
			p7: normalizeProbability(playerInfo.s7),
			p8: normalizeProbability(playerInfo.s8),
			p9: normalizeProbability(playerInfo.s9),
			p10: normalizeProbability(playerInfo.s10),
			p11: normalizeProbability(playerInfo.s11),
			p12: normalizeProbability(playerInfo.s12)
		};
	});

	// Two lines under the name: who the player is (age, size, country), then the career (draft,
	// rookie season, games).
	// A free agent has no current team; the header names where he last played.
	const playerTeamLabel = $derived(
		playerInfo?.free_agent
			? playerInfo.last_team_name ? `Free agent (last: ${playerInfo.last_team_name})` : 'Free agent'
			: playerInfo?.team_name
	);
	const playerBioText = $derived.by(() => {
		if (!playerInfo) return '';
		const parts = [];
		if (playerInfo.age) parts.push('Age ' + Math.floor(playerInfo.age));
		const height = formatHeight(playerInfo.height);
		if (height) parts.push(height);
		if (Number(playerInfo.weight) > 0) parts.push(Math.round(playerInfo.weight) + ' lb');
		if (playerInfo.country) parts.push(playerInfo.country);
		return parts.join(' · ');
	});

	const playerDetailText = $derived.by(() => {
		if (!playerInfo) return '';
		const parts = [];
		if (playerInfo.draft_year) {
			let d = '';
			if (playerInfo.draft_slot) d += 'Pick #' + Math.round(playerInfo.draft_slot) + ', ';
			d += Math.round(playerInfo.draft_year) + ' Draft';
			parts.push(d);
		}
		// The data starts in 1996-97, so a first season of 1997 is a true rookie year only for the 1996
		// draft class. Anyone else's games count from there.
		const startsBeforeData = Number(playerInfo.rookie_season) <= 1997 && Number(playerInfo.draft_year) !== 1996;
		if (playerInfo.rookie_season && !startsBeforeData) parts.push('Rookie ' + playerInfo.rookie_season);
		const games = careerGames(data.seasons);
		const since = startsBeforeData ? ' since 1996-97' : '';
		if (games.regular > 0) parts.push(`${games.regular.toLocaleString('en-US')} games${since}`);
		if (games.playoffs > 0) parts.push(`${games.playoffs.toLocaleString('en-US')} playoff games${since}`);
		return parts.join(' · ');
	});

		const hasLongevityData = $derived(
		longevityPlayer !== null &&
		longevityPlayer.p1 !== null
	);
	// The roster-odds chart projects from today, so it sits with the contract figures and, like
	// them, only for current players outside the Time Machine.
	const showLongevity = $derived(hasLongevityData && isCurrentPlayer && !asOfDate);
	const showContract = $derived(contract.length > 0 || showLongevity);
	const showOutlook = $derived(Boolean(data.careerArc) && isCurrentPlayer && !asOfDate);

	// The jump menu lists the sections this player's page shows, in page order.
	const sections = $derived(
		profileSections({
			comps: comps.length > 0 && !asOfDate,
			'current-comps': currentComps.length > 0 && !asOfDate,
			career: Boolean(playerInfo),
			contract: showContract,
			outlook: showOutlook,
			seasons: seasonsTable.length > 0,
			percentiles: Boolean(percentileValues),
			'box-score': Boolean(boxScore)
		})
	);

	// The jump menu marks the section in view, and names the player once the header has gone by.
	let jumpNav = $state(null);
	let jumpHeight = $state(0);
	let activeSection = $state(null);
	let jumpStuck = $state(false);

	$effect(() => {
		if (!jumpNav) return;
		const ids = sections.map((section) => section.id);
		let frame = 0;
		const update = () => {
			frame = 0;
			if (!jumpNav) return;
			const bar = jumpNav.getBoundingClientRect();
			let current = null;
			for (const id of ids) {
				const top = document.getElementById(id)?.getBoundingClientRect().top;
				if (top !== undefined && top <= bar.bottom + 24) current = id;
			}
			// At the foot of the page the last section is the one being read, however short.
			const root = document.documentElement;
			if (current && window.innerHeight + window.scrollY >= root.scrollHeight - 2) current = ids.at(-1);
			activeSection = current;
			// Stuck once the bar sits at its sticky offset; resting under the header it is lower,
			// and in the Shiny view (not sticky) the offset is "auto", so never.
			const stickyTop = Number.parseFloat(getComputedStyle(jumpNav).top);
			jumpStuck = Number.isFinite(stickyTop) && Math.abs(bar.top - stickyTop) < 1;
		};
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(update);
		};
		schedule();
		window.addEventListener('scroll', schedule, { passive: true });
		window.addEventListener('resize', schedule);
		return () => {
			cancelAnimationFrame(frame);
			window.removeEventListener('scroll', schedule);
			window.removeEventListener('resize', schedule);
		};
	});

	// On a phone the links scroll sideways; the marked one is brought into view.
	$effect(() => {
		if (!jumpNav || !activeSection || jumpNav.scrollWidth <= jumpNav.clientWidth) return;
		const link = jumpNav.querySelector(`a[href="#${activeSection}"]`);
		if (!link) return;
		const hidden =
			link.offsetLeft < jumpNav.scrollLeft ||
			link.offsetLeft + link.offsetWidth > jumpNav.scrollLeft + jumpNav.clientWidth;
		if (hidden) jumpNav.scrollTo({ left: link.offsetLeft - 16, behavior: 'smooth' });
	});

	function handleSelectPlayer(player) {
		goto(`/player/${player.nba_id}`);
	}

	function togglePercentileMetric(metric) {
		if (selectedPercentileMetrics.includes(metric)) {
			if (selectedPercentileMetrics.length > 1) {
				selectedPercentileMetrics = selectedPercentileMetrics.filter((item) => item !== metric);
			}
			return;
		}

		selectedPercentileMetrics = [...selectedPercentileMetrics, metric];
	}
</script>

<SocialMetadata metadata={data.social} />

<svelte:head>
	<title>{playerInfo?.player_name || 'Player'} Profile — DARKO DPM</title>
	<meta name="description" content={playerDescription(data.playerInfo, data.ratingsThrough)} />
</svelte:head>

{#snippet talentTrendControl(id)}
	<div class="sidebar-section talent-trend-control">
		<label class="sidebar-label" for={id}>Talent Trend</label>
		<select {id} class="sidebar-select" bind:value={talentType}>
			{#each TALENT_OPTIONS as opt (opt.value)}
				<option value={opt.value}>{opt.label}</option>
			{/each}
		</select>
	</div>
{/snippet}

{#snippet percentilePresets()}
	<div class="percentile-presets" role="group" aria-label="Percentile sets">
		{#each Object.entries(PERCENTILE_PRESETS) as [name, metrics] (name)}
			{@const active = metrics.length === selectedPercentileMetrics.length && metrics.every((metric) => selectedPercentileMetrics.includes(metric))}
			<button
				type="button"
				class:active
				aria-pressed={active}
				onclick={() => (selectedPercentileMetrics = [...metrics])}
			>
				{name === 'skills' ? 'Skills' : 'Ratings'}
			</button>
		{/each}
	</div>
{/snippet}

{#snippet percentileCheckboxes()}
	<div class="percentile-checkboxes">
		{#each PERCENTILE_GROUPS as group (group.label)}
			<div class="percentile-group-options">
				<p class="percentile-group">{group.label}</p>
				{#each group.options as opt (opt.value)}
					<label class="checkbox-label">
						<input
							type="checkbox"
							checked={selectedPercentileMetrics.includes(opt.value)}
							onchange={() => togglePercentileMetric(opt.value)}
						/>
						{opt.label}
					</label>
				{/each}
			</div>
		{/each}
	</div>
{/snippet}

<!-- One tree for both views. The Modern view puts the player in a full-width header, with each
     chart's controls beside the chart; the Shiny view keeps its sidebar, controls and all. -->
<div class="container player-profile-page" data-shiny-page style:--jump-height="{jumpHeight}px">
	<div class="profile-layout" data-shiny-layout="sidebar">
		<div class="profile-sidebar" data-shiny-surface="well">
			<div class="sidebar-section profile-search">
				<p class="sidebar-label">Player</p>
				<AllPlayerSearch onSelect={handleSelectPlayer} exclude={[]} />
			</div>

			{#if playerInfo}
				<header class="profile-header">
					<div class="profile-headshot">
						{#if nbaId && !imgFailed}
							<img
								src={`https://cdn.nba.com/headshots/nba/latest/260x190/${nbaId}.png`}
								alt=""
								class="headshot-img"
								onerror={() => {
									imgFailed = true;
								}}
							/>
						{:else}
							<div class="headshot-placeholder">
								{getInitials(playerInfo?.player_name)}
							</div>
						{/if}
					</div>
					<div class="profile-id">
						<div class="player-title">
							<h1>{playerInfo.player_name}</h1>
							{#if nbaId}<WatchStar nbaId={nbaId} name={playerInfo.player_name} />{/if}
						</div>
						<p class="player-meta">
							{[playerTeamLabel, playerInfo.position || '?'].filter(Boolean).join(' · ')}
						</p>
						{#if outNextGame}<p class="player-status">Out for his next game (official NBA injury report)</p>{/if}
						{#if playerBioText}<p class="player-detail">{playerBioText}</p>{/if}
						{#if playerDetailText}<p class="player-detail">{playerDetailText}</p>{/if}
					</div>
					{#if asOfDate && !playerRating}
						<p class="profile-score profile-score-note">
							No DARKO rating yet on {formatAsOfDate(asOfDate)}.
						</p>
					{/if}
					{#if playerRating}
						<div class="profile-score">
							<p class="profile-score-label">
								{finalDate ? 'Final DPM' : 'DPM'}{#if finalDate}<span class="profile-rank">{' · '}{formatAsOfDate(finalDate, { short: true })}</span>{:else if asOfDate && asOfRow}<span class="profile-asof">{' · '}{formatAsOfDate(asOfRow.date.slice(0, 10), { short: true })}</span>{:else if rankLabel}<span class="profile-rank">{' · '}{rankLabel}</span>{/if}
							</p>
							<span class="profile-score-value">{formatSigned(playerRating.dpm, 1)}</span>
							<div class="profile-score-split">
								<OffenseDefenseBar offense={playerRating.offense} defense={playerRating.defense} />
								<OffenseDefenseSplit
									offense={playerRating.offense}
									defense={playerRating.defense}
									labels
								/>
								{#if market}
									<span class="profile-score-market">
										<span>Market {formatSigned(market.regular, 1)}{#if market.playoff !== null}{' · '}playoffs {formatSigned(market.playoff, 1)}{/if}</span>
										<MetricTooltip text={describeMarket(market.asOf)} label="About the market rating"><span class="info-dot" aria-hidden="true">i</span></MetricTooltip>
									</span>
								{/if}
								{#if !asOfDate && lastPlayed && lastPlayed !== finalDate}
									<span class="profile-score-date">Last played {formatAsOfDate(lastPlayed, { short: true })}</span>
								{/if}
							</div>
						</div>
					{/if}
					<div class="profile-actions">
						<a href="/compare?ids={nbaId}" class="btn compare-link" rel="nofollow">Compare this player</a>
						<a href="/assistant?chart={encodeURIComponent(`https://www.darko.app/trajectories?ids=${nbaId}`)}" class="btn">Explore in an assistant</a>
						{#if finalDate && data.hasWowy}
							<a href={wowyChartHref(nbaId)} class="btn">See his WOWY chart</a>
						{/if}
						{#if labTeam}
							<a href="/lab?a={labTeam}" class="btn compare-link">Open {labTeam} in the Roster Lab</a>
						{/if}
					</div>
				</header>
			{/if}

			<!-- The Shiny view's sidebar controls; the Modern view shows each over its chart. -->
			<div class="sidebar-controls">
				{@render talentTrendControl('talent-trend-select-sidebar')}
				<div class="sidebar-section">
					<p class="sidebar-label">Talent Percentiles</p>
					{@render percentilePresets()}
					{@render percentileCheckboxes()}
				</div>
			</div>
		</div>

		<div class="profile-content">
			{#if playerInfo}
				{#if sections.length > 1}
					<nav
						class="profile-jump"
						class:stuck={jumpStuck}
						bind:this={jumpNav}
						bind:offsetHeight={jumpHeight}
						aria-label="Sections of {playerInfo.player_name}'s page"
					>
						<span class="profile-jump-name" aria-hidden="true">{playerInfo.player_name}</span>
						{#each sections as section (section.id)}
							<a
								href="#{section.id}"
								class:active={activeSection === section.id}
								aria-current={activeSection === section.id ? 'location' : undefined}
							>
								{section.label}
							</a>
						{/each}
					</nav>
				{/if}

				<!-- The player's own numbers first (career, percentiles, box score), then the comparisons, then the money. -->
				<div class="chart-panel" id="career" data-shiny-surface="plot">
					<div class="panel-controls">
						{@render talentTrendControl('talent-trend-select')}
					</div>
					{#if awaitingHistory}
						<div class="history-pending" role="status">
							{#if releaseHistoryError}
								<p>{releaseHistoryError.message}</p>
								{#if releaseHistoryError.reload}
									<button type="button" class="btn btn-sm" onclick={() => location.reload()}>Reload</button>
								{:else}
									<button type="button" class="btn btn-sm" onclick={() => (releaseHistoryAttempt += 1)}>Retry</button>
								{/if}
							{:else}
								<div class="loading">Loading career history…</div>
							{/if}
						</div>
					{:else}
						<TalentTrendChart
							rows={historyRows}
							{talentType}
							playerName={playerInfo.player_name}
						/>
					{/if}
					{#if historyMeta.truncated}
						<p class="history-note">
							Showing the first {historyMeta.maxRows} rows of career history.
						</p>
					{/if}
				</div>

				{#if !percentileValues}
					<div class="chart-panel" data-shiny-surface="panel">
						<p class="percentile-notice">Active-player percentile data is temporarily unavailable.</p>
					</div>
				{:else}
					<div class="chart-panel" id="percentiles" data-shiny-surface="plot">
						<div class="panel-controls">
							<p class="sidebar-label">Talent Percentiles</p>
							{@render percentilePresets()}
							<details class="percentile-picker">
								<summary>Choose metrics ({selectedPercentileMetrics.length})</summary>
								{@render percentileCheckboxes()}
							</details>
						</div>
						<TalentPercentilesChart
							playerName={playerInfo.player_name}
							peers={peerLabel}
							date={percentileDate}
							{percentiles}
							selectedMetrics={selectedPercentileMetrics}
							rawValues={skillInfo}
							labels={SKILL_LABELS}
						/>
					</div>
				{/if}

				{#if boxScore}
					<section
						class="chart-panel comps-panel"
						id="box-score"
						data-shiny-surface="panel"
						aria-labelledby="box-score-title"
					>
						<header class="profile-section-header">
							<div>
								<p class="profile-section-kicker" data-shiny-role="editorial-kicker">Projections</p>
								<h2 id="box-score-title">Projected box score</h2>
								<p class="profile-section-lede">
									{#if boxScore.projected}
										DARKO's rest-of-season projections per 100 possessions, and per game at
										{boxScore.minutes.toFixed(1)} projected minutes when he plays and a pace of {boxScore.pace?.toFixed(1) ?? '—'}.
										{#if outNextGame}He is out for his next game.{/if}
									{:else}
										DARKO's per-100 projections. It projects no minutes for {playerInfo.player_name} right now,
										so there is no per-game line.
									{/if}
								</p>
							</div>
						</header>
						<ProjectedBoxScore box={boxScore} paceImpact={data.paceImpact} playerName={playerInfo.player_name} />
					</section>
				{/if}

				<!-- Comps come from today's ratings, so the Time Machine hides them. -->
				{#if comps.length > 0 && !asOfDate}
					<section
						class="chart-panel comps-panel"
						id="comps"
						data-shiny-surface="plot"
						aria-labelledby="comps-title"
					>
						<header class="profile-section-header">
							<div>
								<p class="profile-section-kicker" data-shiny-role="editorial-kicker">Historical comps</p>
								<h2 id="comps-title">Comps &amp; futures</h2>
								<p class="profile-section-lede">
									The ten most similar player-seasons since 1996-97 at the same age, and what
									happened to them next.
								</p>
								{#if compsLine}
									<p class="comps-summary">
										<strong>{compsLine.dpm} at age {compsLine.age}</strong> in {compsLine.season}{compsLine.inProgress ? ' so far' : ''}
										ranks <strong>{compsLine.rank} of {compsLine.count}</strong> age-{compsLine.age} seasons since 1996-97.
										{#if compsLine.closest}
											Closest match:
											<a href="/player/{compsLine.closest.id}">{compsLine.closest.name}</a>, {compsLine.closest.season}.
										{/if}
									</p>
								{/if}
							</div>
						</header>
						<CompsFutures {comps} history={historyRows} playerName={playerInfo.player_name} />
					</section>
				{/if}

				{#if currentComps.length > 0 && !asOfDate}
					<section class="chart-panel comps-panel" id="current-comps" data-shiny-surface="panel" aria-labelledby="current-comps-title">
						<header class="profile-section-header">
							<div>
								<p class="profile-section-kicker" data-shiny-role="editorial-kicker">Around the league</p>
								<h2 id="current-comps-title">Top 10 comps today</h2>
								<p class="profile-section-lede">
									Current players closest to {playerInfo.player_name}'s {isCurrentPlayer ? 'current' : 'latest recorded'} profile, by DARKO ratings, age and projected box-score style.
									{#if !isCurrentPlayer}Reference profile: {currentDate}.{/if}
								</p>
							</div>
						</header>
						<CurrentPlayerComps comps={currentComps} referenceId={nbaId} />
					</section>
				{/if}

				{#if seasonsTable.length > 0}
					<section
						class="chart-panel comps-panel"
						id="seasons"
						data-shiny-surface="panel"
						aria-labelledby="seasons-title"
					>
						<header class="profile-section-header">
							<div>
								<p class="profile-section-kicker" data-shiny-role="editorial-kicker">Career</p>
								<h2 id="seasons-title">Season by season</h2>
								<p class="profile-section-lede">DPM going into each season's last game, since 1996-97.</p>
							</div>
						</header>
						{#if data.lateClockShare && !asOfDate}
							<LateClockStrip share={data.lateClockShare} playerName={playerInfo.player_name} />
						{/if}
						<SeasonBySeason rows={seasonsTable} playerName={playerInfo.player_name} />
					</section>
				{/if}

				{#if showContract}
					<section
						class="chart-panel comps-panel"
						id="contract"
						data-shiny-surface="panel"
						aria-labelledby="contract-title"
					>
						<header class="profile-section-header">
							<div>
								<p class="profile-section-kicker" data-shiny-role="editorial-kicker">Value</p>
								<h2 id="contract-title">Contract &amp; longevity</h2>
								<p class="profile-section-lede">
									DARKO's fair salary from projected wins against {playerInfo.player_name}'s salary,
									and the odds of still being on an NBA roster in each coming season.
								</p>
							</div>
						</header>
						<div class="contract-body" class:contract-body--tiles-only={!showLongevity}>
							{#if contract.length > 0}
								<dl class="contract-tiles">
									{#each contract as tile (tile.key)}
										<div class="contract-tile">
											<dt>{tile.label}</dt>
											<dd class="contract-value contract-value--{tile.tone ?? 'plain'}">{tile.value}</dd>
											<dd class="contract-note">{tile.note}</dd>
										</div>
									{/each}
								</dl>
							{/if}
							{#if showLongevity}
								<div class="contract-chart">
									<LongevityCareerLengthChart player={longevityPlayer} />
									{#if data.careerArc}
										<p class="career-arc-link-row">
											<span>
												Career Projections ({data.careerArcMeta?.modelVersion ?? 'Beta'}):
												<strong>{data.careerArc.remaining_qual_seasons?.toFixed(1) ?? '—'}</strong> expected qualifying seasons.
											</span>
											<a href="/career-projections?player={nbaId}">Open Career Projections &rarr;</a>
										</p>
									{/if}
								</div>
							{/if}
						</div>
					</section>
				{/if}

				{#if showOutlook}
					{#key nbaId}
						<CareerArcsProfile playerKey={data.careerArc.player_key} metadata={data.careerArcMeta} />
					{/key}
				{/if}

			{/if}
		</div>
	</div>
</div>

<style>
	/* Search, then the player's header, then the sections, each the page's full width. The Shiny
	   view lays the same tree out as its sidebar (src/shiny-view.css). */
	.profile-layout {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 20px 0 64px;
	}

	.profile-sidebar {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.profile-search {
		align-self: flex-end;
		width: min(100%, 360px);
	}

	/* The sidebar's own label and controls are for the Shiny view. */
	.profile-search .sidebar-label,
	.sidebar-controls {
		display: none;
	}

	/* The photo, who the player is, the rating on the right, and the actions under the name. */
	.profile-header {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		grid-template-areas:
			'photo id score'
			'photo actions score';
		align-items: center;
		gap: 10px 28px;
		padding-bottom: 20px;
		border-bottom: 1px solid var(--border);
	}

	.profile-headshot {
		grid-area: photo;
	}

	.profile-headshot .headshot-img {
		display: block;
		width: 164px;
		height: 120px;
		object-fit: cover;
		object-position: top;
		border-radius: var(--radius);
		background: var(--bg-elevated);
	}

	.profile-headshot .headshot-placeholder {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 120px;
		height: 120px;
		border-radius: 50%;
		background: var(--bg-elevated);
		color: var(--text-muted);
		font-size: 36px;
		font-weight: 700;
	}

	.profile-id {
		grid-area: id;
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		align-self: end;
	}

	.player-title {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.player-title h1 {
		min-width: 0;
		font-family: var(--font-display);
		font-size: clamp(32px, 3.2vw, 44px);
		font-weight: 800;
		font-stretch: 116%;
		letter-spacing: -0.015em;
		line-height: 1.05;
		color: var(--text);
		text-wrap: balance;
	}

	/* Team and position read as the line over the name. */
	.player-meta {
		order: -1;
		color: var(--text-muted);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.player-status {
		font-size: 12px;
		font-weight: 700;
		color: var(--negative);
	}

	.player-detail {
		font-size: 13px;
		color: var(--text-secondary);
	}

	.profile-actions {
		grid-area: actions;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-self: start;
	}

	.profile-score {
		grid-area: score;
		display: grid;
		justify-items: end;
		gap: 6px;
		text-align: right;
	}

	.profile-score-label {
		color: var(--text-muted);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.profile-score-value {
		font-family: var(--font-display);
		font-size: clamp(52px, 5vw, 64px);
		font-weight: 800;
		font-stretch: 116%;
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.02em;
		line-height: 0.9;
		color: var(--text);
	}

	.profile-score-split {
		display: grid;
		justify-items: end;
		gap: 6px;
		font-size: 13px;
	}

	.profile-score-split :global(.od-bar) {
		width: 180px;
	}

	.profile-score-date {
		color: var(--text-muted);
		font-size: 12px;
	}

	/* Experimental, so a quiet line under DARKO's own rating. */
	.profile-score-market {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-muted);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	.profile-score-note {
		color: var(--time-text);
		font-size: 13px;
		font-weight: 600;
	}

	/* With the Time Machine set, the date the rating is from, in its colour. */
	.profile-asof {
		color: var(--time-text);
		text-transform: none;
		letter-spacing: 0;
	}

	/* Today's rank on the board, beside the DPM label. */
	.profile-rank {
		color: var(--text-secondary);
		font-variant-numeric: tabular-nums;
		text-transform: none;
		letter-spacing: 0;
	}

	.sidebar-section {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.sidebar-label {
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--text-muted);
	}

	.sidebar-select {
		width: 100%;
		padding: 8px 12px;
		background: var(--bg-elevated);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		color: var(--text);
		font-family: var(--font-sans);
		font-size: 13px;
		outline: none;
		cursor: pointer;
	}

	.sidebar-select:focus {
		border-color: var(--accent);
	}

	/* Over a chart, the controls that change it. */
	.panel-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 14px;
		margin-bottom: 8px;
	}

	.panel-controls .talent-trend-control {
		flex-direction: row;
		align-items: center;
		gap: 10px;
	}

	.panel-controls .talent-trend-control .sidebar-select {
		width: auto;
		min-width: 160px;
		padding: 6px 10px;
	}

	/* Ratings or the ten skills in one click; the boxes fine-tune either. */
	.percentile-presets {
		display: grid;
		grid-template-columns: 1fr 1fr;
		margin: 2px 0 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		overflow: hidden;
	}

	.panel-controls .percentile-presets {
		min-width: 190px;
		margin: 0;
	}

	.percentile-presets button {
		padding: 6px 8px;
		border: 0;
		background: var(--bg-surface);
		color: var(--text-secondary);
		font-family: var(--font-sans);
		font-size: 12px;
		font-weight: 650;
		cursor: pointer;
	}

	.percentile-presets button + button {
		border-left: 1px solid var(--border);
	}

	.percentile-presets button.active {
		background: color-mix(in srgb, var(--accent) 12%, var(--bg-surface));
		color: var(--text);
	}

	.percentile-presets button:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}

	.percentile-checkboxes,
	.percentile-group-options {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.percentile-group {
		margin-top: 6px;
		color: var(--text-muted);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	/* 25px to tap in the same room: the padding reaches into the 6px gap between rows. */
	.checkbox-label {
		display: flex;
		align-items: center;
		gap: 8px;
		padding-block: 3px;
		margin-block: -3px;
		font-size: 13px;
		color: var(--text-secondary);
		cursor: pointer;
	}

	.checkbox-label input[type='checkbox'] {
		accent-color: var(--accent);
	}

	/* Every metric, by group, one click away and out of the way until wanted. */
	.percentile-picker[open] {
		flex-basis: 100%;
	}

	.percentile-picker summary {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 30px;
		padding: 0 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 650;
		list-style: none;
		cursor: pointer;
	}

	.percentile-picker summary::-webkit-details-marker {
		display: none;
	}

	.percentile-picker summary::after {
		content: '▾';
		font-size: 10px;
	}

	.percentile-picker[open] summary::after {
		content: '▴';
	}

	.percentile-picker summary:hover,
	.percentile-picker summary:focus-visible {
		border-color: var(--accent);
		color: var(--text);
	}

	.percentile-picker .percentile-checkboxes {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
		gap: 4px 24px;
		margin-top: 10px;
		padding: 4px 14px 12px;
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-sm);
	}

	.profile-content {
		display: flex;
		flex-direction: column;
		gap: 20px;
		min-width: 0;
	}

	.chart-panel {
		background: var(--bg-surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: 18px 20px;
		/* The jump menu's links land with the heading clear of the sticky nav. */
		scroll-margin-top: calc(var(--nav-sticky-offset, 64px) + var(--section-clearance, 16px));
	}

	/* The jump menu: one quiet row of links to the sections this player's page shows. It stays
	   under the site's bar as the page scrolls, marks the section in view and, once the header
	   has gone by, names the player. Section headings land clear of both. */
	.player-profile-page {
		--section-clearance: calc(var(--jump-height) + 16px);
	}

	.profile-jump {
		position: sticky;
		top: var(--nav-sticky-offset, 64px);
		z-index: 20;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px;
		margin: -8px 0 -4px -10px;
		padding: 4px 0;
		background: var(--bg);
	}

	.profile-jump.stuck {
		box-shadow: 0 1px 0 var(--border);
	}

	.profile-jump-name {
		display: none;
	}

	.profile-jump.stuck .profile-jump-name {
		display: inline-block;
		max-width: 15rem;
		margin-right: 6px;
		padding: 5px 12px 5px 10px;
		border-right: 1px solid var(--border);
		overflow: hidden;
		color: var(--text);
		font-family: var(--font-display);
		font-size: 14px;
		font-weight: 800;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.profile-jump a {
		padding: 6px 10px;
		border-radius: var(--radius-sm);
		color: var(--text-secondary);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
	}

	.profile-jump a:hover,
	.profile-jump a:focus-visible {
		background: var(--bg-hover);
		color: var(--text);
	}

	.profile-jump a.active {
		background: var(--bg-hover);
		color: var(--text);
		box-shadow: inset 0 -2px 0 var(--accent);
	}

	/* The Shiny view keeps its sidebar layout, with the links where they sit. */
	:global(:root[data-view='shiny']) .player-profile-page {
		--section-clearance: 16px;
	}

	:global(:root[data-view='shiny']) .profile-jump {
		position: static;
	}

	:global(:root[data-view='shiny']) .profile-jump.stuck {
		box-shadow: none;
	}

	:global(:root[data-view='shiny']) .profile-jump.stuck .profile-jump-name {
		display: none;
	}

	.comps-summary {
		margin-top: 8px;
		color: var(--text-secondary);
		font-size: 13px;
		line-height: 1.5;
	}

	.comps-summary strong {
		color: var(--text);
		font-variant-numeric: tabular-nums;
	}

	.comps-summary a {
		color: var(--accent);
		font-weight: 650;
	}

	.comps-summary a:hover {
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	/* Contract & longevity: the figures beside the roster-odds chart. */
	.contract-body {
		display: grid;
		grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
		gap: 24px;
		align-items: start;
	}

	.contract-body--tiles-only {
		grid-template-columns: minmax(0, 1fr);
	}

	.contract-tiles {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 10px;
	}

	.contract-body--tiles-only .contract-tiles {
		grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
	}

	.contract-tile {
		display: grid;
		gap: 2px;
		padding: 10px 12px;
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-sm);
		background: var(--bg);
	}

	.contract-tile dt {
		color: var(--text-secondary);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	.contract-value {
		color: var(--text);
		font-family: var(--font-display);
		font-size: 21px;
		font-weight: 750;
		font-stretch: 106%;
		font-variant-numeric: tabular-nums;
	}

	.contract-value--up {
		color: var(--positive, var(--text));
	}

	.contract-value--down {
		color: var(--negative, var(--text));
	}

	.contract-note {
		color: var(--text-muted);
		font-size: 12px;
	}

	.contract-chart {
		min-width: 0;
	}

	.career-arc-link-row {
		margin: 8px 0 0;
		font-size: 12.5px;
		color: var(--text-secondary);
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}

	.career-arc-link-row a {
		color: var(--accent);
		font-weight: 500;
		text-decoration: none;
	}

	.career-arc-link-row a:hover {
		text-decoration: underline;
	}

	.history-pending {
		display: grid;
		place-items: center;
		gap: 10px;
		min-height: 400px;
		color: var(--text-muted);
		text-align: center;
	}

	.history-pending p {
		margin: 0;
	}

	.percentile-notice {
		color: var(--text-muted);
		font-size: 13px;
	}

	.history-note {
		margin-top: 12px;
		color: var(--text-muted);
		font-size: 12px;
	}

	.comps-panel {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
		/* Ask DARKO links to #comps; the heading clears the sticky nav. */
		scroll-margin-top: calc(var(--nav-sticky-offset, 64px) + var(--section-clearance, 16px));
	}

	.profile-section-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
	}

	.profile-section-kicker {
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.profile-section-header h2 {
		font-size: 17px;
		font-weight: 750;
		letter-spacing: -0.01em;
		color: var(--text);
	}

	.profile-section-lede {
		max-width: 76ch;
		margin-top: 4px;
		font-size: 13px;
		color: var(--text-secondary);
	}

	@media (max-width: 900px) {
		.contract-body {
			grid-template-columns: minmax(0, 1fr);
		}

		.contract-tiles {
			grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
		}

		/* The rating moves under the name: the number, then its offense and defense beside it. */
		.profile-header {
			grid-template-columns: auto minmax(0, 1fr);
			grid-template-areas:
				'photo id'
				'photo actions'
				'score score';
		}

		.profile-score {
			grid-template-columns: auto minmax(0, 1fr);
			grid-template-areas:
				'label label'
				'value split';
			align-items: center;
			justify-items: start;
			column-gap: 18px;
			text-align: left;
		}

		.profile-score-label {
			grid-area: label;
		}

		.profile-score-value {
			grid-area: value;
		}

		.profile-score-split {
			grid-area: split;
			justify-items: start;
		}
	}

	@media (max-width: 768px) {
		.profile-layout {
			padding: 16px 0 48px;
		}

		.profile-search {
			align-self: stretch;
			width: auto;
		}

		.profile-section-header {
			flex-direction: column;
		}
	}

	@media (max-width: 560px) {
		.profile-header {
			grid-template-areas:
				'photo id'
				'score score'
				'actions actions';
			gap: 12px 14px;
		}

		.profile-headshot .headshot-img {
			width: 92px;
			height: 67px;
		}

		.profile-headshot .headshot-placeholder {
			width: 64px;
			height: 64px;
			font-size: 22px;
		}

		.player-title h1 {
			font-size: 28px;
			font-stretch: 104%;
		}

		.profile-score-value {
			font-size: 44px;
			font-stretch: 108%;
		}

		.profile-actions .btn {
			flex: 1 1 auto;
		}
	}

	@media (max-width: 768px), (max-height: 500px) {
		/* One row of section links that scrolls sideways rather than three rows of them. */
		.profile-jump {
			flex-wrap: nowrap;
			margin-right: -16px;
			padding-right: 16px;
			overflow-x: auto;
			scrollbar-width: none;
		}

		.profile-jump::-webkit-scrollbar {
			display: none;
		}

		/* No room for the name beside the links; the site's bar names the page. */
		.profile-jump.stuck .profile-jump-name {
			display: none;
		}
	}
</style>
