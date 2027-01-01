import { COMPARE_CHART_COLUMNS, decodeComparePayload } from './utils/compareTransport.js';
import { besideEarlier, isEarlierPlayer } from './utils/earlierPlayers.js';
import { pinnedRelease, releaseCareer, releaseCareerArcsPlayer, releaseSearch, releaseSnapshot } from './release/client.js';

async function fetchJson(path) {
    const response = await fetch(path);
    if (!response.ok) {
        const body = await response.text().catch(() => '');
        let message = body || response.statusText || `Request failed (${response.status})`;
        if (body) {
            try {
                const payload = JSON.parse(body);
                message = payload?.message || payload?.error || message;
            } catch {
                // Keep non-JSON response text as the error message.
            }
        }
        throw new Error(message);
    }

    return response.json();
}

export async function apiCareerProjection(key) {
    const raw = pinnedRelease() ? await releaseCareerArcsPlayer(key) : null;
    return raw ?? fetchJson(`/api/career-arcs/${encodeURIComponent(key)}`);
}

const activePlayersPromiseCache = new Map();
const playerHistoryPromiseCache = new Map();
export const ACTIVE_PLAYERS_CACHE_TTL_MS = 5 * 60 * 1000;
const PLAYER_HISTORY_CACHE_MAX_ENTRIES = 24;

function fetchJsonCached(path, cache, ttlMs) {
    const now = Date.now();
    for (const [key, entry] of cache) {
        if (entry.expiresAt <= now) cache.delete(key);
    }

    const cached = cache.get(path);
    if (cached && cached.expiresAt > now) return cached.promise;
    if (cached) cache.delete(path);

    while (cache.size >= PLAYER_HISTORY_CACHE_MAX_ENTRIES) {
        cache.delete(cache.keys().next().value);
    }

    const promise = fetchJson(path).catch((error) => {
        cache.delete(path);
        throw error;
    });
    cache.set(path, { promise, expiresAt: now + ttlMs });
    return promise;
}

export async function apiPlayerHistory(
    nbaId,
    { limit, full = false, includeMetadata = false, view = null } = {}
) {
    const id = Number.parseInt(nbaId, 10);
    if (!Number.isInteger(id) || id <= 0) {
        throw new Error(`Invalid nba_id: ${nbaId}`);
    }

    // From the static release this page was rendered from, without a request to the server
    // (src/lib/release/client.js): the history API's rows, with only the columns pages read.
    if (pinnedRelease()) {
        const career = await releaseCareer(id);
        if (!full) {
            const bounded = Math.max(1, Math.min(2000, Number.isInteger(limit) && limit > 0 ? limit : 1000));
            return career ? career.full.slice(-bounded) : [];
        }
        const rows = career ? (view === 'trajectory' ? career.trajectory : career.full) : [];
        return includeMetadata ? { rows, truncated: career?.truncated ?? false, maxRows: career?.maxRows ?? null } : rows;
    }

    const qs = new URLSearchParams();
    if (full) {
        qs.set('full', '1');
    } else if (limit) {
        qs.set('limit', String(limit));
    }
    if (view) qs.set('view', String(view));

    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const payload = await fetchJsonCached(
        `/api/player/${id}/history${suffix}`,
        playerHistoryPromiseCache,
        ACTIVE_PLAYERS_CACHE_TTL_MS
    );

    if (!full) {
        if (Array.isArray(payload)) return payload;
        if (Array.isArray(payload?.rows)) return payload.rows;
        return [];
    }

    if (includeMetadata) {
        if (Array.isArray(payload)) {
            return {
                rows: payload,
                truncated: false,
                maxRows: null
            };
        }
        if (payload && typeof payload === 'object') {
            return payload;
        }
        return {
            rows: [],
            truncated: false,
            maxRows: null
        };
    }

    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.rows)) return payload.rows;
    return [];
}

export async function apiWowyPlayerHistory(nbaId, { includeMetadata = false } = {}) {
    const id = Number.parseInt(nbaId, 10);
    if (!Number.isInteger(id) || id <= 0) {
        throw new Error(`Invalid nba_id: ${nbaId}`);
    }

    const payload = await fetchJsonCached(
        `/api/player/${id}/wowy-history`,
        playerHistoryPromiseCache,
        ACTIVE_PLAYERS_CACHE_TTL_MS
    );
    if (includeMetadata) {
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) return payload;
        return { rows: Array.isArray(payload) ? payload : [], truncated: false, maxRows: null };
    }
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.rows)) return payload.rows;
    return [];
}

