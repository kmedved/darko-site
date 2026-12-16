// The health check's judgements, kept apart from its network calls so they can be tested
// (tests/site-health.test.js). Thresholds come from repository variables; see site-health.yml.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export const DEFAULT_LIMITS = Object.freeze({ warnBuildHours: 36, maxBuildHours: 96, maxDataDays: 4, maxStatusMinutes: 15 });

/**
 * Problems with what /api/status reports, as messages (empty when fresh). The nightly publish
 * redeploys the site, so a build older than `maxBuildHours` means the publish or its deploy hook
 * stopped for days; ratings older than `maxDataDays` mean no new games went in. Both limits are
 * four days so a day without games (Christmas Eve) or a late manual publish doesn't page anyone;
 * an older build only warns (`freshnessWarnings`). Turn freshness off between seasons. A status
 * generated more than `maxStatusMinutes` ago is a cached copy, which could hide a dead site.
 * A site serving a static release must name it and be able to read it; with `requireStatic` (once
 * Production is cut over to static releases) a site back on Supabase fails too.
 */
export function freshnessProblems(status, { now = Date.now(), maxBuildHours = DEFAULT_LIMITS.maxBuildHours, maxDataDays = DEFAULT_LIMITS.maxDataDays, maxStatusMinutes = DEFAULT_LIMITS.maxStatusMinutes, freshness = true, requireStatic = false } = {}) {
    const problems = [];
    const generated = Date.parse(status?.generated_at ?? '');
    if (!Number.isFinite(generated) || (now - generated) / 60_000 > maxStatusMinutes) {
        problems.push(`The status was generated at ${status?.generated_at ?? 'an unknown time'}, more than ${maxStatusMinutes} minutes ago: a cached copy, not the live site.`);
    }
    const ratingsThrough = typeof status?.ratings_through === 'string' ? status.ratings_through.slice(0, 10) : null;
    const ratingsTime = ratingsThrough ? Date.parse(`${ratingsThrough}T00:00:00Z`) : Number.NaN;
    if (!Number.isFinite(ratingsTime)) {
        problems.push('The site could not say which games its ratings include (the database read failed or returned nothing).');
    }
    if (status?.data_source === 'static') {
        // With a static release built in, the site must say which and be able to read it (the
        // /api/status probe), whether or not static releases are required yet.
        const named = typeof status.release_id === 'string' && status.release_id.trim().length > 0;
        if (!named) problems.push('The site reports a static release but not which one (no release_id).');
        if (status.static_read !== 'ok') {
            const why = [status.static_read_error, status.static_read_status && `HTTP ${status.static_read_status}`].filter(Boolean).join(', ');
            problems.push(`The site could not read its own static release files (its self-fetch of /data/ failed${why ? `: ${why}` : ''}).`);
        }
    } else if (requireStatic) {
        problems.push(`The site is not serving a static release (data_source: ${status?.data_source ?? 'missing'}) but DARKO_HEALTH_REQUIRE_STATIC is on: the last deploy built without one.`);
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
        problems.push(`The live build is from ${status.built_at}, over ${maxBuildHours} hours ago: the nightly publish or its redeploy has not run for days.`);
    }
    return problems;
}

/** Notes that don't fail the run: a build older than a day and a half, usually a day without games. */
export function freshnessWarnings(status, { now = Date.now(), warnBuildHours = DEFAULT_LIMITS.warnBuildHours, maxBuildHours = DEFAULT_LIMITS.maxBuildHours, freshness = true } = {}) {
    const builtTime = Date.parse(status?.built_at ?? '');
    if (!freshness || !Number.isFinite(builtTime)) return [];
    const hours = (now - builtTime) / HOUR_MS;
    return hours > warnBuildHours && hours <= maxBuildHours
        ? [`The live build is ${Math.floor(hours)} hours old: no publish since ${status.built_at} (fine on a day without games).`]
        : [];
}

/** Limits from the environment (repository variables), falling back to the defaults. */
export function limitsFromEnv(env = process.env) {
    const number = (value, fallback) => {
        const n = Number(value);
        return Number.isFinite(n) && n > 0 ? n : fallback;
    };
    return {
        warnBuildHours: DEFAULT_LIMITS.warnBuildHours,
        maxBuildHours: number(env.DARKO_HEALTH_MAX_BUILD_HOURS, DEFAULT_LIMITS.maxBuildHours),
        maxDataDays: number(env.DARKO_HEALTH_MAX_DATA_DAYS, DEFAULT_LIMITS.maxDataDays),
        maxStatusMinutes: DEFAULT_LIMITS.maxStatusMinutes,
        freshness: String(env.DARKO_HEALTH_FRESHNESS ?? 'on').toLowerCase() !== 'off',
        // Off until Production serves static releases (#975); then on, so a fallback to Supabase fails.
        requireStatic: ['on', 'true', '1'].includes(String(env.DARKO_HEALTH_REQUIRE_STATIC ?? 'off').trim().toLowerCase())
    };
}
