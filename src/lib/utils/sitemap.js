import { canonicalUrl } from './pageMeta.js';
import { RESEARCH_POSTS } from './research.js';
import { NBA_TEAMS } from './teamAbbreviations.js';

// Pages whose figures change with the nightly publish. /compare is left out: robots.txt keeps
// crawlers off it.
export const NIGHTLY_PAGES = [
	'/', '/daily', '/trajectories', '/teams', '/standings', '/wowy', '/lineups', '/lab', '/projections', '/props',
	'/rewind', '/career-projections', '/scatterplot'
];
export const OTHER_PAGES = [
	'/research', '/about', '/about/fair-salary', '/wowy/about', '/new', '/rate', '/assistant', '/assistant-demo',
	'/assistant-privacy', '/assistant-terms', '/support'
];

/**
 * sitemap.xml: the site's pages, the 30 teams, the research posts and every player with a page. A
 * page the nightly publish changes carries the last game in the ratings as its date; a past
 * player's page carries none.
 */
export function sitemapXml({ players, ratingsThrough = null }) {
	const entries = [
		...NIGHTLY_PAGES.map((path) => [path, ratingsThrough]),
		...NBA_TEAMS.map((team) => [`/team/${team.abbr}`, ratingsThrough]),
		...OTHER_PAGES.map((path) => [path, null]),
		...RESEARCH_POSTS.map((post) => [`/research/${post.slug}`, post.date]),
		...players.map((player) => [`/player/${player.nba_id}`, player.dpm == null ? null : ratingsThrough])
	];
	const urls = entries.map(
		([path, date]) => `<url><loc>${canonicalUrl(path)}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}</url>`
	);
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
