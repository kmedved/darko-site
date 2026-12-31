<script>
	import { onDestroy } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	let { firstSeason, last, time = $bindable(0), stepButtons = false, seasonMs = 1100 } = $props();
	let playing = $state(false);
	let raf = 0;
	const season = $derived(firstSeason + Math.round(time));

	export function stop() {
		playing = false;
		cancelAnimationFrame(raf);
	}

	function step(delta) {
		stop();
		time = Math.round(time) + delta;
	}

	function play() {
		if (playing) {
			stop();
			time = Math.round(time);
			return;
		}
		if (time >= last) time = 0;
		playing = true;
		// Apply the current speed only to the interval since the last frame.
		let elapsed = time;
		let previous = performance.now();
		const tick = (now) => {
			// A frame can be timestamped just before the click that requested it.
			elapsed += Math.max(0, now - previous) / seasonMs;
			previous = Math.max(previous, now);
			// Reduced motion steps a season at a time instead of gliding.
			time = Math.min(last, prefersReducedMotion.current ? Math.floor(elapsed) : elapsed);
			if (time >= last) stop();
			else raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
	}

	onDestroy(() => {
		if (playing) stop();
	});
</script>

<div class="league-controls" data-shiny-surface="controls">
	<div class="transport">
		{#if stepButtons}
			<button type="button" class="step" aria-label="Previous season" disabled={Math.round(time) === 0} onclick={() => step(-1)}>
				<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M13 4l-6 6 6 6" /></svg>
			</button>
		{/if}
		<button type="button" class="btn btn-primary" onclick={play}>{playing ? 'Pause' : time >= last ? 'Replay' : 'Play'}</button>
		{#if stepButtons}
			<button type="button" class="step" aria-label="Next season" disabled={Math.round(time) >= last} onclick={() => step(1)}>
				<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M7 4l6 6-6 6" /></svg>
			</button>
		{/if}
	</div>
	<input
		type="range"
		min="0"
		max={last}
		step={playing ? 'any' : 1}
		value={time}
		style:--played="{(time / last) * 100}%"
		aria-label="Season"
		aria-valuetext={seasonLabelFromEndYear(season)}
		oninput={(event) => {
			stop();
			time = Math.round(event.currentTarget.value);
		}}
	/>
	<strong>{seasonLabelFromEndYear(season)}</strong>
</div>

<style>
	.league-controls {
		display: flex;
		align-items: center;
		gap: 14px;
		min-width: 0;
		flex: 1;
	}

	.transport { display: flex; align-items: center; gap: 3px; }
	.step {
		display: grid;
		place-items: center;
		border: 0;
		background: none;
		padding: 0;
		width: 32px;
		height: 36px;
		border-radius: var(--radius-sm);
		color: var(--text-secondary);
		cursor: pointer;
	}
	.step:disabled { opacity: 0.35; cursor: default; }
	.step:not(:disabled):hover { background: var(--bg-hover); color: var(--accent); }
	.step svg { stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; fill: none; }

	.league-controls .btn {
		min-width: 76px;
	}

	.league-controls input {
		flex: 1;
		min-width: 0;
		height: 24px;
		appearance: none;
		background: linear-gradient(to right, var(--accent) var(--played), var(--border) var(--played)) center / 100% 6px no-repeat;
		border-radius: 3px;
		cursor: pointer;
	}

	.league-controls input::-webkit-slider-thumb {
		width: 20px;
		height: 20px;
		appearance: none;
		border: 3px solid var(--bg-surface);
		border-radius: 50%;
		background: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}

	.league-controls input::-moz-range-thumb {
		width: 14px;
		height: 14px;
		border: 3px solid var(--bg-surface);
		border-radius: 50%;
		background: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}

	.league-controls input:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 3px;
	}

	strong {
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		font-size: 16px;
	}

	@media (max-width: 480px) {
		.league-controls { gap: 10px; }
	}
</style>
