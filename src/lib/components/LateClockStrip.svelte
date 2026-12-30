<script>
	// Current-season player on-floor share of team late-clock FGA (<=4s on live shot clock),
	// smoothed toward the 20% 1-of-5 baseline (k = 39), with exact raw attempt counts.
	import { formatLateClockShare } from '$lib/utils/lateClockShare.js';
	import { getMetricDefinition } from '$lib/utils/metricDefinitions.js';
	import MetricTooltip from './MetricTooltip.svelte';

	let { share = null, playerName = '' } = $props();

	const view = $derived(formatLateClockShare(share));
</script>

{#if view}
	<aside
		class="late-clock-strip"
		aria-label={`${view.seasonLabel ? `${view.seasonLabel} ` : ''}late-clock shot share${playerName ? ` for ${playerName}` : ''}`}
	>
		<div class="lc-heading">
			<span class="lc-label">
				{#if view.seasonLabel}<span class="lc-season">{view.seasonLabel}</span>{' '}{/if}Late-clock shot share
			</span>
			<span class="lc-clock">≤4s</span>
			<MetricTooltip text={getMetricDefinition('late_clock_shot_share')} label="About late-clock shot share">
				<span class="info-dot" aria-hidden="true">i</span>
			</MetricTooltip>
		</div>

		<div class="lc-metric">
			<strong class="lc-value" class:above={view.aboveBaseline}>{view.shrunkPct}</strong>
			<span
				class="lc-track"
				aria-hidden="true"
				title="Shrunk share on a 0–50% scale; marker shows the 20% (1-of-5) on-floor baseline"
			>
				<span class="lc-fill" class:above={view.aboveBaseline} style:width={`${view.barPct.toFixed(1)}%`}></span>
				<span class="lc-baseline" style:left={`${view.baselinePct.toFixed(1)}%`}></span>
			</span>
		</div>

		<p class="lc-counts">
			<span class="lc-ratio">{view.countsLabel}</span>
			<span class="lc-raw">({view.rawPct} raw)</span>{#if view.throughLabel}<span class="lc-through">{' '}· through {view.throughLabel}</span>{/if}
		</p>
	</aside>
{/if}

<style>
	.late-clock-strip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		padding: 10px 14px;
		background: var(--bg-elevated);
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-sm);
		font-size: 13px;
		font-variant-numeric: tabular-nums;
	}

	.lc-heading {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text);
		font-weight: 600;
	}

	.lc-season {
		color: var(--text-secondary);
		font-weight: 600;
	}

	.lc-clock {
		padding: 1px 6px;
		border: 1px solid var(--border);
		border-radius: 999px;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 500;
		color: var(--text-secondary);
		line-height: 1.4;
	}

	.lc-metric {
		display: inline-flex;
		align-items: center;
		gap: 10px;
	}

	.lc-value {
		font-family: var(--font-mono);
		font-size: 15px;
		font-weight: var(--figure-weight-strong, 600);
		color: var(--text);
		letter-spacing: -0.01em;
	}

	.lc-track {
		position: relative;
		display: inline-block;
		width: 84px;
		height: 6px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--border) 75%, transparent);
		overflow: visible;
	}

	.lc-fill {
		position: absolute;
		inset: 0 auto 0 0;
		border-radius: 999px;
		background: var(--text-muted);
	}

	.lc-fill.above {
		background: var(--accent);
	}

	.lc-baseline {
		position: absolute;
		top: -3px;
		bottom: -3px;
		width: 1.5px;
		background: var(--text-secondary);
		opacity: 0.7;
		transform: translateX(-50%);
	}

	.lc-counts {
		margin: 0;
		color: var(--text-secondary);
		font-size: 12.5px;
	}

	.lc-ratio {
		color: var(--text);
		font-weight: 500;
	}

	.lc-raw,
	.lc-through {
		color: var(--text-muted);
	}

	@media (max-width: 640px) {
		.late-clock-strip {
			justify-content: flex-start;
			gap: 6px 12px;
			padding: 10px 12px;
		}

		.lc-counts {
			flex-basis: 100%;
		}
	}
</style>
