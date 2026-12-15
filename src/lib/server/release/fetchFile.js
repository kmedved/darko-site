// Reading a static release file from this deployment (#975), the one way the server does it. On
// Vercel, SvelteKit's fetch of a static asset is a network request to the site's own origin that
// skips the cookie and authorization forwarding it gives page routes, so on an SSO-protected Preview
// it is answered with a redirect to Vercel's login page (HTML). Here the request carries the
// deployment-protection credentials itself, never follows a redirect, and accepts only a 200 JSON
// response that parses. Plain module (no $app imports), so it is tested directly.

/** Release file names: content-addressed, relative, one optional directory; nothing else is read. */
export const SAFE_RELEASE_FILE = /^[a-z0-9-]+(\/[a-z0-9-]+)?\.[0-9a-f]{8}\.json$/;
const VERCEL_COOKIE = /^(?:__Host-|__Secure-)?_vercel/i;

export class ReleaseReadError extends Error {
    constructor(message, details = {}) {
        super(message);
        this.name = 'ReleaseReadError';
        // Status, content type, redirect target and a short body snippet; never request headers.
        this.details = details;
    }
}

/**
 * Headers for a release file request, from the visitor's request: JSON only; Vercel's
 * deployment-protection bypass (the visitor's header, else the automation secret); the visitor's
 * authorization; and Vercel's own auth cookies (on Preview, where SSO needs `_vercel_jwt`, every
 * cookie). Production never sends a visitor's other cookies with an asset read.
 */
export function releaseRequestHeaders(incoming, { bypassSecret = null, vercelEnv = null } = {}) {
    const headers = { accept: 'application/json' };
    const bypass = incoming?.get?.('x-vercel-protection-bypass') || bypassSecret;
    if (bypass) headers['x-vercel-protection-bypass'] = bypass;
    const authorization = incoming?.get?.('authorization');
    if (authorization) headers.authorization = authorization;
    const cookie = incoming?.get?.('cookie');
    if (cookie) {
        const kept = vercelEnv === 'preview'
            ? cookie
            : cookie.split(';').map((part) => part.trim()).filter((part) => VERCEL_COOKIE.test(part)).join('; ');
        if (kept) headers.cookie = kept;
    }
    return headers;
}

/** The parsed JSON of a 200 application/json response, or a ReleaseReadError saying what came back. */
export async function parseReleaseResponse(response, file) {
    const status = response.status;
    const contentType = response.headers.get('content-type') ?? '';
    const location = response.headers.get('location') ?? null;
    if (status !== 200 || !contentType.toLowerCase().includes('application/json')) {
        // A redirect's body is not worth reading; an error page or HTML is, briefly.
        const redirect = status >= 300 && status < 400;
        if (redirect) await response.body?.cancel?.().catch(() => {});
        const snippet = redirect ? '' : (await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 60);
        throw new ReleaseReadError(`Static release file ${file}: HTTP ${status}${contentType ? ` ${contentType.split(';')[0]}` : ''}${location ? ` -> ${location.split('?')[0]}` : ''}`, { file, status, contentType, location: location?.split('?')[0] ?? null, snippet });
    }
    const text = await response.text();
    try {
        return JSON.parse(text);
    } catch {
        throw new ReleaseReadError(`Static release file ${file}: invalid JSON`, { file, status, contentType, location: null, snippet: text.slice(0, 60) });
    }
}

/** Fetch and parse /data/<file> with `fetchImpl` (SvelteKit's event.fetch), validated as above. */
export async function readReleaseJson(fetchImpl, file, { incoming = null, bypassSecret = null, vercelEnv = null, cache } = {}) {
    if (typeof file !== 'string' || !SAFE_RELEASE_FILE.test(file)) throw new ReleaseReadError(`Unsafe static release path: ${file}`, { file });
    const response = await fetchImpl(`/data/${file}`, {
        headers: releaseRequestHeaders(incoming, { bypassSecret, vercelEnv }),
        redirect: 'manual',
        ...(cache ? { cache } : {})
    });
    return parseReleaseResponse(response, file);
}

/**
 * Read a small release file fresh and check it is a real dataset: what /api/status reports. HTML, a
 * redirect, an error status, invalid or empty JSON all count as failed, with secret-free details.
 */
export async function probeRelease(fetchImpl, file, options = {}, now = Date.now) {
    const started = now();
    try {
        const parsed = await readReleaseJson(fetchImpl, file, { ...options, cache: 'no-store' });
        const ok = parsed !== null && typeof parsed === 'object' && Object.keys(parsed).length > 0;
        return ok ? { ok: true, status: 200, ms: now() - started } : { ok: false, status: 200, ms: now() - started, error: `Static release file ${file}: empty` };
    } catch (error) {
        const { status = null, contentType = null, location = null } = error?.details ?? {};
        return { ok: false, status, contentType, location, ms: now() - started, error: error?.message ?? String(error) };
    }
}
