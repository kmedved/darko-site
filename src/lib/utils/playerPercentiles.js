import { percentileAmong, SKILL_METRICS, withSkillRates } from './playerSkills.js';
import { getPositionGroup } from './positionCategories.js';

/**
 * The metrics a player page ranks, grouped as its picker lists them: the ratings, the redesign's
 * ten skills (SKILL_METRICS) and the rest of the shooting.
 */
export const PERCENTILE_GROUPS = Object.freeze([
	{
		label: 'Ratings',
		options: [
			{ value: 'dpm', label: 'DPM' },
			{ value: 'o_dpm', label: 'Offense' },
			{ value: 'd_dpm', label: 'Defense' },
			{ value: 'on_off_dpm', label: 'On/Off DPM' },
			{ value: 'bayes_rapm_total', label: 'RAPM' }
		]
	},
	{
		label: 'Skills',
		options: [
			{ value: 'x_pts_100', label: 'Scoring' },
			{ value: 'ts_pct', label: 'Efficiency (TS%)' },
			{ value: 'x_ft_pct', label: 'Touch (FT%)' },
			{ value: 'x_fg3a_100', label: '3PT volume' },
			{ value: 'x_ast_100', label: 'Playmaking' },
			{ value: 'tov_pct', label: 'Ball security' },
			{ value: 'x_orb_100', label: 'Off. boards' },
			{ value: 'x_drb_100', label: 'Def. boards' },
			{ value: 'x_blk_100', label: 'Rim protection' },
			{ value: 'x_stl_100', label: 'Steals' }
		]
	},
	{
		label: 'Shooting',
		options: [
			{ value: 'x_fg_pct', label: 'FG%' },
			{ value: 'x_fg3_pct', label: '3P%' },
			{ value: 'tr_fg3_pct', label: '3P% (trend)' },
			{ value: 'tr_ft_pct', label: 'FT% (trend)' }
		]
	}
]);

/** Every metric the picker offers. */
export const PERCENTILE_METRICS = Object.freeze(PERCENTILE_GROUPS.flatMap((group) => group.options.map((option) => option.value)));

/** Worth against style: the five ratings (the default), or the ten skills. */
export const PERCENTILE_PRESETS = Object.freeze({
	ratings: PERCENTILE_GROUPS[0].options.map((option) => option.value),
	skills: [...SKILL_METRICS]
});

/**
 * A player's percentile (0-100) on every metric the picker offers, among today's active players
 * in his peer group: guards, wings and forwards, or bigs. A label like C-F holds about ten
 * players, and the best of ten can't rank above the 90th. Worked out with the page on the server
 * (#945), so a visit no longer downloads every active player to rank one.
 *
 * A metric with no value for the player, or for anyone in the group, is left out rather than
 * drawn at the 0th percentile. Null when there is no player or no active list to rank against.
 */
export function playerPercentiles(player, activePlayers) {
	const info = withSkillRates(player);
	if (!info || !Array.isArray(activePlayers) || activePlayers.length === 0) return null;

	const group = getPositionGroup(info.position);
	const peers = (group ? activePlayers.filter((row) => getPositionGroup(row?.position) === group) : activePlayers).map(
		withSkillRates
	);
	const result = {};
	if (peers.length === 0) return result;

	for (const metric of PERCENTILE_METRICS) {
		const value = Number.parseFloat(info[metric]);
		if (Number.isNaN(value)) continue;
		const values = peers.map((row) => Number.parseFloat(row?.[metric])).filter((other) => !Number.isNaN(other));
		if (values.length === 0) continue;
		result[metric] = percentileAmong(value, values, metric);
	}
	return result;
}

/** The chart's rows for the chosen metrics, in the order chosen, from `playerPercentiles`. */
export function selectedPercentiles(values, metrics) {
	if (!values) return [];
	return metrics.filter((metric) => Number.isFinite(values[metric])).map((metric) => ({ metric, value: values[metric] }));
}
