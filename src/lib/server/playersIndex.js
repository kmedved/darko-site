/**
 * Every rated player, merged with today's active snapshot and sorted by name: the players index
 * and both player searches read it. The two reads start together and are awaited together (#987).
 * Awaiting the paged read first left the active-player read unobserved, so when both failed its
 * rejection went unhandled, which ends a Node process and every request it is serving.
 */
export async function loadPlayersIndex({ readRatedPlayers, readActivePlayers, merge }) {
    const [allPlayers, activePlayers] = await Promise.all([readRatedPlayers(), readActivePlayers()]);

    const activeById = new Map();
    for (const row of activePlayers || []) {
        activeById.set(row.nba_id, row);
    }

    const rows = (allPlayers || [])
        .filter((player) => Number.isInteger(player?.nba_id) && player.nba_id > 0)
        .map((player) => merge(player, activeById.get(player.nba_id)));

    rows.sort((a, b) => (a.player_name || '').localeCompare(b.player_name || ''));
    return rows;
}
