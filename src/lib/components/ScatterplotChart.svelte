<script>
	import * as d3 from 'd3';
	import { getContext } from 'svelte';
	import { DISPLAY_VIEW_CONTEXT } from '$lib/displayMode.js';
	import { withResizeObserver } from '$lib/utils/chartResizeObserver.js';
	import { formatDollarsMillions, getMetricDisplayLabel } from '$lib/utils/csvPresets.js';
	import { withEstimatedTag } from '$lib/utils/salarySource.js';
	import { getChartLayout } from '$lib/utils/chartLayout.js';
	import { getPositionGroup, getPositionPaletteIndex, POSITION_GROUP_LABELS } from '$lib/utils/positionCategories.js';
	import { SHINY_COLORS, SHINY_SET1, getShinyChartPreset } from '$lib/utils/shinyDesign.js';
	import { getSeriesColor } from '$lib/utils/chartTheme.js';
	import ChartDownloadMenu from '$lib/components/ChartDownloadMenu.svelte';

	// `highlight`: nba_ids to draw large and named, with everyone else faded.
	let {
		players = [],
		xMetric = 'o_dpm',
		yMetric = 'd_dpm',
		colorByPosition = true,
		height = 500,
		highlight = []
	} = $props();

	let containerEl = $state(null);
	let svgEl = $state(null);
	let tooltipData = $state(null);
	let scalesRef = $state({ x: null, y: null, margin: null, w: 0, h: 0 });
	let pointsForTooltip = $state([]);
	const displayMode = getContext(DISPLAY_VIEW_CONTEXT) ?? { view: 'modern' };
	const shinyScatter = getShinyChartPreset('scatter');

	const exportFilenameBase = $derived(`scatterplot-${xMetric}-vs-${yMetric}`);

	const HEIGHT = $derived(Math.round(height));

	const PERCENT_METRICS = new Set(['x_fg_pct', 'x_fg3_pct', 'x_ft_pct', 'tr_fg3_pct', 'tr_ft_pct']);
	const MONEY_METRICS = new Set(['sal_market_fixed']);
	const SIGNED_METRICS = new Set([
		'dpm', 'o_dpm', 'd_dpm',
		'box_dpm', 'box_odpm', 'box_ddpm',
		'on_off_dpm', 'on_off_odpm', 'on_off_ddpm',
		'bayes_rapm_total', 'bayes_rapm_off', 'bayes_rapm_def',
		'surplus_value'
	]);

	// Three groups, because on a scatter every pair of colours has to stay distinguishable and a
	// fourth colour can't (the Shiny view keeps its archived five-group legend).
	const POSITION_LEGEND_ITEMS = ['guard', 'wing', 'big'].map((group, i) => ({
		group,
		label: POSITION_GROUP_LABELS[group],
		color: getSeriesColor(i)
	}));
	const SHINY_POSITION_LEGEND_LABELS = ['Guard', 'Forward', 'Center', 'Wing', 'Big'];

	function getPositionColor(position) {
		const group = getPositionGroup(position);
		return POSITION_LEGEND_ITEMS.find((item) => item.group === group)?.color || '#888';
	}

	function getShinyPositionColor(position) {
		const paletteIndex = getPositionPaletteIndex(position);
		return SHINY_SET1[paletteIndex ?? 8];
	}

	function fmtMetricValue(val, metric) {
		if (val === null || val === undefined) return '—';
		const n = Number.parseFloat(val);
		if (!Number.isFinite(n)) return '—';
		if (MONEY_METRICS.has(metric)) return formatDollarsMillions(n, 1);
		if (metric === 'surplus_value') return `${n >= 0 ? '+' : '-'}$${(Math.abs(n) / 1e6).toFixed(1)}M`;
		if (PERCENT_METRICS.has(metric)) return `${(n * 100).toFixed(1)}%`;
		if (SIGNED_METRICS.has(metric)) return `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;
		return n.toFixed(1);
	}

	function tickFormat(metric) {
		if (MONEY_METRICS.has(metric)) return (d) => formatDollarsMillions(d, 0);
		// Zero is a plain 0, not +0.0.
		if (metric === 'surplus_value') return (d) => (d === 0 ? '$0M' : `${d > 0 ? '+' : '-'}$${(Math.abs(d) / 1e6).toFixed(0)}M`);
		if (PERCENT_METRICS.has(metric)) return (d) => `${(d * 100).toFixed(0)}%`;
		if (SIGNED_METRICS.has(metric)) return (d) => (d === 0 ? '0' : `${d > 0 ? '+' : ''}${d.toFixed(1)}`);
		return null;
	}

	function clamp(value, min, max) {
		if (!Number.isFinite(value)) return min;
		return Math.min(Math.max(value, min), max);
	}

	// Fit a label in the nearest open space. Try the dot's row first, then
	// work outwards. Each occupied box can bound a free space on either side.
	function labelPosition(px, py, length, w, h, gap, occupied) {
		let best = null;
		const step = 20;
		for (let dy = 0; dy < h && dy < (best?.distance ?? Infinity); dy += step) {
			for (const cy of dy ? [py - dy, py + dy] : [py]) {
				const top = cy - 8, bottom = cy + 8;
				if (top < 0 || bottom > h) continue;
				const row = occupied.filter((b) => top < b.bottom && bottom > b.top);
				const starts = [px + gap, px - gap - length, ...row.flatMap((b) => [b.right, b.left - length])];
				if (dy) starts.push(clamp(px - length / 2, 0, w - length));
				for (const left of starts) {
					const right = left + length;
					if (left < 0 || right > w || row.some((b) => left < b.right && right > b.left)) continue;
					const end = clamp(px, left, right);
					const distance = Math.hypot(px - end, dy);
					if (!best || distance < best.distance) best = { left, right, top, bottom, cy, end, distance };
				}
			}
		}
		return best;
	}

	function toContainerPoint(px, py) {
		if (!svgEl || !containerEl) return { px, py };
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
			pointsForTooltip = [];
			return;
		}
		void xMetric;
		void yMetric;
		void colorByPosition;
		void players;
		void displayMode.view;
		void HEIGHT;
		void highlight;
		renderChart();
		return withResizeObserver({ element: containerEl, onResize: renderChart });
	});

	function renderChart() {
		const svg = d3.select(svgEl);
		svg.selectAll('*').remove();

		const width = containerEl?.clientWidth ?? 0;
		if (!width) return;
		const isShinyView = displayMode.view === 'shiny';

		// Prepare data points
		const points = [];
		for (const p of players) {
			const xVal = Number.parseFloat(p[xMetric]);
			const yVal = Number.parseFloat(p[yMetric]);
			if (!Number.isFinite(xVal) || !Number.isFinite(yVal)) continue;
			points.push({ player: p, xVal, yVal });
		}
		pointsForTooltip = points;
		if (points.length === 0) return;

		const layout = getChartLayout(width);
		const { isMobile, margin } = layout;
		const w = width - margin.left - margin.right;
		const height = svgEl.clientHeight;
		const h = height - margin.top - margin.bottom;
		const yTicks = Math.min(layout.yTicks, Math.max(2, Math.floor(h / 26)));

		const g = svg
			.append('g')
			.attr('transform', `translate(${margin.left},${margin.top})`);

		// Scales with padding
		const xExtent = d3.extent(points, (d) => d.xVal);
		const yExtent = d3.extent(points, (d) => d.yVal);
		const xRange = xExtent[1] - xExtent[0];
		const yRange = yExtent[1] - yExtent[0];
		// Shooting percentages are fractions: a 0.1 floor would pad them by ten points.
		const xPad = Math.max(xRange * 0.05, PERCENT_METRICS.has(xMetric) ? 0.01 : 0.1);
		const yPad = Math.max(yRange * 0.05, PERCENT_METRICS.has(yMetric) ? 0.01 : 0.1);

		const x = d3.scaleLinear()
			.domain([xExtent[0] - xPad, xExtent[1] + xPad])
			.range([0, w])
			.nice();
		const y = d3.scaleLinear()
			.domain([yExtent[0] - yPad, yExtent[1] + yPad])
			.range([h, 0])
			.nice();

		scalesRef = { x, y, margin, w, h };

		if (isShinyView && shinyScatter.plotBorder) {
			g.append('rect')
				.attr('width', w)
				.attr('height', h)
				.attr('fill', 'none')
				.attr('stroke', 'var(--shiny-season-rule)')
				.attr('stroke-width', 1);
		}

		// Grid lines
		if (!isShinyView) {
			g.append('g')
			.call(
				d3.axisLeft(y)
					.ticks(yTicks)
					.tickSize(-w)
					.tickFormat(() => '')
			)
			.call((sel) => sel.select('.domain').remove())
			.call((sel) =>
				sel.selectAll('.tick line')
					.attr('stroke', 'var(--border-subtle, #333)')
					.attr('stroke-dasharray', '2,3')
			);

			g.append('g')
			.call(
				d3.axisBottom(x)
					.ticks(layout.xTicks)
					.tickSize(-h)
					.tickFormat(() => '')
			)
			.attr('transform', `translate(0,${h})`)
			.call((sel) => sel.select('.domain').remove())
			.call((sel) =>
				sel.selectAll('.tick line')
					.attr('stroke', 'var(--border-subtle, #333)')
					.attr('stroke-dasharray', '2,3')
			);
		}

		// Zero baselines
		const xDomain = x.domain();
		const yDomain = y.domain();
		if (SIGNED_METRICS.has(xMetric) && xDomain[0] <= 0 && xDomain[1] >= 0) {
			g.append('line')
				.attr('x1', x(0)).attr('x2', x(0))
				.attr('y1', 0).attr('y2', h)
				.attr('stroke', isShinyView ? 'var(--shiny-chart-line)' : 'var(--graphic-muted)')
				.attr('stroke-width', isShinyView ? 2 : 1)
				.attr('stroke-dasharray', '6,4')
				.attr('opacity', isShinyView ? 1 : 0.5);
		}
		if (SIGNED_METRICS.has(yMetric) && yDomain[0] <= 0 && yDomain[1] >= 0) {
			g.append('line')
				.attr('x1', 0).attr('x2', w)
				.attr('y1', y(0)).attr('y2', y(0))
				.attr('stroke', isShinyView ? 'var(--shiny-chart-line)' : 'var(--graphic-muted)')
				.attr('stroke-width', isShinyView ? 2 : 1)
				.attr('stroke-dasharray', '6,4')
				.attr('opacity', isShinyView ? 1 : 0.5);
		}

		// Dots
		const dotRadius = isShinyView ? shinyScatter.pointRadius : (isMobile ? 3 : 4);
		const dotFill = (d) =>
			colorByPosition
				? (isShinyView ? getShinyPositionColor(d.player.position) : getPositionColor(d.player.position))
				: (isShinyView ? SHINY_COLORS.scatterBase : 'var(--accent)');
		const highlighted = new Set((highlight ?? []).map(Number));
		const isHighlighted = (d) => highlighted.has(Number(d.player.nba_id));
		// The rest fade only when a pick is actually drawn (one without both stats isn't).
		const picks = points.filter(isHighlighted);
		g.selectAll('circle.scatter-dot')
			.data(points)
			.join('circle')
			.attr('class', 'scatter-dot')
			.attr('cx', (d) => x(d.xVal))
			.attr('cy', (d) => y(d.yVal))
			.attr('r', dotRadius)
			.attr('fill', dotFill)
			// Modern dots are solid, since translucency pulls the palette under 3:1 contrast; a ring in
			// the background colour keeps overlapping players apart. Highlighting fades the rest.
			.attr('opacity', (d) =>
				picks.length > 0 && !isHighlighted(d) ? 0.22 : (isShinyView ? shinyScatter.pointOpacity : 1)
			)
			.attr('stroke', 'var(--bg-surface)')
			.attr('stroke-width', isShinyView ? 0.5 : 1);

		// Keep the legend clear of highlighted dots, especially near the top of a short plot.
		const legendWidth = isShinyView ? 90 : 120;
		const legendHeight = isShinyView ? 90 : 56;
		const crowded = (left) => picks.some((d) => y(d.yVal) < legendHeight + dotRadius &&
			x(d.xVal) >= left - 12 && x(d.xVal) <= left + legendWidth + 12);
		const legendX = crowded(w - legendWidth) && !crowded(10) ? 10 : w - legendWidth;
		if (picks.length > 0) {
			const pickG = g.append('g').attr('class', 'scatter-picks');
			pickG.selectAll('circle')
				.data(picks)
				.join('circle')
				.attr('cx', (d) => x(d.xVal))
				.attr('cy', (d) => y(d.yVal))
				.attr('r', dotRadius + 3)
				.attr('fill', dotFill)
				.attr('stroke', 'var(--text)')
				.attr('stroke-width', 1.5);
			const labels = pickG.selectAll('text')
				.data([...picks].sort((a, b) => b.yVal - a.yVal))
				.join('text')
				.attr('dy', '0.35em')
				.attr('font-size', '12px')
				.attr('font-weight', 700)
				.style('fill', 'var(--text)')
				.style('paint-order', 'stroke')
				.style('stroke', 'var(--bg-surface)')
				.style('stroke-width', '3px')
				.text((d) => d.player.player_name);

			// Up to eight picks. Try either side of each dot, then nearby rows.
			// A leader keeps a displaced name tied to the right player.
			const gap = dotRadius + 7;
			const occupied = picks.map((d) => ({
				left: x(d.xVal) - gap, right: x(d.xVal) + gap, top: y(d.yVal) - gap, bottom: y(d.yVal) + gap
			}));
			if (colorByPosition) occupied.push({ left: legendX - 8, right: legendX + legendWidth, top: 0, bottom: legendHeight });
			labels.each(function (d) {
				const px = x(d.xVal), py = y(d.yVal);
				const label = labelPosition(px, py, this.getComputedTextLength(), w, h, gap, occupied);
				if (!label) return this.remove(); // All picks are also listed above the chart.
				occupied.push({ ...label, left: label.left - 8, right: label.right + 8 });
				d3.select(this).attr('x', label.left).attr('y', label.cy);
				if (label.distance > gap + 1) pickG.insert('line', ':first-child')
					.attr('x1', px).attr('y1', py).attr('x2', label.end).attr('y2', label.cy)
					.attr('stroke', 'var(--text-muted)');
			});
		}

		// X axis
		const xAxisCall = d3.axisBottom(x).ticks(layout.xTicks);
		const xFmt = tickFormat(xMetric);
		if (xFmt) xAxisCall.tickFormat(xFmt);
		const xAxisG = g.append('g')
			.attr('transform', `translate(0,${h})`)
			.call(xAxisCall);
		xAxisG.select('.domain').attr('stroke', 'var(--border, #555)');
		xAxisG.selectAll('.tick text')
			.style('fill', 'var(--text-muted)')
			.attr('font-size', layout.tickFontSize);
		xAxisG.selectAll('.tick line')
			.attr('stroke', 'var(--border, #555)');

		// X axis label
		g.append('text')
			.attr('x', w / 2)
			.attr('y', h + 38)
			.attr('text-anchor', 'middle')
			.attr('font-size', isShinyView ? '16px' : '13px')
			.attr('font-weight', isShinyView ? '400' : '600')
			.style('fill', 'var(--text)')
			.text(getMetricDisplayLabel(xMetric));

		// Attribution
		g.append('text')
			.attr('x', w / 2)
			.attr('y', h + 55)
			.attr('text-anchor', 'middle')
			.attr('font-size', '11px')
			.style('fill', 'var(--text-muted)')
			.text('@kmedved | www.darko.app | @anpatt7');

		// Y axis
		const yAxisCall = d3.axisLeft(y).ticks(yTicks);
		const yFmt = tickFormat(yMetric);
		if (yFmt) yAxisCall.tickFormat(yFmt);
		const yAxisG = g.append('g').call(yAxisCall);
		yAxisG.select('.domain').attr('stroke', 'var(--border, #555)');
		yAxisG.selectAll('.tick text')
			.style('fill', 'var(--text-muted)')
			.attr('font-size', '11px');
		yAxisG.selectAll('.tick line')
			.attr('stroke', 'var(--border, #555)');

		// Y axis label, hung 4px inside the chart's left edge whatever the margin.
		g.append('text')
			.attr('transform', 'rotate(-90)')
			.attr('x', -h / 2)
			.attr('y', -margin.left + 4)
			.attr('dy', '0.9em')
			.attr('text-anchor', 'middle')
			.attr('font-size', isShinyView ? '16px' : '13px')
			.attr('font-weight', isShinyView ? '400' : '600')
			.style('fill', 'var(--text)')
			.text(getMetricDisplayLabel(yMetric));

		// Chart title
		svg.append('text')
			.attr('x', width / 2)
			.attr('y', 24)
			.attr('text-anchor', 'middle')
			.attr('font-size', isShinyView ? '20px' : '16px')
			.attr('font-weight', isShinyView ? '400' : '700')
			.style('fill', 'var(--text)')
			.text(`${getMetricDisplayLabel(xMetric)} vs ${getMetricDisplayLabel(yMetric)}`);

		// Position legend (inside SVG when coloring)
		if (colorByPosition) {
			// Room for the longest label ("Wings & forwards") at 11px.
			const legendG = g.append('g')
				.attr('transform', `translate(${legendX}, ${isMobile ? 10 : 5})`);

			const legendItems = isShinyView
				? SHINY_POSITION_LEGEND_LABELS.map((label, i) => ({ label, color: SHINY_SET1[i] }))
				: POSITION_LEGEND_ITEMS;
			legendItems.forEach((item, i) => {
				const row = legendG.append('g')
					.attr('transform', `translate(0, ${i * 18})`);

				row.append('circle')
					.attr('cx', 0)
					.attr('cy', 0)
					.attr('r', 4)
					.attr('fill', item.color)
					.attr('opacity', 0.8);

				row.append('text')
					.attr('x', 10)
					.attr('y', 0)
					.attr('dy', '0.35em')
					.attr('font-size', '11px')
					.style('fill', 'var(--text-secondary)')
					.text(item.label);
			});
		}

		// Player count; phones give it a line of its own under the title.
		svg.append('text')
			.attr('x', margin.left + 4)
			.attr('y', isMobile ? 42 : 24)
			.attr('text-anchor', 'start')
			.attr('font-size', '11px')
			.style('fill', 'var(--text-muted)')
			.text(`${points.length} players`);
	}

	function handleMouseMove(e) {
		if (!scalesRef.x || pointsForTooltip.length === 0 || !svgEl) return;
		const { x: xScale, y: yScale, margin: m } = scalesRef;
		const svgRect = svgEl.getBoundingClientRect();
		const mouseX = e.clientX - svgRect.left - m.left;
		const mouseY = e.clientY - svgRect.top - m.top;

		let nearest = null;
		let minDist = Infinity;

		// A displaced name still belongs to its player, even over a different dot.
		const named = e.target.matches('.scatter-picks text') ? d3.select(e.target).datum() : null;
		for (const point of named ? [named] : pointsForTooltip) {
			const px = xScale(point.xVal);
			const py = yScale(point.yVal);
			const dist = Math.sqrt((px - mouseX) ** 2 + (py - mouseY) ** 2);
			if (dist < minDist) {
				minDist = dist;
				nearest = { point, px, py };
			}
		}

		if (nearest && (named || minDist < 40)) {
			const tooltipPoint = toContainerPoint(nearest.px + m.left, nearest.py + m.top);
			tooltipData = {
				player: nearest.point.player,
				xVal: nearest.point.xVal,
				yVal: nearest.point.yVal,
				px: tooltipPoint.px,
				py: tooltipPoint.py
			};
		} else {
			tooltipData = null;
		}
	}

	function handleMouseLeave() {
		tooltipData = null;
	}
</script>

<div class="chart-download-shell">
	<div class="chart-download-toolbar">
		<ChartDownloadMenu
			{svgEl}
			captureRootEl={containerEl}
			filenameBase={exportFilenameBase}
		/>
	</div>
	<div
		bind:this={containerEl}
		class="scatterplot-chart-container"
		onmousemove={handleMouseMove}
		onpointerdown={handleMouseMove}
		onmouseleave={handleMouseLeave}
		role="img"
		aria-label="Player scatterplot"
	>
		<svg bind:this={svgEl} class="viewport-chart" width="100%" height={HEIGHT}></svg>

		{#if tooltipData}
			<div
				class="chart-tooltip scatterplot-tooltip"
				style="left: {tooltipData.px}px; top: {tooltipData.py - 10}px;"
			>
				<span class="tooltip-player-name">{tooltipData.player.player_name || '—'}</span>
				<span class="tooltip-meta">
					{[tooltipData.player.position, tooltipData.player.team_name].filter(Boolean).join(' · ')}
				</span>
				<span class="chart-tooltip-value">
					{getMetricDisplayLabel(xMetric)}: {xMetric === 'surplus_value' ? withEstimatedTag(fmtMetricValue(tooltipData.xVal, xMetric), tooltipData.player) : fmtMetricValue(tooltipData.xVal, xMetric)}
				</span>
				<span class="chart-tooltip-value">
					{getMetricDisplayLabel(yMetric)}: {yMetric === 'surplus_value' ? withEstimatedTag(fmtMetricValue(tooltipData.yVal, yMetric), tooltipData.player) : fmtMetricValue(tooltipData.yVal, yMetric)}
				</span>
			</div>
		{/if}
	</div>
</div>

<style>
	.scatterplot-chart-container {
		position: relative;
		width: 100%;
		overflow: hidden;
	}

	.scatterplot-tooltip {
		pointer-events: none;
		transform: translate(-50%, -100%);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		white-space: nowrap;
	}

	.tooltip-player-name {
		font-weight: 600;
		font-size: 13px;
	}

	.tooltip-meta {
		font-size: 11px;
		color: var(--text-muted);
	}
</style>
