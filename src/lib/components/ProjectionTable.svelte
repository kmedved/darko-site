<script>
	import { setupWideStickyTable } from '$lib/utils/wideStickyTable.js';
	import { getSortAriaValue, getSortGlyph } from '$lib/utils/sortableTable.js';

	let { columns, sortColumn, sortDirection, onSort, children } = $props();
	let root, headerScroller, headerTable, bodyScroller, bodyTable, sourceHead;

	$effect(() => {
		// Switching fantasy scoring can change the last heading without resizing the table.
		void columns;
		return setupWideStickyTable({ root, headerScroller, headerTable, bodyScroller, bodyTable, sourceHead });
	});
</script>

{#snippet header()}
	<tr class="table-sizing-row">
		{#each columns as column (column.key)}
			<th
				data-pinned={column.key === 'player_name' ? 'left' : column.key === 'value' ? 'right' : undefined}
				class:player-col={column.key === 'player_name'}
				class:value-col={column.key === 'value'}
				class:active={column.key === sortColumn}
				class:align-right={!column.text}
				aria-sort={getSortAriaValue(sortColumn, sortDirection, column.key)}
			>
				<button type="button" title={column.title} onclick={() => onSort(column.key)}>
					{column.label}<span aria-hidden="true">{getSortGlyph(sortColumn, sortDirection, column.key)}</span>
				</button>
			</th>
		{/each}
	</tr>
{/snippet}

<div class="table-wrapper" data-shiny-table bind:this={root}>
	<div class="sticky-header-shell">
		<div class="table-header-scroll" bind:this={headerScroller}>
			<table role="presentation" bind:this={headerTable}>
				<thead>{@render header()}</thead>
			</table>
		</div>
	</div>
	<div class="table-body-scroll" bind:this={bodyScroller}>
		<table bind:this={bodyTable}>
			<thead class="table-sizing-head" bind:this={sourceHead}>
				<tr class="table-semantic-row sr-only">
					{#each columns as column (column.key)}
						<th scope="col" aria-sort={getSortAriaValue(sortColumn, sortDirection, column.key)}>{column.label}</th>
					{/each}
				</tr>
				{@render header()}
			</thead>
			<tbody>{@render children()}</tbody>
		</table>
	</div>
</div>

<style>
	.table-wrapper {
		--wide-sticky-header-height: 40px;
		width: 100%;
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-sm);
		background: var(--bg-surface);
	}

	.sticky-header-shell {
		position: sticky;
		top: var(--nav-sticky-offset);
		z-index: 30;
		margin-bottom: calc(-1 * var(--wide-sticky-header-height));
		border-radius: var(--radius-sm) var(--radius-sm) 0 0;
		overflow: hidden;
	}

	.table-header-scroll {
		overflow: hidden;
	}

	.table-body-scroll {
		overflow-x: auto;
	}

	table {
		border-collapse: separate;
		border-spacing: 0;
		min-width: 100%;
		width: max-content;
		font-size: 13px;
	}

	th {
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

	th.active {
		color: var(--accent);
	}

	th.align-right {
		text-align: right;
	}

	button {
		appearance: none;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		letter-spacing: inherit;
		text-transform: inherit;
		text-align: inherit;
		width: 100%;
		height: 100%;
		padding: 0;
		cursor: pointer;
	}

	button:hover {
		color: var(--text);
	}

	button span {
		margin-left: 4px;
		opacity: 0.75;
	}

	/* Keep a player's name and fantasy score in view while individual stats scroll. */
	th.player-col,
	tbody :global(td.player-col) {
		position: sticky;
		left: 0;
		z-index: 1;
		box-shadow: 1px 0 0 var(--border-subtle);
	}

	th.value-col,
	tbody :global(td.value-cell) {
		position: sticky;
		right: 0;
		z-index: 1;
		box-shadow: -1px 0 0 var(--border-subtle);
	}
</style>
