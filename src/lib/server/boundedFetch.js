// Every Supabase read goes through this fetch (supabase.js). A request that outlives
// REQUEST_TIMEOUT_MS fails, so an unresponsive database turns into a quick error (and the CDN's
// stale-if-error copy) instead of a function hanging to its 60-second limit. At most
// MAX_CONCURRENT requests run at once per server instance; the rest wait their turn, and one
// that waits longer than QUEUE_TIMEOUT_MS fails without reaching the database.
export const SUPABASE_REQUEST_TIMEOUT_MS = 12_000;
export const SUPABASE_MAX_CONCURRENT = 16;
export const SUPABASE_QUEUE_TIMEOUT_MS = 8_000;

const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

export class FetchQueueTimeoutError extends Error {
    constructor(waitedMs) {
        super(`Database busy: waited ${waitedMs} ms for a free connection slot`);
        this.name = 'FetchQueueTimeoutError';
    }
}

/**
 * A fetch with a per-request timeout and a cap on concurrent requests. The response body is
 * read inside the slot and the timeout, so a slow transfer counts against both.
 */
export function createBoundedFetch({
    fetchImpl = (...args) => globalThis.fetch(...args),
    timeoutMs = SUPABASE_REQUEST_TIMEOUT_MS,
    maxConcurrent = SUPABASE_MAX_CONCURRENT,
    queueTimeoutMs = SUPABASE_QUEUE_TIMEOUT_MS
} = {}) {
    let active = 0;
    const waiting = [];

    function release() {
        active -= 1;
        const next = waiting.shift();
        if (next) {
            clearTimeout(next.timer);
            active += 1;
            next.resolve();
        }
    }

    function acquire() {
        if (active < maxConcurrent) {
            active += 1;
            return Promise.resolve();
        }
        return new Promise((resolve, reject) => {
            const entry = { resolve, timer: null };
            entry.timer = setTimeout(() => {
                const index = waiting.indexOf(entry);
                if (index !== -1) waiting.splice(index, 1);
                reject(new FetchQueueTimeoutError(queueTimeoutMs));
            }, queueTimeoutMs);
            waiting.push(entry);
        });
    }

    async function boundedFetch(input, init = {}) {
        await acquire();
        try {
            const timeout = AbortSignal.timeout(timeoutMs);
            const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
            const response = await fetchImpl(input, { ...init, signal });
            const body = NULL_BODY_STATUSES.has(response.status) ? null : await response.arrayBuffer();
            return new Response(body, {
                status: response.status,
                statusText: response.statusText,
                headers: response.headers
            });
        } finally {
            release();
        }
    }

    boundedFetch.stats = () => ({ active, waiting: waiting.length });
    return boundedFetch;
}
