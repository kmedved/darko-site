// A tab left open across a deploy asks for script files the new deployment no longer has (until
// Vercel Skew Protection is on), so a part of the page that loads on first use (Ask DARKO, the
// Time Machine) would fail to appear. Reloading picks up the current version. At most once every
// few minutes per tab, so a file that is really missing can't make the page reload forever.
const STORAGE_KEY = 'darko-stale-chunk-reload';
export const STALE_CHUNK_RELOAD_GAP_MS = 5 * 60 * 1000;

/** Reload once for a stale deployment; false (no reload) when the tab reloaded for this recently. */
export function recoverFromStaleChunk({
    storage = globalThis.sessionStorage,
    now = Date.now(),
    reload = () => globalThis.location.reload()
} = {}) {
    try {
        const last = Number(storage?.getItem(STORAGE_KEY)) || 0;
        if (now - last < STALE_CHUNK_RELOAD_GAP_MS) return false;
        storage.setItem(STORAGE_KEY, String(now));
    } catch {
        // Without storage the guard can't hold, so don't risk a loop.
        return false;
    }
    reload();
    return true;
}
