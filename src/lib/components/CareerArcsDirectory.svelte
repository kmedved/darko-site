<script>
	import { formatMillions } from '$lib/utils/csvPresets.js';
	import ArcSparkline from './ArcSparkline.svelte';
	import {
		CAREER_ARCS_CSV_COLUMNS,
		CAREER_ARCS_SORT_CONFIG,
		filterCareerArcsRows,
		formatArcOdds,
		formatArcSigned
	} from '$lib/utils/careerArcs.js';
	import { downloadCsv } from '$lib/utils/csv.js';
	import { divergingTint, tintLimit } from '$lib/utils/divergingTint.js';
	import { scrollEdges } from '$lib/utils/scrollEdges.js';
	import { getNextSortState, getSortAriaValue, getSortedRows, getSortGlyph } from '$lib/utils/sortableTable.js';

	/** Every projected player in one table. Clicking a row opens his career below. */
	let { rows, league = null, metadata = null, selectedKey = null, onSelect = () => {} } = $props();

	const PAGE_SIZE = 25;

	const dollars = $derived(Boolean(metadata?.fairSalary));
	const valueKey = $derived(dollars ? 'future_fair_salary' : 'future_value');
	const hasPeaks = $derived(rows.some((row) => row.peak_h !== null));
	const columns = $derived([
		{ key: 'player_name', label: 'Player', first: 'asc' },
		{ key: valueKey, label: 'Career value', first: 'desc',
			title: dollars ? 'Expected fair salary over the rest of his career in 2026–27 dollars' : 'Future points above average' },
		{ key: 'age_at_first_season', label: 'Age', first: 'asc' },
		{ key: 'y1_total', label: 'Next season', first: 'desc' },
		...(hasPeaks ? [
			{ key: 'best_age', label: 'Best season ahead', title: 'His typical age in the best season he has left', first: 'asc' },
			{ key: 'p_best_ahead', label: 'New best', title: 'Chance of a season rated above his best so far', first: 'desc' },
			{ key: 'all_star', label: 'All-Star or better', title: 'Chance of at least one more season at an All-Star level or better', first: 'desc' }
		] : []),
		{ key: 'remaining_qual_seasons', label: 'Seasons left', first: 'desc' }
	]);

	let query = $state('');
	let sortColumn = $derived(valueKey);
	let sortDirection = $state('desc');
	let page = $state(1);
	let playerColumnWidth = $state(0);

	const sorted = $derived(getSortedRows(filterCareerArcsRows(rows, query), { sortColumn, sortDirection, sortConfigs: CAREER_ARCS_SORT_CONFIG }));
	const pages = $derived(Math.max(1, Math.ceil(sorted.length / PAGE_SIZE)));
	const shown = $derived(sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE));
	const valueLimit = $derived(tintLimit(rows.map((row) => row[valueKey]), 0.99));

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
	{column.label}
	<button type="button" class="sort-button" aria-label="Sort by {column.label}" onclick={() => sortBy(column)}>
		<span aria-hidden="true">{getSortGlyph(sortColumn, sortDirection, column.key)}</span>
	</button>
{/snippet}

<div class="directory-tools" data-shiny-surface="controls">
	<div class="directory-title">
		<h2 id="arc-directory-title">All {rows.length} players</h2>
		{#if dollars}<span>Career value is total projected <a href="/about/fair-salary">fair salary</a> in 2026–27 dollars.</span>{/if}
	</div>
	<input type="search" placeholder="Filter players" aria-label="Find a player in the table" bind:value={query} oninput={() => (page = 1)} />
	<button type="button" class="btn btn-sm" onclick={exportCsv}>Download CSV</button>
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
						{#if league && column.key === 'age_at_first_season'}<th scope="col">Career arc</th>{/if}
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each shown as row (row.player_key)}
					<!-- The name inside is the keyboard's way in; the row is a bigger target for a pointer. -->
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
					<tr class:selected={String(row.player_key) === selectedKey} onclick={(event) => select(event, row)}>
						<td class="player-col">
							<span class="player-cell">
								<a href="/career-projections?player={row.player_key}">{row.player_name}</a>
								{#if row.nba_id == null}<span class="tag">{row.draft_year} draft</span>{/if}
							</span>
						</td>
						<td class="align-right tint-cell headline" style={divergingTint(row[valueKey], valueLimit)}>{dollars ? formatMillions(row.future_fair_salary) : formatArcSigned(row.future_value, 0)}</td>
						<td class="align-right">{Math.floor(row.age_at_first_season)}</td>
						{#if league}<td class="arc-cell"><ArcSparkline {league} playerKey={row.player_key} /></td>{/if}
						<td class="align-right">{formatArcSigned(row.y1_total)}</td>
						{#if hasPeaks}
							<td class="align-right">{row.best_age === null ? '—' : `Age ${Math.floor(row.best_age)}`}</td>
							<td class="align-right">{formatArcOdds(row.p_best_ahead)}</td>
							<td class="align-right">{formatArcOdds(row.all_star)}</td>
						{/if}
						<td class="align-right">{row.remaining_qual_seasons?.toFixed(1) ?? '—'}</td>
					</tr>
				{:else}
					<tr><td class="empty-row" colspan={columns.length + 1}>No players match “{query}”.</td></tr>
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
	.directory-tools {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px;
		margin-bottom: 12px;
	}

	.directory-title { margin-right: auto; display: flex; column-gap: 16px; row-gap: 3px; align-items: baseline; flex-wrap: wrap; }
	.directory-title span { font-size: 13px; color: var(--text-secondary); }
	.directory-tools h2 {
		margin: 0;
		font-size: 21px;
	}

	.directory-tools input {
		flex: 0 1 min(260px, 55%);
		min-width: 0;
		height: 36px;
		padding: 0 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
		color: var(--text);
		font: inherit;
		font-size: 14px;
	}

	@media (max-width: 620px) {
		.directory-tools h2 { flex-basis: 100%; }
		.directory-tools input { flex: 1 1 140px; }
	}

	.directory-tools input:focus {
		border-color: var(--accent);
		outline: none;
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
	}

	/* iOS zooms the page into a box whose text is under 16px. */
	@media (pointer: coarse) {
		.directory-tools input {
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

	td {
		height: 42px;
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
		align-items: baseline;
		gap: 7px;
		font-family: var(--font-sans);
	}

	.player-cell a {
		color: var(--text);
		font-weight: 700;
	}

	.player-cell a:hover {
		color: var(--accent);
	}

	.tag {
		color: var(--text-muted);
		font-size: 12px;
	}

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
		.player-cell {
			display: inline-grid;
			gap: 0;
		}

		.player-cell a {
			max-width: 128px;
			white-space: normal;
			line-height: 1.2;
		}
	}
</style>
