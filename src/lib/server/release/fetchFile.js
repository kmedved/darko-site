// Reading a static release file from this deployment (#975), the one way the server does it. On
// Vercel, SvelteKit's fetch of a static asset is a network request to the site's own origin that
// skips the cookie and authorization forwarding it gives page routes, so on an SSO-protected Preview
// it is answered with a redirect to Vercel's login page (HTML). Here the request carries the
// deployment-protection credentials itself, is pinned to this deployment, never follows a redirect,
// and accepts only a 200 JSON response that parses to a non-empty dataset. Plain module (no $app
// imports), so it is tested directly.

/** Release file names: content-addressed, relative, DPM, WOWY or Career Arcs slice; nothing else is read. */
export const SAFE_RELEASE_FILE = /^(?:[a-z0-9-]+(?:\/[a-z0-9-]+)?|(?:wowy|career-arcs)\/(?:[a-z0-9-]+|h\/-?\d+))\.[0-9a-f]{8}\.json$/;
const VERCEL_COOKIE = /^(?:__Host-|__Secure-)?_vercel/i;
// Skew Protection's cookie: the deployment the visitor's tab was opened on. Forwarded, it would send
// this deployment's read to that one, where its content-hashed files need not exist (a 404).
const SKEW_COOKIE = /^(?:__Host-|__Secure-)?__vdpl=/i;

/**
 * Why a read failed, as one of a fixed set of words: all that the public /api/status shows. The
 * details (status, content type, redirect target, a body snippet) stay in the thrown error and the
 * server log.
 */
export const READ_FAILURES = Object.freeze(['unsafe_path', 'network_error', 'redirect', 'http_error', 'non_json', 'invalid_json', 'empty']);

export class ReleaseReadError extends Error {
    constructor(category, message, details = {}, options) {
        super(message, options);
        this.name = 'ReleaseReadError';
        this.category = category;
        // Status, content type, redirect target and a short body snippet; never request headers.
        this.details = details;
    }
}

/** A redirect target without its query or fragment (an SSO nonce or token can live in either). */
const bareLocation = (location) => (location ? location.split(/[?#]/)[0] : null);
/** The media type alone: `application/json; charset=utf-8` -> `application/json`. */
const mediaType = (contentType) => contentType.split(';')[0].trim().toLowerCase();
/** Every release file is a non-empty object or array; anything else is not a dataset. */
const isDataset = (value) => value !== null && typeof value === 'object' && Object.keys(value).length > 0;

/**
 * Headers for a release file request, from the visitor's request: JSON only; `x-deployment-id`, which
 * pins the read to this deployment through a rollover, rollback or propagation; Vercel's
 * deployment-protection bypass (the visitor's header, else the automation secret); the visitor's
 * authorization; and Vercel's own auth cookies (on Preview, where SSO needs `_vercel_jwt`, every
 * cookie but Skew Protection's `__vdpl`). Production never sends a visitor's other cookies with an
 * asset read.
 */
export function releaseRequestHeaders(incoming, { bypassSecret = null, vercelEnv = null, deploymentId = null } = {}) {
    const headers = { accept: 'application/json' };
    const pin = typeof deploymentId === 'string' ? deploymentId.trim() : '';
    if (pin) headers['x-deployment-id'] = pin;
    const bypass = incoming?.get?.('x-vercel-protection-bypass') || bypassSecret;
    if (bypass) headers['x-vercel-protection-bypass'] = bypass;
    const authorization = incoming?.get?.('authorization');
    if (authorization) headers.authorization = authorization;
    const cookie = incoming?.get?.('cookie');
    if (cookie) {
        const parts = cookie.split(';').map((part) => part.trim()).filter((part) => part && !SKEW_COOKIE.test(part));
        const kept = (vercelEnv === 'preview' ? parts : parts.filter((part) => VERCEL_COOKIE.test(part))).join('; ');
        if (kept) headers.cookie = kept;
    }
    return headers;
}

/**
 * The dataset in a 200 `application/json` response that parses to a non-empty object or array, or a
 * ReleaseReadError saying what came back instead.
 */
export async function parseReleaseResponse(response, file) {
    const status = response.status;
    const contentType = response.headers.get('content-type') ?? '';
    const location = bareLocation(response.headers.get('location'));
    // A browser's manual redirect is an opaque response with status 0; Node's is the 3xx itself.
    const redirect = response.type === 'opaqueredirect' || (status >= 300 && status < 400);
    if (status !== 200 || mediaType(contentType) !== 'application/json') {
        const category = redirect ? 'redirect' : status !== 200 ? 'http_error' : 'non_json';
        // A redirect's body is not worth reading; an error page or HTML is, briefly.
        if (redirect) await response.body?.cancel?.().catch(() => {});
        const snippet = redirect ? '' : (await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 60);
        const shown = `HTTP ${status}${contentType ? ` ${mediaType(contentType)}` : ''}${location ? ` -> ${location}` : ''}`;
        throw new ReleaseReadError(category, `Static release file ${file}: ${shown}`, { file, status, contentType, location, snippet });
    }
    const text = await response.text();
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new ReleaseReadError('invalid_json', `Static release file ${file}: invalid JSON`, { file, status, contentType, location: null, snippet: text.slice(0, 60) });
    }
    // Checked here, before any cache sees it: an empty answer must never be kept as the file.
    if (!isDataset(parsed)) {
        throw new ReleaseReadError('empty', `Static release file ${file}: no data`, { file, status, contentType, location: null, snippet: text.slice(0, 60) });
    }
    return parsed;
}

/** Fetch and parse /data/<file> with `fetchImpl` (SvelteKit's event.fetch), validated as above. */
export async function readReleaseJson(fetchImpl, file, { incoming = null, bypassSecret = null, vercelEnv = null, deploymentId = null, cache } = {}) {
    if (typeof file !== 'string' || !SAFE_RELEASE_FILE.test(file)) {
        throw new ReleaseReadError('unsafe_path', `Unsafe static release path: ${String(file).slice(0, 80)}`, { file });
    }
    let response;
    try {
        response = await fetchImpl(`/data/${file}`, {
            headers: releaseRequestHeaders(incoming, { bypassSecret, vercelEnv, deploymentId }),
            redirect: 'manual',
            ...(cache ? { cache } : {})
        });
    } catch (error) {
        throw new ReleaseReadError('network_error', `Static release file ${file}: ${error?.message ?? String(error)}`, { file }, { cause: error });
    }
    return parseReleaseResponse(response, file);
}

/**
 * Read a small release file fresh: what /api/status reports. HTML, a redirect, an error status, or
 * invalid or empty JSON all fail. `category` is one of READ_FAILURES; `error` is the full message,
 * for the server log only.
 */
export async function probeRelease(fetchImpl, file, options = {}, now = Date.now) {
    const started = now();
    try {
        await readReleaseJson(fetchImpl, file, { ...options, cache: 'no-store' });
        return { ok: true, status: 200, ms: now() - started };
    } catch (error) {
        const { status = null, contentType = null, location = null } = error?.details ?? {};
        const category = READ_FAILURES.includes(error?.category) ? error.category : 'network_error';
        return { ok: false, category, status, contentType, location, ms: now() - started, error: error?.message ?? String(error) };
    }
}
