<script>
    import { goto } from '$app/navigation';
    import { page } from '$app/stores';
    import CareerArcsExplorer from '$lib/components/CareerArcsExplorer.svelte';
    import PageHeader from '$lib/components/PageHeader.svelte';
    import { pinnedRelease, releaseCareerArcsPlayer } from '$lib/release/client.js';
    import { unpackRows } from '$lib/utils/columnar.js';
    import { downloadCsv } from '$lib/utils/csv.js';
    import {
        CAREER_ARCS_CSV_COLUMNS,
        CAREER_ARCS_SORT_CONFIG,
        filterCareerArcsRows,
        formatArcInt,
        formatArcPercent,
        formatArcSigned,
        unpackCareerArcsPlayer
    } from '$lib/utils/careerArcs.js';
    import { getNextSortState, getSortAriaValue, getSortGlyph, getSortedRows } from '$lib/utils/sortableTable.js';
    import { formatAsOfDate, seasonLabelFromEndYear } from '$lib/utils/timeMachine.js';

    let { data } = $props();

    const PAGE_SIZES = [25, 50, 100];

    let userSelectedKey = $state(null);
    let userSelectedRaw = $state(null);
    let loadingPlayer = $state(false);
    let loadError = $state(null);

    let pickerQuery = $state('');
    let pickerOpen = $state(false);
    let pickerInputEl = $state(null);
    let explorerTopEl = $state(null);

    let tableQuery = $state('');
    let scope = $state('all');
    let sortColumn = $state('future_value');
    let sortDirection = $state('desc');
    let currentPage = $state(1);
    let pageSize = $state(25);

    const playerCache = new Map();

    // Seed cache from SSR payload; userSelected* overrides only after an interactive click.
    $effect(() => {
        const initKey = data.initialPlayerKey;
        const initRaw = data.initialPlayer;
        if (initKey && initRaw) {
            playerCache.set(String(initKey), initRaw);
        }
    });

    const selectedKey = $derived(
        userSelectedKey ?? (data.initialPlayerKey != null ? String(data.initialPlayerKey) : null)
    );
    const selectedRaw = $derived(userSelectedRaw ?? data.initialPlayer ?? null);
    const selectedPlayer = $derived(selectedRaw ? unpackCareerArcsPlayer(selectedRaw) : null);
    const allPlayers = $derived(
        Array.isArray(data.players)
            ? data.players
            : data.players?.keys
              ? unpackRows(data.players)
              : []
    );
    const metadata = $derived(data.metadata ?? null);

    const pickerMatches = $derived.by(() => {
        if (!allPlayers.length) return [];
        const matches = pickerQuery.trim()
            ? filterCareerArcsRows(allPlayers, pickerQuery, 'all')
            : allPlayers;
        return matches.slice(0, 12);
    });

    const filteredRows = $derived(filterCareerArcsRows(allPlayers, tableQuery, scope));
    const sortedRows = $derived(
        getSortedRows(filteredRows, {
            sortColumn,
            sortDirection,
            sortConfigs: CAREER_ARCS_SORT_CONFIG
        })
    );
    const totalPages = $derived(Math.max(1, Math.ceil(sortedRows.length / pageSize)));
    const pageRows = $derived(sortedRows.slice((currentPage - 1) * pageSize, currentPage * pageSize));

    $effect(() => {
        if (currentPage > totalPages) currentPage = totalPages;
    });

    async function fetchPlayerPayload(key) {
        const k = String(key);
        if (playerCache.has(k)) return playerCache.get(k);
        let raw = null;
        if (pinnedRelease()) {
            raw = await releaseCareerArcsPlayer(k);
        }
        if (!raw) {
            const response = await fetch(`/api/career-arcs/${encodeURIComponent(k)}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            raw = await response.json();
        }
        playerCache.set(k, raw);
        return raw;
    }

    async function selectPlayer(key, { scroll = false } = {}) {
        const k = String(key);
        pickerOpen = false;
        pickerQuery = '';
        if (k === selectedKey && selectedRaw) {
            if (scroll) explorerTopEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
        }
        userSelectedKey = k;
        loadError = null;
        if (playerCache.has(k)) {
            userSelectedRaw = playerCache.get(k);
        } else {
            loadingPlayer = true;
            try {
                const raw = await fetchPlayerPayload(k);
                if (userSelectedKey === k) userSelectedRaw = raw;
            } catch (err) {
                if (userSelectedKey === k) {
                    loadError = err?.message || 'Failed to load player projection';
                }
            } finally {
                if (userSelectedKey === k) loadingPlayer = false;
            }
        }
        if (userSelectedKey !== k) return;
        const nextUrl = new URL($page.url);
        nextUrl.searchParams.set('player', k);
        void goto(`${nextUrl.pathname}${nextUrl.search}`, {
            replaceState: true,
            keepFocus: true,
            noScroll: true
        });
        if (scroll) explorerTopEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function onSort(column, defaultDirection = 'desc') {
        const next = getNextSortState({
            sortColumn,
            sortDirection,
            column,
            defaultDirection
        });
        sortColumn = next.sortColumn;
        sortDirection = next.sortDirection;
        currentPage = 1;
    }

    function onGlobalKeydown(event) {
        if (
            event.key === '/' &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            document.activeElement?.tagName !== 'INPUT' &&
            document.activeElement?.tagName !== 'TEXTAREA'
        ) {
            event.preventDefault();
            pickerInputEl?.focus();
            pickerOpen = true;
        } else if (event.key === 'Escape' && pickerOpen) {
            pickerOpen = false;
            pickerInputEl?.blur();
        }
    }

    function exportDirectoryCsv() {
        const stamp = metadata?.issueDate ?? 'snapshot';
        const ver = metadata?.modelVersion ?? 'beta';
        downloadCsv({
            rows: sortedRows,
            columns: CAREER_ARCS_CSV_COLUMNS,
            filename: `darko-career-arcs-${ver}-${stamp}.csv`
        });
    }

    const firstSeasonLabel = $derived(
        metadata?.firstSeason ? seasonLabelFromEndYear(metadata.firstSeason) : '2027-28'
    );
    const issueLabel = $derived(metadata?.issueDate ? formatAsOfDate(metadata.issueDate, { short: true }) : null);
</script>

<svelte:window onkeydown={onGlobalKeydown} />

<svelte:head>
    <title>Career Arcs — DARKO</title>
    <meta
        name="description"
        content="Forward NBA career projections: jointly simulated NPI-RAPM trajectories, playing time, expected career value and season-count survival odds."
    />
</svelte:head>

<div class="container career-arcs-page" data-shiny-page="career-arcs" data-shiny-surface="page">
    <PageHeader
        eyebrow="Forward Projections · Beta"
        title="Career Arcs"
        lede="Jointly simulated NPI-RAPM trajectories, playing time, career value and career-length odds starting in {firstSeasonLabel} — replacing the legacy Longevity table."
    >
        {#if metadata}
            <p class="arc-provenance">
                <span class="arc-beta-pill">Beta · {metadata.modelVersion}</span>
                <span>Target: NPI-RAPM (distinct from DARKO DPM)</span>
                {#if issueLabel}<span>As of {issueLabel}</span>{/if}
                <span>{metadata.playerCount} players ({metadata.linkedCount} roster + {metadata.unlinkedCount} unlinked 2026 draftees)</span>
            </p>
        {/if}

        {#snippet actions()}
            {#if data.available && sortedRows.length > 0}
                <button type="button" class="btn btn-sm" onclick={exportDirectoryCsv}>
                    Download CSV ({sortedRows.length})
                </button>
            {/if}
        {/snippet}
    </PageHeader>

    {#if data.asOfDate}
        <div class="arc-tm-notice" role="status">
            <strong>Time Machine note:</strong> Career Arcs currently shows the latest snapshot
            ({issueLabel ?? metadata?.issueDate ?? 'current'}). Historical Time Machine vintages (e.g., rewinding
            to LeBron James in 2003–05) are planned once historical pregame archives are published.
        </div>
    {/if}

    {#if !data.available}
        <div class="arc-unavailable" data-shiny-surface="panel">
            <h2>Career Arcs dataset not yet published in this build</h2>
            <p>
                Publish the independent <code>career-arcs/</code> static-release slice to R2 (or set
                <code>DARKO_STATIC_CAREER_ARCS_RELEASE_DIR</code> locally) to populate this page.
            </p>
        </div>
    {:else}
        <div class="arc-picker-bar" bind:this={explorerTopEl} data-shiny-surface="controls">
            <div class="arc-picker-wrap">
                <label class="sr-only" for="career-arcs-search">Search players in Career Arcs</label>
                <input
                    id="career-arcs-search"
                    bind:this={pickerInputEl}
                    type="search"
                    class="arc-search-input"
                    placeholder="Search any of {allPlayers.length} players by name or NBA ID… (press /)"
                    bind:value={pickerQuery}
                    onfocus={() => (pickerOpen = true)}
                    oninput={() => (pickerOpen = true)}
                    onblur={() => setTimeout(() => (pickerOpen = false), 150)}
                />
                {#if pickerOpen && pickerMatches.length > 0}
                    <ul class="arc-picker-menu" role="listbox" aria-label="Matching players">
                        {#each pickerMatches as row (row.player_key)}
                            <li>
                                <button
                                    type="button"
                                    class:active={String(row.player_key) === selectedKey}
                                    onmousedown={(e) => {
                                        e.preventDefault();
                                        void selectPlayer(row.player_key);
                                    }}
                                >
                                    <span class="pm-name">
                                        {row.player_name}
                                        {#if row.nba_id == null}
                                            <em class="pm-draft">2026 Draft #{row.draft_slot ?? '?'}</em>
                                        {/if}
                                    </span>
                                    <span class="pm-meta mono">
                                        Y1 {formatArcSigned(row.y1_total)} · {row.remaining_qual_seasons?.toFixed(1) ?? '—'} yrs · {formatArcSigned(row.future_value, 0)} pts
                                    </span>
                                </button>
                            </li>
                        {/each}
                    </ul>
                {/if}
            </div>

            <div class="arc-quick-picks" aria-label="Top players by projected value">
                {#each allPlayers.slice(0, 6) as row (row.player_key)}
                    <button
                        type="button"
                        class="arc-chip"
                        class:active={String(row.player_key) === selectedKey}
                        onclick={() => void selectPlayer(row.player_key)}
                    >
                        {row.player_name}
                    </button>
                {/each}
            </div>
        </div>

        {#if loadError}
            <div class="arc-error" role="alert">{loadError}</div>
        {/if}

        <CareerArcsExplorer player={selectedPlayer} {metadata} loading={loadingPlayer} />

        <section class="arc-directory" data-shiny-surface="panel" aria-labelledby="arc-directory-title">
            <header class="arc-dir-header">
                <div>
                    <p class="arc-kicker" data-shiny-role="editorial-kicker">League Directory</p>
                    <h2 id="arc-directory-title">All {allPlayers.length} Projected Players</h2>
                    <p class="arc-dir-sub">
                        Click any player row to inspect their 30-year fan chart, playing-time curve and career-length survival above.
                    </p>
                </div>

                <div class="arc-dir-controls" data-shiny-surface="controls">
                    <div class="arc-scope-seg" role="group" aria-label="Player subset">
                        <button
                            type="button"
                            class:active={scope === 'all'}
                            onclick={() => {
                                scope = 'all';
                                currentPage = 1;
                            }}
                        >
                            All ({allPlayers.length})
                        </button>
                        <button
                            type="button"
                            class:active={scope === 'linked'}
                            onclick={() => {
                                scope = 'linked';
                                currentPage = 1;
                            }}
                        >
                            NBA Roster ({metadata?.linkedCount ?? 0})
                        </button>
                        <button
                            type="button"
                            class:active={scope === 'unlinked'}
                            onclick={() => {
                                scope = 'unlinked';
                                currentPage = 1;
                            }}
                        >
                            2026 Draft · Unlinked ({metadata?.unlinkedCount ?? 0})
                        </button>
                    </div>
                    <input
                        type="search"
                        class="arc-filter-input"
                        placeholder="Filter table…"
                        aria-label="Filter Career Arcs table"
                        bind:value={tableQuery}
                        oninput={() => (currentPage = 1)}
                    />
                </div>
            </header>

            <div class="arc-table-wrap">
                <table class="arc-table">
                    <thead>
                        <tr>
                            <th class="col-rank">#</th>
                            <th
                                class="col-name"
                                aria-sort={getSortAriaValue(sortColumn, sortDirection, 'player_name')}
                            >
                                <button type="button" onclick={() => onSort('player_name', 'asc')}>
                                    Player <span>{getSortGlyph(sortColumn, sortDirection, 'player_name')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 'age_at_first_season')}>
                                <button type="button" onclick={() => onSort('age_at_first_season', 'asc')}>
                                    Age <span>{getSortGlyph(sortColumn, sortDirection, 'age_at_first_season')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 'y1_total')}>
                                <button type="button" onclick={() => onSort('y1_total', 'desc')}>
                                    Y1 NPI-RAPM <span>{getSortGlyph(sortColumn, sortDirection, 'y1_total')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 'total_1_3')}>
                                <button type="button" onclick={() => onSort('total_1_3', 'desc')}>
                                    3-Yr Mean <span>{getSortGlyph(sortColumn, sortDirection, 'total_1_3')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 'p_positive_total_1_3')}>
                                <button type="button" onclick={() => onSort('p_positive_total_1_3', 'desc')}>
                                    P(&gt;0, 3y) <span>{getSortGlyph(sortColumn, sortDirection, 'p_positive_total_1_3')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 'remaining_qual_seasons')}>
                                <button type="button" onclick={() => onSort('remaining_qual_seasons', 'desc')}>
                                    Exp. Seasons <span>{getSortGlyph(sortColumn, sortDirection, 'remaining_qual_seasons')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 's1')}>
                                <button type="button" onclick={() => onSort('s1', 'desc')}>
                                    1+ Yr <span>{getSortGlyph(sortColumn, sortDirection, 's1')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 's5')}>
                                <button type="button" onclick={() => onSort('s5', 'desc')}>
                                    5+ Yrs <span>{getSortGlyph(sortColumn, sortDirection, 's5')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 's10')}>
                                <button type="button" onclick={() => onSort('s10', 'desc')}>
                                    10+ Yrs <span>{getSortGlyph(sortColumn, sortDirection, 's10')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 'future_minutes')}>
                                <button type="button" onclick={() => onSort('future_minutes', 'desc')}>
                                    Future Min <span>{getSortGlyph(sortColumn, sortDirection, 'future_minutes')}</span>
                                </button>
                            </th>
                            <th aria-sort={getSortAriaValue(sortColumn, sortDirection, 'future_value')}>
                                <button type="button" onclick={() => onSort('future_value', 'desc')}>
                                    Future Value <span>{getSortGlyph(sortColumn, sortDirection, 'future_value')}</span>
                                </button>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each pageRows as row, idx (row.player_key)}
                            {@const rank = (currentPage - 1) * pageSize + idx + 1}
                            <tr
                                class:selected={String(row.player_key) === selectedKey}
                                onclick={() => void selectPlayer(row.player_key, { scroll: true })}
                            >
                                <td class="col-rank mono">{rank}</td>
                                <td class="col-name">
                                    <span class="dir-player-name">{row.player_name}</span>
                                    {#if row.nba_id == null}
                                        <span class="dir-draft-tag">2026 #{row.draft_slot ?? '?'}</span>
                                    {/if}
                                </td>
                                <td class="mono">{row.age_at_first_season != null ? row.age_at_first_season.toFixed(1) : '—'}</td>
                                <td class="mono" class:pos={(row.y1_total ?? 0) > 0} class:neg={(row.y1_total ?? 0) < 0}>
                                    {formatArcSigned(row.y1_total)}
                                </td>
                                <td class="mono" class:pos={(row.total_1_3 ?? 0) > 0} class:neg={(row.total_1_3 ?? 0) < 0}>
                                    {formatArcSigned(row.total_1_3)}
                                </td>
                                <td class="mono">{formatArcPercent(row.p_positive_total_1_3, 1)}</td>
                                <td class="mono">{row.remaining_qual_seasons != null ? row.remaining_qual_seasons.toFixed(2) : '—'}</td>
                                <td class="mono">{formatArcPercent(row.s1, 0)}</td>
                                <td class="mono">{formatArcPercent(row.s5, 0)}</td>
                                <td class="mono">{formatArcPercent(row.s10, 0)}</td>
                                <td class="mono">{formatArcInt(row.future_minutes)}</td>
                                <td class="mono" class:pos={(row.future_value ?? 0) > 0} class:neg={(row.future_value ?? 0) < 0}>
                                    <strong>{formatArcSigned(row.future_value, 0)}</strong>
                                </td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>

            <footer class="arc-pagination">
                <div class="arc-page-info">
                    Showing {sortedRows.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}–{Math.min(
                        currentPage * pageSize,
                        sortedRows.length
                    )} of {sortedRows.length} players
                </div>
                <div class="arc-page-actions">
                    <label>
                        Rows
                        <select
                            bind:value={pageSize}
                            onchange={() => (currentPage = 1)}
                        >
                            {#each PAGE_SIZES as size (size)}
                                <option value={size}>{size}</option>
                            {/each}
                        </select>
                    </label>
                    <button
                        type="button"
                        class="btn btn-sm"
                        disabled={currentPage <= 1}
                        onclick={() => (currentPage -= 1)}
                    >
                        Prev
                    </button>
                    <span class="mono">{currentPage} / {totalPages}</span>
                    <button
                        type="button"
                        class="btn btn-sm"
                        disabled={currentPage >= totalPages}
                        onclick={() => (currentPage += 1)}
                    >
                        Next
                    </button>
                </div>
            </footer>
        </section>
    {/if}
</div>

<style>
    .career-arcs-page {
        padding-bottom: 64px;
        display: flex;
        flex-direction: column;
        gap: 18px;
        min-width: 0;
        max-width: 100%;
    }

    .career-arcs-page > * {
        min-width: 0;
        max-width: 100%;
    }

    .arc-provenance {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 14px;
        margin: 8px 0 0;
        font-size: 12px;
        color: var(--text-muted);
    }

    .arc-beta-pill {
        font-family: var(--font-mono);
        font-size: 11px;
        font-weight: var(--figure-weight-strong);
        padding: 2px 8px;
        border-radius: 999px;
        background: rgba(59, 130, 246, 0.14);
        border: 1px solid rgba(59, 130, 246, 0.35);
        color: var(--accent);
    }

    .arc-tm-notice {
        background: rgba(245, 158, 11, 0.1);
        border: 1px solid rgba(245, 158, 11, 0.4);
        border-radius: var(--radius-sm);
        padding: 10px 14px;
        font-size: 13px;
        color: var(--text-secondary);
    }

    .arc-unavailable {
        background: var(--bg-surface);
        border: 1px solid var(--border);
        border-radius: var(--radius);
        padding: 28px 24px;
    }

    .arc-unavailable h2 {
        margin: 0 0 8px;
        font-size: 18px;
    }

    .arc-unavailable p {
        margin: 0;
        color: var(--text-secondary);
    }

    .arc-picker-bar {
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .arc-picker-wrap {
        position: relative;
        max-width: 520px;
    }

    .arc-search-input,
    .arc-filter-input {
        width: 100%;
        padding: 9px 12px;
        border-radius: var(--radius-sm);
        border: 1px solid var(--border);
        background: var(--bg-surface);
        color: var(--text);
        font-size: 14px;
    }

    .arc-filter-input {
        width: 210px;
        padding: 6px 10px;
        font-size: 13px;
    }

    .arc-picker-menu {
        position: absolute;
        z-index: 40;
        top: calc(100% + 4px);
        left: 0;
        right: 0;
        margin: 0;
        padding: 4px;
        list-style: none;
        background: var(--bg-surface);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.35);
        max-height: 320px;
        overflow-y: auto;
    }

    .arc-picker-menu button {
        width: 100%;
        border: 0;
        background: transparent;
        color: var(--text);
        padding: 8px 10px;
        border-radius: 4px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        text-align: left;
        cursor: pointer;
        font-size: 13px;
    }

    .arc-picker-menu button:hover,
    .arc-picker-menu button.active {
        background: var(--bg-hover);
    }

    .pm-name {
        font-weight: 500;
        display: inline-flex;
        align-items: center;
        gap: 6px;
    }

    .pm-draft {
        font-style: normal;
        font-family: var(--font-mono);
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        color: var(--text-muted);
    }

    .pm-meta {
        font-size: 11px;
        color: var(--text-muted);
        white-space: nowrap;
    }

    .arc-quick-picks {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }

    .arc-chip {
        border: 1px solid var(--border);
        background: var(--bg-surface);
        color: var(--text-secondary);
        border-radius: 999px;
        padding: 5px 11px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
    }

    .arc-chip:hover {
        border-color: var(--accent);
        color: var(--text);
    }

    .arc-chip.active {
        background: var(--accent);
        border-color: var(--accent);
        color: #fff;
    }

    .arc-error {
        background: var(--negative-bg);
        border: 1px solid var(--negative);
        border-radius: var(--radius-sm);
        padding: 10px 14px;
        color: var(--negative);
        font-size: 13px;
    }

    .arc-directory {
        background: var(--bg-surface);
        border: 1px solid var(--border);
        border-radius: var(--radius);
        padding: 20px;
        display: flex;
        flex-direction: column;
        gap: 14px;
        min-width: 0;
        max-width: 100%;
    }

    .arc-dir-header {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-end;
        gap: 12px;
    }

    .arc-kicker {
        margin: 0 0 4px;
        font-family: var(--font-mono);
        font-size: 11px;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--text-muted);
    }

    .arc-dir-header h2 {
        margin: 0;
        font-family: var(--font-display);
        font-size: 20px;
    }

    .arc-dir-sub {
        margin: 4px 0 0;
        font-size: 13px;
        color: var(--text-secondary);
    }

    .arc-dir-controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
    }

    .arc-scope-seg {
        display: inline-flex;
        flex-wrap: wrap;
        gap: 2px;
        padding: 3px;
        border-radius: var(--radius-sm);
        background: var(--bg-elevated);
        border: 1px solid var(--border);
    }

    .arc-scope-seg button {
        border: 0;
        background: transparent;
        color: var(--text-muted);
        padding: 5px 9px;
        border-radius: 4px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
    }

    .arc-scope-seg button.active {
        background: var(--bg-surface);
        color: var(--text);
    }

    .arc-table-wrap {
        width: 100%;
        max-width: 100%;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
    }

    .arc-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 13px;
    }

    .arc-table th,
    .arc-table td {
        padding: 8px 10px;
        border-bottom: 1px solid var(--border-subtle);
        text-align: right;
        white-space: nowrap;
    }

    .arc-table th.col-rank,
    .arc-table td.col-rank,
    .arc-table th.col-name,
    .arc-table td.col-name {
        text-align: left;
    }

    .arc-table thead th {
        border-bottom: 1px solid var(--border);
        font-size: 11px;
        color: var(--text-muted);
    }

    .arc-table thead th button {
        border: 0;
        background: transparent;
        color: inherit;
        font: inherit;
        font-weight: 600;
        cursor: pointer;
        padding: 0;
        display: inline-flex;
        align-items: center;
        gap: 4px;
    }

    .arc-table thead th[aria-sort='ascending'],
    .arc-table thead th[aria-sort='descending'] {
        color: var(--accent);
    }

    .arc-table tbody tr {
        cursor: pointer;
    }

    .arc-table tbody tr:hover td {
        background: var(--bg-hover);
    }

    .arc-table tbody tr.selected td {
        background: rgba(59, 130, 246, 0.12);
    }

    .dir-player-name {
        font-weight: 500;
    }

    .dir-draft-tag {
        margin-left: 6px;
        font-family: var(--font-mono);
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        color: var(--text-muted);
    }

    .arc-pagination {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        font-size: 12.5px;
        color: var(--text-secondary);
    }

    .arc-page-actions {
        display: inline-flex;
        align-items: center;
        gap: 8px;
    }

    .arc-page-actions select {
        margin-left: 4px;
        padding: 4px 6px;
        border-radius: 4px;
        border: 1px solid var(--border);
        background: var(--bg-elevated);
        color: var(--text);
        font-size: 12px;
    }

    .mono {
        font-family: var(--font-mono);
        font-variant-numeric: tabular-nums;
    }

    .pos {
        color: var(--positive);
    }

    .neg {
        color: var(--negative);
    }

    .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
    }

    @media (max-width: 640px) {
        .arc-directory {
            padding: 14px;
        }

        .arc-filter-input {
            width: 100%;
        }
    }
</style>
