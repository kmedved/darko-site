import { staticRelease } from './release/source.js';

/**
 * Current-season on-floor late-clock FGA share by nba_id:
 * { season, through, priorShare, priorWeight, players: Map<number, { shrunk_share, raw_share, player_late_fga, team_on_floor_late_fga }> }.
 * Null when the release has none; the database has no copy.
 */
export async function getLateClockShare() {
	const release = staticRelease();
	if (!release?.index.shared['late-clock-share']) return null;
	const raw = await release.shared('late-clock-share');
	if (!Array.isArray(raw?.players)) return null;
	return {
		season: Number.isInteger(raw.season) ? raw.season : null,
		through: typeof raw.through === 'string' && raw.through ? raw.through : null,
		priorShare: Number.isFinite(raw.priorShare) ? raw.priorShare : 0.2,
		priorWeight: Number.isFinite(raw.priorWeight) ? raw.priorWeight : 39,
		players: new Map(
			raw.players
				.filter((row) => Number.isInteger(row?.nba_id) && Number(row?.team_on_floor_late_fga) > 0)
				.map(({ nba_id, ...entry }) => [nba_id, entry])
		)
	};
}
