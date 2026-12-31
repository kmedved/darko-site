import { json } from '@sveltejs/kit';
import { version } from '$app/environment';

import { setEdgeCache } from '$lib/server/cacheHeaders.js';
import { getLatestGameDate } from '$lib/server/daily.js';
import { markPartialRender, partialFallback } from '$lib/server/edgeCacheGuard.js';
import { staticRelease } from '$lib/server/release/source.js';

/** @type {import('@sveltejs/adapter-vercel').Config} */
export const config = {
    regions: ['pdx1']
};

// What the live site is serving, for the external health check (.github/workflows/site-health.yml):
// the last game day in the published ratings and when this deployment was built. Every nightly
// publish redeploys the site, so an old build means that chain stopped. Five minutes at the edge,
// so the check also sees the database answer, at one small read per region every five minutes.
// Stale copies last no longer than that either: a day-old cached status could hide a dead site,
// and the check rejects a status generated over 15 minutes ago.
const STATUS_EDGE_CACHE = Object.freeze({ edgeSMaxAge: 300, swr: 60, sie: 300 });

export async function GET({ setHeaders }) {
    // With a static release built in, what visitors get is that release: its cutoff, never the
    // database's, so a deploy that failed to pick up a new release can't look fresh when the
    // database moves on.
    const provider = staticRelease();
    const release = provider?.index ?? null;
    const ratingsThrough = release ? release.cutoffGameDate : await getLatestGameDate().catch(partialFallback(null));
    // And prove the release can actually be read right now (the release provider's probe).
    const probe = provider?.probe ? await provider.probe() : null;
    if (probe && !probe.ok) {
        markPartialRender();
        // The full diagnosis (file, status, content type, redirect target) goes to the server log only.
        console.error(`[api/status] static read failed (${probe.category}): ${probe.error}`);
    }
    setEdgeCache(setHeaders, STATUS_EDGE_CACHE);
    const built = Number(version);
    return json({
        ratings_through: ratingsThrough,
        // Where pages read their data: the static release built into this deployment, or Supabase.
        data_source: release ? 'static' : 'supabase',
        release_id: release?.releaseId ?? null,
        ...(release?.wowy ? { wowy_release_id: release.wowy.releaseId, wowy_through: release.wowy.cutoffGameDate } : {}),
        ...(release?.careerArcs
            ? {
                  career_arcs_release_id: release.careerArcs.releaseId,
                  career_arcs_model_version: release.careerArcs.modelVersion,
                  career_arcs_issue_date: release.careerArcs.issueDate
              }
            : {}),
        ...(probe ? { static_read: probe.ok ? 'ok' : 'failed', static_read_ms: probe.ms } : {}),
        // Publicly, only why, as a fixed word (fetchFile.js READ_FAILURES: redirect, non_json, ...),
        // and the HTTP status; never the message, the file or where a redirect pointed.
        ...(probe && !probe.ok ? { static_read_error: probe.category, static_read_status: probe.status ?? null } : {}),
        built_at: Number.isFinite(built) && built > 0 ? new Date(built).toISOString() : null,
        generated_at: new Date().toISOString()
    });
}
