<script>
    import PageHeader from '$lib/components/PageHeader.svelte';
    import { apiRateVote, apiRateLeaderboard } from '$lib/api.js';
    import RatePlayerCard from '$lib/components/RatePlayerCard.svelte';

    let pair = $state([]);
    let loading = $state(true);
    let voting = $state(false);
    let errorMsg = $state(null);
    let totalVotes = $state(0);
    let lastResult = $state(null);
    let showLeaderboard = $state(false);
    let leaderboard = $state([]);
    let leaderboardLoading = $state(false);

    $effect(() => {
        loadInitialPair();
    });

    function isValidPair(value) {
        return Array.isArray(value) && value.length === 2;
    }

    async function fetchPair(options = {}) {
        const {
            clearResult = false,
            clearPairOnError = false
        } = options;

        loading = true;
        errorMsg = null;
        if (clearResult) {
            lastResult = null;
        }

        try {
            const res = await fetch('/api/rate/pair');
            if (!res.ok) throw new Error('Failed to load players');
            pair = await res.json();
        } catch (e) {
            if (clearPairOnError) {
                pair = [];
            }
            errorMsg = e?.message || 'Failed to load players';
        } finally {
            loading = false;
        }
    }

    async function loadInitialPair() {
        await fetchPair();
    }

    async function skip() {
        if (voting) return;
        await fetchPair({ clearResult: true });
    }

    async function vote(winnerId) {
        if (voting || pair.length < 2) return;
        voting = true;
        errorMsg = null;

        const loserId = pair.find((p) => p.nba_id !== winnerId)?.nba_id;
        if (!loserId) {
            voting = false;
            return;
        }

        try {
            const response = await apiRateVote(winnerId, loserId);
            lastResult = response.result;
            totalVotes += 1;

            await new Promise((resolve) => setTimeout(resolve, 600));
            if (response?.nextPairWarning) {
                errorMsg = response.nextPairWarning;
            }

            if (isValidPair(response?.nextPair)) {
                pair = response.nextPair;
            } else {
                await fetchPair({ clearPairOnError: true });
            }

            if (showLeaderboard) {
                void refreshLeaderboard();
            }
            lastResult = null;
        } catch (e) {
            errorMsg = e?.message || 'Failed to record vote';
        } finally {
            voting = false;
        }
    }

    async function toggleLeaderboard() {
        showLeaderboard = !showLeaderboard;
        if (showLeaderboard && leaderboard.length === 0) {
            leaderboardLoading = true;
            try {
                leaderboard = await apiRateLeaderboard(50);
            } catch {
                // silently handle
            } finally {
                leaderboardLoading = false;
            }
        }
    }

    async function refreshLeaderboard() {
        leaderboardLoading = true;
        try {
            leaderboard = await apiRateLeaderboard(50);
        } catch {
            // silently handle
        } finally {
            leaderboardLoading = false;
        }
    }

    // ← votes for the left player, → for the right, S skips (not Space, which presses a focused
    // button and scrolls). Keys typed into a field, keys with a modifier, held-down repeats and
    // keys while Ask DARKO is open are left alone, and so is every key while a vote or a new pair
    // is on its way: a skip keeps the old pair until the new one lands, and a vote then would
    // count a matchup no longer on screen.
    function handleVoteKey(event) {
        if (event.defaultPrevented || event.repeat) return;
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        if (voting || loading || pair.length !== 2) return;
        if (document.documentElement.classList.contains('ask-open')) return;
        const target = event.target;
        const typing =
            target instanceof HTMLElement &&
            (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
        if (typing) return;

        const key = event.key.toLowerCase();
        if (key === 'arrowleft') {
            event.preventDefault();
            vote(pair[0].nba_id);
        } else if (key === 'arrowright') {
            event.preventDefault();
            vote(pair[1].nba_id);
        } else if (key === 's') {
            event.preventDefault();
            skip();
        }
    }

    function formatElo(value) {
        return value != null ? Math.round(value) : '—';
    }

    function formatWinPct(wins, total) {
        if (!total || total === 0) return '—';
        return (((wins || 0) / total) * 100).toFixed(1) + '%';
    }
</script>

<svelte:head>
    <title>Rate a Player — DARKO DPM</title>
    <meta name="description" content="Vote on which of two NBA players is better, and see how the votes rank them." />
</svelte:head>

<svelte:window onkeydown={handleVoteKey} />

<div class="container rate-page" data-shiny-page>
    <PageHeader title="Rate a Player" lede="Who is the better player? Click to vote." />

    {#if errorMsg}
        <div class="error-msg">{errorMsg}</div>
    {/if}

    {#if loading}
        <div class="loading-state">Loading matchup&hellip;</div>
    {:else if pair.length === 2}
        <div class="rate-versus">
            <RatePlayerCard
                player={pair[0]}
                onclick={() => vote(pair[0].nba_id)}
                disabled={voting}
                chosen={lastResult?.winnerId === pair[0].nba_id}
                result={lastResult}
            />
            <div class="versus-divider">
                <span class="versus-text">VS</span>
            </div>
            <RatePlayerCard
                player={pair[1]}
                onclick={() => vote(pair[1].nba_id)}
                disabled={voting}
                chosen={lastResult?.winnerId === pair[1].nba_id}
                result={lastResult}
            />
        </div>

        <div class="rate-actions">
            <button class="action-btn" type="button" onclick={skip} disabled={voting}>
                Skip
            </button>
            <button class="action-btn" type="button" onclick={toggleLeaderboard}>
                {showLeaderboard ? 'Hide' : 'Show'} Leaderboard
            </button>
        </div>
        <p class="rate-keys"><kbd>←</kbd> <kbd>→</kbd> to vote · <kbd>S</kbd> to skip</p>

        {#if totalVotes > 0}
            <div class="vote-counter">
                {totalVotes} vote{totalVotes === 1 ? '' : 's'} this session
            </div>
        {/if}
    {/if}

    {#if showLeaderboard}
        <div class="leaderboard-section" data-shiny-surface="panel">
            <div class="leaderboard-header">
                <h2>Fan Elo Leaderboard</h2>
                <button class="action-btn action-btn--sm" type="button" onclick={refreshLeaderboard} disabled={leaderboardLoading}>
                    Refresh
                </button>
            </div>
            {#if leaderboardLoading}
                <div class="loading-state">Loading leaderboard&hellip;</div>
            {:else if leaderboard.length > 0}
                <div class="leaderboard-table-wrap" data-shiny-table>
                    <table class="leaderboard-table">
                        <thead>
                            <tr>
                                <th class="col-rk">#</th>
                                <th class="col-name">Player</th>
                                <th class="col-num">Elo</th>
                                <th class="col-num">W</th>
                                <th class="col-num">L</th>
                                <th class="col-num">W%</th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each leaderboard as player, i (player.nba_id ?? i)}
                                <tr>
                                    <td class="col-rk">{i + 1}</td>
                                    <td class="col-name">
                                        <span class="lb-player-name">{player.player_name || '—'}</span>
                                        {#if player.position || player.current_team}
                                            <span class="lb-player-meta">
                                                {[player.position, player.current_team].filter(Boolean).join(' · ')}
                                            </span>
                                        {/if}
                                    </td>
                                    <td class="col-num col-elo">{formatElo(player.elo_rating)}</td>
                                    <td class="col-num">{player.wins ?? 0}</td>
                                    <td class="col-num">{player.losses ?? 0}</td>
                                    <td class="col-num">{formatWinPct(player.wins, player.total_comparisons)}</td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
            {:else}
                <p class="empty-state">No votes recorded yet. Start voting above!</p>
            {/if}
        </div>
    {/if}
</div>

<style>
    .rate-page {
        max-width: 860px;
        padding-bottom: 80px;
    }

    .rate-versus {
        display: flex;
        gap: 20px;
        align-items: stretch;
        margin-bottom: 20px;
    }

    .rate-versus > :global(.rate-card) {
        flex: 1;
    }

    .versus-divider {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        padding: 0 4px;
    }

    .versus-text {
        font-size: 16px;
        font-weight: 700;
        color: var(--text-muted);
        text-transform: uppercase;
        letter-spacing: 0.1em;
    }

    .rate-actions {
        display: flex;
        justify-content: center;
        gap: 12px;
        margin-bottom: 12px;
    }

    .action-btn {
        appearance: none;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        background: var(--bg-surface);
        color: var(--text-secondary);
        font-family: var(--font-sans);
        font-size: 13px;
        padding: 7px 18px;
        cursor: pointer;
        transition: border-color 0.15s, color 0.15s;
    }

    .action-btn:hover:not(:disabled) {
        border-color: var(--accent);
        color: var(--text);
    }

    .action-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    .action-btn--sm {
        font-size: 12px;
        padding: 4px 12px;
    }

    .rate-keys {
        margin: -4px 0 12px;
        text-align: center;
        font-size: 11px;
        color: var(--text-muted);
    }

    .rate-keys kbd {
        padding: 0 4px;
        font-family: var(--font-mono);
        font-size: 11px;
        border: 1px solid var(--border);
        border-radius: 3px;
    }

    /* No keyboard to speak of on a touch screen, so no keyboard hint. */
    @media (hover: none) {
        .rate-keys {
            display: none;
        }
    }

    .vote-counter {
        text-align: center;
        font-size: 12px;
        color: var(--text-muted);
        font-family: var(--font-mono);
    }

    .loading-state {
        text-align: center;
        padding: 60px 20px;
        color: var(--text-muted);
        font-size: 14px;
    }

    .error-msg {
        text-align: center;
        padding: 16px;
        margin-bottom: 20px;
        color: var(--negative);
        font-size: 13px;
        border: 1px solid var(--negative);
        border-radius: var(--radius-sm);
        background: var(--bg-surface);
    }

    .empty-state {
        text-align: center;
        color: var(--text-muted);
        font-size: 13px;
        padding: 20px;
    }

    /* Leaderboard */
    .leaderboard-section {
        margin-top: 40px;
        border-top: 1px solid var(--border);
        padding-top: 24px;
    }

    .leaderboard-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 16px;
    }

    .leaderboard-header h2 {
        font-size: 20px;
        font-weight: 700;
        margin: 0;
        letter-spacing: -0.02em;
    }

    .leaderboard-table-wrap {
        margin-bottom: 8px;
    }

    .leaderboard-table {
        border-collapse: separate;
        border-spacing: 0;
        font-size: 13px;
    }

    .leaderboard-table th {
        text-align: left;
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
        padding: 8px 6px;
        border-bottom: 1px solid var(--border);
        white-space: nowrap;
    }

    .leaderboard-table td {
        padding: 7px 6px;
        border-bottom: 1px solid var(--border);
        white-space: nowrap;
    }

    .leaderboard-table tbody tr:hover {
        background: var(--bg-hover);
    }

    .col-rk {
        width: 36px;
        text-align: center;
        color: var(--text-muted);
        font-family: var(--font-mono);
        font-size: 12px;
    }

    .col-name {
        min-width: 160px;
    }

    .col-num {
        text-align: right;
        font-family: var(--font-mono);
        font-size: 12px;
    }

    th.col-num {
        text-align: right;
    }

    th.col-rk {
        text-align: center;
    }

    .col-elo {
        font-weight: 600;
        color: var(--accent);
    }

    .lb-player-name {
        font-weight: 500;
    }

    .lb-player-meta {
        margin-left: 8px;
        font-size: 11px;
        color: var(--text-muted);
    }

    @media (max-width: 640px) {
        .leaderboard-table th:nth-child(4),
        .leaderboard-table td:nth-child(4),
        .leaderboard-table th:nth-child(5),
        .leaderboard-table td:nth-child(5) {
            display: none;
        }
    }

    @media (max-width: 768px) {
        .rate-versus {
            flex-direction: column;
            gap: 12px;
        }

        .versus-divider {
            padding: 2px 0;
        }

        .lb-player-meta {
            display: block;
            margin-left: 0;
            margin-top: 2px;
        }
    }
</style>
