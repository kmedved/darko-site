import { getRequestEvent } from '$app/server';
import { env } from '$env/dynamic/private';

import { unpackRows } from '$lib/utils/columnar.js';
import { unpackCareer } from '$lib/utils/staticReleaseFormat.js';
import { prepareStaticWowyAdjustedLeaderboard } from '../wowyStatic.js';
import { probeRelease, readReleaseJson } from './fetchFile.js';
import { remember } from './remember.js';

// The release built into this deployment (scripts/static-release/materialize.mjs), or null.
const generated = import.meta.glob('./generated/release.js', { eager: true, import: 'default' });
export const RELEASE_INDEX = Object.values(generated)[0] ?? null;

// The files are this deployment's own static assets (/data/...), read through SvelteKit's fetch:
// no database and no R2 at request time, and none of the 355 MB of careers inside the function.
// Everything is immutable (content-hashed names), so shared files and panels stay cached for the
// life of the instance; careers, the large ones, are kept for the most recent few.
const MAX_PAGES = 512;
const MAX_CAREERS = 48;
const MAX_WOWY_HISTORIES = 64;
const MAX_CAREER_ARCS_PLAYERS = 64;
const permanent = new Map();
const pages = new Map();
const careers = new Map();
const wowyHistories = new Map();
const careerArcsPlayers = new Map();

// Through SvelteKit's fetch, with this request's deployment-protection credentials, pinned to this
// deployment (fetchFile.js).
function readOptions() {
    const event = getRequestEvent();
    return [event.fetch, { incoming: event.request.headers, bypassSecret: env.VERCEL_AUTOMATION_BYPASS_SECRET || null, vercelEnv: env.VERCEL_ENV || null, deploymentId: env.VERCEL_DEPLOYMENT_ID || null }];
}

function fetchJson(name) {
    const [fetchImpl, options] = readOptions();
    return readReleaseJson(fetchImpl, name, options);
}

const DECODERS = {
    'active-players': (raw) => unpackRows(raw),
    'search-index': (raw) => ({ players: unpackRows(raw.players), snapshots: unpackRows(raw.snapshots), wowyPlayers: unpackRows(raw.wowyPlayers) }),
    daily: (raw) => ({
        ratingsThrough: raw.ratingsThrough,
        gameUpdates: unpackRows(raw.gameUpdates),
        ratingMoves: unpackRows(raw.ratingMoves),
        seasonGames: raw.seasonGames ? { season: raw.seasonGames.season, rows: unpackRows(raw.seasonGames.rows) } : null,
        ageRecords: raw.ageRecords ? { season: raw.ageRecords.season, rows: unpackRows(raw.ageRecords.rows) } : null
    }),
    about: (raw) => ({
        totals: raw.totals ?? null,
        rookies: raw.rookies ? { year: raw.rookies.year, players: unpackRows(raw.rookies.players) } : null
    }),
    standings: (raw) => ({ playedSeason: raw.playedSeason, east: unpackRows(raw.east), west: unpackRows(raw.west), winDistribution: unpackRows(raw.winDistribution) }),
    teams: (raw) => raw,
    lineups: (raw) => ({ computedOn: raw.computedOn, sizes: Object.fromEntries(Object.entries(raw.sizes).map(([size, packed]) => [size, unpackRows(packed)])) }),
    timeline: (raw) => raw,
    longevity: (raw) => unpackRows(raw)
};

const WOWY_DECODERS = {
    'search-index': (raw) => raw,
    publication: (raw) => raw,
    'latest-players': (raw) => unpackRows(raw),
    'player-dim': (raw) => new Map(unpackRows(raw).map((row) => [Number(row.nba_id), row])),
    leaderboard: (raw) => prepareStaticWowyAdjustedLeaderboard(unpackRows(raw.adjusted), raw.heights)
};

