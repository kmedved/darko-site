import { redirect } from '@sveltejs/kit';

import { allowlistRedirect, allowlistedUrl, canonicalizeAsOfUrl } from './lib/server/queryAllowlist.js';
import { finalizeCacheHeaders, skipEdgeCache, withEdgeCacheScope } from './lib/server/edgeCacheGuard.js';
import { setStaticRelease, staticRelease } from './lib/server/release/source.js';
import { AS_OF_PARAM } from './lib/utils/timeMachine.js';

// The static release built into this deployment, if any (#975 Phase 2.2): the data readers use it
// instead of Supabase. Installed at startup so tests that import this file load nothing extra.
export async function init() {
	const { staticReleaseProvider } = await import('./lib/server/release/index.js');
	setStaticRelease(staticReleaseProvider);
}

const TRACKING_PARAMS = new Set([
	's',
	't',
	'fbclid',
	'gclid',
	'msclkid',
	'yclid'
]);

function canonicalizeUrl(url) {
	const next = new URL(url.href);
	const remove = [];

	for (const [key] of next.searchParams.entries()) {
		const lower = key.toLowerCase();
		if (
			TRACKING_PARAMS.has(lower) ||
			lower.startsWith('utm_') ||
			lower.startsWith('mc_')
		) {
			remove.push(key);
		}
	}

	if (remove.length === 0) {
		return next;
	}

	for (const key of remove) {
		next.searchParams.delete(key);
	}

	return next;
}

function readErrorField(error, key) {
	if (!error || (typeof error !== 'object' && typeof error !== 'function')) {
		return undefined;
	}

	try {
		const value = error[key];
		if (value === undefined || value === null || value === '') {
			return undefined;
		}
		return String(value);
	} catch {
		return '[unreadable]';
	}
}

function serializeError(error) {
	if (!error || (typeof error !== 'object' && typeof error !== 'function')) {
		return {
			type: typeof error,
			value: String(error)
		};
	}

	return {
		name: readErrorField(error, 'name'),
		code: readErrorField(error, 'code'),
		message: readErrorField(error, 'message'),
		details: readErrorField(error, 'details'),
		hint: readErrorField(error, 'hint'),
		stack: readErrorField(error, 'stack')
	};
}

export async function handle({ event, resolve }) {
	const method = event.request.method;
	const release = staticRelease();
	if (method === 'GET' || method === 'HEAD') {
		const canonical = canonicalizeUrl(event.url);
		const original = event.url;
		// Unknown parameters on the heaviest routes would each be a fresh render (#945).
		// SvelteKit's own server-internal fetches are left alone; client-navigation data requests
		// still bound ?asof= so out-of-range dates redirect consistently instead of hitting loaders (#1175).
		let allowed = null;
		if (!event.isSubRequest) {
			const hasAsOf = canonical.searchParams.has(AS_OF_PARAM);
			const needsCalendar = hasAsOf || (!event.isDataRequest && canonical.searchParams.has('season'));
			if (!event.isDataRequest || hasAsOf) {
				const maxAsOfDate = release?.index?.cutoffGameDate ?? null;
				const calendar =
					needsCalendar && release
						? ((await release.shared('timeline').catch(() => null))?.calendar ?? null)
						: null;
				allowed = event.isDataRequest
					? canonicalizeAsOfUrl(canonical, { maxAsOfDate, calendar })
					: allowlistedUrl(canonical, { maxAsOfDate, calendar });
			}
		}
		if (allowed) {
			return allowlistRedirect(allowed);
		}
		if (method === 'GET' && canonical.href !== original.href) {
			throw redirect(
				302,
				`${canonical.pathname}${canonical.search}${canonical.hash}`
			);
		}
	}

	// A failed render keeps none of the cache headers its route set, a partial one is kept only
	// briefly, and documents revalidate in the browser (#945; src/lib/server/edgeCacheGuard.js).
	// Every page names the release it was rendered from, so the browser reads that release's files
	// and stays on it (src/lib/release/client.js); empty without one.
	const index = release?.index;
	const releaseMeta = index?.client ? `${index.releaseId} ${index.client}` : '';
	const response = await withEdgeCacheScope(event.locals, () =>
		resolve(event, { transformPageChunk: ({ html }) => html.replace('%darko.release%', releaseMeta) })
	);
	return finalizeCacheHeaders(event.locals, response, { isDataRequest: event.isDataRequest });
}

/** @type {import('@sveltejs/kit').HandleServerError} */
export function handleError({ error, event, status, message }) {
	// An unexpected failure (a database timeout in a load, say) must not be cached at the edge.
	if (status >= 500) {
		try {
			skipEdgeCache(event?.locals);
		} catch {
			// handleError must never throw.
		}
	}
	try {
		console.error(
			'darko-site server error',
			JSON.stringify({
				status,
				message,
				method: event.request.method,
				path: event.url.pathname,
				routeId: event.route?.id,
				vercelId: event.request.headers.get('x-vercel-id') || undefined,
				error: serializeError(error)
			})
		);
	} catch (logError) {
		try {
			console.error('darko-site server error logging failed', logError);
		} catch {
			// SvelteKit requires handleError itself to never throw.
		}
	}

	return { message };
}
