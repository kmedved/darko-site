import { packRows } from '../utils/columnar.js';
import { COMPARE_CHART_COLUMNS, COMPARE_FORMAT_VERSION } from '../utils/compareTransport.js';
import { withLatestTeam } from '../utils/latestTeam.js';
import { careerGames } from '../utils/playerProfile.js';
import { roundHistoryValue } from './playerPage.js';

/**
 * A player's Compare payload (compareTransport.js) from the rows the full history API returns and
 * the season table. Games are counted from the season table; career_game_num counts model rows.
 */
export function buildComparePayload({ nbaId, rows, seasons = null, truncated = false }) {
    const list = Array.isArray(rows) ? rows : [];
    const latest = withLatestTeam(list.at(-1) ?? {}, list);
    const games = Array.isArray(seasons) && seasons.length > 0 ? careerGames(seasons) : null;
    return {
        formatVersion: COMPARE_FORMAT_VERSION,
        nba_id: nbaId,
        player: { ...latest, games_regular: games?.regular ?? null, games_playoffs: games?.playoffs ?? null },
        history: packRows(
            list.map((row) => Object.fromEntries(COMPARE_CHART_COLUMNS.map((key) => [key, roundHistoryValue(row?.[key] ?? null)])))
        ),
        truncated: Boolean(truncated)
    };
}
