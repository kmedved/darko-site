<script>
	import * as d3 from 'd3';
	import { getContext } from 'svelte';
	import { DISPLAY_VIEW_CONTEXT } from '$lib/displayMode.js';
	import { withResizeObserver } from '$lib/utils/chartResizeObserver.js';
	import { getMetricDisplayLabel } from '$lib/utils/csvPresets.js';
	import { SHINY_SET1 } from '$lib/utils/shinyDesign.js';
	import { tooltipCentre } from '$lib/utils/tooltipPosition.js';
	import ChartDownloadMenu from '$lib/components/ChartDownloadMenu.svelte';

	let {
		playerName = '',
		// Who the player is ranked among, like "Among bigs".
		peers = 'Among all players',
		date = '',
		percentiles = [],
		selectedMetrics = [],
		rawValues = {},
		// Names that beat the shared metric labels here, like the skills' ("Rim protection").
		labels = {}
	} = $props();

	let chartRootEl = $state(null);
	let svgEl = $state(null);
	let tooltipData = $state(null);
	let tooltipWidth = $state(0);
	const displayMode = getContext(DISPLAY_VIEW_CONTEXT) ?? { view: 'modern' };
	const exportFilenameBase = $derived(playerName ? `${playerName}-talent-percentiles` : 'talent-percentiles');

	const ROW_HEIGHT = 50;
	const BAR_HEIGHT = 18;
	// Room for the title and subtitle over the first row's label, which on a narrow chart sits
	// under the centred subtitle rather than beside it.
	const MARGIN_TOP = 68;
	const chartHeight = $derived(
		displayMode.view === 'shiny'
			? Math.min(460, 320 + Math.max(0, selectedMetrics.length - 5) * 18)
			: MARGIN_TOP + selectedMetrics.length * ROW_HEIGHT + 65
	);

	const ZONE_DEFS = [
		{ min: 0, max: 25, fill: 'rgba(239,68,68,0.22)', label: 'Poor', labelColor: '#ef4444' },
		{ min: 25, max: 50, fill: 'rgba(249,115,22,0.22)', label: 'Below Avg', labelColor: '#f97316' },
		{ min: 50, max: 75, fill: 'rgba(234,179,8,0.22)', label: 'Average', labelColor: '#eab308' },
		{ min: 75, max: 90, fill: 'rgba(34,197,94,0.22)', label: 'Above Avg', labelColor: '#22c55e' },
		{ min: 90, max: 100, fill: 'rgba(59,130,246,0.22)', label: 'Elite', labelColor: '#3b82f6' }
	];

	function getTierDef(pct) {
		for (let i = ZONE_DEFS.length - 1; i >= 0; i--) {
			if (pct >= ZONE_DEFS[i].min) return ZONE_DEFS[i];
		}
		return ZONE_DEFS[0];
	}

	const PERCENT_METRICS = new Set(['tr_fg3_pct', 'tr_ft_pct', 'x_fg_pct', 'x_fg3_pct', 'x_ft_pct', 'ts_pct', 'tov_pct']);

	function labelFor(metric) {
		return labels[metric] ?? getMetricDisplayLabel(metric);
	}
	const MONEY_METRICS = new Set(['sal_market_fixed']);
	const SIGNED_METRICS = new Set([
		'dpm', 'o_dpm', 'd_dpm', 'box_dpm', 'box_odpm', 'box_ddpm',
		'on_off_dpm', 'on_off_odpm', 'on_off_ddpm',
		'bayes_rapm_total', 'bayes_rapm_off', 'bayes_rapm_def'
	]);

	function fmtRawValue(metric, val) {
		const n = Number.parseFloat(val);
		if (!Number.isFinite(n)) return '';
		if (MONEY_METRICS.has(metric)) return '$' + (n / 1e6).toFixed(1) + 'M';
		if (PERCENT_METRICS.has(metric)) return (n * 100).toFixed(1) + '%';
		if (SIGNED_METRICS.has(metric)) return (n >= 0 ? '+' : '') + n.toFixed(1);
		return n.toFixed(1);
	}

	function ordinal(n) {
		const mod100 = n % 100;
		if (mod100 >= 11 && mod100 <= 13) return n + 'th';
		const mod10 = n % 10;
		if (mod10 === 1) return n + 'st';
		if (mod10 === 2) return n + 'nd';
		if (mod10 === 3) return n + 'rd';
		return n + 'th';
	}

	$effect(() => {
		if (!svgEl || !chartRootEl || selectedMetrics.length === 0) return;
		void percentiles;
		void selectedMetrics;
		void playerName;
		void displayMode.view;
		renderChart();
		return withResizeObserver({ element: chartRootEl, onResize: renderChart });
	});

	function renderChart() {
		const svg = d3.select(svgEl);
		svg.selectAll('*').remove();
		tooltipData = null;

		const width = chartRootEl?.clientWidth ?? 0;
		if (width === 0) return;

		const clipId = 'gauge-clip-' + Math.random().toString(36).slice(2, 8);

		const margin = { top: MARGIN_TOP, right: 20, bottom: 55, left: 20 };
		const w = width - margin.left - margin.right;

		const g = svg
			.append('g')
			.attr('transform', `translate(${margin.left},${margin.top})`);

		let data = selectedMetrics
			.map((metric) => {
				const p = percentiles.find((d) => d.metric === metric);
				return p ? { ...p } : null;
			})
			.filter(Boolean);

		if (data.length === 0) return;
		if (displayMode.view === 'shiny') {
			renderShinyChart({ svg, width, data });
			return;
		}
		data = data.sort((a, b) => b.value - a.value);

		const xScale = d3.scaleLinear().domain([0, 100]).range([0, w]);

		// Render each row
		data.forEach((d, i) => {
			const rowY = i * ROW_HEIGHT;
			const tier = getTierDef(d.value);
			const rowG = g.append('g').attr('transform', `translate(0,${rowY})`);

			// Metric label (above bar, left)
			rowG.append('text')
				.attr('x', 2)
				.attr('y', -6)
				.attr('text-anchor', 'start')
				.attr('font-size', '12px')
				.attr('font-weight', '600')
				.style('fill', 'var(--text)')
				.text(labelFor(d.metric));

			// Tier label (above bar, right)
			rowG.append('text')
				.attr('x', w)
				.attr('y', -6)
				.attr('text-anchor', 'end')
				.attr('font-size', '11px')
				.attr('font-weight', '600')
				.style('fill', tier.labelColor)
				.text(tier.label);

			// ClipPath for rounded edges
			const rowClipId = clipId + '-' + i;
			const defs = rowG.append('defs');
			defs.append('clipPath')
				.attr('id', rowClipId)
				.append('rect')
				.attr('x', 0)
				.attr('y', 0)
				.attr('width', w)
				.attr('height', BAR_HEIGHT)
				.attr('rx', 4);

			const clipG = rowG.append('g')
				.attr('clip-path', `url(#${rowClipId})`);

			// Zone background rects
			ZONE_DEFS.forEach((zone) => {
				clipG.append('rect')
					.attr('x', xScale(zone.min))
					.attr('y', 0)
					.attr('width', xScale(zone.max) - xScale(zone.min))
					.attr('height', BAR_HEIGHT)
					.attr('fill', zone.fill);
			});

			// Zone boundary lines
			[25, 50, 75, 90].forEach((boundary) => {
				clipG.append('line')
					.attr('x1', xScale(boundary))
					.attr('x2', xScale(boundary))
					.attr('y1', 0)
					.attr('y2', BAR_HEIGHT)
					.attr('stroke', 'var(--border-subtle, #333)')
					.attr('stroke-width', 0.5);
			});

			// Bar outline
			rowG.append('rect')
				.attr('x', 0)
				.attr('y', 0)
				.attr('width', w)
				.attr('height', BAR_HEIGHT)
				.attr('rx', 4)
				.attr('fill', 'none')
				.attr('stroke', 'var(--border-subtle, #333)')
				.attr('stroke-width', 0.5);

			// Marker line at percentile value
			const markerX = xScale(d.value);
			rowG.append('line')
				.attr('x1', markerX)
				.attr('x2', markerX)
				.attr('y1', -3)
				.attr('y2', BAR_HEIGHT + 3)
				.attr('stroke', 'var(--text)')
				.attr('stroke-width', 2.5)
				.attr('stroke-linecap', 'round');

			// Invisible hover rect for tooltip
			rowG.append('rect')
				.attr('x', 0)
				.attr('y', -12)
				.attr('width', w)
				.attr('height', ROW_HEIGHT)
				.attr('fill', 'transparent')
				.attr('cursor', 'pointer')
				.on('mouseenter', function (event) {
					const containerRect = chartRootEl.querySelector('.percentiles-chart-container').getBoundingClientRect();
					const svgRect = svgEl.getBoundingClientRect();
					const px = markerX + margin.left + (svgRect.left - containerRect.left);
					const py = rowY + margin.top + (svgRect.top - containerRect.top);
					const rawFormatted = fmtRawValue(d.metric, rawValues[d.metric]);
					tooltipData = {
						metric: d.metric,
						percentile: d.value,
						raw: rawFormatted,
						label: labelFor(d.metric),
						px,
						py
					};
				})
				.on('mouseleave', function () {
					tooltipData = null;
				});
		});

		// Legend
		const legendItems = [
			{ label: 'Elite 90+', fill: ZONE_DEFS[4].fill, color: ZONE_DEFS[4].labelColor },
			{ label: 'Above Avg 75+', fill: ZONE_DEFS[3].fill, color: ZONE_DEFS[3].labelColor },
			{ label: 'Avg 50+', fill: ZONE_DEFS[2].fill, color: ZONE_DEFS[2].labelColor },
			{ label: 'Below 25+', fill: ZONE_DEFS[1].fill, color: ZONE_DEFS[1].labelColor },
			{ label: 'Poor <25', fill: ZONE_DEFS[0].fill, color: ZONE_DEFS[0].labelColor }
		];

		// Centred rows that wrap on a narrow chart instead of running off both edges.
		const legendY = data.length * ROW_HEIGHT + 10;
		const legendRowGap = 18;
		const legendG = g.append('g').attr('transform', `translate(0,${legendY})`);
		const legendRows = [[]];
		let rowWidth = 0;

		legendItems.forEach((item) => {
			const itemG = legendG.append('g');
			itemG.append('rect')
				.attr('width', 12)
				.attr('height', 12)
				.attr('rx', 2)
				.attr('fill', item.fill)
				.attr('stroke', item.color)
				.attr('stroke-width', 0.5);
			itemG.append('text')
				.attr('x', 16)
				.attr('y', 10)
				.attr('font-size', '11px')
				.style('fill', 'var(--text-muted)')
				.text(item.label);
			const itemWidth = itemG.node().getBBox().width;
			if (rowWidth > 0 && rowWidth + itemWidth > w) {
				legendRows.push([]);
				rowWidth = 0;
			}
			legendRows.at(-1).push({ node: itemG, x: rowWidth, width: itemWidth });
			rowWidth += itemWidth + 14;
		});

		legendRows.forEach((row, rowIndex) => {
			const last = row.at(-1);
			const offset = (w - (last.x + last.width)) / 2;
			row.forEach((item) => item.node.attr('transform', `translate(${offset + item.x},${rowIndex * legendRowGap})`));
		});

		// Extra legend rows push the attribution down and grow the chart to match.
		const legendExtra = (legendRows.length - 1) * legendRowGap;
		svg.attr('height', chartHeight + legendExtra);

		// Chart title
		svg.append('text')
			.attr('x', width / 2)
			.attr('y', 22)
			.attr('text-anchor', 'middle')
			.attr('font-size', '16px')
			.attr('font-weight', '700')
			.style('fill', 'var(--text)')
			.text(playerName + ' \u2014 Talent Percentiles');

		// Subtitle
		svg.append('text')
			.attr('x', width / 2)
			.attr('y', 42)
			.attr('text-anchor', 'middle')
			.attr('font-size', '13px')
			.attr('font-weight', '600')
			.style('fill', 'var(--text-secondary)')
			.text([peers, date].filter(Boolean).join(' · '));

		// Attribution
		const attrY = margin.top + data.length * ROW_HEIGHT + 45 + legendExtra;
		svg.append('text')
			.attr('x', width / 2)
			.attr('y', attrY)
			.attr('text-anchor', 'middle')
			.attr('font-size', '11px')
			.style('fill', 'var(--text-muted)')
			.text('@kmedved | www.darko.app | @anpatt7');
	}

	function renderShinyChart({ svg, width, data }) {
		const isMobile = width < 500;
		const height = chartHeight;
		const margin = {
			top: 70,
			right: isMobile ? 10 : 20,
			bottom: isMobile ? 112 : 88,
			left: isMobile ? 48 : 62
		};
		const innerWidth = width - margin.left - margin.right;
		const innerHeight = height - margin.top - margin.bottom;
		const x = d3
			.scaleBand()
			.domain(data.map((point) => point.metric))
			.range([0, innerWidth])
			.padding(data.length > 7 ? 0.18 : 0.28);
		const y = d3.scaleLinear().domain([0, 100]).range([innerHeight, 0]);
		const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

		g.append('rect')
			.attr('width', innerWidth)
			.attr('height', innerHeight)
			.attr('fill', 'var(--shiny-panel-bg, var(--bg-surface))')
			.attr('stroke', 'var(--shiny-season-rule)')
			.attr('stroke-width', 1);

		g.selectAll('.percentile-bar')
			.data(data)
			.join('rect')
			.attr('class', 'percentile-bar')
			.attr('x', (point) => x(point.metric))
			.attr('y', (point) => y(point.value))
			.attr('width', x.bandwidth())
			.attr('height', (point) => innerHeight - y(point.value))
			.attr('fill', (_, index) => SHINY_SET1[index % SHINY_SET1.length])
			.attr('stroke', 'darkgray')
			.attr('stroke-width', 1)
			.attr('cursor', 'pointer')
			.on('mouseenter', function (event, point) {
				const container = chartRootEl.querySelector('.percentiles-chart-container');
				const containerRect = container.getBoundingClientRect();
				const svgRect = svgEl.getBoundingClientRect();
				tooltipData = {
					metric: point.metric,
					percentile: point.value,
					raw: fmtRawValue(point.metric, rawValues[point.metric]),
					label: labelFor(point.metric),
					px: margin.left + x(point.metric) + x.bandwidth() / 2 + svgRect.left - containerRect.left,
					py: margin.top + y(point.value) + svgRect.top - containerRect.top
				};
			})
			.on('mouseleave', function () {
				tooltipData = null;
			});

		const xAxis = g
			.append('g')
			.attr('transform', `translate(0,${innerHeight})`)
			.call(d3.axisBottom(x).tickFormat((metric) => labelFor(metric)));
		xAxis.select('.domain').attr('stroke', 'var(--shiny-season-rule)');
		xAxis.selectAll('.tick line').attr('stroke', 'var(--shiny-season-rule)');
		xAxis
			.selectAll('.tick text')
			.attr('font-size', '11px')
			.attr('transform', data.length > 5 || isMobile ? 'rotate(-28)' : null)
			.style('text-anchor', data.length > 5 || isMobile ? 'end' : 'middle')
			.attr('dx', data.length > 5 || isMobile ? '-0.4em' : null)
			.attr('dy', data.length > 5 || isMobile ? '0.45em' : '0.71em')
			.style('fill', 'var(--text)');

		const yAxis = g
			.append('g')
			.call(d3.axisLeft(y).tickValues(d3.range(0, 101, 10)).tickFormat((value) => `${value}%`));
		yAxis.select('.domain').attr('stroke', 'var(--shiny-season-rule)');
		yAxis.selectAll('.tick line').attr('stroke', 'var(--shiny-season-rule)');
		yAxis.selectAll('.tick text').attr('font-size', '11px').style('fill', 'var(--text)');

		g.append('text')
			.attr('transform', 'rotate(-90)')
			.attr('x', -innerHeight / 2)
			.attr('y', isMobile ? -37 : -48)
			.attr('text-anchor', 'middle')
			.attr('font-size', isMobile ? '12px' : '14px')
			.style('fill', 'var(--text)')
			.text('Percentile');

		svg.append('text')
			.attr('x', width / 2)
			.attr('y', 24)
			.attr('text-anchor', 'middle')
			.attr('font-size', isMobile ? '16px' : '18px')
			.attr('font-weight', '400')
			.style('fill', 'var(--text)')
			.text(playerName);

		svg.append('text')
			.attr('x', width / 2)
			.attr('y', 47)
			.attr('text-anchor', 'middle')
			.attr('font-size', isMobile ? '12px' : '15px')
			.attr('font-weight', '400')
			.style('fill', 'var(--text)')
			.text(date ? `${peers} (${date})` : peers);

		svg.append('text')
			.attr('x', width / 2)
			.attr('y', height - 8)
			.attr('text-anchor', 'middle')
			.attr('font-size', '11px')
			.style('fill', 'var(--text-muted)')
			.text('@kmedved | www.darko.app | @anpatt7');
	}
