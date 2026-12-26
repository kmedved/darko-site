import { isPastPlayer } from './playerSeasons.js';
import { formatSigned } from './seismograph.js';
import { NBA_TEAMS } from './teamAbbreviations.js';
import { formatAsOfDate } from './timeMachine.js';

export const SITE_ORIGIN = 'https://www.darko.app';

/**
 * The one address search engines should keep for a page: never the query string (a dated or
 * filtered view is the same page), and one address per team, whose page also answers to its full
 * name and repeats under /standings.
 */
export function canonicalUrl(pathname, teamName = null) {
	const team = teamName ? NBA_TEAMS.find((entry) => entry.name === teamName) : null;
	return SITE_ORIGIN + (team ? `/team/${team.abbr}` : pathname);
}

/** ", through games of December 23, 2026", or nothing without a date. */
export function throughGames(date) {
	return date ? `, through games of ${formatAsOfDate(date)}` : '';
}

function ratingText(row) {
	const dpm = Number.parseFloat(row?.dpm);
	const offense = Number.parseFloat(row?.o_dpm);
	const defense = Number.parseFloat(row?.d_dpm);
	if (!Number.isFinite(dpm)) return null;
	const split = [offense, defense].every(Number.isFinite)
		? ` (offense ${formatSigned(offense, 1)}, defense ${formatSigned(defense, 1)})`
		: '';
	return `${formatSigned(dpm, 1)}${split}`;
}

/**
 * A player page's description: the rating and the date it is from, so a search result or an
 * assistant quoting the page can't pass an old copy off as today's. A current player's row is dated
 * his next game in season, so his date is the last game in the ratings (as on the leaderboard).
 */
export function playerDescription(player, ratingsThrough, now = new Date()) {
	const name = player?.player_name ?? 'This player';
	const about = 'Career history, skills and comparable players from DARKO, a daily NBA player rating.';
	const rating = ratingText(player);
	if (!rating) return `${name}'s DARKO ratings. ${about}`;
	const current = Number(player.active_roster) === 1;
	const date = current ? ratingsThrough : String(player.date ?? '').slice(0, 10);
	const label = isPastPlayer(player, now) ? 'final DARKO DPM was' : 'latest DARKO DPM is';
	return `${name}'s ${label} ${rating}${date ? `, as of ${formatAsOfDate(date)}` : ''}. ${about}`;
}

/** The leaderboard's description: today's board names its top three and the date they are from. */
export function leaderboardDescription(players, ratingsThrough) {
	const about = 'Daily DARKO DPM ratings for every current NBA player, with offense, defense and box-score projections.';
	const leaders = (players ?? []).slice(0, 3).filter((player) => Number.isFinite(Number.parseFloat(player?.dpm)));
	if (!ratingsThrough || leaders.length < 3) return about;
	const [first, second, third] = leaders.map((player) => `${player.player_name} (${formatSigned(player.dpm, 1)})`);
	return `${about} The leaders${throughGames(ratingsThrough)}: ${first}, ${second} and ${third}.`;
}
