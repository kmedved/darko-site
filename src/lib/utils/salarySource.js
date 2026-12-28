/**
 * Provenance of published actual_salary and surplus_value rows (nba_darko#1523).
 *
 * Values in `player_ratings.salary_source`:
 *   - 'reported'    : reported contract (shown plain)
 *   - 'documented'  : hand-reviewed Basketball-Reference figure (shown plain)
 *   - 'est_minimum' : estimated from service-year minimum terms (shown "est.")
 *   - 'est_two_way' : estimated from two-way deal terms only (shown "est.")
 *   - null/absent   : no pay shown, or pre-publish data without the column (shown plain)
 */

export const ESTIMATED_SALARY_SOURCES = Object.freeze(new Set(['est_minimum', 'est_two_way']));

export function isEstimatedSalary(rowOrSource) {
	const source = typeof rowOrSource === 'string' ? rowOrSource : rowOrSource?.salary_source;
	return typeof source === 'string' && ESTIMATED_SALARY_SOURCES.has(source);
}

export function salarySourceNote(rowOrSource) {
	const source = typeof rowOrSource === 'string' ? rowOrSource : rowOrSource?.salary_source;
	if (source === 'est_two_way') return 'Estimated (two-way)';
	if (source === 'est_minimum') return 'Estimated (minimum)';
	return null;
}

export function withEstimatedTag(text, rowOrSource) {
	if (!text || text === '\u2014' || !isEstimatedSalary(rowOrSource)) return text;
	return `${text} est.`;
}