/** One player's Compare data (src/lib/utils/compareTransport.js): one compact request per player. */
export async function apiPlayerCompare(nbaId) {
    const id = Number.parseInt(nbaId, 10);
    if (!Number.isInteger(id) || id <= 0) {
        throw new Error(`Invalid nba_id: ${nbaId}`);
    }
    // From the static release: the player's career file (shared with his profile and Trajectories)
    // and the Compare snapshot in it, shaped exactly as the Compare API's payload decodes.
    if (pinnedRelease()) {
        const [career, snapshot] = await Promise.all([releaseCareer(id), releaseSnapshot(id)]);
        if (!career?.full.length || !snapshot) throw new Error(`No history for player ${id}`);
        return {
            ...snapshot,
            rows: career.full.map((row) => Object.fromEntries(COMPARE_CHART_COLUMNS.map((key) => [key, row?.[key] ?? null])))
        };
    }
    return decodeComparePayload(
        await fetchJsonCached(`/api/player/${id}/compare`, playerHistoryPromiseCache, ACTIVE_PLAYERS_CACHE_TTL_MS)
    );
}

/** A player's season table (player_seasons), or null while it is unpublished. */
export function apiPlayerSeasons(nbaId) {
    const id = Number.parseInt(nbaId, 10);
    if (!Number.isInteger(id) || id <= 0) {
        throw new Error(`Invalid nba_id: ${nbaId}`);
    }

    return fetchJsonCached(
        `/api/player/${id}/seasons`,
        playerHistoryPromiseCache,
        ACTIVE_PLAYERS_CACHE_TTL_MS
    );
}

export function apiWowyPublication() {
    return fetchJson('/api/wowy-publication');
}

export function apiActivePlayers({ team, view } = {}) {
    const normalizedTeam = typeof team === 'string' ? team.trim() : '';
    const normalizedView = typeof view === 'string' ? view.trim() : '';
    const cacheKey = `${normalizedTeam || '__all__'}:${normalizedView || 'full'}`;
    const cached = activePlayersPromiseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.promise;
    }

    if (cached) {
        activePlayersPromiseCache.delete(cacheKey);
    }

    const qs = new URLSearchParams();
    if (normalizedTeam) {
        qs.set('team', normalizedTeam);
    }
    if (normalizedView) {
        qs.set('view', normalizedView);
    }

    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const request = fetchJson(`/api/active-players${suffix}`).catch((error) => {
        activePlayersPromiseCache.delete(cacheKey);
        throw error;
    });
    activePlayersPromiseCache.set(cacheKey, {
        promise: request,
        expiresAt: Date.now() + ACTIVE_PLAYERS_CACHE_TTL_MS
    });
    return request;
}

export function __resetApiCachesForTests() {
    activePlayersPromiseCache.clear();
    playerHistoryPromiseCache.clear();
}

export function apiPlayersIndex() {
    return fetchJson('/api/players-index');
}

export function apiLongevity() {
    return fetchJson('/api/longevity');
}

export function apiPlayerLongevity(nbaId) {
    const id = Number.parseInt(nbaId, 10);
    if (!Number.isInteger(id) || id <= 0) {
        throw new Error(`Invalid nba_id: ${nbaId}`);
    }
    return fetchJson(`/api/player/${id}/longevity`);
}

export async function apiSearchPlayers(query, { trajectories = false } = {}) {
    // The release's search index, searched in the browser: the same ranking and rows as the API.
    if (pinnedRelease()) return (await releaseSearch())(query, { trajectories });
    const q = String(query || '').trim();
    const qs = new URLSearchParams({ q });
    if (trajectories) qs.set('view', 'trajectories');
    return fetchJson(`/api/search-players?${qs}`);
}

/**
 * Every player a name can mean, as { players, earlier }: DARKO's matches as apiSearchPlayers ranks
 * them, and players from before 1996-97, who have only WOWY ratings (utils/earlierPlayers.js). The
 * lists stay apart so earlier players never push out a player DARKO rates.
 */
export async function apiSearchEveryPlayer(query) {
    const [players, wide] = await Promise.all([apiSearchPlayers(query), apiSearchPlayers(query, { trajectories: true })]);
    return besideEarlier(query, players ?? [], (wide ?? []).filter(isEarlierPlayer));
}

export async function apiRateVote(winnerId, loserId) {
    const response = await fetch('/api/rate/vote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ winner_id: winnerId, loser_id: loserId })
    });

    if (!response.ok) {
        const message =
            (await response.text().catch(() => response.statusText)) ||
            `Vote failed (${response.status})`;
        throw new Error(message);
    }

    return response.json();
}

export function apiRateLeaderboard(limit = 50) {
    return fetchJson(`/api/rate/leaderboard?limit=${limit}`);
}
