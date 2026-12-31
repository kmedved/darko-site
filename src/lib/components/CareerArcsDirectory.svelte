<script>
	import { onMount } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { formatMillions } from '$lib/utils/csvPresets.js';
	import { NBA_TEAMS, teamId } from '$lib/utils/teamAbbreviations.js';
	import { teamLogoUrl } from '$lib/utils/teamLogos.js';
	import ArcSparkline from './ArcSparkline.svelte';
	import {
		CAREER_ARCS_CSV_COLUMNS,
		CAREER_ARCS_SORT_CONFIG,
		filterProjectionTable,
		formatArcOdds,
		formatArcSigned
	} from '$lib/utils/careerArcs.js';
	import { downloadCsv } from '$lib/utils/csv.js';
	import { divergingTint, tintLimit } from '$lib/utils/divergingTint.js';
	import { scrollEdges } from '$lib/utils/scrollEdges.js';
	import { getNextSortState, getSortAriaValue, getSortedRows, getSortGlyph } from '$lib/utils/sortableTable.js';

	/** Every projected player in one table. Clicking a row opens his career below. */
	let { rows, league = null, metadata = null, selectedKey = null, onSelect = () => {}, onBest } = $props();

	const PAGE_SIZE = 25;

	const dollars = $derived(Boolean(metadata?.fairSalary));
	const valueKey = $derived(dollars ? 'future_fair_salary' : 'future_value');
	const hasPeaks = $derived(rows.some((row) => row.peak_h != null));
	const hasPeakRating = $derived(rows.some((row) => row.peak_rating != null));
	const hasBest = $derived(rows.some((row) => row.best_rating != null));
	const bestColumn = $derived(hasBest ? [{
		key: 'best_rating', label: 'Best sim', first: 'desc', format: formatArcSigned,
		title: `Highest season rating across all ${metadata.draws.toLocaleString('en-US')} simulations. Choose a rating to replay that season.`
	}] : []);
	let width = $state(0);
	// Keep the default sort next to the pinned name when the table scrolls sideways.
	const narrow = $derived(width > 0 && width < 1120);
	const valueColumn = $derived({ key: valueKey, label: 'Career value', first: 'desc',
		title: dollars ? 'Expected fair salary over the rest of his career in 2026–27 dollars' : 'Future points above average' });
	const arcAfter = $derived(narrow ? (hasPeaks ? 'mvp_odds' : 'y1_total') : 'age_at_first_season');
	const columns = $derived([
		{ key: 'player_name', label: 'Player', first: 'asc' },
		...(narrow ? [valueColumn, ...bestColumn] : []),
		{ key: 'age_at_first_season', label: 'Age', title: 'Age in the first projected season', first: 'asc', format: Math.floor },
		{ key: 'rating_now', label: 'Now', title: 'Current NPI-RAPM per 100 possessions', first: 'desc', format: formatArcSigned },
		{ key: 'y1_total', label: 'Next season', title: 'Projected NPI-RAPM next season', first: 'desc', format: formatArcSigned },
		...(hasPeakRating ? [
			{ key: 'peak_rating', label: 'Peak rating', title: 'Median of the best remaining ratings in simulated careers with a rated season', first: 'desc', format: formatArcSigned }
		] : []),
		...(hasPeaks ? [{ key: 'best_age', label: 'Peak age', title: 'Typical age in his highest-rated remaining season', first: 'asc', format: Math.floor }] : []),
		...(!narrow ? bestColumn : []),
		...(hasPeaks ? [{ key: 'mvp_odds', label: 'MVP-level odds', title: 'Chance of at least one future season at MVP candidate level, independent of award voting', first: 'desc', format: formatArcOdds }] : []),
		...(!narrow ? [valueColumn] : [])
	]);

	let query = $state('');
	let team = $state('');
	let draft = $state('');
	let pick = $state('');
	let ranges = $state({});
	let expanded = $state(false);
	const teams = $derived(NBA_TEAMS.filter(({ abbr }) => rows.some((row) => row.team_abbr === abbr)));
	const draftYears = $derived([...new Set(rows.map((row) => row.draft_year).filter(Boolean))].sort((a, b) => b - a));
	const picks = $derived([...new Set(rows.map((row) => row.draft_slot).filter(Boolean))].sort((a, b) => a - b));
	const pickGroups = [['1-5', 'Top 5'], ['1-10', 'Top 10'], ['1-14', 'Lottery (1–14)'], ['1-30', 'First round'], ['31-60', 'Second round']];
	const rangeCount = $derived(Object.keys(ranges).length);
	const filtered = $derived(Boolean(query || team || draft || pick || rangeCount));
	let sortColumn = $derived(valueKey);
	let sortDirection = $state('desc');
	let page = $state(1);
	let playerColumnWidth = $state(0);

	const matching = $derived(filterProjectionTable(rows, { query, team, draft, pick, ranges }));
	const sorted = $derived(getSortedRows(matching, { sortColumn, sortDirection, sortConfigs: CAREER_ARCS_SORT_CONFIG }));
	const pages = $derived(Math.max(1, Math.ceil(sorted.length / PAGE_SIZE)));
	const shown = $derived(sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE));
	const valueLimit = $derived(tintLimit(rows.map((row) => row[valueKey]), 0.99));

	onMount(() => {
		const params = new URL(window.location.href).searchParams;
		const club = params.get('team');
		if (club === 'none' || teams.some(({ abbr }) => abbr === club)) team = club;
		if (draftYears.includes(Number(params.get('draft')))) draft = params.get('draft');
		const slot = params.get('pick');
		if (slot === 'none' || picks.includes(Number(slot)) || pickGroups.some(([value]) => value === slot)) pick = slot;
	});

	$effect(() => {
		const url = new URL(window.location.href);
		for (const [key, value] of Object.entries({ team, draft, pick })) {
			if (value) url.searchParams.set(key, value);
			else url.searchParams.delete(key);
		}
		if (url.href !== window.location.href) replaceState(url, {});
	});

	function setBound(key, side, value) {
		page = 1;
		const range = { ...ranges[key], [side]: Number.isFinite(value) ? value : null };
		if (range.min == null && range.max == null) delete ranges[key];
		else ranges[key] = range;
	}

	function clearFilters() {
		query = team = draft = pick = '';
		ranges = {};
		page = 1;
	}

	function showBest(event, row) {
		event.stopPropagation();
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		onBest(row);
	}

	function sortBy(column) {
		({ sortColumn, sortDirection } = getNextSortState({ sortColumn, sortDirection, column: column.key, defaultDirection: column.first }));
		page = 1;
	}

	function select(event, row) {
		// A modified click on the name still opens his link in a new tab.
		if (event.metaKey || event.ctrlKey || event.shiftKey) return;
		event.preventDefault();
		onSelect(String(row.player_key));
	}

	function exportCsv() {
		downloadCsv({
			rows: sorted,
			columns: CAREER_ARCS_CSV_COLUMNS,
			filename: `darko-career-projections-${metadata?.modelVersion ?? 'beta'}-${metadata?.issueDate ?? 'snapshot'}.csv`
		});
	}