</script>

<div class="chart-download-shell" bind:this={chartRootEl}>
	<div class="chart-download-toolbar">
		<ChartDownloadMenu
			{svgEl}
			captureRootEl={chartRootEl}
			filenameBase={exportFilenameBase}
		/>
	</div>
	<div
		class="percentiles-chart-container"
		role="img"
		aria-label={playerName ? `${playerName} talent percentiles` : 'Talent percentiles'}
	>
		<svg bind:this={svgEl} width="100%" height={chartHeight}></svg>
		{#if tooltipData}
			<div
				class="chart-tooltip percentile-tooltip"
				bind:offsetWidth={tooltipWidth}
				style="left: {tooltipCentre(tooltipData.px, tooltipWidth, chartRootEl.clientWidth)}px; top: {tooltipData.py - 10}px;"
			>
				<span class="chart-tooltip-label">{tooltipData.label}</span>
				{#if tooltipData.raw}
					<span class="chart-tooltip-value">{tooltipData.raw}</span>
				{/if}
				<span class="chart-tooltip-date">{ordinal(tooltipData.percentile)} percentile</span>
			</div>
		{/if}
	</div>
</div>

<style>
	.percentiles-chart-container {
		position: relative;
		width: 100%;
	}

	.percentile-tooltip {
		pointer-events: none;
		transform: translate(-50%, -100%);
	}

	.chart-tooltip-label {
		font-weight: 600;
		font-size: 12px;
		color: var(--text);
	}
</style>
