<script>
    import { formatSignedMetric } from '$lib/utils/csvPresets.js';
    import { isEarlierPlayer } from '$lib/utils/earlierPlayers.js';
    import { moveHighlight, PLAYER_SEARCH_MIN_QUERY_LENGTH } from '$lib/utils/playerSearch.js';

    let {
        query = $bindable(''),
        results = [],
        placeholder = 'Search for a player...',
        disabled = false,
        minQueryLength = PLAYER_SEARCH_MIN_QUERY_LENGTH,
        statusMessage = null,
        emptyMessage = 'No matches',
        onQueryChange = () => {},
        onSelect = () => {}
    } = $props();

    const listId = $props.id();
    let showResults = $state(false);
    let highlighted = $state(0);
    let listEl = $state(null);
    let blurTimer = null;

    const trimmedQuery = $derived(query.trim());
    const shouldShowPanel = $derived(
        !disabled && showResults && trimmedQuery.length >= minQueryLength
    );
    const listOpen = $derived(shouldShowPanel && !statusMessage && results.length > 0);
    // The list can shorten under the highlight, when a player in it is added to the page.
    const active = $derived(Math.min(highlighted, results.length - 1));

    function handleInput(event) {
        query = event.currentTarget.value;
        showResults = true;
        highlighted = 0;
        onQueryChange(query);
    }

    // Focus stays in the box: the arrows move the highlight, Enter chooses it, Escape closes the list.
    function handleKeydown(event) {
        if (event.key === 'Escape') {
            showResults = false;
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (listOpen) {
                highlighted = moveHighlight(event.key, active, results.length);
                listEl?.children[highlighted]?.scrollIntoView({ block: 'nearest' });
            } else {
                showResults = true;
            }
        } else if (event.key === 'Enter' && listOpen) {
            event.preventDefault();
            selectPlayer(results[active]);
        }
    }

    function handleFocus() {
        clearTimeout(blurTimer);
        showResults = true;
    }

    function hideResultsSoon() {
        clearTimeout(blurTimer);
        blurTimer = setTimeout(() => (showResults = false), 150);
    }

    function selectPlayer(player) {
        onSelect(player);
        query = '';
        onQueryChange(query);
        showResults = false;
        highlighted = 0;
    }

    function dpmClass(value) {
        const parsed = Number.parseFloat(value);
        if (!Number.isFinite(parsed)) return '';
        return parsed >= 0 ? 'pos' : 'neg';
    }

    $effect(() => {
        return () => {
            clearTimeout(blurTimer);
        };
    });
</script>

<div class="search-wrapper">
    <input
        class="search-input"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={listOpen}
        aria-controls={listOpen ? listId : undefined}
        aria-activedescendant={listOpen ? `${listId}-${active}` : undefined}
        autocomplete="off"
        bind:value={query}
        {disabled}
        {placeholder}
        oninput={handleInput}
        onfocus={handleFocus}
        onblur={hideResultsSoon}
        onkeydown={handleKeydown}
    />

    {#if listOpen}
        <div class="search-results" role="listbox" id={listId} aria-label="Players" bind:this={listEl}>
            {#each results as player, index (player.nba_id)}
                <button
                    type="button"
                    class="search-result-item"
                    class:active={index === active}
                    role="option"
                    id={`${listId}-${index}`}
                    aria-selected={index === active}
                    tabindex="-1"
                    onmousedown={() => selectPlayer(player)}
                    onpointermove={() => (highlighted = index)}
                >
                    <span>
                        {player.player_name}
                        {#if isEarlierPlayer(player)}
                            <span class="meta">Before 1996-97 · WOWY only</span>
                        {:else if player.team_name || player.position}
                            <span class="meta">{[player.team_name, player.position].filter(Boolean).join(' · ')}</span>
                        {/if}
                    </span>
                    {#if !isEarlierPlayer(player)}
                        <span class="dpm-val {dpmClass(player.dpm)}">
                            {formatSignedMetric(player.dpm)}
                        </span>
                    {/if}
                </button>
            {/each}
        </div>
    {:else if shouldShowPanel && (statusMessage || emptyMessage)}
        <div class="search-results" role="status">
            <div class="search-loading">{statusMessage || emptyMessage}</div>
        </div>
    {/if}
</div>

<style>
    .search-loading {
        padding: 8px 12px;
        color: var(--text-muted);
        font-size: 13px;
    }

    /* iOS Safari zooms the whole page into a box whose text is under 16px, pushing the results'
       ratings off screen. The attribute lets this win over the Shiny view's 14px. */
    @media (pointer: coarse) {
        input.search-input[role='combobox'] {
            font-size: 16px;
        }
    }

    .search-result-item.active {
        background: var(--bg-hover);
        box-shadow: inset 3px 0 0 var(--accent);
    }
</style>
