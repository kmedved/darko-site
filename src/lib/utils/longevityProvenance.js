/**
 * Source and training-cutoff provenance for legacy Longevity (survivorship) API responses (#1789).
 *
 * The production survivorship manifest identifies every row dated on or before the bundle's
 * training cutoff (`through_date`) as an in-sample retrospective replay, and rows dated after it
 * as post-cutoff forecasts.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_PURPOSES = new Set(['production', 'development']);

export function isoDateOnly(value) {
    if (typeof value !== 'string') return null;
    const candidate = value.slice(0, 10);
    if (!ISO_DATE.test(candidate)) return null;
    const parsed = new Date(`${candidate}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate
        ? candidate
        : null;
}

export function isValidLongevityProvenance(value) {
    return Boolean(
        value &&
            typeof value === 'object' &&
            value.schemaVersion === 1 &&
            typeof value.modelSource === 'string' &&
            value.modelSource.length > 0 &&
            VALID_PURPOSES.has(value.purpose) &&
            typeof value.trainedThroughDate === 'string' &&
            isoDateOnly(value.trainedThroughDate) === value.trainedThroughDate &&
            Number.isInteger(value.trainedThroughSeason)
    );
}

function firstFiniteNumber(...values) {
    for (const value of values) {
        const parsed = Number.parseFloat(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return null;
}

function formatSeasonLabel(startYear) {
    const endSuffix = String((startYear + 1) % 100).padStart(2, '0');
    return `${startYear}-${endSuffix}`;
}

export function classifyLongevityEstimate(asOfDate, provenance = null) {
    const rowDate = isoDateOnly(asOfDate);
    const valid = isValidLongevityProvenance(provenance) ? provenance : null;
    const modelSource = valid ? valid.modelSource : null;
    const modelTrainedThrough = valid ? valid.trainedThroughDate : null;
    const modelTrainedThroughSeason = valid ? valid.trainedThroughSeason : null;
    if (!rowDate || !modelTrainedThrough) {
        return {
            estimate_source: null,
            in_sample: null,
            model_source: modelSource,
            model_trained_through: modelTrainedThrough,
            model_trained_through_season: modelTrainedThroughSeason
        };
    }
    const inSample = rowDate <= modelTrainedThrough;
    return {
        estimate_source: inSample ? 'retrospective_in_sample' : 'post_cutoff_forecast',
        in_sample: inSample,
        model_source: modelSource,
        model_trained_through: modelTrainedThrough,
        model_trained_through_season: modelTrainedThroughSeason
    };
}

export function annotateLongevityRow(row, provenance = null, { asOfDate = null } = {}) {
    const date = isoDateOnly(asOfDate ?? row?.as_of_date ?? row?.date);
    return {
        ...row,
        as_of_date: date,
        ...classifyLongevityEstimate(date, provenance)
    };
}

export function annotateLongevityTrajectory(points, provenance = null) {
    return (points ?? []).map((point) => annotateLongevityRow(point, provenance));
}

/**
 * Collapse player_ratings rows to one point per season (the latest dated row in each season) with
 * exact `as_of_date` and model provenance.
 */
export function buildLongevityTrajectory(rows, provenance = null) {
    const bySeason = new Map();
    for (const row of rows || []) {
        const season = Number.parseInt(row?.season, 10);
        if (!Number.isFinite(season)) continue;
        const prev = bySeason.get(season);
        const prevDate = isoDateOnly(prev?.date);
        const rowDate = isoDateOnly(row?.date);
        if (!prev || !prevDate || (rowDate && rowDate >= prevDate)) {
            bySeason.set(season, row);
        }
    }

    const points = [];
    for (const [season, row] of [...bySeason.entries()].sort((a, b) => a[0] - b[0])) {
        const retirementAge = firstFiniteNumber(row?.x_retirement_age, row?.x_retirement_age_cal);
        if (!Number.isFinite(retirementAge)) continue;
        const seasonStartYear = season - 1;
        if (!Number.isFinite(seasonStartYear)) continue;
        const asOfDate = isoDateOnly(row?.date);

        points.push({
            season_start: formatSeasonLabel(seasonStartYear),
            season_start_year: seasonStartYear,
            as_of_date: asOfDate,
            projected_retirement_age: Math.round(retirementAge * 10) / 10,
            ...classifyLongevityEstimate(asOfDate, provenance)
        });
    }

    return points;
}
