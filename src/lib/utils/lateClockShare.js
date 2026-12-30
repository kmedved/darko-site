import { formatSeasonEndYearLabel } from './seasonUtils.js';
import { formatAsOfDate } from './timeMachine.js';

const BAR_SCALE_MAX = 0.5;

function toFinite(value) {
	const n = typeof value === 'number' ? value : Number.parseFloat(value);
	return Number.isFinite(n) ? n : null;
}

function toCount(value) {
	const n = Number(value);
	return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * Display model for the current-season late-clock shot share strip above the Season by season table.
 * Returns null when the player has no on-floor late-clock opportunities or malformed fields.
 */
export function formatLateClockShare(entry) {
	if (!entry || typeof entry !== 'object') return null;
	const playerLateFga = toCount(entry.player_late_fga);
	const teamOnFloorLateFga = toCount(entry.team_on_floor_late_fga);
	const shrunk = toFinite(entry.shrunk_share);
	if (playerLateFga === null || teamOnFloorLateFga === null || teamOnFloorLateFga <= 0 || shrunk === null) {
		return null;
	}
	if (playerLateFga > teamOnFloorLateFga) return null;
	const raw = toFinite(entry.raw_share) ?? playerLateFga / teamOnFloorLateFga;
	const priorShare = toFinite(entry.priorShare) ?? 0.2;
	const seasonLabel = Number.isInteger(entry.season) ? formatSeasonEndYearLabel(entry.season) : null;
	const throughLabel =
		typeof entry.through === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.through)
			? formatAsOfDate(entry.through, { short: true })
			: null;
	const barPct = Math.max(0, Math.min(100, (shrunk / BAR_SCALE_MAX) * 100));
	const baselinePct = Math.max(0, Math.min(100, (priorShare / BAR_SCALE_MAX) * 100));
	const shotWord = teamOnFloorLateFga === 1 ? 'team late FGA' : 'team late FGA';
	return {
		seasonLabel,
		shrunkPct: `${(shrunk * 100).toFixed(1)}%`,
		rawPct: `${(raw * 100).toFixed(1)}%`,
		playerLateFga,
		teamOnFloorLateFga,
		countsLabel: `${playerLateFga.toLocaleString('en-US')} of ${teamOnFloorLateFga.toLocaleString('en-US')} ${shotWord}`,
		throughLabel,
		barPct,
		baselinePct,
		aboveBaseline: shrunk >= priorShare
	};
}
