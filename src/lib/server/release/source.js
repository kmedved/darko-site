// The static release the server reads instead of Supabase, when one was built into this deployment
// (#975 Phase 2.2). hooks.server.js installs it from release/index.js; the data readers in
// supabase.js, daily.js, history.js and comps.js ask `staticRelease()` first and fall back to
// Supabase when it is null. This module imports nothing, so those readers still load under the
// release exporter's offline harness (nba_darko pipeline_scripts/publish/static_release_site.mjs),
// where no release is installed.
let provider = null;

export function setStaticRelease(next) {
    provider = next ?? null;
}

/** The installed release ({ index, shared, panel, career }), or null to read Supabase. */
export function staticRelease() {
    return provider;
}