function createProvider(index) {
    // A player's page (p), career as pages read it (c) or full public history (h) file, or null.
    const playerFile = (kind, nbaId) => {
        const hash = index.players[String(nbaId)]?.['pch'.indexOf(kind)];
        return hash ? `${kind}/${nbaId}.${hash}.json` : null;
    };
    return {
        index,
        /** A shared dataset, decoded: 'active-players', 'search-index', 'daily', 'standings', ... */
        shared(name) {
            const file = index.shared[name];
            if (!file) return Promise.reject(new Error(`The static release has no ${name} dataset`));
            return remember(permanent, file, () => fetchJson(file).then(DECODERS[name] ?? ((raw) => raw)));
        },
        /** Whether this deployment carries a static WOWY slice (and optionally a named shared file). */
        wowyHas(name = null) {
            if (!index.wowy) return false;
            return name === null ? true : Object.hasOwn(index.wowy.shared ?? {}, name);
        },
        /** A shared WOWY dataset, decoded: 'search-index', 'publication', 'latest-players', 'player-dim', 'leaderboard'. */
        wowyShared(name) {
            const file = index.wowy?.shared?.[name];
            if (!file) return Promise.reject(new Error(`The static WOWY release has no ${name} dataset`));
            return remember(permanent, file, () => fetchJson(file).then(WOWY_DECODERS[name] ?? ((raw) => raw)));
        },
        /** One player's unpacked WOWY career rows (chronological), or [] when absent from the release. */
        async wowyHistory(nbaId) {
            if (!index.wowy) return null;
            const file = index.wowy.players?.[String(nbaId)];
            if (!file) return [];
            return remember(wowyHistories, file, () => fetchJson(file).then(unpackRows), MAX_WOWY_HISTORIES);
        },
        /** Whether this deployment carries a static Career Arcs slice. */
        careerArcsHas() {
            return Boolean(index.careerArcs?.shared?.directory);
        },
        /** The Career Arcs directory ({ metadata, players: unpackedRows, matchups }), or null when absent. */
        async careerArcsDirectory() {
            const file = index.careerArcs?.shared?.directory;
            if (!file) return null;
            return remember(permanent, file, async () => {
                const raw = await fetchJson(file);
                return { metadata: raw.metadata, players: unpackRows(raw.players), matchups: index.careerArcs.matchups ?? [] };
            });
        },
        /** One player's raw Career Arcs forecast payload ({ meta, years }), or null when absent. */
        async careerArcsPlayer(playerKey) {
            if (!index.careerArcs) return null;
            const file = index.careerArcs.players?.[String(playerKey)];
            if (!file) return null;
            return remember(careerArcsPlayers, file, () => fetchJson(file), MAX_CAREER_ARCS_PLAYERS);
        },
        /**
         * What a player's page renders on the server (profile snapshot, comps, seasons, rank, percentiles,
         * Compare snapshot, and `history`, the packed rows of the first render), or null.
         */
        async panel(nbaId) {
            const file = playerFile('p', nbaId);
            return file ? remember(pages, file, () => fetchJson(file), MAX_PAGES) : null;
        },
        /**
         * Read a small release file now, past every cache, through the same fetch the pages use: what
         * /api/status reports, so the external health check sees a broken self-fetch (a firewall rule
         * blocking the function's own requests, say) instead of a status that only looks fresh.
         */
        probe() {
            const [fetchImpl, options] = readOptions();
            return probeRelease(fetchImpl, index.shared.teams ?? Object.values(index.shared)[0], options);
        },
        /**
         * A player's career views ({ full, trajectory, profile, coverage, maxRows, truncated }), or null.
         * `full` has only the columns pages read, unless `allColumns`: the public history, for its API.
         */
        async career(nbaId, { allColumns = false } = {}) {
            const file = playerFile(allColumns ? 'h' : 'c', nbaId);
            return file ? unpackCareer(await remember(careers, file, () => fetchJson(file), MAX_CAREERS)) : null;
        }
    };
}

export const staticReleaseProvider = RELEASE_INDEX ? createProvider(RELEASE_INDEX) : null;