</script>

{#snippet sortHeader(column)}
	<button type="button" class="sort-button" aria-label="Sort by {column.label}" onclick={() => sortBy(column)}>
		{column.label}
		<span aria-hidden="true">{getSortGlyph(sortColumn, sortDirection, column.key)}</span>
	</button>
{/snippet}

<div class="directory-tools" data-shiny-surface="controls" bind:clientWidth={width}>
	<div class="directory-title">
		<h2 id="arc-directory-title" aria-live="polite">{filtered ? `${sorted.length} of ${rows.length} players` : `All ${rows.length} players`}</h2>
		<div class="basis">
			{#if dollars}<span>Career value is total projected <a href="/about/fair-salary">fair salary</a> in 2026–27 dollars.</span>{/if}
			{#if hasBest}<span>Best sim is the highest rating across {metadata.draws.toLocaleString('en-US')} simulations.</span>{/if}
		</div>
		{#if filtered}<button type="button" class="clear" onclick={clearFilters}>Clear filters</button>{/if}
		<button type="button" class="btn btn-sm export" disabled={!sorted.length} onclick={exportCsv}>Download CSV</button>
	</div>
	<div class="filters">
		<input type="search" placeholder="Find a player" aria-label="Find a player in the table" bind:value={query} oninput={() => (page = 1)} />
		<select aria-label="Team" class:set={team} bind:value={team} onchange={() => (page = 1)}>
			<option value="">All teams</option>
			{#each teams as club}
				<option value={club.abbr}>{club.name}</option>
			{/each}
			<option value="none">No current team</option>
		</select>
		<select aria-label="Draft year" class:set={draft} bind:value={draft} onchange={() => (page = 1)}>
			<option value="">All draft years</option>
			{#each draftYears as year}
				<option value={String(year)}>{year} draft</option>
			{/each}
		</select>
		<select aria-label="Draft pick" class:set={pick} bind:value={pick} onchange={() => (page = 1)}>
			<option value="">All draft picks</option>
			{#each pickGroups as [value, label]}
				<option {value}>{label}</option>
			{/each}
			<option value="none">No recorded pick</option>
			<optgroup label="Exact pick">
				{#each picks as slot}
					<option value={String(slot)}>Pick #{slot}</option>
				{/each}
			</optgroup>
		</select>
		<button type="button" class="btn btn-sm more" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
			<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
				<path d="M2 5h3m4 0h9M2 15h9m4 0h3"/><circle cx="7" cy="5" r="2"/><circle cx="13" cy="15" r="2"/>
			</svg>
			{expanded ? 'Fewer filters' : 'More filters'}{rangeCount ? ` (${rangeCount})` : ''}
		</button>
	</div>
	{#if expanded}
		<div class="ranges">
			{#each columns.slice(1) as column (column.key)}
				{@const label = column.label + (column.key === 'future_fair_salary' ? ' ($M)' : column.key === 'mvp_odds' ? ' (%)' : '')}
				<fieldset>
					<legend>{label}</legend>
					<div class="bounds">
						{#each ['min', 'max'] as side}
							<input type="number" step="any" placeholder={side === 'min' ? 'Min' : 'Max'} aria-label="{side === 'min' ? 'Minimum' : 'Maximum'} {label}"
								value={ranges[column.key]?.[side] ?? ''} oninput={(event) => setBound(column.key, side, event.currentTarget.valueAsNumber)} />
						{/each}
					</div>
				</fieldset>
			{/each}
		</div>
	{/if}
</div>

<div class="table-scroll-host" style:--player-col-width="{playerColumnWidth}px" use:scrollEdges={'.table-wrapper'}>
	<div class="table-wrapper" data-shiny-table>
		<table>
			<thead>
				<tr class="header-row">
					{#each columns as column (column.key)}
						{#if column.key === 'player_name'}
							<th scope="col" class="player-col" bind:clientWidth={playerColumnWidth} aria-sort={getSortAriaValue(sortColumn, sortDirection, column.key)}>
								{@render sortHeader(column)}
							</th>
						{:else}
							<th scope="col" class="align-right" title={column.title} class:active={sortColumn === column.key} aria-sort={getSortAriaValue(sortColumn, sortDirection, column.key)}>
								{@render sortHeader(column)}
							</th>
						{/if}
						{#if league && column.key === arcAfter}<th scope="col">Career arc</th>{/if}
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each shown as row (row.player_key)}
					<!-- The name inside is the keyboard's way in; the row is a bigger target for a pointer. -->
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
					<tr class:selected={String(row.player_key) === selectedKey} onclick={(event) => select(event, row)}>
						<td class="player-col">
							<a class="player-cell" href="/career-projections?player={row.player_key}">
								{#if row.team_name}
									<img src={teamLogoUrl(teamId(row.team_name))} width="23" height="23" alt="" />
								{/if}
								<span class="identity">
									<span>{row.player_name}</span>
									<small title={row.team_name ?? 'No current team'}>{row.team_abbr || 'No team'} · {row.draft_slot ? `${row.draft_year} #${row.draft_slot}` : 'No pick'}</small>
								</span>
							</a>
						</td>
						{#each columns.slice(1) as column (column.key)}
							{#if column.key === valueKey}
								<td class="align-right tint-cell headline" style={divergingTint(row[valueKey], valueLimit)}>{dollars ? formatMillions(row.future_fair_salary) : formatArcSigned(row.future_value, 0)}</td>
							{:else if column.key === 'best_rating' && row.best_draw && league?.replays}
								{@const description = `Replay ${row.player_name} at ${formatArcSigned(row.best_rating)} in ${row.best_season}, simulation ${row.best_draw}`}
								<td class="align-right">
									<a class="best-link" href="?replay={row.best_draw}&best={row.player_key}" aria-label={description} title={description} onclick={(event) => showBest(event, row)}>
										<svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true"><path d="M1 1Q1 0 2 .5L10 5.5Q11 6 10 6.5L2 11.5Q1 12 1 11Z" fill="currentColor"/></svg>
										{formatArcSigned(row.best_rating)}
									</a>
								</td>
							{:else}
								<td class="align-right">{row[column.key] == null ? '—' : column.format(row[column.key])}</td>
							{/if}
							{#if league && column.key === arcAfter}<td class="arc-cell"><ArcSparkline {league} playerKey={row.player_key} /></td>{/if}
						{/each}
					</tr>
				{:else}
					<tr><td class="empty-row" colspan={columns.length + Number(Boolean(league))}>No players match these filters. <button type="button" class="clear" onclick={clearFilters}>Clear filters</button></td></tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

{#if pages > 1}
	<div class="table-footer">
		<span>Page {page} of {pages}</span>
		<div class="pagination-controls">
			<button type="button" class="btn btn-sm" disabled={page === 1} onclick={() => (page -= 1)}>Previous</button>
			<button type="button" class="btn btn-sm" disabled={page === pages} onclick={() => (page += 1)}>Next</button>
		</div>
	</div>
{/if}

<style>
	.directory-tools { display: grid; gap: 12px; margin-bottom: 12px; }
	.directory-title { display: flex; gap: 6px 16px; align-items: center; flex-wrap: wrap; }
	.basis { font-size: 13px; color: var(--text-secondary); flex: 1 1 320px; line-height: 1.45; }
	.directory-tools h2 {
		margin: 0;
		font-size: 21px;
	}

	.filters, .ranges, .bounds { display: grid; gap: 10px; }
	.filters { grid-template-columns: minmax(155px, 1.35fr) minmax(170px, 1fr) repeat(2, minmax(136px, 0.8fr)) auto; }
	.ranges { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 20px; }
	fieldset { border: none; padding: 0; margin: 0; min-width: 0; }
	legend { font-size: 12px; color: var(--text-secondary); font-weight: 600; margin-bottom: 4px; padding: 0; }
	.bounds { grid-template-columns: 1fr 1fr; gap: 5px; }
	.more { display: flex; gap: 7px; justify-content: center; height: 36px; }
	.clear { background: none; border: none; color: var(--accent); padding: 4px 0; font: 600 13px var(--font-sans); cursor: pointer; }
	.clear:hover { text-decoration: underline; }
	.directory-tools input, select {
		min-width: 0;
		width: 100%;
		height: 36px;
		padding: 0 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--text);
		font: inherit;
		font-size: 14px;
	}

	select { cursor: pointer; text-overflow: ellipsis; }
	.more[aria-expanded='true'], select.set {
		background: color-mix(in srgb, var(--accent) 6%, var(--bg-surface));
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
		color: var(--accent);
	}

	@media (max-width: 850px) {
		.directory-title { gap: 5px 12px; }
		.basis { order: 5; flex-basis: 100%; }
		.export { margin-left: auto; }
		.filters { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
		.filters input, .filters select:first-of-type { grid-column: span 2; }
		.filters .more { grid-column: span 2; }
		.ranges { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
	}
	@media (max-width: 600px) {
		.filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.filters input, .filters select:first-of-type { grid-column: auto; }
		.directory-tools, .directory-title { gap: 7px; }
		.directory-tools h2 { font-size: 17px; }
		.directory-tools input, select { padding-inline: 6px; }
		.basis { font-size: 12px; }
		.more { height: 32px; }
		.clear { font-size: 12px; }
	}

	.directory-tools input:focus, select:focus {
		border-color: var(--accent);
		outline: none;
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
	}

	/* iOS zooms the page into a box whose text is under 16px. */
	@media (pointer: coarse) {
		.directory-tools input, select {
			font-size: 16px;
		}
	}

	.table-wrapper {
		width: 100%;
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
	}

	table {
		width: 100%;
		border-collapse: separate;
		border-spacing: 0;
		font-size: 13px;
	}

	th {
		position: sticky;
		top: var(--nav-sticky-offset);
		z-index: 2;
		height: 40px;
		padding: 0 10px;
		border-bottom: 1px solid var(--border);
		background: var(--bg);
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 700;
		text-align: left;
		white-space: nowrap;
	}

	th.active {
		color: var(--text);
	}

	.sort-button {
		gap: 4px;
		min-height: 30px;
		padding: 0;
	}

	.sort-button:hover { color: var(--accent); }

	td {
		height: 48px;
		padding: 0 10px;
		border-bottom: 1px solid var(--border-subtle);
		background: var(--bg-surface);
		color: var(--text);
		font-family: var(--font-mono);
		font-size: 13px;
		font-weight: var(--figure-weight);
		white-space: nowrap;
	}

	.align-right {
		text-align: right;
	}

	tbody tr {
		cursor: pointer;
	}

	tbody tr:last-child td {
		border-bottom: 0;
	}

	tbody tr:hover td,
	tbody tr.selected td {
		background: var(--bg-hover);
	}

	td.headline {
		font-weight: var(--figure-weight-strong);
	}

	.player-cell {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		font-family: var(--font-sans);
		vertical-align: middle;
		color: var(--text);
		font-weight: 700;
	}

	.player-cell:hover { color: var(--accent); }
	.identity { display: grid; gap: 2px; line-height: 1.2; }
	.identity small { color: var(--text-muted); font-size: 11px; font-weight: 500; }
	.best-link {
		display: inline-flex;
		align-items: center;
		justify-content: flex-end;
		gap: 6px;
		min-height: 40px;
		min-width: 58px;
		color: var(--accent);
		font-weight: var(--figure-weight-strong);
	}
	.best-link:hover { text-decoration: underline; }
	.best-link svg { opacity: 0.8; }

	.empty-row {
		padding: 24px;
		color: var(--text-muted);
		font-family: var(--font-sans);
		text-align: center;
	}

	.table-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-top: 12px;
		color: var(--text-secondary);
		font-size: 13px;
	}

	.pagination-controls {
		display: inline-flex;
		gap: 10px;
	}

	/* Below this width the table scrolls sideways with the player's name in view. */
	@media (max-width: 1200px) {
		.table-wrapper {
			overflow-x: auto;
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

	@media (max-width: 768px) {
		th, td { padding-inline: 7px; }
		.player-cell { padding-block: 5px; }
		.identity {
			max-width: 120px;
			white-space: normal;
		}
	}
	@media (max-width: 500px) {
		.player-cell img { display: none; }
		.identity { max-width: 112px; }
		.best-link { gap: 4px; }
	}
</style>
