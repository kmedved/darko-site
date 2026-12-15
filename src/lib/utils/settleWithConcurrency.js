/**
 * `Promise.allSettled(items.map(fn))` with at most `limit` calls of `fn` running at once. A page
 * restoring many players from its URL fetches their histories a few at a time rather than all
 * together (#945); results keep the items' order.
 */
export async function settleWithConcurrency(items, limit, fn) {
    const list = Array.isArray(items) ? items : [];
    const results = new Array(list.length);
    let next = 0;
    const worker = async () => {
        while (next < list.length) {
            const index = next;
            next += 1;
            try {
                results[index] = { status: 'fulfilled', value: await fn(list[index], index) };
            } catch (reason) {
                results[index] = { status: 'rejected', reason };
            }
        }
    };
    const workers = Math.max(1, Math.min(Math.floor(limit) || 1, list.length));
    await Promise.all(Array.from({ length: workers }, worker));
    return results;
}

/** How many player histories a page fetches at once. */
export const HISTORY_FETCH_CONCURRENCY = 3;
