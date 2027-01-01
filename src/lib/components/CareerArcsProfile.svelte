<script>
	import { apiCareerProjection } from '$lib/api.js';
	import { unpackCareerArcsPlayer } from '$lib/utils/careerArcs.js';

	let { playerKey, metadata } = $props();
	let forecast = $state.raw(null);

	// Keep the season charts and simulation data off the initial profile load.
	async function load() {
		const [{ default: Explorer }, raw] = await Promise.all([
			import('./CareerArcsExplorer.svelte'),
			apiCareerProjection(playerKey)
		]);
		return { Explorer, player: unpackCareerArcsPlayer(raw) };
	}

	function whenNear(node) {
		const observer = new IntersectionObserver(([entry]) => {
			if (!entry.isIntersecting) return;
			observer.disconnect();
			forecast = load();
		}, { rootMargin: '300px' });
		observer.observe(node);
		return { destroy: () => observer.disconnect() };
	}
</script>

<section id="outlook" aria-label="Career outlook" use:whenNear>
	{#if forecast}
		{#await forecast}
			<p role="status">Loading career outlook…</p>
		{:then result}
			<result.Explorer player={result.player} levels={metadata.levels} ranks={metadata.tierRanks} onProfile />
		{:catch}
			<p role="alert">The career outlook didn’t load. <button type="button" class="btn btn-sm" onclick={() => (forecast = load())}>Try again</button></p>
		{/await}
	{/if}
</section>

<style>
	section {
		min-width: 0;
		min-height: calc(100vh - var(--nav-sticky-offset, 64px) - var(--section-clearance, 16px));
		scroll-margin-top: calc(var(--nav-sticky-offset, 64px) + var(--section-clearance, 16px));
	}
</style>
