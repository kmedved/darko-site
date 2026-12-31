<script>
	import { onDestroy } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

	let { firstSeason, last, time = $bindable(0), discrete = false, controls } = $props();
	let playing = $state(false);
	let raf = 0;
	const season = $derived(firstSeason + Math.round(time));

	export function stop() {
		playing = false;
		cancelAnimationFrame(raf);
	}

	function play() {
		if (playing) {
			stop();
			time = Math.round(time);
			return;
		}
		if (time >= last) time = 0;
		playing = true;
		const from = time;
		const started = performance.now();
		const tick = (now) => {
			// The first frame can be timestamped just before the click that requested it.
			const elapsed = from + Math.max(0, now - started) / (discrete ? 1700 : 1100);
			// Reduced motion steps a season at a time instead of gliding.
			time = Math.min(last, discrete || prefersReducedMotion.current ? Math.floor(elapsed) : elapsed);
			if (time >= last) stop();
			else raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
	}

	onDestroy(() => {
		if (playing) stop();
	});
</script>

{#if controls}
	{@render controls(playing, play)}
{:else}
	<div class="league-controls" data-shiny-surface="controls">
		<button type="button" class="btn btn-primary" onclick={play}>{playing ? 'Pause' : time >= last ? 'Replay' : 'Play'}</button>
		<input
			type="range"
			min="0"
			max={last}
			step={playing && !discrete ? 'any' : 1}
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
{/if}

<style>
	.league-controls {
		display: flex;
		align-items: center;
		gap: 14px;
		min-width: 0;
		flex: 1;
	}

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
