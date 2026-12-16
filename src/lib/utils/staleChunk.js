// A tab left open across a deploy asks for script files the new deployment no longer has (until
// Vercel Skew Protection is on), so a part of the page that loads on first use (Ask DARKO, the
// Time Machine) would fail to appear. Reloading picks up the current version. At most once every
// few minutes per tab, so a file that is really missing can't make the page reload forever.
const STORAGE_KEY = 'darko-stale-chunk-reload';
export const STALE_CHUNK_RELOAD_GAP_MS = 5 * 60 * 1000;

/**
 * Reload once for a stale deployment; false (no reload) when the tab reloaded for this recently or
 * is offline, where a failed load says nothing about the deployment.
 */
export function recoverFromStaleChunk({
    storage = undefined,
    now = Date.now(),
    reload = () => globalThis.location.reload(),
    online = globalThis.navigator?.onLine
} = {}) {
    if (online === false) return false;
    try {
        // Inside the try: reading sessionStorage itself throws where storage is blocked.
        const store = storage ?? globalThis.sessionStorage;
        const last = Number(store?.getItem(STORAGE_KEY)) || 0;
        if (now - last < STALE_CHUNK_RELOAD_GAP_MS) return false;
        store.setItem(STORAGE_KEY, String(now));
    } catch {
        // Without storage the guard can't hold, so don't risk a loop.
        return false;
    }
    reload();
    return true;
}
