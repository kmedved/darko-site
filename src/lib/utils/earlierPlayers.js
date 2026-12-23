import { matchName } from './nameSearch.js';

/**
 * Players who left the NBA before DARKO's data starts (1996-97). They have WOWY ratings but no DARKO
 * rating or profile page, so a search opens their WOWY chart. In search results they are the rows
 * with a name and an ID and nothing else.
 */
export function isEarlierPlayer(player) {
    return player?.dpm == null && player?.date == null;
}

/** Career Trajectories on WOWY RAPM with these players. */
export function wowyChartHref(ids) {
    return `/trajectories?ids=${encodeURIComponent([ids].flat().join(','))}&metric=wowy_rapm`;
}

/**
 * DARKO's matches and the earlier players' beside each other, as { players, earlier }. A guess at a
 * misspelling is dropped when either list has the name as typed: "cousy" is Bob Cousy, not
 * DeMarcus Cousins.
 */
export function besideEarlier(query, players, earlier, name = (player) => player.player_name) {
    const asTyped = (value) => matchName(query, value, { typos: false }) !== null;
    if (!players.some((player) => asTyped(name(player))) && !earlier.some((player) => asTyped(player.player_name))) {
        return { players, earlier };
    }
    return {
        players: players.filter((player) => asTyped(name(player))),
        earlier: earlier.filter((player) => asTyped(player.player_name))
    };
}
