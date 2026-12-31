<script>
	import * as d3 from 'd3';
	import { formatSeasonEndYearLabel, getSeasonStartYear } from '$lib/utils/seasonUtils.js';
	import { smoothCareerPoints, splitAtMissingSeasons } from '$lib/utils/careerChartData.js';
	import { withResizeObserver } from '$lib/utils/chartResizeObserver.js';
	import { tooltipCentre } from '$lib/utils/tooltipPosition.js';
	import { formatDollarsMillions, getMetricDisplayLabel } from '$lib/utils/csvPresets.js';
	import { getChartLayout, getSeasonTickStep, getAgeTickCount, getSeasonAgeAxis } from '$lib/utils/chartLayout.js';
	import { getChartTheme } from '$lib/utils/chartTheme.js';
	import { DISPLAY_VIEW_CONTEXT } from '$lib/displayMode.js';
	import ChartDownloadMenu from '$lib/components/ChartDownloadMenu.svelte';
	import { BURN_IN_METRICS, BURN_IN_NOTE, isBurnInRow } from '$lib/utils/historyBurnIn.js';
	import { getContext } from 'svelte';

	let {
		players = [],
		timeScale = 'games',
		talentType = 'dpm',
		title = '',
		yMin = null,
		yMax = null,
		showPoints = true,
		smooth = true,
		bandwidth = null,
		assistantHref = null,
		gameLabel = 'Career Game Number'
	} = $props();

	let containerEl = $state(null);
	let svgEl = $state(null);
	let tooltipData = $state(null);
	let tooltipWidth = $state(0);
	let scalesRef = $state({ x: null, y: null, margin: null, w: 0, h: 0 });
	let rowsForTooltip = $state([]);
	const displayMode = getContext(DISPLAY_VIEW_CONTEXT) ?? { view: 'modern' };

	const exportFilenameBase = $derived(`career-trajectories-${talentType}-${timeScale}`);

	const showBurnIn = $derived(BURN_IN_METRICS.has(talentType) && players.some((player) => player.rows?.some((row) => isBurnInRow(row) && getX(row) !== null && getY(row) !== null)));

	const HEIGHT = 500;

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

	const TIME_LABELS = {
		games: 'Career Game Number',
		age: 'Age',
		'season-age': 'Season age',
		seasons: 'Season'
	};

	function getX(row) {
		if (timeScale === 'games') {
			// Games played, numbered by the page (routes/trajectories).
			const n = Number.parseFloat(row._gameX);
			return Number.isFinite(n) ? n : null;
		}
		if (timeScale === 'season-age') {
			const n = Number.parseFloat(row._seasonAgeX);
			return Number.isFinite(n) ? n : null;
		}
		if (timeScale === 'age') {
			const n = Number.parseFloat(row.age);
			return Number.isFinite(n) ? n : null;
		}
		if (timeScale === 'seasons') {
			const n = Number.parseFloat(row._seasonX);
			return Number.isFinite(n) ? n : null;
		}
		return null;
	}

	function getY(row) {
		const n = Number.parseFloat(row[talentType]);
		return Number.isFinite(n) ? n : null;
	}

	function fmtMetric(val) {
		if (val === null || val === undefined) return '—';
		const n = Number.parseFloat(val);
		if (!Number.isFinite(n)) return '—';
		if (MONEY_METRICS.has(talentType)) return formatDollarsMillions(n, 1);
		if (PERCENT_METRICS.has(talentType)) return `${(n * 100).toFixed(1)}%`;
		if (SIGNED_METRICS.has(talentType)) return `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;
		return n.toFixed(1);
	}

	function clamp(value, min, max) {
		if (!Number.isFinite(value)) return min;
		return Math.min(Math.max(value, min), max);
	}

	function toContainerPoint(px, py) {
		if (!svgEl || !containerEl) {
			return { px, py };
		}

		const svgRect = svgEl.getBoundingClientRect();
		const containerRect = containerEl.getBoundingClientRect();
		const rawX = svgRect.left - containerRect.left + px;
		const rawY = svgRect.top - containerRect.top + py;

		return {
			px: clamp(rawX, 16, Math.max(16, containerRect.width - 16)),
			py: clamp(rawY, 16, Math.max(16, containerRect.height - 8))
		};
	}

	$effect(() => {
		if (!svgEl || !containerEl || players.length === 0) {
			if (svgEl) d3.select(svgEl).selectAll('*').remove();
			rowsForTooltip = [];
			return;
		}
		void timeScale;
		void talentType;
		void players;
		void yMin;
		void yMax;
		void showPoints;
		void smooth;
		void bandwidth;
		void displayMode.view;
		renderChart();
		return withResizeObserver({ element: containerEl, onResize: renderChart });
	});

	function prepareRows(rawRows) {
		return (rawRows || [])
			.map((row) => {
				const x = getX(row);
				const y = getY(row);
				if (x == null || y === null) return null;
				return { row, x, y };
			})
			.filter(Boolean)
			.sort((a, b) => a.x - b.x);
	}

	function renderChart() {
		const svg = d3.select(svgEl);
		svg.selectAll('*').remove();

		const width = containerEl?.clientWidth ?? 0;
		if (!width) return;

		const preparedPlayers = players
			.map((player) => ({
				player,
				rows: prepareRows(player.rows)
			}))
			.filter((entry) => entry.rows.length > 0);

		rowsForTooltip = preparedPlayers;
		if (preparedPlayers.length === 0) {
			return;
		}

		const allRows = preparedPlayers.flatMap((entry) => entry.rows);
		if (allRows.length === 0) return;

		const layout = getChartLayout(width);
		const { isMobile } = layout;
		const chartTheme = getChartTheme(displayMode.view, { isMobile });

		// The legend wraps into centered rows that fit the chart; each extra row moves the plot down.
		const legendRowHeight = chartTheme.legendTextSize + 6;
		const legendRows = [];
		for (const p of players) {
			const itemWidth = p.player_name.length * 7 + 40;
			const row = legendRows[legendRows.length - 1];
			if (row && row.width + itemWidth - 10 <= width - 20) {
				row.items.push({ player: p, x: row.width });
				row.width += itemWidth;
			} else {
				legendRows.push({ items: [{ player: p, x: 0 }], width: itemWidth });
			}
		}
		const baseMargin = chartTheme.margin ?? layout.margin;
		const margin = {
			...baseMargin,
			top: baseMargin.top + Math.max(legendRows.length - 1, 0) * legendRowHeight,
			bottom: baseMargin.bottom + (showBurnIn ? 15 : 0)
		};
		const w = width - margin.left - margin.right;
		const height = svgEl.clientHeight;
		const h = height - margin.top - margin.bottom;
		const yTicks = Math.min(layout.yTicks, Math.max(2, Math.floor(h / 26)));

		const g = svg
			.append('g')
			.attr('transform', `translate(${margin.left},${margin.top})`);

		if (chartTheme.plotBorder) {
			g.append('rect')
				.attr('class', 'chart-plot-border')
				.attr('width', w)
				.attr('height', h)
				.attr('fill', 'none')
				.attr('stroke', chartTheme.plotBorderColor)
				.attr('stroke-width', 1);
		}

		const xExtent = d3.extent(allRows, (d) => d.x);
		const yExtent = d3.extent(allRows, (d) => d.y);
		const minPad = PERCENT_METRICS.has(talentType) ? 0.03 : 0.5;
		const yPad = Math.max(Math.abs(yExtent[1] - yExtent[0]) * 0.1, minPad);

		const yLow = yMin !== null && Number.isFinite(yMin) ? yMin : yExtent[0] - yPad;
		const yHigh = yMax !== null && Number.isFinite(yMax) ? yMax : yExtent[1] + yPad;

		// Season age draws whole season columns, so the first and last seasons are not cut off.
		const seasonAxis = timeScale === 'season-age' ? getSeasonAgeAxis(xExtent[0], xExtent[1], isMobile) : null;
		const x = d3.scaleLinear().domain(seasonAxis?.domain ?? xExtent).range([0, w]);
		const y = d3
			.scaleLinear()
			.domain([yLow, yHigh])
			.range([h, 0]);

		scalesRef = { x, y, margin, w, h };

		// Grid lines
		g.append('g')
			.call(
				d3
					.axisLeft(y)
					.ticks(yTicks)
					.tickSize(-w)
					.tickFormat(() => '')
			)
			.call((sel) => sel.select('.domain').remove())
			.call((sel) =>
					sel
						.selectAll('.tick line')
						.attr('stroke', 'var(--border-subtle, #333)')
						.attr('stroke-dasharray', chartTheme.gridDash)
						.attr('opacity', chartTheme.gridOpacity)
				);

		// Zero baseline
		if (SIGNED_METRICS.has(talentType) && yLow <= 0 && yHigh >= 0) {
			g.append('line')
				.attr('class', 'chart-zero')
				.attr('x1', 0)
				.attr('x2', w)
				.attr('y1', y(0))
				.attr('y2', y(0))
				.style('stroke', chartTheme.zeroColor)
				.style('stroke-width', `${chartTheme.zeroWidth}px`)
				.style('stroke-dasharray', chartTheme.zeroDash)
				.style('opacity', 1);
		}

		// Per-player scatter + LOESS
		for (const entry of preparedPlayers) {
			const { player, rows } = entry;
			if (rows.length < 1) continue;

			if (showPoints) g.selectAll(null)
				.data(rows)
				.join('circle')
				.attr('cx', (d) => x(d.x))
				.attr('cy', (d) => y(d.y))
				.attr('r', chartTheme.pointRadius)
				.attr('fill', player.color)
				.attr('opacity', chartTheme.pointOpacity);

			if (rows.length < 2) {
				if (BURN_IN_METRICS.has(talentType) && isBurnInRow(rows[0].row)) {
					g.append('circle').attr('class', 'burn-in-shading').attr('cx', x(rows[0].x))
						.attr('cy', y(rows[0].y)).attr('r', 5).attr('fill', player.color).attr('opacity', 0.25);
				}
				continue;
			}

			const seasonRuns = timeScale === 'season-age';
			const loessData = smooth
				? smoothCareerPoints(rows, displayMode.view, bandwidth, { breakAtMissingSeasons: seasonRuns }).points
				: rows;

			const line = d3
				.line()
				.x((d) => x(d.x))
				.y((d) => y(d.y))
				.curve(d3.curveMonotoneX);

			// Highlight each player's affected segment instead of shading an entire x-range:
			// on age/game axes, that range can represent a different season for another player.
			if (BURN_IN_METRICS.has(talentType)) {
				const affected = loessData.filter((_, index) => isBurnInRow(rows[index].row));
				if (affected.length > 1) {
					g.append('path').datum(affected).attr('class', 'burn-in-shading')
						.attr('fill', 'none').attr('stroke', player.color).attr('stroke-width', 10)
						.attr('opacity', 0.25).attr('stroke-linecap', 'round').attr('d', line);
				} else if (affected.length === 1) {
					g.append('circle').attr('class', 'burn-in-shading').attr('cx', x(affected[0].x))
						.attr('cy', y(affected[0].y)).attr('r', 5).attr('fill', player.color).attr('opacity', 0.25);
				}
			}

			// Season age breaks the line at seasons the player missed.
			for (const run of seasonRuns ? splitAtMissingSeasons(loessData) : [loessData]) {
				if (run.length < 2) continue;
				g.append('path')
					.datum(run)
					.attr('fill', 'none')
					.attr('stroke', player.color)
					.attr('stroke-width', chartTheme.lineWidth)
					.attr('stroke-linecap', 'round')
					.attr('stroke-linejoin', 'round')
					.attr('d', line);
			}
		}

		// X axis
		let xAxisCall = d3.axisBottom(x);
		if (timeScale === 'seasons') {
			const minYear = d3.min(allRows, (r) => r.row._seasonIndex);
			const maxYear = d3.max(allRows, (r) => r.row._seasonIndex);
			const span = (maxYear || 0) - (minYear || 0);
			const step = getSeasonTickStep(span, isMobile);
			const tickVals = d3.range(minYear, maxYear + 1, step);
			xAxisCall = xAxisCall.tickValues(tickVals).tickFormat((d) => String(d));
		} else if (seasonAxis) {
			xAxisCall = xAxisCall.tickValues(seasonAxis.ticks).tickFormat((d) => String(d));
		} else if (timeScale === 'age') {
			xAxisCall = xAxisCall.ticks(getAgeTickCount(isMobile)).tickFormat((d) => (Number.isInteger(d) ? d : ''));
		} else {
			xAxisCall = xAxisCall.ticks(layout.xTicks);
		}

		const xAxisG = g
			.append('g')
			.attr('transform', `translate(0,${h})`)
			.call(xAxisCall);
		xAxisG.select('.domain').attr('stroke', chartTheme.axisColor);
		xAxisG
			.selectAll('.tick text')
			.style('fill', 'var(--text-muted)')
			.attr('font-size', chartTheme.tickSize ?? layout.tickFontSize);
		xAxisG
			.selectAll('.tick line')
			.attr('stroke', chartTheme.axisColor);

		// X axis label
		g.append('text')
			.attr('x', w / 2)
			.attr('y', h + 38)
			.attr('text-anchor', 'middle')
			.attr('font-size', chartTheme.axisLabelSize)
			.attr('font-weight', chartTheme.axisLabelWeight)
			.style('fill', 'var(--text)')
			.text(timeScale === 'games' ? gameLabel : TIME_LABELS[timeScale] || 'Games');

		// Attribution
		g.append('text')
			.attr('x', w / 2)
			.attr('y', h + 55)
			.attr('text-anchor', 'middle')
			.attr('font-size', '11px')
			.style('fill', 'var(--text-muted)')
			.text('@kmedved | www.darko.app | @anpatt7');

		// Y axis
		const yAxis = d3.axisLeft(y).ticks(yTicks);
		if (MONEY_METRICS.has(talentType)) {
			yAxis.tickFormat((d) => formatDollarsMillions(d, 0));
		} else if (PERCENT_METRICS.has(talentType)) {
			yAxis.tickFormat((d) => `${(d * 100).toFixed(0)}%`);
		}
		const yAxisG = g.append('g').call(yAxis);
		yAxisG.select('.domain').attr('stroke', chartTheme.axisColor);
		yAxisG
			.selectAll('.tick text')
			.style('fill', 'var(--text-muted)')
			.attr('font-size', chartTheme.tickSize ?? 11);
		yAxisG
			.selectAll('.tick line')
			.attr('stroke', chartTheme.axisColor);

		// Y axis label, hung 4px inside the chart's left edge whatever the margin.
			g.append('text')
				.attr('transform', 'rotate(-90)')
				.attr('x', -h / 2)
				.attr('y', -margin.left + 4)
				.attr('dy', '0.9em')
				.attr('text-anchor', 'middle')
				.attr('font-size', chartTheme.axisLabelSize)
				.attr('font-weight', chartTheme.axisLabelWeight)
				.style('fill', 'var(--text)')
				.text(
					talentType.startsWith('wowy_')
						? getMetricDisplayLabel(talentType)
						: `DARKO ${getMetricDisplayLabel(talentType)}`
				);

		// Chart title
		svg.append('text')
			.attr('x', width / 2)
			.attr('y', 24)
			.attr('text-anchor', 'middle')
			.attr('font-size', chartTheme.titleSize)
			.attr('font-weight', chartTheme.titleWeight)
			.style('fill', 'var(--text)')
			.text(title);

		if (showBurnIn) {
			svg.append('text').attr('x', width / 2).attr('y', height - 4)
				.attr('text-anchor', 'middle').attr('font-size', '11px').style('fill', 'var(--text-muted)')
				.text('1996–97 blends WOWY RAPM into DPM');
		}

		// Legend, a row at a time, each centered on the estimated widths of its names.
		legendRows.forEach((row, rowIndex) => {
			const legendG = svg
				.append('g')
				.attr('transform', `translate(${width / 2}, ${chartTheme.legendY + rowIndex * legendRowHeight})`);
			const legendOffset = -(row.width - 10) / 2;

			for (const { player: p, x: itemX } of row.items) {
				const lg = legendG
					.append('g')
					.attr('transform', `translate(${legendOffset + itemX}, 0)`);

				// Color line
				lg.append('line')
					.attr('x1', 0)
					.attr('x2', 18)
					.attr('y1', 0)
					.attr('y2', 0)
					.attr('stroke', p.color)
					.attr('stroke-width', chartTheme.legendLineWidth)
					.attr('stroke-linecap', 'round');

				// Dot on line
				lg.append('circle')
					.attr('cx', 9)
					.attr('cy', 0)
					.attr('r', chartTheme.legendDotRadius)
					.attr('fill', p.color);

				// Name
				lg.append('text')
					.attr('x', 24)
					.attr('y', 0)
					.attr('dy', '0.35em')
					.attr('font-size', chartTheme.legendTextSize)
					.style('fill', 'var(--text-secondary, var(--text-muted))')
					.text(p.player_name);
			}
		});
	}

	function handleMouseMove(e) {
		if (!scalesRef.x || rowsForTooltip.length === 0 || !svgEl) return;
		const { x: xScale, y: yScale, margin: m } = scalesRef;
		const svgRect = svgEl.getBoundingClientRect();
		const mouseX = e.clientX - svgRect.left - m.left;
		const mouseY = e.clientY - svgRect.top - m.top;

		const xVal = xScale.invert(mouseX);
		const bisect = d3.bisector((d) => d.x).left;

		// Find nearest point across all players
		let nearest = null;
		let minDist = Infinity;

		for (const entry of rowsForTooltip) {
			const points = entry.rows;
			const i = bisect(points, xVal, 1);

			const candidates = [];
			if (i > 0) candidates.push(points[i - 1]);
			if (i < points.length) candidates.push(points[i]);

			for (const point of candidates) {
				if (!point) continue;
				const px = xScale(point.x);
				const py = yScale(point.y);
					const dist = Math.sqrt((px - mouseX) ** 2 + (py - mouseY) ** 2);
					if (dist < minDist) {
						const tooltipPoint = toContainerPoint(px + m.left, py + m.top);
						minDist = dist;
						nearest = {
							row: point.row,
							player: entry.player,
							px: tooltipPoint.px,
							py: tooltipPoint.py
						};
					}
				}
			}

		if (nearest && minDist < 30) {
			tooltipData = nearest;
		} else {
			tooltipData = null;
		}
	}

	function handleMouseLeave() {
		tooltipData = null;
	}
</script>

<div class="chart-download-shell">
	{#if showBurnIn}<p class="burn-in-note">Highlighted: {BURN_IN_NOTE}</p>{/if}
	<div class="chart-download-toolbar">
		{#if assistantHref}<a class="btn btn-sm" href={assistantHref}>Use in an assistant</a>{/if}
		<ChartDownloadMenu
			{svgEl}
			captureRootEl={containerEl}
			filenameBase={exportFilenameBase}
		/>
	</div>
	<div
		bind:this={containerEl}
		class="trajectory-chart-container"
		onmousemove={handleMouseMove}
		onmouseleave={handleMouseLeave}
		role="img"
		aria-label={title}
	>
		<svg bind:this={svgEl} class="viewport-chart" width="100%" height={HEIGHT}></svg>

		{#if tooltipData}
			<div
				class="chart-tooltip trajectory-tooltip"
				bind:offsetWidth={tooltipWidth}
				style="left: {tooltipCentre(tooltipData.px, tooltipWidth, containerEl.clientWidth)}px; top: {tooltipData.py - 10}px;"
			>
				<span
					class="tooltip-player"
					style="color: {tooltipData.player.color}"
					>{tooltipData.player.player_name}</span
				>
					<span class="chart-tooltip-value"
						>{fmtMetric(getY(tooltipData.row))}</span
					>
				<span class="chart-tooltip-date">{tooltipData.row.date}</span>
				{#if timeScale === 'season-age'}
					<span class="chart-tooltip-date">{formatSeasonEndYearLabel(tooltipData.row.season || getSeasonStartYear(tooltipData.row.date) + 1)} · age-{tooltipData.row._seasonAge} season</span>
					<span class="chart-tooltip-date">Age {Number(tooltipData.row.age).toFixed(2)} on game date</span>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.burn-in-note { color: var(--text-muted); font-size: 0.85rem; margin: 0.5rem 0; }
	.trajectory-chart-container {
		position: relative;
		width: 100%;
		overflow: hidden;
	}

	.trajectory-tooltip {
		pointer-events: none;
		transform: translate(-50%, -100%);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
	}

	.tooltip-player {
		font-weight: 600;
		font-size: 12px;
	}
</style>
