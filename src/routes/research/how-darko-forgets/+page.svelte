<script>
	// "How DARKO Forgets": a long-form, interactive companion to Sports on Paper episode 8.
	// The prose and each figure's markup are Markdown (raw HTML blocks for the figures, sidenotes and
	// section heads); the D3 code in howDarkoForgetsFigures.js draws into that markup after mount.
	// Data loads with the figures, so the server-rendered page is the full text.
	import { getContext, onMount } from 'svelte';
	import { DISPLAY_VIEW_CONTEXT } from '$lib/displayMode.js';
	import articleMarkdown from '$lib/content/research/how-darko-forgets.md?raw';
	import { DPM_BLEND, HALF_LIVES } from '$lib/utils/aboutDarko.js';
	import { getSeriesColor } from '$lib/utils/chartTheme.js';
	import { renderArticleMarkdown } from '$lib/utils/renderArticleMarkdown.js';
	import '$lib/components/research/howDarkoForgets.css';

	const title = 'How DARKO Forgets';
	const description =
		'A visual companion to Sports on Paper episode 8: how DARKO decides what to remember, and what that teaches about learning from noisy data.';
	const articleHtml = renderArticleMarkdown(articleMarkdown);

	const displayMode = getContext(DISPLAY_VIEW_CONTEXT) ?? { view: 'modern' };
	const aqua = $derived(getSeriesColor(2, displayMode.view));

	let essay = $state();

	onMount(() => {
		let destroy = () => {};
		let gone = false;
		Promise.all([
			import('$lib/utils/howDarkoForgetsFigures.js'),
			import('$lib/content/research/how-darko-forgets-data.json')
		]).then(([figures, data]) => {
			if (gone) return;
			destroy = figures.mountHowDarkoForgets(essay, {
				...data.default,
				halflives: HALF_LIVES,
				blend: DPM_BLEND
			});
		});
		return () => {
			gone = true;
			destroy();
		};
	});
</script>

<svelte:head>
	<title>{title} — DARKO DPM</title>
	<meta name="description" content={description} />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:type" content="article" />
	<meta property="og:url" content="https://www.darko.app/research/how-darko-forgets" />
	<link
		rel="preload"
		href="/fonts/newsreader/newsreader-latin.woff2"
		as="font"
		type="font/woff2"
		crossorigin="anonymous"
	/>
</svelte:head>

<div class="hdf" bind:this={essay} style:--aqua={aqua}>
	<div class="rail" role="navigation" aria-label="Where this section sits in the episode">
		<div class="rail-show">Sports on Paper <b>Ep. 8</b> · Jan 26, 2022</div>
		<div class="rail-track"></div>
		<div class="rail-now">2:21:33 of conversation</div>
	</div>

	<div class="page">
		{@html articleHtml}

		<nav class="more" aria-label="More from DARKO">
			<span>More from DARKO</span>
			<a href="/research">All research</a>
			<a href="/about">How DARKO works</a>
			<a href="/research/stabilization-rates-and-the-padding-approach">Stabilization rates and padding</a>
		</nav>
	</div>
</div>

<style>
	.more {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem 1.4rem;
		align-items: baseline;
		max-width: var(--measure);
		margin: 3rem auto 0;
		padding-top: 1.2rem;
		border-top: 1px solid var(--rule);
		font-family: var(--font-display);
		font-size: 0.92rem;
	}

	.more span {
		color: var(--ink-3);
	}

	.more a {
		color: var(--accent);
		font-weight: 700;
		text-decoration: none;
	}
</style>
