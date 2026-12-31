// The browser's view of the static release (#975 Phase 2.2b). Each page names the release it was
// rendered from (<meta name="darko-release">, set by hooks.server.js), and this tab reads that
// release's files, /data/..., straight from the CDN: immutable, content-addressed, never a function
// call or a database read. A tab stays on its release, so two players on one Compare can't come from
// different nights; when a newer deploy has replaced the files (a 404), it checks /release.json and
// reloads onto the new release (at most once every few minutes, staleChunk.js).
import { unpackRows } from '../utils/columnar.js';
import { recoverFromStaleChunk } from '../utils/staleChunk.js';
import { unpackCareer } from '../utils/staticReleaseFormat.js';
import { createReleaseSearch } from '../utils/staticReleaseSearch.js';

let pinned;

/** { releaseId, client } for the release this page was rendered from, or null (read Supabase-backed APIs). */
export function pinnedRelease() {
    if (pinned !== undefined) return pinned;
    if (typeof document === 'undefined') return null;
    const content = document.querySelector('meta[name="darko-release"]')?.getAttribute('content')?.trim() ?? '';
    const [releaseId, client] = content.split(/\s+/);
    pinned = releaseId && client && !content.includes('%') ? { releaseId, client } : null;
    return pinned;
}

export class ReleaseFileMissing extends Error {}

const MAX_FILES = 40;
const MAX_CAREERS = 16;
const files = new Map();
const careers = new Map();
const permanent = new Map();

function remember(cache, key, load, limit = Infinity) {
    if (cache.has(key)) {
        const hit = cache.get(key);
        cache.delete(key);
        cache.set(key, hit);
        return hit;
    }
    const promise = load();
    promise.catch(() => cache.delete(key));
    if (cache.size >= limit) cache.delete(cache.keys().next().value);
    cache.set(key, promise);
    return promise;
}

async function releaseMoved() {
    try {
        const response = await fetch('/release.json', { cache: 'no-store' });
        const current = response.ok ? await response.json() : null;
        const active = pinnedRelease();
        if (
            (current?.releaseId && current.releaseId !== active?.releaseId) ||
            (current?.client && current.client !== active?.client)
        ) {
            recoverFromStaleChunk();
        }
    } catch {
        // Offline or no pointer: nothing to recover to.
    }
}

function fetchReleaseJson(path) {
    return fetch(`/data/${path}`).then(async (response) => {
        if (response.status === 404) throw new ReleaseFileMissing(`The release file ${path} is gone`);
        if (!response.ok) throw new Error(`Release file ${path}: HTTP ${response.status}`);
        return response.json();
    });
}

// A file gone from a request the reader made (not a hover preload) may mean a newer deploy: check,
// and reload onto it if so.
async function recovering(promise) {
    try {
        return await promise;
    } catch (error) {
        if (error instanceof ReleaseFileMissing) await releaseMoved();
        throw error;
    }
}

function manifest() {
    const release = pinnedRelease();
    return remember(permanent, release.client, () => fetchReleaseJson(release.client));
}

async function careerFile(nbaId) {
    const id = Number.parseInt(nbaId, 10);
    const hash = Number.isInteger(id) ? (await manifest()).players[String(id)] : null;
    const file = `c/${id}.${hash}.json`;
    return hash ? remember(files, file, () => fetchReleaseJson(file), MAX_FILES) : null;
}

/**
 * A player's career views from the release ({ full, trajectory, profile, coverage, maxRows,
 * truncated }), or null when the release doesn't have him. `full` has the columns pages read, not
 * all of the history API's (materialize.mjs, pageCareer). Fetched and decoded once per tab, so
 * Profile, Compare and Trajectories share one download.
 */
export function releaseCareer(nbaId) {
    const key = String(Number.parseInt(nbaId, 10));
    return recovering(remember(careers, key, async () => {
        const raw = await careerFile(nbaId);
        return raw ? unpackCareer(raw) : null;
    }, MAX_CAREERS));
}

/** A player's Compare snapshot (the latest row at full precision, with games), or null. */
export function releaseSnapshot(nbaId) {
    return recovering(careerFile(nbaId).then((raw) => raw?.snapshot ?? null));
}

/**
 * Start downloading a player's career file (hovering a link to him). Speculative: a failure, even a
 * missing file, is ignored here and never reloads the tab; the reader's own request decides that.
 */
export function preloadReleaseCareer(nbaId) {
    if (!pinnedRelease()) return;
    careerFile(nbaId).catch(() => {});
}

/** The release's player search (staticReleaseSearch.js), loaded on first use. */
export function releaseSearch() {
    return recovering(remember(permanent, 'search', async () => {
        const raw = await fetchReleaseJson((await manifest()).search);
        return createReleaseSearch(unpackRows(raw.players), unpackRows(raw.snapshots), unpackRows(raw.wowyPlayers));
    }));
}

/**
 * One player's Career Arcs forecast payload from the release's CDN files (`/data/career-arcs/h/...`),
 * or null when the release doesn't carry the Career Arcs slice or lacks this key.
 */
export function releaseCareerArcsPlayer(playerKey) {
    const key = String(playerKey ?? '').trim();
    if (!/^-?[1-9]\d*$/.test(key)) return Promise.resolve(null);
    return recovering(remember(files, `ca:${key}`, async () => {
        const ca = (await manifest()).careerArcs;
        const hash = ca?.players?.[key];
        if (!hash) return null;
        return fetchReleaseJson(`career-arcs/h/${key}.${hash}.json`);
    }, MAX_FILES));
}

/** One player's tier path per key, for the same numbered draw across today's players. */
export async function releaseCareerArcsReplay({ files: batches, size }, draw) {
    const file = batches[Math.floor((draw - 1) / size)];
    const batch = await recovering(remember(files, file, () => fetchReleaseJson(file), MAX_FILES));
    const index = (draw - 1) % size;
    return Object.fromEntries(Object.entries(batch).map(([key, paths]) => [key, paths[index]]));
}

/** Every player's Career Arcs forecast by season (buildCareerArcsLeague), or null without one. */
export function releaseCareerArcsLeague() {
    return recovering(remember(permanent, 'career-arcs-league', async () => {
        const file = (await manifest()).careerArcs?.league;
        return file ? fetchReleaseJson(file) : null;
    }));
}
