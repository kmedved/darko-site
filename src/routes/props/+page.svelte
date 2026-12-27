<script>
	import { onMount } from 'svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { exportCsvRows, propsCsvColumns } from '$lib/utils/csvPresets.js';
	import { searchByName } from '$lib/utils/nameSearch.js';
	import { getPositionCategory } from '$lib/utils/positionCategories.js';
	import { scrollEdges } from '$lib/utils/scrollEdges.js';
	import { getNextSortState, getSortAriaValue, getSortGlyph, getSortedRows } from '$lib/utils/sortableTable.js';
	import { teamLogoUrl } from '$lib/utils/teamLogos.js';
	import { NBA_TEAMS } from '$lib/utils/teamAbbreviations.js';
	import { formatAsOfDate } from '$lib/utils/timeMachine.js';
	import { easternDate } from '$lib/utils/trending.js';

	let { data } = $props();

	const PAGE_SIZE = 100;
	const POSITION_OPTIONS = ['G', 'G-F', 'F', 'F-C', 'C'];
	const STAT_COLUMNS = [
		{ key: 'minutes', label: 'Min', title: 'Minutes' },
		{ key: 'pts', label: 'PTS', title: 'Points' },
		{ key: 'reb', label: 'REB', title: 'Rebounds' },
		{ key: 'ast', label: 'AST', title: 'Assists' },
		{ key: 'fg3m', label: '3PM', title: 'Threes made' },
		{ key: 'fg3a', label: '3PA', title: 'Threes attempted' },
		{ key: 'stl', label: 'STL', title: 'Steals' },
		{ key: 'blk', label: 'BLK', title: 'Blocks' },
		{ key: 'pra', label: 'P+R+A', title: 'Points + rebounds + assists' }
	];
	const TEXT_COLUMNS = ['player_name', 'team', 'date'];
	const SORT_CONFIGS = {
		player_name: { type: 'text' },
		team: { type: 'text' },
		// Games in the order they are played: NBA game numbers follow tip-off within a day.
		date: { type: 'text', valueGetter: (row) => `${row.date} ${row.game_id}` },
		...Object.fromEntries(STAT_COLUMNS.map(({ key }) => [key, { type: 'number' }]))
	};
	const TEAM_IDS = new Map(NBA_TEAMS.map((team) => [team.abbr, team.id]));

	// A cached page can outlive its day, so the browser reads the date again.
	let browserToday = $state(null);
	let day = $state('');
	let gameId = $state('');
	let team = $state('');
	let position = $state('');
	let query = $state('');
	let sortColumn = $state('pts');
	let sortDirection = $state('desc');
	let page = $state(1);
	// Pinned at the left on phones, the name column's width puts the scroll fade beside it.
	let playerColumnWidth = $state(0);

	onMount(() => {
		browserToday = easternDate();
	});

	const today = $derived(browserToday ?? data.today);
	const upcoming = $derived(data.players.filter((row) => row.date >= today));
	const days = $derived([...new Set(upcoming.map((row) => row.date))].sort());
	const games = $derived.by(() => {
		const byId = new Map();
		for (const row of upcoming) {
			if ((day && row.date !== day) || byId.has(row.game_id)) continue;
			byId.set(row.game_id, {
				id: String(row.game_id),
				date: row.date,
				label: `${row.home ? row.opponent : row.team} @ ${row.home ? row.team : row.opponent}, ${tipTime(row.tip)}`
			});
		}
		return [...byId.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
	});
	const teams = $derived([...new Set(upcoming.filter((row) => !day || row.date === day).map((row) => row.team))].sort());
	const nameMatches = $derived(query.trim() ? new Set(searchByName(upcoming, query)) : null);
	const filteredRows = $derived(
		upcoming.filter(
			(row) =>
				(!nameMatches || nameMatches.has(row)) &&
				(!day || row.date === day) &&
				(!gameId || String(row.game_id) === gameId) &&
				(!team || row.team === team) &&
				(!position || getPositionCategory(row.position) === position)
		)
	);
	const sortedRows = $derived(getSortedRows(filteredRows, { sortColumn, sortDirection, sortConfigs: SORT_CONFIGS }));
	const totalPages = $derived(Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE)));
	const pageRows = $derived(sortedRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE));

	function setDay(value) {
		day = value;
		gameId = '';
		team = '';
		page = 1;
	}

	function toggleSort(column) {
		({ sortColumn, sortDirection } = getNextSortState({
			sortColumn,
			sortDirection,
			column,
			defaultDirection: TEXT_COLUMNS.includes(column) ? 'asc' : 'desc'
		}));
		page = 1;
	}

	function dayLabel(iso) {
		if (iso === today) return 'Today';
		return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
			new Date(`${iso}T00:00:00Z`)
		);
	}

	function shortDay(iso) {
		if (iso === today) return 'Today';
		return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
	}

	// "7:30 pm ET" reads "7:30 PM"; the note above the table says the times are Eastern.
	function tipTime(tip) {
		return String(tip ?? '').replace(/\s*ET$/, '').toUpperCase();
	}

	function exportCsv() {
		exportCsvRows({ rows: sortedRows, columns: propsCsvColumns, filename: `darko-player-props-${day || today}.csv` });
	}

	function hideBrokenImage(event) {
		event.currentTarget.hidden = true;
	}
