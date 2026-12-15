import { getRequestEvent } from '$app/server';

import { unpackRows } from '$lib/utils/columnar.js';
import { unpackCareer } from '$lib/utils/staticReleaseFormat.js';

// The release built into this deployment (scripts/static-release/materialize.mjs), or null.
const generated = import.meta.glob('./generated/release.js', { eager: true, import: 'default' });
export const RELEASE_INDEX = Object.values(generated)[0] ?? null;

// The files are this deployment's own static assets (/data/...), read through SvelteKit's fetch:
// no database and no R2 at request time, and none of the 355 MB of careers inside the function.
// Everything is immutable (content-hashed names), so shared files and panels stay cached for the
// life of the instance; careers, the large ones, are kept for the most recent few.
const MAX_CAREERS = 48;
const permanent = new Map();
const careers = new Map();

function fetchJson(name) {
    return getRequestEvent()
        .fetch(`/data/${name}`)
        .then((response) => {
            if (!response.ok) throw new Error(`Static release file ${name}: HTTP ${response.status}`);
            return response.json();
        });
}

function remember(cache, name, load, limit = Infinity) {
    const hit = cache.get(name);
    if (hit) {
        cache.delete(name);
        cache.set(name, hit);
        return hit;
    }
    const promise = load();
    promise.catch(() => cache.delete(name));
    if (cache.size >= limit) cache.delete(cache.keys().next().value);
    cache.set(name, promise);
    return promise;
}

const DECODERS = {
    'active-players': (raw) => unpackRows(raw),
    'search-index': (raw) => ({ players: unpackRows(raw.players), snapshots: unpackRows(raw.snapshots), wowyPlayers: unpackRows(raw.wowyPlayers) }),
    daily: (raw) => ({ ratingsThrough: raw.ratingsThrough, gameUpdates: unpackRows(raw.gameUpdates), ratingMoves: unpackRows(raw.ratingMoves) }),
    standings: (raw) => ({ playedSeason: raw.playedSeason, east: unpackRows(raw.east), west: unpackRows(raw.west), winDistribution: unpackRows(raw.winDistribution) }),
    teams: (raw) => raw,
    lineups: (raw) => ({ computedOn: raw.computedOn, sizes: Object.fromEntries(Object.entries(raw.sizes).map(([size, packed]) => [size, unpackRows(packed)])) }),
    timeline: (raw) => raw,
    longevity: (raw) => unpackRows(raw)
};

function createProvider(index) {
    return {
        index,
        /** A shared dataset, decoded: 'active-players', 'search-index', 'daily', 'standings', ... */
        shared(name) {
            const file = index.shared[name];
            if (!file) return Promise.reject(new Error(`The static release has no ${name} dataset`));
            return remember(permanent, file, () => fetchJson(file).then(DECODERS[name] ?? ((raw) => raw)));
        },
        /** A player's panel (profile snapshot, comps, seasons, rank, percentiles, Compare snapshot), or null. */
        async panel(nbaId) {
            const entry = index.players[String(nbaId)];
            if (!entry) return null;
            const file = index.panelShards[entry[1]];
            const shard = await remember(permanent, file, () => fetchJson(file));
            return shard[String(nbaId)] ?? null;
        },
        /**
         * Read a small release file now, past every cache, through the same fetch the pages use: what
         * /api/status reports, so the external health check sees a broken self-fetch (a firewall rule
         * blocking the function's own requests, say) instead of a status that only looks fresh.
         */
        async probe() {
            const file = index.shared.teams ?? Object.values(index.shared)[0];
            const started = Date.now();
            try {
                const response = await getRequestEvent().fetch(`/data/${file}`, { cache: 'no-store' });
                const body = response.ok ? await response.text() : '';
                return { ok: response.ok && body.length > 0, status: response.status, ms: Date.now() - started };
            } catch (error) {
                return { ok: false, status: null, ms: Date.now() - started, error: error?.message ?? String(error) };
            }
        },
        /** A player's career views ({ full, trajectory, profile, coverage, maxRows, truncated }), or null. */
        async career(nbaId) {
            const entry = index.players[String(nbaId)];
            if (!entry) return null;
            return unpackCareer(await remember(careers, entry[0], () => fetchJson(entry[0]), MAX_CAREERS));
        }
    };
}

export const staticReleaseProvider = RELEASE_INDEX ? createProvider(RELEASE_INDEX) : null;
