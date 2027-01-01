/**
 * Source and training-cutoff provenance for legacy Longevity (survivorship) API responses (#1789).
 *
 * The production survivorship manifest identifies every row dated on or before the bundle's
 * training cutoff (`through_date`) as an in-sample retrospective replay, and rows dated after it
 * as post-cutoff forecasts.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const VALID_PURPOSES = new Set(['production', 'development']);
const LEGACY_TRAJECTORY_ROW_CAP = 1_000;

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
            Number.isInteger(value.trainedThroughSeason) &&
            (value.bundleSha256 == null ||
                (typeof value.bundleSha256 === 'string' && SHA256.test(value.bundleSha256)))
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

export function classifyLongevityEstimate(asOfDate, provenance = null, { releaseCutoff = null, futureGame = null } = {}) {
    const rowDate = isoDateOnly(asOfDate);
    const valid = isValidLongevityProvenance(provenance) ? provenance : null;
    const modelSource = valid ? valid.modelSource : null;
    const modelTrainedThrough = valid ? valid.trainedThroughDate : null;
    const modelTrainedThroughSeason = valid ? valid.trainedThroughSeason : null;
    const modelBundleSha256 = valid && typeof valid.bundleSha256 === 'string' ? valid.bundleSha256 : null;
    if (!rowDate || !modelTrainedThrough) {
        return {
            estimate_source: null,
            in_sample: null,
            model_source: modelSource,
            model_trained_through: modelTrainedThrough,
            model_trained_through_season: modelTrainedThroughSeason,
            model_bundle_sha256: modelBundleSha256
        };
    }
    const inSample = rowDate <= modelTrainedThrough;
    let estimateSource;
    if (inSample) {
        estimateSource = 'retrospective_in_sample';
    } else {
        const cutoff = isoDateOnly(releaseCutoff);
        const isCurrent = cutoff ? rowDate > cutoff : futureGame != null ? Boolean(futureGame) : null;
        estimateSource =
            isCurrent === true
                ? 'current_forecast'
                : isCurrent === false
                  ? 'retrospective_post_cutoff'
                  : null;
    }
    return {
        estimate_source: estimateSource,
        in_sample: inSample,
        model_source: modelSource,
        model_trained_through: modelTrainedThrough,
        model_trained_through_season: modelTrainedThroughSeason,
        model_bundle_sha256: modelBundleSha256
    };
}

export function annotateLongevityRow(
    row,
    provenance = null,
    { asOfDate = null, releaseCutoff = null, futureGame = null } = {}
) {
    const date = isoDateOnly(asOfDate ?? row?.as_of_date ?? row?.date);
    return {
        ...row,
        as_of_date: date,
        ...classifyLongevityEstimate(date, provenance, {
            releaseCutoff,
            futureGame: futureGame ?? row?.future_game ?? null
        })
    };
}

export function annotateLongevityTrajectory(points, provenance = null, { releaseCutoff = null } = {}) {
    return (points ?? []).map((point) => annotateLongevityRow(point, provenance, { releaseCutoff }));
}

/**
 * Collapse player_ratings rows to one point per season (the latest dated row in each season) with
 * exact `as_of_date` and model provenance. When `existingPoints` come from a pre-backfill static
 * panel, non-truncated seasons preserve their unrounded-source `projected_retirement_age` values
 * so 4dp career-history packing cannot double-round boundary values; when `rows.length` exceeds
 * the legacy 1,000-row cap, the last panel season may have been truncated mid-season and is
 * recomputed from `rows`.
 */
export function buildLongevityTrajectory(
    rows,
    provenance = null,
    { releaseCutoff = null, existingPoints = null } = {}
) {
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

    const preservedAgeByStartYear = new Map();
    if (Array.isArray(existingPoints) && existingPoints.length > 0) {
        const safeCount =
            (rows?.length ?? 0) > LEGACY_TRAJECTORY_ROW_CAP
                ? existingPoints.length - 1
                : existingPoints.length;
        for (let i = 0; i < safeCount; i += 1) {
            const point = existingPoints[i];
            const year = Number.parseInt(point?.season_start_year, 10);
            const age = Number.parseFloat(point?.projected_retirement_age);
            if (Number.isInteger(year) && Number.isFinite(age)) {
                preservedAgeByStartYear.set(year, age);
            }
        }
    }

    const points = [];
    for (const [season, row] of [...bySeason.entries()].sort((a, b) => a[0] - b[0])) {
        const retirementAge = firstFiniteNumber(row?.x_retirement_age, row?.x_retirement_age_cal);
        if (!Number.isFinite(retirementAge)) continue;
        const seasonStartYear = season - 1;
        if (!Number.isFinite(seasonStartYear)) continue;
        const asOfDate = isoDateOnly(row?.date);
        const preservedAge = preservedAgeByStartYear.get(seasonStartYear);

        points.push({
            season_start: formatSeasonLabel(seasonStartYear),
            season_start_year: seasonStartYear,
            as_of_date: asOfDate,
            projected_retirement_age: preservedAge ?? Math.round(retirementAge * 10) / 10,
            ...classifyLongevityEstimate(asOfDate, provenance, {
                releaseCutoff,
                futureGame: row?.future_game ?? null
            })
        });
    }

    return points;
}
