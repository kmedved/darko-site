// The MCP tools' reads that have no cache of their own (#945). Every tool call reads the latest
// game date, and comps and rating moves were read from the database on each call; the other
// sources (supabase.js) are already cached per instance. Results are shared: tools copy before
// sorting and never change what a source returns.
//
// The data changes only with the nightly publish, which redeploys the site onto fresh instances,
// so the hour only bounds how long an instance keeps a value if that redeploy fails. A failed read
// is never kept, and calls that arrive while a read is in flight share it. There is deliberately
// no per-client limit: Claude and ChatGPT call from shared addresses, so a limit by address would
// throttle every plugin user at once.

export const MCP_SOURCE_CACHE_MS = 3_600_000;
export const MCP_CACHED_SOURCES = Object.freeze(['getLatestGameDate', 'getPlayerComps', 'getRatingMoves']);

/**
 * `sources` with the named reads cached per argument list. `maxEntries` bounds the cache (the
 * oldest entry goes first), since comps are cached per player.
 */
export function withCachedReads(
    sources,
    { names = MCP_CACHED_SOURCES, ttlMs = MCP_SOURCE_CACHE_MS, maxEntries = 1_000, now = Date.now } = {}
) {
    const entries = new Map();
    const inFlight = new Map();
    const cached = { ...sources };

    for (const name of names) {
        const read = sources[name];
        if (typeof read !== 'function') continue;
        cached[name] = (...args) => {
            const key = `${name}:${JSON.stringify(args)}`;
            const hit = entries.get(key);
            if (hit && now() - hit.at < ttlMs) return Promise.resolve(hit.value);
            if (hit) entries.delete(key);
            const pending = inFlight.get(key);
            if (pending) return pending;

            const request = Promise.resolve()
                .then(() => read(...args))
                .then((value) => {
                    if (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
                    entries.set(key, { at: now(), value });
                    return value;
                })
                .finally(() => inFlight.delete(key));
            inFlight.set(key, request);
            return request;
        };
    }
    return cached;
}
