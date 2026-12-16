// The release provider's in-memory caches (release/index.js): one promise per file name, so
// concurrent requests share a fetch; most recently used kept, oldest dropped past `limit`. A failed
// read is forgotten so the next request retries, but only if it is still the cached entry: a fetch
// that was already evicted and replaced must not take the newer entry with it when it fails late.
export function remember(cache, name, load, limit = Infinity) {
    const hit = cache.get(name);
    if (hit) {
        cache.delete(name);
        cache.set(name, hit);
        return hit;
    }
    const promise = load();
    promise.catch(() => {
        if (cache.get(name) === promise) cache.delete(name);
    });
    if (cache.size >= limit) cache.delete(cache.keys().next().value);
    cache.set(name, promise);
    return promise;
}
