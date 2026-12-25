import { staticRelease } from './release/source.js';

/**
 * Each active player's pace impact by nba_id, in possessions per 48 minutes (positive is faster):
 * { pace_impact, off_pace_impact, def_pace_impact }. Null when the release has none, as when the
 * night's pace step failed; the database has no copy.
 */
export async function getPaceImpact() {
    const release = staticRelease();
    if (!release?.index.shared['pace-impact']) return null;
    const { players } = await release.shared('pace-impact');
    return new Map(players.map(({ nba_id, ...impact }) => [nba_id, impact]));
}
