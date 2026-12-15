import { NBA_TEAMS } from './teamAbbreviations.js';

// The 30 teams' logos ship with the site (static/logos/<team id>.svg, from the NBA's CDN) and are
// cached for a year (vercel.json), so a table of logos costs no function calls (#945). Same-origin
// files also stay usable wherever a chart is turned into an image. A logo that changes gets a new
// file name, since browsers keep the old one for a year.
const BUNDLED = new Set(NBA_TEAMS.map((team) => Number(team.id)));

/** A team's logo URL: the bundled SVG for the 30 teams, the image proxy for any other id, null without one. */
export function teamLogoUrl(teamId) {
    const id = Number(teamId);
    if (!Number.isInteger(id) || id <= 0) return null;
    return BUNDLED.has(id) ? `/logos/${id}.svg` : `/api/img/logo/${id}`;
}
