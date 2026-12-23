<script>
	// What the leaderboard's search shows when its table has no such player: everyone else the name can
	// mean, each linked to his page, or to his WOWY chart if he left the NBA before 1996-97.
	import { apiSearchEveryPlayer } from '$lib/api.js';
	import { wowyChartHref } from '$lib/utils/earlierPlayers.js';
	import { PLAYER_SEARCH_MIN_QUERY_LENGTH } from '$lib/utils/playerSearch.js';

	let { query = '' } = $props();

	const LIMIT = 5;
	let matches = $state([]);

	$effect(() => {
		const text = query.trim();
		matches = [];
		if (text.length < PLAYER_SEARCH_MIN_QUERY_LENGTH) return;
		let current = true;
		const timer = setTimeout(async () => {
			try {
				const { players, earlier } = await apiSearchEveryPlayer(text);
				if (!current) return;
				matches = [
					...players.map((player) => ({ player, href: `/player/${player.nba_id}`, note: null })),
					...earlier.map((player) => ({ player, href: wowyChartHref(player.nba_id), note: 'WOWY ratings only' }))
				].slice(0, LIMIT);
			} catch {
				// These links are an extra; the table still says it has no match.
			}
		}, 250);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});
</script>

{#if matches.length > 0}
	<span class="off-board" aria-live="polite">
		Not in this table:
		{#each matches as match, index (match.player.nba_id)}
			<a href={match.href}>{match.player.player_name}</a>{match.note ? ` (${match.note})` : ''}{index < matches.length - 1 ? ', ' : ''}
		{/each}
	</span>
{/if}

<style>
	.off-board {
		display: block;
		margin-top: 6px;
	}

	.off-board a {
		color: var(--accent);
	}
</style>
