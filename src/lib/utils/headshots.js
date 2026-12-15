/**
 * A player's headshot, straight from the NBA's CDN, as player pages, comps and the rating cards
 * already load it (#945). The CDN answers any id, with its own silhouette for a player without a
 * photo, and needs no referrer, so the site's image proxy adds only function calls.
 */
export function nbaHeadshotUrl(nbaId) {
    const id = Number(nbaId);
    return Number.isInteger(id) && id > 0 ? `https://cdn.nba.com/headshots/nba/latest/260x190/${id}.png` : null;
}
