/**
 * A player's headshot, straight from the NBA's CDN, as player pages, comps and the rating cards
 * already load it (#945). The NBA supplies a silhouette for players without a photo.
 * A successful request avoids an extra call to the site's image proxy.
 */
export function nbaHeadshotUrl(nbaId) {
    const id = Number(nbaId);
    return Number.isInteger(id) && id > 0 ? `https://cdn.nba.com/headshots/nba/latest/260x190/${id}.png` : null;
}

/** Retry failed NBA requests through the cached site endpoint, for HTML photos and SVG portraits. */
export function retryHeadshot(event) {
    const image = event.currentTarget;
    const attribute = image.localName === 'image' ? 'href' : 'src';
    const id = image.getAttribute(attribute)?.match(/\/(\d+)\.png$/)?.[1];
    if (id) image.setAttribute(attribute, `/api/img/headshot/${id}`);
    else image.style.visibility = 'hidden';
}
