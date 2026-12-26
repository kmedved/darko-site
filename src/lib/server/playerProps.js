import { staticRelease } from './release/source.js';
import { getActivePlayers } from './supabase.js';
import { propsRows } from '../utils/playerProps.js';

/**
 * DARKO's projections for each available player's next game (propsRows). The nightly release's
 * optional `props` file has them ({ games, players }). None when the release has no file, as in
 * the playoffs; the database has no copy.
 */
export async function getPlayerProps() {
    const release = staticRelease();
    if (!release?.index.shared.props) return [];
    const [{ games, players }, active] = await Promise.all([release.shared('props'), getActivePlayers()]);
    return propsRows(games, players, active);
}