</script>

{#snippet sortHeader(key, label, title = undefined)}
	<button type="button" class="sort-button" {title} onclick={() => toggleSort(key)}>
		{label}<span class="sort-indicator">{getSortGlyph(sortColumn, sortDirection, key)}</span>
	</button>
{/snippet}

<svelte:head>
	<title>Player Props — DARKO DPM</title>
	<meta
		name="description"
		content="DARKO's projected minutes, points, rebounds, assists, threes, steals and blocks for every NBA player's next game."
	/>
</svelte:head>

<div class="container props-page" data-shiny-page>
	<PageHeader eyebrow="Projections" title="Player Props">
		<p class="page-lede">
			What DARKO projects for each player's next game: his minutes, and what he does with them against that opponent.
		</p>
		<p class="page-note">
			These are averages if he is available, counting the chance he isn't used, not betting lines. Players the NBA
			injury report rules out, and those unlikely to play, are left out. Updated each morning{data.throughDate
				? `, with games through ${formatAsOfDate(data.throughDate)}`
				: ''}. Minutes match player pages; the stats can differ, because player pages and
			<a href="/projections">Fantasy Lab</a> use rest-of-season rates.
		</p>
	</PageHeader>

	{#if upcoming.length === 0}
		<section class="props-panel" data-shiny-surface="panel">
			<p class="empty-note">
				No projections right now. DARKO posts them each morning during the regular season.
			</p>
		</section>
	{:else}
		<section class="props-panel" data-shiny-surface="panel" aria-labelledby="props-title">
			<div class="table-title-row">
				<div>
					<h2 id="props-title">Next-game projections</h2>
					<p>{sortedRows.length} {sortedRows.length === 1 ? 'player' : 'players'} · tip-off times are Eastern</p>
				</div>
				<button class="btn" type="button" onclick={exportCsv} disabled={sortedRows.length === 0}>Download CSV</button>
			</div>

			<div class="table-controls" data-shiny-surface="well">
				<div class="day-control" role="group" aria-label="Day">
					<button type="button" class="day-option" aria-pressed={day === ''} onclick={() => setDay('')}>All games</button>
					{#each days as date (date)}
						<button type="button" class="day-option" aria-pressed={day === date} onclick={() => setDay(date)}>
							{dayLabel(date)}
						</button>
					{/each}
				</div>

				<label class="control-field search-control" for="props-search">
					<span class="sr-only">Search players</span>
					<input
						id="props-search"
						type="text"
						bind:value={query}
						oninput={() => (page = 1)}
						placeholder="Search players..."
						autocomplete="off"
					/>
				</label>

				<label class="control-field game-control" for="props-game">
					<span class="sr-only">Game filter</span>
					<select id="props-game" bind:value={gameId} onchange={() => (page = 1)}>
						<option value="">All Games</option>
						{#each days.filter((date) => !day || date === day) as date (date)}
							<optgroup label={dayLabel(date)}>
								{#each games.filter((game) => game.date === date) as game (game.id)}
									<option value={game.id}>{game.label}</option>
								{/each}
							</optgroup>
						{/each}
					</select>
				</label>

				<label class="control-field" for="props-team">
					<span class="sr-only">Team filter</span>
					<select id="props-team" bind:value={team} onchange={() => (page = 1)}>
						<option value="">All Teams</option>
						{#each teams as abbr (abbr)}
							<option value={abbr}>{abbr}</option>
						{/each}
					</select>
				</label>

				<label class="control-field" for="props-position">
					<span class="sr-only">Position filter</span>
					<select id="props-position" bind:value={position} onchange={() => (page = 1)}>
						<option value="">All Positions</option>
						{#each POSITION_OPTIONS as option (option)}
							<option value={option}>{option}</option>
						{/each}
					</select>
				</label>
			</div>

			<div class="table-scroll-host" style:--player-col-width="{playerColumnWidth}px" use:scrollEdges={'.table-wrapper'}>
				<div class="table-wrapper" data-shiny-table>
					<table>
						<thead>
							<tr class="header-row">
								<th
									scope="col"
									class="player-col"
									bind:clientWidth={playerColumnWidth}
									aria-sort={getSortAriaValue(sortColumn, sortDirection, 'player_name')}
								>
									{@render sortHeader('player_name', 'Player')}
								</th>
								<th scope="col" aria-sort={getSortAriaValue(sortColumn, sortDirection, 'team')}>
									{@render sortHeader('team', 'Team')}
								</th>
								<th scope="col" aria-sort={getSortAriaValue(sortColumn, sortDirection, 'date')}>
									{@render sortHeader('date', 'Game')}
								</th>
								{#each STAT_COLUMNS as column (column.key)}
									<th
										scope="col"
										class="align-right"
										class:active={sortColumn === column.key}
										aria-sort={getSortAriaValue(sortColumn, sortDirection, column.key)}
									>
										{@render sortHeader(column.key, column.label, column.title)}
									</th>
								{/each}
							</tr>
						</thead>
						<tbody>
							{#each pageRows as row (row.nba_id)}
								<tr>
									<td class="player-col">
										<span class="player-cell">
											<a href="/player/{row.nba_id}">{row.player_name}</a>
											{#if row.position}<span class="position-tag">{row.position}</span>{/if}
										</span>
									</td>
									<td>
										<span class="team-cell">
											<span class="team-mark">
												<img src={teamLogoUrl(TEAM_IDS.get(row.team))} alt="" loading="lazy" onerror={hideBrokenImage} />
											</span>
											{row.team}
										</span>
									</td>
									<td class="game-cell">
										{row.home ? 'vs' : '@'} {row.opponent}
										<span class="game-time">{shortDay(row.date)} {tipTime(row.tip)}</span>
									</td>
									{#each STAT_COLUMNS as column (column.key)}
										<td class="align-right" class:sorted={sortColumn === column.key}>{row[column.key].toFixed(1)}</td>
									{/each}
								</tr>
							{:else}
								<tr>
									<td class="empty-row" colspan={STAT_COLUMNS.length + 3}>No players match these filters.</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>

			{#if totalPages > 1}
				<div class="table-footer">
					<span>Page {page} of {totalPages}</span>
					<div class="pagination-controls">
						<button type="button" class="btn" onclick={() => (page -= 1)} disabled={page <= 1}>Previous</button>
						<button type="button" class="btn" onclick={() => (page += 1)} disabled={page >= totalPages}>Next</button>
					</div>
				</div>
			{/if}
		</section>
	{/if}
</div>

<style>
	.props-page {
		padding-bottom: 40px;
	}

	.props-panel {
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--bg-surface);
		padding: 20px;
		min-width: 0;
	}

	.empty-note {
		color: var(--text-secondary);
	}

	.table-title-row {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
		margin-bottom: 14px;
	}

	.table-title-row h2 {
		color: var(--text);
		font-size: 20px;
		font-weight: 800;
	}

	.table-title-row p {
		color: var(--text-secondary);
		font-size: 13px;
	}

	.table-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		margin-bottom: 14px;
	}

	.day-control {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 2px;
		padding: 2px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg);
	}

	.day-option {
		appearance: none;
		border: 0;
		border-radius: calc(var(--radius-sm) - 2px);
		background: transparent;
		color: var(--text-secondary);
		font-family: var(--font-sans);
		font-size: 12px;
		font-weight: 750;
		padding: 7px 11px;
		cursor: pointer;
	}

	.day-option:hover {
		background: var(--bg-hover);
		color: var(--text);
	}

	.day-option[aria-pressed='true'] {
		background: var(--accent);
		color: var(--bg);
	}

	.control-field input,
	.control-field select {
		height: 34px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg);
		color: var(--text);
		font-family: var(--font-sans);
		font-size: 13px;
		padding: 0 10px;
		outline: none;
	}

	.search-control {
		flex: 1 1 200px;
	}

	.search-control input {
		width: 100%;
	}

	.control-field input:focus,
	.control-field select:focus {
		border-color: var(--accent);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
	}

	.table-wrapper {
		width: 100%;
		overflow: visible;
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
	}

	table {
		border-collapse: separate;
		border-spacing: 0;
		width: 100%;
		font-size: 13px;
	}

	th {
		position: sticky;
		top: var(--nav-sticky-offset);
		z-index: 2;
		height: 40px;
		background: var(--bg);
		border-bottom: 1px solid var(--border);
		color: var(--text-secondary);
		font-size: 11px;
		font-weight: 850;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		padding: 0 8px;
		white-space: nowrap;
		text-align: left;
	}

	th.active,
	th.active .sort-button {
		color: var(--accent);
	}

	.sort-button {
		appearance: none;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		letter-spacing: inherit;
		text-transform: inherit;
		padding: 0;
		cursor: pointer;
	}

	.sort-button:hover {
		color: var(--text);
	}

	.sort-indicator {
		margin-left: 4px;
		font-size: 11px;
		opacity: 0.75;
	}

	th.align-right,
	td.align-right {
		text-align: right;
	}

	td {
		padding: 8px;
		border-bottom: 1px solid var(--border-subtle);
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: 13px;
		font-weight: var(--figure-weight);
		color: var(--text);
		background: var(--bg-surface);
	}

	td.sorted {
		font-weight: var(--figure-weight-strong);
	}

	tbody tr:last-child td {
		border-bottom: none;
	}

	tbody tr:hover td {
		background: var(--bg-hover);
	}

	.player-col {
		padding-left: 12px;
	}

	.player-cell {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		font-family: var(--font-sans);
		font-size: 13px;
	}

	.player-cell a {
		color: var(--text);
		font-weight: 750;
	}

	.player-cell a:hover {
		color: var(--accent);
	}

	.position-tag {
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: var(--figure-weight-strong);
	}

	.team-cell {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-secondary);
	}

	.team-mark {
		display: inline-flex;
		width: 18px;
		height: 18px;
	}

	.team-mark img {
		width: 18px;
		height: 18px;
		object-fit: contain;
	}

	.game-time {
		margin-left: 6px;
		color: var(--text-muted);
		font-size: 11px;
	}

	.empty-row {
		color: var(--text-muted);
		font-family: var(--font-sans);
		text-align: center;
		padding: 24px;
	}

	.table-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-top: 12px;
		color: var(--text-secondary);
		font-size: 12px;
	}

	.pagination-controls {
		display: inline-flex;
		gap: 10px;
	}

	/* Touch/mobile scroll mode: the table scrolls sideways with the player's name in view. */
	@media (max-width: 1024px) {
		.table-wrapper {
			overflow-x: auto;
			-webkit-overflow-scrolling: touch;
		}

		table {
			width: max-content;
			min-width: 100%;
		}

		th {
			position: static;
			top: auto;
		}

		.table-scroll-host {
			--pinned-width: var(--player-col-width, 0px);
		}

		th.player-col,
		td.player-col {
			position: sticky;
			left: 0;
			z-index: 1;
			box-shadow: 1px 0 0 var(--border-subtle);
		}
	}
	/* End touch/mobile scroll mode */

	@media (max-width: 768px) {
		.props-panel {
			padding: 16px;
		}

		.table-title-row {
			flex-direction: column;
			align-items: flex-start;
		}

		.control-field {
			flex: 1 1 calc(50% - 5px);
		}

		.search-control,
		.game-control {
			flex-basis: 100%;
		}

		.control-field select {
			width: 100%;
		}

		.player-cell {
			display: inline-grid;
			gap: 1px;
		}

		.player-cell a {
			max-width: 132px;
			overflow: hidden;
			text-overflow: ellipsis;
		}
	}
</style>
