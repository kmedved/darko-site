// The health check's judgements, kept apart from its network calls so they can be tested
// (tests/site-health.test.js). Thresholds come from repository variables; see site-health.yml.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export const DEFAULT_LIMITS = Object.freeze({ maxBuildHours: 36, maxDataDays: 4 });

/**
 * Problems with what /api/status reports, as messages (empty when fresh). The nightly publish
 * redeploys the site, so a build older than `maxBuildHours` means the publish or its deploy hook
 * stopped; ratings older than `maxDataDays` mean no new games went in. Off days and the All-Star
 * break can pass the data limit, so it is generous; turn freshness off between seasons.
 */
export function freshnessProblems(status, { now = Date.now(), maxBuildHours = DEFAULT_LIMITS.maxBuildHours, maxDataDays = DEFAULT_LIMITS.maxDataDays, freshness = true } = {}) {
    const problems = [];
    const ratingsThrough = typeof status?.ratings_through === 'string' ? status.ratings_through.slice(0, 10) : null;
    const ratingsTime = ratingsThrough ? Date.parse(`${ratingsThrough}T00:00:00Z`) : Number.NaN;
    if (!Number.isFinite(ratingsTime)) {
        problems.push('The site could not say which games its ratings include (the database read failed or returned nothing).');
    }
    if (!freshness) return problems;

    if (Number.isFinite(ratingsTime)) {
        const days = (now - ratingsTime) / DAY_MS;
        if (days > maxDataDays) {
            problems.push(`Ratings run through ${ratingsThrough}, ${Math.floor(days)} days ago (limit ${maxDataDays}).`);
        }
    }
    const builtTime = Date.parse(status?.built_at ?? '');
    if (!Number.isFinite(builtTime)) {
        problems.push('The site did not report when it was built.');
    } else if ((now - builtTime) / HOUR_MS > maxBuildHours) {
        problems.push(`The live build is from ${status.built_at}, over ${maxBuildHours} hours ago: the nightly publish or its redeploy did not run.`);
    }
    return problems;
}

/** Limits from the environment (repository variables), falling back to the defaults. */
export function limitsFromEnv(env = process.env) {
    const number = (value, fallback) => {
        const n = Number(value);
        return Number.isFinite(n) && n > 0 ? n : fallback;
    };
    return {
        maxBuildHours: number(env.DARKO_HEALTH_MAX_BUILD_HOURS, DEFAULT_LIMITS.maxBuildHours),
        maxDataDays: number(env.DARKO_HEALTH_MAX_DATA_DAYS, DEFAULT_LIMITS.maxDataDays),
        freshness: String(env.DARKO_HEALTH_FRESHNESS ?? 'on').toLowerCase() !== 'off'
    };
}
