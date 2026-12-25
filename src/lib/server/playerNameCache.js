/**
 * Player names for chart titles and link previews, cached one player at a time (#945).
 *
 * Links such as /trajectories?ids=… combine up to six players, so the number of distinct
 * combinations is effectively unlimited. Caching each name on its own means a new combination
 * of players this instance has already seen reads nothing from the database, and only the
 * unseen players are fetched. Unknown IDs are remembered as null, so made-up IDs are read once.
 * A request already in flight for a player is shared rather than repeated.
 *
 * `fetchNames(ids)` resolves to a Map of id → name for the IDs it found.
 */
export function createPlayerNameLookup({ fetchNames, ttlMs, maxEntries = 5_000, now = Date.now }) {
    if (typeof fetchNames !== 'function') {
        throw new TypeError('fetchNames must be a function');
    }

    const names = new Map();
    const inFlight = new Map();

    function read(id) {
        const entry = names.get(id);
        if (!entry) return undefined;
        if (now() - entry.timestamp > ttlMs) {
            names.delete(id);
            return undefined;
        }
        return entry.name;
    }

    function remember(id, name) {
        if (names.size >= maxEntries && !names.has(id)) {
            names.delete(names.keys().next().value);
        }
        names.set(id, { timestamp: now(), name });
    }

    async function lookupNames(ids = []) {
        const unique = [...new Set(ids)].filter((id) => Number.isInteger(id) && id !== 0);
        const found = new Map();
        const waits = [];
        const missing = [];
        for (const id of unique) {
            const cached = read(id);
            if (cached !== undefined) found.set(id, cached);
            else if (inFlight.has(id)) waits.push(inFlight.get(id));
            else missing.push(id);
        }

        if (missing.length > 0) {
            const request = Promise.resolve()
                .then(() => fetchNames(missing))
                .then((rows) => {
                    const fetched = new Map(missing.map((id) => [id, rows?.get(id) ?? null]));
                    for (const [id, name] of fetched) remember(id, name);
                    return fetched;
                })
                .finally(() => {
                    for (const id of missing) inFlight.delete(id);
                });
            for (const id of missing) inFlight.set(id, request);
            waits.push(request);
        }

        for (const fetched of await Promise.all(waits)) {
            for (const [id, name] of fetched) found.set(id, name);
        }
        return ids.map((id) => found.get(id) ?? null);
    }

    lookupNames.size = () => names.size;
    return lookupNames;
}
