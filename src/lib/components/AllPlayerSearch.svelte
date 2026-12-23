<script>
	import { goto } from '$app/navigation';
	import { apiSearchEveryPlayer, apiSearchPlayers } from '$lib/api.js';
	import PlayerSearchField from './PlayerSearchField.svelte';
	import { isEarlierPlayer, wowyChartHref } from '$lib/utils/earlierPlayers.js';
	import { createRequestSequencer } from '$lib/utils/requestSequencer.js';
	import {
		filterExcludedPlayers,
		PLAYER_SEARCH_MIN_QUERY_LENGTH
	} from '$lib/utils/playerSearch.js';

	// trajectories: search WOWY careers, for a WOWY chart. Otherwise players from before 1996-97 come
	// after DARKO's matches, and choosing one opens his WOWY chart unless onSelectEarlier says otherwise.
	let {
		onSelect,
		onSelectEarlier = (player) => goto(wowyChartHref(player.nba_id)),
		exclude = [],
		trajectories = false
	} = $props();

	let query = $state('');
	let rawResults = $state([]);
	let searching = $state(false);
	let error = $state(null);
	let debounceTimer = null;
	const searchSequencer = createRequestSequencer();

	// Earlier players get rows of their own, so a common first name can't push them all off the list.
	const EARLIER_LIMIT = 4;
	const results = $derived(
		trajectories
			? filterExcludedPlayers(rawResults, exclude)
			: [
					...filterExcludedPlayers(rawResults.filter((player) => !isEarlierPlayer(player)), exclude),
					...filterExcludedPlayers(rawResults.filter(isEarlierPlayer), exclude, EARLIER_LIMIT)
				]
	);
	const statusMessage = $derived(error || (searching ? 'Searching...' : null));

	async function findPlayers(text) {
		if (trajectories) return apiSearchPlayers(text, { trajectories });
		const { players, earlier } = await apiSearchEveryPlayer(text);
		return [...players, ...earlier];
	}

	function choose(player) {
		if (!trajectories && isEarlierPlayer(player)) onSelectEarlier(player);
		else onSelect(player);
	}

	function handleQueryChange(nextQuery) {
		clearTimeout(debounceTimer);
		const trimmedQuery = nextQuery.trim();

		if (trimmedQuery.length < PLAYER_SEARCH_MIN_QUERY_LENGTH) {
			rawResults = [];
			searching = false;
			error = null;
			searchSequencer.next();
			return;
		}

		error = null;
		searching = true;
		const reqId = searchSequencer.next();
		const currentQuery = trimmedQuery;

		debounceTimer = setTimeout(() => {
			findPlayers(currentQuery)
				.then((players) => {
					if (!searchSequencer.isCurrent(reqId)) return;
					rawResults = Array.isArray(players) ? players : [];
					searching = false;
					error = null;
				})
				.catch((err) => {
					if (!searchSequencer.isCurrent(reqId)) return;
					rawResults = [];
					error = err?.message || 'Failed to search players';
					searching = false;
				});
		}, 250);
	}

	$effect(() => {
		return () => {
			clearTimeout(debounceTimer);
			searchSequencer.next();
		};
	});
</script>

<PlayerSearchField
	bind:query
	{results}
	{statusMessage}
	placeholder="Search any player (current or retired)..."
	onQueryChange={handleQueryChange}
	onSelect={choose}
/>
