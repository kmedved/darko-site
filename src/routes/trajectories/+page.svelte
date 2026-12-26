<script>
	import AllPlayerSearch from '$lib/components/AllPlayerSearch.svelte';
	import TrajectoryChart from '$lib/components/TrajectoryChart.svelte';
	import SocialMetadata from '$lib/components/SocialMetadata.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import StatTile from '$lib/components/StatTile.svelte';
	import {
		apiPlayerHistory,
		apiActivePlayers,
		apiWowyPlayerHistory,
		apiWowyPublication
	} from '$lib/api.js';
	import { formatAsOfDate } from '$lib/utils/timeMachine.js';
	import { HISTORY_FETCH_CONCURRENCY, settleWithConcurrency } from '$lib/utils/settleWithConcurrency.js';
	import { MAX_NEWS_PLAYERS } from '$lib/utils/trending.js';
	import {
		computeSeasonX,
		computeSeasonAgeX,
		computeSeasonXFromEndYear,
		getSeasonStartYear,
		formatSeasonLabel,
	} from '$lib/utils/seasonUtils.js';
	import {
		formatFixed,
		formatMillions,
		formatPercent,
		formatSignedMetric,
		getMetricDisplayLabel
	} from '$lib/utils/csvPresets.js';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { getContext } from 'svelte';
	import { DISPLAY_VIEW_CONTEXT } from '$lib/displayMode.js';
	import { getSeriesColor } from '$lib/utils/chartTheme.js';
	import { isWowyPlayerId } from '$lib/utils/wowyPlayerId.js';
	import { readCareerQuery, writeCareerQuery, careerChartLinks, CAREER_METRICS, MAX_CHART_PLAYERS } from '$lib/utils/careerChartSpec.js';
	import { filterCareerRows, isPlayedGame } from '$lib/utils/careerChartData.js';

	let { data } = $props();

	let selectedPlayers = $state([]);
	let timeScale = $state('games');
	let talentType = $state('dpm');
	let pendingLoads = $state(0);
	let loading = $derived(pendingLoads > 0);
	let error = $state(null);
	let initialLoadDone = $state(false);
	let yAxisMin = $state(null);
	let yAxisMax = $state(null);
	let rangeFilterMin = $state(null);
	let rangeFilterMax = $state(null);
	let dateFrom = $state(null);
	let dateTo = $state(null);
	let customChartTitle = $state('');
	let showPoints = $state(true);
	let smoothLines = $state(true);
	let bandwidth = $state(null);
	let linkedColors = $state({});
	let exportSettings = $state({ format: 'wide', annotations: [], at: null });
	let prevTalentType = $state('dpm');
	let prevTimeScale = $state('games');
	let chartOptionsOpen = $state(false);
	let wowyPublication = $state(null);
	let wowyPublicationRequested = false;
	const displayMode = getContext(DISPLAY_VIEW_CONTEXT) ?? { view: 'modern' };
	const historyLoads = new Map();
	const STARTER_PLAYERS = [
		{ nbaId: 203999, label: 'Nikola Jokic', detail: 'Modern peak big' },
		{ nbaId: 1641705, label: 'Victor Wembanyama', detail: 'Early career rise' },
		{ nbaId: 2544, label: 'LeBron James', detail: 'Full career arc' },
		{ nbaId: 201939, label: 'Stephen Curry', detail: 'Shooting prime' }
	];
	// The players in today's news (src/lib/utils/trending.js), which the page opens on while current.
	const newsPlayers = $derived(data?.newsPlayers ?? []);
	const starterPlayerById = $derived(
		new Map([...STARTER_PLAYERS, ...newsPlayers].map((player) => [player.nbaId, player]))
	);
	const moreStarters = $derived(
		STARTER_PLAYERS.filter((starter) => !selectedPlayers.some((player) => player.nba_id === starter.nbaId))
	);
	// Why each player on the chart is in the news, in the chart's order and colors.
	const newsNotes = $derived(
		selectedPlayers.flatMap((player, index) => {
			const detail = newsPlayers.find((entry) => entry.nbaId === player.nba_id)?.detail;
			if (!detail) return [];
			const color = linkedColors[player.nba_id] || getSeriesColor(index, displayMode.view);
			return [{ nba_id: player.nba_id, name: player.player_name, color, detail }];
		})
	);

	$effect(() => {
		if (talentType !== prevTalentType) {
			prevTalentType = talentType;
			yAxisMin = null;
			yAxisMax = null;
		}
	});

	$effect(() => {
		if (timeScale !== prevTimeScale) {
			prevTimeScale = timeScale;
			rangeFilterMin = null;
			rangeFilterMax = null;
		}
	});

	function handleYMinChange(e) {
		const v = parseFloat(e.target.value);
		yAxisMin = Number.isFinite(v) ? v : null;
	}

	function handleYMaxChange(e) {
		const v = parseFloat(e.target.value);
		yAxisMax = Number.isFinite(v) ? v : null;
	}

	// A span outside (0, 1] is not a LOESS span; treat it as blank so the preset applies and
	// share links, social cards and the assistant handoff stay valid.
	function handleBandwidthChange(e) {
		const v = parseFloat(e.target.value);
		bandwidth = Number.isFinite(v) && v > 0 && v <= 1 ? v : null;
	}

	function handleRangeMinChange(e) {
		const v = parseFloat(e.target.value);
		rangeFilterMin = Number.isFinite(v) ? v : null;
	}

	function handleRangeMaxChange(e) {
		const v = parseFloat(e.target.value);
		rangeFilterMax = Number.isFinite(v) ? v : null;
	}

	const PERCENT_METRICS = new Set(['tr_fg3_pct', 'tr_ft_pct', 'x_fg_pct', 'x_fg3_pct', 'x_ft_pct']);
	const MONEY_METRICS = new Set(['sal_market_fixed']);
	const SIGNED_METRICS = new Set([
		'dpm',
		'o_dpm',
		'd_dpm',
		'box_dpm',
		'box_odpm',
		'box_ddpm',
		'on_off_dpm',
		'on_off_odpm',
		'on_off_ddpm',
		'bayes_rapm_total',
		'bayes_rapm_off',
		'bayes_rapm_def',
		'market_rating',
		'wowy_rapm',
		'wowy_orapm',
		'wowy_drapm'
	]);
	const WOWY_METRICS = new Set(['wowy_rapm', 'wowy_orapm', 'wowy_drapm']);

	const ROLLING_WINDOW_SIZE = 10;

	const talentTypes = [
		{ key: 'dpm', label: 'DARKO DPM' },
		{ key: 'o_dpm', label: 'Offense' },
		{ key: 'd_dpm', label: 'Defense' },
		{ key: 'box_dpm', label: 'Box DPM' },
		{ key: 'box_odpm', label: 'Box offense' },
		{ key: 'box_ddpm', label: 'Box defense' },
		{ key: 'on_off_dpm', label: 'On/Off DPM' },
		{ key: 'bayes_rapm_total', label: 'RAPM' },
		{ key: 'market_rating', label: 'Market' },
		{ key: 'wowy_rapm', label: 'WOWY RAPM' },
		{ key: 'wowy_orapm', label: 'WOWY O-RAPM' },
		{ key: 'wowy_drapm', label: 'WOWY D-RAPM' },
		{ key: 'x_pts_100', label: 'Pts per 100' },
		{ key: 'x_ast_100', label: 'Ast per 100' },
		{ key: 'x_fg_pct', label: 'FG%' },
		{ key: 'x_fg3_pct', label: '3P%' },
		{ key: 'x_ft_pct', label: 'FT%' },
		{ key: 'x_minutes', label: 'MPG' },
		{ key: 'x_pace', label: 'Pace' },
		{ key: 'sal_market_fixed', label: 'Fair Salary' }
	];

	const timeScaleOptions = [
		{ key: 'games', label: 'Games' },
		{ key: 'age', label: 'Age' },
		{ key: 'season-age', label: 'Season age' },
		{ key: 'seasons', label: 'Seasons' }
	];

	const selectedMetricLabel = $derived(getMetricDisplayLabel(talentType));
	const isWowyMetric = $derived(WOWY_METRICS.has(talentType));
	const chartTitle = $derived(
		customChartTitle || (isWowyMetric
			? `Career ${selectedMetricLabel} Progression`
			: `DARKO Career ${selectedMetricLabel} Progression`)
	);
	const wowyPublicationLabel = $derived(
		wowyPublication?.data_through
			? `Data through ${formatAsOfDate(wowyPublication.data_through, { short: true })} · Version ${wowyPublication.publication_id.split('-').at(-1).slice(0, 8)}`
			: null
	);

	function rowsForPlayer(player) {
		return isWowyMetric ? (player.wowyRows || []) : (player.rows || []);
	}

	const availableSeasons = $derived.by(() => {
		const years = new Set();
		for (const p of selectedPlayers) {
			for (const row of rowsForPlayer(p)) {
				// A DARKO carrier row after the last game must not offer a season not yet played.
				if (!isWowyMetric && !isPlayedGame(row)) continue;
				const y = isWowyMetric
					? Number.parseInt(row.season, 10) - 1
					: getSeasonStartYear(row.date);
				if (y != null) years.add(y);
			}
		}
		return [...years].sort((a, b) => a - b);
	});

	const rangeLabel = $derived(
		timeScale === 'seasons' ? 'Season Range' : timeScale === 'season-age' ? 'Season Age Range' : timeScale === 'age' ? 'Age Range' : 'Games Range'
	);

	const showRangeFilter = $derived(
		selectedPlayers.length > 0 &&
		(timeScale === 'seasons'
			? availableSeasons.length > 1
			: selectedPlayers.some((p) => rowsForPlayer(p).length > 0))
	);

	// A shared link can set these while the Advanced fold stays closed, so its summary says how many are on.
	const advancedSetCount = $derived(
		[yAxisMin, yAxisMax, bandwidth, rangeFilterMin, rangeFilterMax].filter((value) => value != null).length
	);

	const chartData = $derived(
		selectedPlayers.map((p, index) => {
			// DARKO rows also carry rating states for missed, scheduled and offseason dates; only
			// played games are plotted, so no axis runs past a player's last game. Every WOWY
			// row is a game played.
			let rows = isWowyMetric ? rowsForPlayer(p) : rowsForPlayer(p).filter(isPlayedGame);
			// Position the complete played history so range/date crops do not stretch a season.
			if (timeScale === 'season-age') rows = computeSeasonAgeX(rows);
			if (!isWowyMetric && (dateFrom || dateTo)) rows = filterCareerRows(rows, { scale: timeScale, from: dateFrom, to: dateTo });
			if (rangeFilterMin != null || rangeFilterMax != null) {
				rows = rows.filter((row) => {
					let val;
					if (timeScale === 'seasons') {
						val = isWowyMetric
							? Number.parseInt(row.season, 10) - 1
							: getSeasonStartYear(row.date);
					} else if (timeScale === 'season-age') {
						// Whole season ages, so a range never splits a season's column.
						val = row._seasonAge;
					} else if (timeScale === 'age') {
						val = Number.parseFloat(row.age);
					} else {
						val = gameX(row);
					}
					if (val == null || !Number.isFinite(val)) return false;
					if (rangeFilterMin != null && val < rangeFilterMin) return false;
					if (rangeFilterMax != null && val > rangeFilterMax) return false;
					return true;
				});
			}
			if (timeScale === 'seasons') {
				rows = isWowyMetric ? computeSeasonXFromEndYear(rows) : computeSeasonX(rows);
			} else if (timeScale === 'games') {
				rows = rows.flatMap((row) => {
					const x = gameX(row);
					return x === null ? [] : [{ ...row, _gameX: x }];
				});
			}
			return { ...p, color: linkedColors[p.nba_id] || getSeriesColor(index, displayMode.view), rows };
		})
	);
	const hasChartRows = $derived(chartData.some((player) => player.rows.length > 0));

	const excludeIds = $derived(selectedPlayers.map((p) => p.nba_id));
	const metricPoints = $derived.by(() => buildMetricPoints(chartData));
	const rollingSummaries = $derived.by(() => buildRollingSummaries(chartData));
	const trajectoryStats = $derived.by(() => buildTrajectoryStats());

	function formatInteger(value) {
		const n = Number.parseFloat(value);
		if (!Number.isFinite(n)) return '-';
		return Math.round(n).toLocaleString();
	}

	function formatMetricValue(value, decimals = 2) {
		if (MONEY_METRICS.has(talentType)) return formatMillions(value);
		if (PERCENT_METRICS.has(talentType)) return formatPercent(value);
		if (SIGNED_METRICS.has(talentType)) return formatSignedMetric(value, decimals);
		return formatFixed(value, decimals);
	}

	function valueFromRow(row) {
		const value = Number.parseFloat(row?.[talentType]);
		return Number.isFinite(value) ? value : null;
	}

	// Games are games played: DARKO's rows carry game_num (null on a day the player sat out, a
	// forecast or an offseason row; career_game_num counts those too), and every WOWY row is a
	// game played, its career_game_num the count.
	function gameX(row) {
		const value = Number.parseFloat(isWowyMetric ? row?.career_game_num : row?.game_num);
		return Number.isFinite(value) ? value : null;
	}

	function xFromRow(row) {
		if (timeScale === 'season-age') {
			const value = Number.parseFloat(row?._seasonAgeX);
			return Number.isFinite(value) ? value : null;
		}
		if (timeScale === 'seasons') {
			const value = Number.parseFloat(row?._seasonX);
			return Number.isFinite(value) ? value : null;
		}
		if (timeScale === 'age') {
			const value = Number.parseFloat(row?.age);
			return Number.isFinite(value) ? value : null;
		}
		return gameX(row);
	}

	function buildMetricPoints(players) {
		return players.flatMap((player) =>
			(player.rows || [])
				.map((row) => {
					const value = valueFromRow(row);
					const x = xFromRow(row);
					if (value == null || x == null) return null;
					return { player, row, value, x };
				})
				.filter(Boolean)
		);
	}

	// Ten games played in a row, whatever the chart's scale.
	function buildRollingSummaries(players) {
		const summaries = [];

		for (const player of players) {
			const points = (player.rows || [])
				.map((row) => {
					const value = valueFromRow(row);
					const game = gameX(row);
					if (value == null || game == null) return null;
					return { value, game };
				})
				.filter(Boolean)
				.sort((a, b) => a.game - b.game);

			if (points.length < ROLLING_WINDOW_SIZE) continue;

			for (let index = 0; index <= points.length - ROLLING_WINDOW_SIZE; index += 1) {
				const window = points.slice(index, index + ROLLING_WINDOW_SIZE);
				const average = window.reduce((sum, point) => sum + point.value, 0) / ROLLING_WINDOW_SIZE;
				summaries.push({ player, value: average });
			}
		}

		return summaries;
	}

	function standardDeviation(values) {
		if (values.length < 2) return null;
		const average = values.reduce((sum, value) => sum + value, 0) / values.length;
		const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length;
		return Math.sqrt(variance);
	}

	function bestBy(items, getValue) {
		return items.reduce((best, item) => {
			if (!best || getValue(item) > getValue(best)) return item;
			return best;
		}, null);
	}

	function worstBy(items, getValue) {
		return items.reduce((worst, item) => {
			if (!worst || getValue(item) < getValue(worst)) return item;
			return worst;
		}, null);
	}

	function mostConsistentPlayer(players) {
		const playerStats = players
			.map((player) => {
				const values = (player.rows || [])
					.filter((row) => gameX(row) != null)
					.map(valueFromRow)
					.filter((value) => value != null);
				const deviation = standardDeviation(values);
				return deviation == null ? null : { player, deviation };
			})
			.filter(Boolean);

		return worstBy(playerStats, (entry) => entry.deviation);
	}

	function buildTrajectoryStats() {
		// Over games played: in Age and Seasons the chart also draws the days between.
		const gamePoints = metricPoints.filter((point) => gameX(point.row) != null);
		const peakPoint = bestBy(gamePoints, (point) => point.value);
		const lowPoint = worstBy(gamePoints, (point) => point.value);
		const bestRolling = bestBy(rollingSummaries, (summary) => summary.value);
		const worstRolling = worstBy(rollingSummaries, (summary) => summary.value);
		const consistent = mostConsistentPlayer(chartData);

		return [
			{
				label: 'Games Played',
				value: formatInteger(gamePoints.length),
				detail: selectedPlayers.length > 1 ? 'All players' : isWowyMetric ? 'In the WOWY data' : 'Since 1996-97'
			},
			{
				label: `Peak ${selectedMetricLabel}`,
				value: peakPoint ? formatMetricValue(peakPoint.value) : '-',
				detail: peakPoint?.player?.player_name || '-'
			},
			{
				label: `Low ${selectedMetricLabel}`,
				value: lowPoint ? formatMetricValue(lowPoint.value) : '-',
				detail: lowPoint?.player?.player_name || '-'
			},
			{
				label: `Best ${ROLLING_WINDOW_SIZE}-Game ${selectedMetricLabel}`,
				value: bestRolling ? formatMetricValue(bestRolling.value) : '-',
				detail: bestRolling?.player?.player_name || '-'
			},
			{
				label: `Worst ${ROLLING_WINDOW_SIZE}-Game ${selectedMetricLabel}`,
				value: worstRolling ? formatMetricValue(worstRolling.value) : '-',
				detail: worstRolling?.player?.player_name || '-'
			},
			{
				label: 'Most Consistent (Std Dev)',
				value: consistent ? formatFixed(consistent.deviation, 2) : '-',
				detail: consistent?.player?.player_name || '-'
			}
		];
	}

	function isPlayerIdForHistory(nbaId, kind) {
		return kind === 'wowy'
			? isWowyPlayerId(nbaId)
			: Number.isInteger(nbaId) && nbaId > 0;
	}

	function addPlayerShell(player, historyKind = null) {
		const nbaId = Number.parseInt(player?.nba_id ?? player?.nbaId, 10);
		const kind = historyKind ?? (isWowyMetric ? 'wowy' : 'darko');
		if (!isPlayerIdForHistory(nbaId, kind)) return false;
		if (selectedPlayers.some((entry) => entry.nba_id === nbaId)) return false;

		selectedPlayers = [
			...selectedPlayers,
			{
				nba_id: nbaId,
				player_name: player?.player_name || player?.label || `Player ${nbaId}`,
				team_name: player?.team_name || null,
				color: getSeriesColor(selectedPlayers.length, displayMode.view),
				rows: [],
				darkoLoaded: false,
				wowyRows: [],
				wowyLoaded: false
			}
		];
		return true;
	}

	async function loadHistory(nbaId, kind) {
		if (!isPlayerIdForHistory(nbaId, kind)) return [];
		const player = selectedPlayers.find((entry) => entry.nba_id === nbaId);
		if (!player) return [];
		const loadedKey = kind === 'wowy' ? 'wowyLoaded' : 'darkoLoaded';
		const rowsKey = kind === 'wowy' ? 'wowyRows' : 'rows';
		if (player[loadedKey]) return player[rowsKey] || [];

		const requestKey = `${kind}:${nbaId}`;
		if (historyLoads.has(requestKey)) return historyLoads.get(requestKey);

		pendingLoads += 1;
		const request = (async () => {
			const rows = kind === 'wowy'
				? await apiWowyPlayerHistory(nbaId)
				: await apiPlayerHistory(nbaId, { full: true, view: 'trajectory' });
			const first = rows[0];
			selectedPlayers = selectedPlayers.map((entry) =>
				entry.nba_id === nbaId
					? {
						...entry,
						[rowsKey]: rows,
						[loadedKey]: true,
						player_name: first?.player_name || entry.player_name,
						team_name: first?.team_name || entry.team_name
					}
					: entry
			);
			return rows;
		})().finally(() => {
			historyLoads.delete(requestKey);
			pendingLoads = Math.max(0, pendingLoads - 1);
		});
		historyLoads.set(requestKey, request);
		return request;
	}

	async function ensureSelectedHistories(kind) {
		const playersToLoad = selectedPlayers.filter((player) =>
			isPlayerIdForHistory(player.nba_id, kind) &&
			(kind === 'wowy' ? !player.wowyLoaded : !player.darkoLoaded)
		);
		if (playersToLoad.length === 0) return;

		const results = await settleWithConcurrency(playersToLoad, HISTORY_FETCH_CONCURRENCY, (player) =>
			loadHistory(player.nba_id, kind)
		);
		const failed = results.find((result) => result.status === 'rejected');
		if (failed) error = failed.reason?.message || `Failed to load ${kind.toUpperCase()} history`;
	}

	async function loadWowyPublication() {
		if (wowyPublicationRequested) return;
		wowyPublicationRequested = true;
		try {
			wowyPublication = await apiWowyPublication();
		} catch (publicationError) {
			wowyPublicationRequested = false;
			error = publicationError?.message || 'Failed to load WOWY publication metadata';
		}
	}

	async function preloadPlayersById(idList, historyKind = null) {
		if (!Array.isArray(idList) || idList.length === 0) return;
		const kind = historyKind ?? (isWowyMetric ? 'wowy' : 'darko');
		const uniqueIds = [...new Set(
			idList
				.map((id) => Number.parseInt(id, 10))
				.filter((id) => isPlayerIdForHistory(id, kind))
		)];
		for (const nbaId of uniqueIds) {
			addPlayerShell({ nba_id: nbaId, label: starterPlayerById.get(nbaId)?.label }, kind);
		}

		// A few at a time: a shared link can name many players (#945).
		const results = await settleWithConcurrency(uniqueIds, HISTORY_FETCH_CONCURRENCY, (nbaId) =>
			loadHistory(nbaId, kind)
		);
		for (const [index, result] of results.entries()) {
			if (result.status === 'rejected') {
				error = error || result.reason?.message || `Failed to load player ${uniqueIds[index]}`;
			}
		}
	}

	// Load players from URL params on mount
	$effect(() => {
		if (initialLoadDone) return;
		const requestedMetric = $page.url.searchParams.get('metric');
		const requestedScale = $page.url.searchParams.get('scale');
		if (talentTypes.some((option) => option.key === requestedMetric)) {
			talentType = requestedMetric;
		}
		if (timeScaleOptions.some((option) => option.key === requestedScale)) {
			timeScale = requestedScale;
		}

		const restored = readCareerQuery($page.url.searchParams);
		prevTalentType = talentType;
		prevTimeScale = timeScale;
		rangeFilterMin = restored.min;
		rangeFilterMax = restored.max;
		dateFrom = restored.from;
		dateTo = restored.to;
		yAxisMin = restored.ymin;
		yAxisMax = restored.ymax;
		customChartTitle = restored.title;
		exportSettings = { format: restored.format, annotations: restored.annotations, at: restored.at };
		showPoints = restored.points;
		smoothLines = restored.smooth;
		bandwidth = restored.bandwidth;
		linkedColors = Object.fromEntries(restored.ids.flatMap((id, index) =>
			/^#[0-9a-fA-F]{6}$/.test(restored.colors[index] || '') ? [[id, restored.colors[index]]] : []));

		const initialKind = WOWY_METRICS.has(talentType) ? 'wowy' : 'darko';
		const ids = $page.url.searchParams.get('ids');
		if (ids) {
			const idList = ids.split(',');
			preloadPlayersById(idList, initialKind);
		} else if (newsPlayers.length > 0) {
			// Open on the players in today's news.
			preloadPlayersById(newsPlayers.map((player) => player.nbaId), initialKind);
		} else {
			loadTopPlayers(initialKind);
		}
		initialLoadDone = true;
	});

	$effect(() => {
		if (!initialLoadDone) return;
		const kind = isWowyMetric ? 'wowy' : 'darko';
		void ensureSelectedHistories(kind);
		if (isWowyMetric) void loadWowyPublication();
	});

	const currentSpec = $derived({
		ids: selectedPlayers.map((player) => player.nba_id), metric: talentType, scale: timeScale,
		min: rangeFilterMin, max: rangeFilterMax, from: dateFrom, to: dateTo,
		ymin: yAxisMin, ymax: yAxisMax, title: customChartTitle,
		points: showPoints, smooth: smoothLines, bandwidth,
		colors: selectedPlayers.map((player, index) => linkedColors[player.nba_id] || getSeriesColor(index, displayMode.view)),
		display: displayMode.view, ...exportSettings
	});
	const assistantEligible = $derived(CAREER_METRICS.includes(talentType) && currentSpec.ids.length > 0 &&
		currentSpec.ids.length <= MAX_CHART_PLAYERS && currentSpec.ids.every((id) => Number.isInteger(id) && id > 0));
	const assistantHref = $derived(assistantEligible
		? '/assistant?chart=' + encodeURIComponent(careerChartLinks(currentSpec).source_url)
		: '/assistant');

	// Sync selected player IDs and chart controls to URL
	$effect(() => {
		if (!initialLoadDone || loading) return;
		const url = new URL($page.url);
		writeCareerQuery(url.searchParams, currentSpec);
		if (url.search !== $page.url.search) goto(`${url.pathname}${url.search}`, { replaceState: true, keepFocus: true });
	});

	async function loadPlayerById(nbaId) {
		const starter = starterPlayerById.get(nbaId);
		const kind = isWowyMetric ? 'wowy' : 'darko';
		if (!addPlayerShell({ nba_id: nbaId, label: starter?.label }, kind)) return;
		error = null;
		try {
			const rows = await loadHistory(nbaId, kind);
			if (rows.length === 0) {
				error = `No ${selectedMetricLabel} history found for player ${nbaId}`;
			}
		} catch (err) {
			error = err.message;
		}
	}

	// Without a current news list, the page opens on the best active players.
	async function loadTopPlayers(historyKind) {
		pendingLoads += 1;
		error = null;
		try {
			const players = await apiActivePlayers({ view: 'search' });
			const top = [...players].sort((a, b) => b.dpm - a.dpm).slice(0, MAX_NEWS_PLAYERS);
			await preloadPlayersById(top.map((player) => player.nba_id), historyKind);
		} catch (err) {
			error = err.message;
		} finally {
			pendingLoads = Math.max(0, pendingLoads - 1);
		}
	}

	// He has no DPM to chart, so the chart moves to WOWY RAPM with him on it.
	function addEarlierPlayer(player) {
		talentType = 'wowy_rapm';
		return addPlayer(player);
	}

	async function addPlayer(player) {
		const kind = isWowyMetric ? 'wowy' : 'darko';
		if (!addPlayerShell(player, kind)) return;
		error = null;
		try {
			const rows = await loadHistory(player.nba_id, kind);
			if (rows.length === 0) {
				error = `No ${selectedMetricLabel} history found for ${player.player_name}`;
			}
		} catch (err) {
			error = err.message;
		}
	}

	function removePlayer(nbaId) {
		selectedPlayers = selectedPlayers
			.filter((p) => p.nba_id !== nbaId)
			.map((p, i) => ({
				...p,
				color: getSeriesColor(i, displayMode.view)
			}));
	}
</script>

<SocialMetadata metadata={data.social} />

<svelte:head>
	<title>Player Career Trajectories — DARKO DPM</title>
	<meta name="description" content="Compare the DARKO ratings of any NBA players across their careers." />
</svelte:head>

<div class="trajectory-page" data-shiny-page>
	<div class="container trajectory-container">
		<PageHeader id="trajectory-title" title="Player Career Trajectories" lede="Compare career arcs for any number of players." />

		<div class="trajectory-workspace" data-shiny-layout="sidebar">
			<aside class="trajectory-controls" data-shiny-surface="well" aria-label="Trajectory controls">
				<div class="control-group player-control-group">
					<span class="control-label">Select Players to Compare</span>
					<div class="player-chip-list">
						{#each selectedPlayers as p, index (p.nba_id)}
							<span class="player-chip" style:--player-color={linkedColors[p.nba_id] || getSeriesColor(index, displayMode.view)}>
								<span>
									<strong>{p.player_name}</strong>
								</span>
								<button
									type="button"
									class="chip-remove"
									onclick={() => removePlayer(p.nba_id)}
									aria-label={`Remove ${p.player_name}`}
								>
									x
								</button>
							</span>
						{/each}
					</div>
					{#key isWowyMetric}
						<AllPlayerSearch
							trajectories={isWowyMetric}
							onSelect={addPlayer}
							onSelectEarlier={addEarlierPlayer}
							exclude={excludeIds}
						/>
					{/key}
					{#if selectedPlayers.length === 0}
						<div class="trajectory-starter-grid" aria-label="Starter players">
							{#each STARTER_PLAYERS as starter (starter.nbaId)}
								<button
									type="button"
									class="trajectory-starter"
									onclick={() => loadPlayerById(starter.nbaId)}
									disabled={loading}
								>
									<strong>{starter.label}</strong>
									<span>{starter.detail}</span>
								</button>
							{/each}
						</div>
					{:else if moreStarters.length > 0}
						<div class="trajectory-starter-row" aria-label="Suggested players">
							<span>Add</span>
							{#each moreStarters as starter (starter.nbaId)}
								<button type="button" onclick={() => loadPlayerById(starter.nbaId)} disabled={loading}>
									{starter.label}
								</button>
							{/each}
						</div>
					{/if}
				</div>

				<!-- On phones and tablets the chart settings fold away under the player picker, so the chart follows close behind. -->
				<button
					type="button"
					class="btn chart-options-toggle"
					aria-expanded={chartOptionsOpen}
					aria-controls="trajectory-chart-options"
					onclick={() => (chartOptionsOpen = !chartOptionsOpen)}
				>
					<span>Chart options</span>
					<span class="chart-options-summary">{selectedMetricLabel} · by {timeScale === 'seasons' ? 'season' : timeScale === 'season-age' ? 'season age' : timeScale === 'age' ? 'age' : 'game'}</span>
				</button>
				<div id="trajectory-chart-options" class="chart-options" class:open={chartOptionsOpen}>
					<div class="control-group">
						<label class="control-label" for="talent-type">Talent Type</label>
						<select
							id="talent-type"
							class="control-select"
							bind:value={talentType}
						>
							{#each talentTypes as tt (tt.key)}
								<option value={tt.key}>{tt.label}</option>
							{/each}
						</select>
						{#if isWowyMetric}
							{#if wowyPublicationLabel}
								<div class="metric-freshness">{wowyPublicationLabel}</div>
							{/if}
							<!-- Daily WOWY reaches back into the ABA, so its linkage is disclosed where it is charted. -->
							<p class="metric-note">
								Includes ABA seasons. The ABA-to-NBA level is explicitly unidentified from 1967-68 through
								1970-71 and identified from 1971-72 through 1975-76.
							</p>
						{/if}
					</div>

					<fieldset class="control-group">
						<legend class="control-label">Time Scale</legend>
						<div class="radio-stack">
							{#each timeScaleOptions as opt (opt.key)}
								<label class="radio-label">
									<input
										type="radio"
										name="timeScale"
										value={opt.key}
										bind:group={timeScale}
									/>
									<span>{opt.label}</span>
								</label>
							{/each}
						</div>
						{#if timeScale === 'season-age'}
							<p class="metric-note">Each season fills one column at the player's age on February 1, rounded, so every player's age-25 season lines up. The season in progress fills its share of 82 games; the line breaks at seasons a player missed.</p>
						{/if}
					</fieldset>

					<!-- Settings most readers never touch; they keep their URL state while folded away. -->
					<details class="advanced-options">
						<summary class="control-label advanced-summary">
							<span>Advanced</span>
							{#if advancedSetCount > 0}
								<span class="advanced-indicator">{advancedSetCount} set</span>
							{/if}
						</summary>
						<div class="control-group">
							<span class="control-label">Y-Axis Range</span>
							<div class="range-inputs">
								<label class="range-field">
									<span>Min</span>
									<input
										type="number"
										step="any"
										placeholder="Auto"
										value={yAxisMin ?? ''}
										oninput={handleYMinChange}
									/>
								</label>
								<label class="range-field">
									<span>Max</span>
									<input
										type="number"
										step="any"
										placeholder="Auto"
										value={yAxisMax ?? ''}
										oninput={handleYMaxChange}
									/>
								</label>
							</div>
						</div>

						<div class="control-group">
							<span class="control-label">Smoothing Span</span>
							<label class="range-field">
								<span>Higher values smooth more; leave blank for the preset.</span>
								<input
									aria-label="Smoothing span"
									type="number"
									min="0.05"
									max="1"
									step="0.05"
									placeholder="Auto"
									value={bandwidth ?? ''}
									oninput={handleBandwidthChange}
								/>
							</label>
						</div>

						{#if showRangeFilter}
							<div class="control-group">
								<span class="control-label">{rangeLabel}</span>
								<div class="range-inputs">
									{#if timeScale === 'seasons'}
										<label class="range-field">
											<span>From</span>
											<select
												class="control-select"
												value={rangeFilterMin ?? ''}
												onchange={(e) => {
													rangeFilterMin = e.currentTarget.value
														? Number(e.currentTarget.value)
														: null;
												}}
											>
												<option value="">Earliest</option>
												{#each availableSeasons as yr (yr)}
													<option value={yr}>{formatSeasonLabel(yr)}</option>
												{/each}
											</select>
										</label>
										<label class="range-field">
											<span>To</span>
											<select
												class="control-select"
												value={rangeFilterMax ?? ''}
												onchange={(e) => {
													rangeFilterMax = e.currentTarget.value
														? Number(e.currentTarget.value)
														: null;
												}}
											>
												<option value="">Latest</option>
												{#each availableSeasons as yr (yr)}
													<option value={yr}>{formatSeasonLabel(yr)}</option>
												{/each}
											</select>
										</label>
									{:else}
										<label class="range-field">
											<span>Min</span>
											<input
												type="number"
												step={timeScale === 'age' ? 'any' : '1'}
												placeholder="Auto"
												value={rangeFilterMin ?? ''}
												oninput={handleRangeMinChange}
											/>
										</label>
										<label class="range-field">
											<span>Max</span>
											<input
												type="number"
												step={timeScale === 'age' ? 'any' : '1'}
												placeholder="Auto"
												value={rangeFilterMax ?? ''}
												oninput={handleRangeMaxChange}
											/>
										</label>
									{/if}
								</div>
							</div>
						{/if}
					</details>
				</div>
			</aside>

			<main class="trajectory-main">
				<section class="trajectory-chart-area" data-shiny-surface="plot" aria-label="Career trajectory chart">
					{#if error}
						<div class="trajectory-message error-msg">{error}</div>
					{/if}

					{#if loading}
						<div class="trajectory-loading" aria-live="polite">
							<span></span>
							<span></span>
							<span></span>
						</div>
					{/if}

					{#if selectedPlayers.length > 0 && hasChartRows}
						{#if !isWowyMetric}
							<p class="coverage-note">History begins in 1996–97. For earlier careers, game 1 is the first appearance in available history.</p>
						{/if}
						{#if dateFrom || dateTo}
							<p class="coverage-note">Date range: {dateFrom || 'start'} to {dateTo || 'latest'}.</p>
						{/if}
						<TrajectoryChart
							players={chartData}
							{timeScale}
							{talentType}
							title={chartTitle}
							yMin={yAxisMin}
							yMax={yAxisMax}
							showPoints={showPoints}
							smooth={smoothLines}
							{bandwidth}
							{assistantHref}
							gameLabel={isWowyMetric ? 'Career Game Number' : 'Games played in available history'}
						/>

					{:else if selectedPlayers.length > 0 && !loading}
						<div class="trajectory-message empty-state trajectory-empty-state">
							<strong>No {selectedMetricLabel} history is available for the selected players.</strong>
						</div>
					{:else if !loading}
						<div class="trajectory-message empty-state trajectory-empty-state">
							<strong>Start with a player search or one of the examples.</strong>
							<span>Career charts appear here once at least one player is selected.</span>
							<div class="trajectory-empty-actions" aria-label="Example trajectory players">
								{#each STARTER_PLAYERS.slice(0, 3) as starter (starter.nbaId)}
									<button
										type="button"
										onclick={() => loadPlayerById(starter.nbaId)}
										disabled={loading}
									>
										{starter.label}
									</button>
								{/each}
							</div>
						</div>
					{/if}
				</section>

				{#if newsNotes.length > 0}
					<div class="trajectory-news">
						<strong>In the news</strong>
						<ul>
							{#each newsNotes as note (note.nba_id)}
								<li style:--player-color={note.color}><span>{note.name}</span> {note.detail}</li>
							{/each}
						</ul>
					</div>
				{/if}

				{#if selectedPlayers.length > 0 && hasChartRows}
					<section class="stat-strip trajectory-stat-strip" aria-label="Trajectory summary">
						{#each trajectoryStats as card (card.label)}
							<StatTile label={card.label} value={card.value} detail={card.detail} />
						{/each}
					</section>
				{/if}
			</main>
		</div>
	</div>
</div>

<style>
	.trajectory-page {
		min-height: calc(100dvh - var(--nav-sticky-offset));
		padding: 0 0 34px;
		background: var(--bg);
	}

	.trajectory-container {
		max-width: 1880px;
	}

	.trajectory-workspace {
		display: grid;
		grid-template-columns: 340px minmax(0, 1fr);
		gap: 34px;
		align-items: start;
	}

	.trajectory-controls {
		position: sticky;
		top: calc(var(--nav-sticky-offset) + 18px);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		padding: 18px;
		background: color-mix(in srgb, var(--bg-elevated) 78%, var(--bg));
		box-shadow: 0 18px 42px color-mix(in srgb, var(--text) 12%, transparent);
	}

	.trajectory-main,
	.trajectory-chart-area {
		min-width: 0;
	}

	.chart-options-toggle {
		display: none;
	}

	.trajectory-chart-area {
		position: relative;
	}

	.control-group {
		margin-bottom: 22px;
		border: none;
		padding: 0;
	}

	.control-group:last-child {
		margin-bottom: 0;
	}

	.control-label {
		display: block;
		font-size: 12px;
		font-weight: 850;
		line-height: 1.15;
		letter-spacing: 0;
		margin-bottom: 9px;
		color: var(--text);
	}

	.metric-freshness {
		margin-top: 7px;
		font-size: 12px;
		font-weight: 650;
		color: var(--text-muted);
	}

	.metric-note {
		margin-top: 6px;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.4;
	}

	/* The Advanced fold sits under a rule, its plus turning to a minus while open. */
	.advanced-options {
		border-top: 1px solid var(--border-subtle);
		padding-top: 8px;
	}

	.advanced-summary {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		margin-bottom: 0;
		cursor: pointer;
		list-style: none;
	}

	.advanced-summary::-webkit-details-marker {
		display: none;
	}

	.advanced-summary::after {
		margin-left: auto;
		color: var(--text-muted);
		content: '+';
		font-family: var(--font-mono);
		font-size: 16px;
		font-weight: var(--figure-weight-strong);
	}

	.advanced-options[open] > .advanced-summary {
		margin-bottom: 12px;
	}

	.advanced-options[open] > .advanced-summary::after {
		content: '−';
	}

	.advanced-summary:focus-visible {
		border-radius: var(--radius-sm);
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.advanced-indicator {
		padding: 2px 6px;
		border: 1px solid color-mix(in srgb, var(--accent) 36%, var(--border));
		border-radius: 999px;
		color: var(--accent);
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: var(--figure-weight-strong);
		line-height: 1.2;
	}

	.radio-stack {
		display: grid;
		gap: 9px;
	}

	.radio-label {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		width: fit-content;
		color: var(--text-secondary);
		cursor: pointer;
		font-size: 14px;
		line-height: 1.1;
	}

	.radio-label input {
		appearance: none;
		width: 18px;
		height: 18px;
		border: 1px solid var(--text-muted);
		border-radius: 50%;
		background: transparent;
		display: grid;
		place-items: center;
		margin: 0;
		cursor: pointer;
		transition: border-color 0.15s, box-shadow 0.15s;
	}

	.radio-label input::before {
		content: '';
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--accent);
		transform: scale(0);
		transition: transform 0.15s;
	}

	.radio-label input:checked {
		border-color: var(--accent);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
	}

	.radio-label input:checked::before {
		transform: scale(1);
	}

	.radio-label:has(input:checked) {
		color: var(--text);
	}

	.control-select,
	.range-field input {
		width: 100%;
		min-height: 38px;
		padding: 0 12px;
		font-size: 13px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--text);
		font-family: var(--font-sans);
		outline: none;
	}

	.control-select:focus,
	.range-field input:focus {
		border-color: var(--accent);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
	}

	.range-inputs {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 10px;
	}

	.range-field {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}

	.range-field span {
		font-size: 11px;
		color: var(--text-secondary);
	}

	.player-control-group {
		display: grid;
		gap: 10px;
	}

	.player-chip-list {
		display: grid;
		gap: 6px;
		min-height: 0;
	}

	.player-chip {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 22px;
		align-items: center;
		gap: 10px;
		padding: 8px 8px 8px 12px;
		border: 1px solid color-mix(in srgb, var(--player-color) 80%, var(--border));
		border-radius: var(--radius-sm);
		background: color-mix(in srgb, var(--player-color) 64%, var(--bg-surface));
		color: var(--text);
	}

	.player-chip span {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}

	.player-chip strong {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 13px;
		font-weight: 850;
	}

	.chip-remove {
		width: 22px;
		height: 22px;
		border: none;
		border-radius: 50%;
		background: color-mix(in srgb, var(--bg) 35%, transparent);
		color: var(--text);
		cursor: pointer;
		font-family: var(--font-sans);
		font-size: 12px;
		font-weight: 850;
		line-height: 1;
		transition: background-color 0.15s, color 0.15s, transform 0.15s;
	}

	.chip-remove:hover {
		background: var(--negative-bg);
		color: var(--negative);
	}

	.chip-remove:active {
		transform: scale(0.94);
	}

	.trajectory-message {
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--text-secondary);
		padding: 24px;
		text-align: center;
	}

	.trajectory-empty-state {
		display: grid;
		gap: 10px;
		max-width: 620px;
		margin: 0 auto;
	}

	.trajectory-empty-state strong {
		color: var(--text);
		font-size: 16px;
	}

	.trajectory-empty-state span {
		color: var(--text-secondary);
	}

	/* Under the chart, so the headlines never push it down the page. */
	.trajectory-news {
		display: grid;
		gap: 6px;
		margin: 14px 0 0;
		color: var(--text-secondary);
		font-size: 13px;
		line-height: 1.35;
	}

	.trajectory-news strong {
		color: var(--text);
		font-weight: 850;
	}

	.trajectory-news ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
		gap: 4px 20px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	/* A dot in the player's line color, then the name and the reason. */
	.trajectory-news li {
		position: relative;
		padding-left: 14px;
	}

	.trajectory-news li::before {
		position: absolute;
		top: 0.4em;
		left: 0;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--player-color);
		content: '';
	}

	.trajectory-news li span {
		margin-right: 4px;
		color: var(--text);
		font-weight: 750;
	}

	.trajectory-starter-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
	}

	.trajectory-starter,
	.trajectory-empty-actions button {
		appearance: none;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--text);
		cursor: pointer;
		font-family: var(--font-sans);
		text-align: left;
		transition: border-color 0.15s, background-color 0.15s, color 0.15s;
	}

	.trajectory-starter {
		display: grid;
		gap: 2px;
		padding: 9px 10px;
	}

	.trajectory-starter:hover:not(:disabled),
	.trajectory-empty-actions button:hover:not(:disabled) {
		border-color: var(--accent);
		background: var(--bg-elevated);
	}

	.trajectory-starter:disabled,
	.trajectory-empty-actions button:disabled {
		cursor: not-allowed;
		opacity: 0.55;
	}

	.trajectory-starter strong {
		font-size: 12px;
		font-weight: 850;
		line-height: 1.2;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.trajectory-starter span {
		color: var(--text-secondary);
		font-size: 11px;
		line-height: 1.2;
	}

	.trajectory-starter-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.trajectory-starter-row > span {
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 700;
	}

	.trajectory-starter-row button {
		min-height: 26px;
		padding: 3px 10px;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--bg-surface);
		color: var(--text);
		cursor: pointer;
		font-family: var(--font-sans);
		font-size: 12px;
		font-weight: 700;
		transition: border-color 0.15s, background-color 0.15s;
	}

	.trajectory-starter-row button:hover:not(:disabled) {
		border-color: var(--accent);
		background: var(--bg-elevated);
	}

	.trajectory-starter-row button:disabled {
		cursor: not-allowed;
		opacity: 0.55;
	}

	.trajectory-empty-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
	}

	.trajectory-empty-actions button {
		padding: 8px 10px;
		font-size: 12px;
		font-weight: 800;
	}

	.error-msg {
		border-color: color-mix(in srgb, var(--negative) 42%, var(--border));
		background: var(--negative-bg);
		color: var(--negative);
		margin-bottom: 12px;
	}

	.trajectory-loading {
		display: grid;
		gap: 10px;
		max-width: 520px;
		margin: 0 auto 12px;
	}

	.trajectory-loading span {
		display: block;
		height: 12px;
		border-radius: 999px;
		background:
			linear-gradient(90deg, transparent, color-mix(in srgb, var(--text) 12%, transparent), transparent),
			var(--bg-surface);
		background-size: 220% 100%;
		animation: trajectory-shimmer 1.2s linear infinite;
	}

	.trajectory-loading span:nth-child(2) {
		width: 72%;
	}

	.trajectory-loading span:nth-child(3) {
		width: 46%;
	}

	.trajectory-stat-strip {
		--stat-tile-min: 150px;
		margin: 18px 0 0;
	}

	@keyframes trajectory-shimmer {
		from {
			background-position: 220% 0;
		}

		to {
			background-position: -220% 0;
		}
	}

	@media (max-width: 1320px) {
		.trajectory-workspace {
			grid-template-columns: 320px minmax(0, 1fr);
			gap: 24px;
		}
	}

	@media (max-width: 980px) {
		.trajectory-workspace {
			grid-template-columns: 1fr;
		}

		.trajectory-controls {
			position: static;
		}

		/* The toggle closes the card under the player picker, so its gap opens only with the options. */
		.chart-options-toggle {
			display: flex;
			justify-content: space-between;
			width: 100%;
		}

		.chart-options.open {
			margin-top: 14px;
		}

		.chart-options-summary {
			overflow: hidden;
			color: var(--text-muted);
			font-weight: 500;
			text-overflow: ellipsis;
		}

		.chart-options:not(.open) {
			display: none;
		}
	}

	@media (max-width: 768px) {
		.trajectory-page {
			padding: 0 0 26px;
		}

		.trajectory-workspace {
			grid-template-columns: 1fr;
			align-items: stretch;
		}

		.trajectory-chart-area {
			width: 100%;
			min-width: 0;
		}

		.trajectory-starter-grid {
			grid-template-columns: 1fr;
		}
	}
</style>
