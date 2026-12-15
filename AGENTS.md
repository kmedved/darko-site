# AGENTS.md

## Agent Playbook

- Use Svelte 5 runes (`$state`, `$effect`, `$derived`, `$props`). Avoid legacy `let`-based `$:` reactive syntax.
- Use kebab-case CSS class names.
- Use theme tokens from `src/app.css` (for example `var(--text)`, `--text-muted`, `--accent`, `--positive`, `--negative`) instead of hardcoded style values.
- For table sorting, use `src/lib/utils/sortableTable.js` and `getSortedRows` with component-level `sortColumn`/`sortDirection` state.
- For data tables, include CSV export via `exportCsvRows` and page-appropriate schemas in `src/lib/utils/csvPresets.js`.
- Sticky tables: the nav and Time Machine strip have a sticky height of `var(--nav-sticky-offset)` (64 px, plus 36 px while the strip is open), so sticky headers use `top: var(--nav-sticky-offset)`. For a table wider than its box, use the detached header in `src/lib/utils/wideStickyTable.js` (leaderboard, Standings, Lineups, Longevity, WOWY, team pages): the header stays pinned while `.table-body-scroll` scrolls sideways, and the edge that hides columns fades.
  - **NEVER** add `overflow-x: auto` (or `scroll`) to `.table-wrapper` **at desktop widths** — the CSS spec normalises `overflow-y` to `auto` as well, creating a scroll container that **breaks `position: sticky` on `<th>`** (headers scroll away instead of sticking). Remove it if you see it.
  - **Exception — mobile breakpoints**: When `<th>` already has `position: static` (e.g. inside `@media (max-width: 768px)`), `overflow-x: auto` on the wrapper is safe and should be used to enable horizontal scrolling. The active leaderboard (`src/routes/+page.svelte`) uses this pattern. Only add `overflow-x: auto` **inside** the same media query where sticky is disabled.
  - Wide tables on desktop are clipped by the body's `overflow-x: clip`; don't hide columns to make a table fit. Use the detached header above, or horizontal scroll where `<th>` is already static (see exception above).
  - **Never** use `box-shadow: 0 calc(-1 * var(--nav-sticky-offset)) …` on `<th>` to fill the gap — it gets clipped by overflow containers.
  - **Never** add a `.sticky-header-bg` (or similar gap-fill div) before `.table-wrapper` — its height + negative margin hides the first rows of the table. The nav's own background already covers the 0–210 px area; no extra gap-fill element is needed.
- Detached visual headers are presentation-only. The body table must retain a same-table `.table-semantic-row` with `scope="col"` headers; `.table-sizing-row` clones may be visually hidden for sizing but must not replace those associations. Sort with a real `<button>` in the header cell (`aria-sort` on the `<th>`), never a click handler on the `<th>` alone.
- Shared page pieces (see the `src/app.css` sections of the same names): `PageHeader.svelte` for every page title, `StatTile.svelte` in a `.stat-strip` for summary numbers, one `.btn` family (`.btn-primary`, `.btn-sm`, `.btn-icon`), `.info-dot` inside `MetricTooltip` for hints. Table numbers stay in neutral ink; only a table's headline column gets colour, via `divergingTint` (`src/lib/utils/divergingTint.js`) and the `tint-cell` class. Chart series use `getSeriesColor` (`src/lib/utils/chartTheme.js`), never `--positive`/`--negative`. Text is 11 px at the smallest, table cells 13 px.
- Ask DARKO (`AskDarko.svelte`, mounted once in `+layout.svelte`; ⌘K, Ctrl+K or /) reads questions with `src/lib/utils/askDarko.js`, and every answer is a site URL (the Roster Lab takes `?trade=<id>&to=<team>`, the Fantasy Lab `?scoring=`). Team ratings come from `rosterLab.js` (`defaultRoster` + `rateRoster`) wherever they appear, and `teamDna.js` builds on them, so the Lab, team pages and Ask DARKO agree.
- A team page's "Where the rating comes from" (`RatingBreakdown.svelte`) has three views: Players (offense, defense and net columns on one shared scale, with team totals that add up), Build-up (the net as a waterfall) and Minutes (`MinutesChart.svelte`: DPM against share of minutes, so each bar's area is a contribution; each Roster Lab side draws one too). Players projected under 5 minutes fold into one Deep bench row. Fold by minutes, never by contribution: a 38-minute starter can net zero.
- Player pages show Comps & futures (`CompsFutures.svelte`, `#comps`) from nba_darko's `player_comps` table: 25 comps per current player, the ten closest listed and the five-season fan drawn from all 25 (`src/lib/utils/comps.js`). The Time Machine hides the section, and a player without published comps simply has none.
- What's new (`/new`, `src/lib/utils/whatsNew.js`) lists features ported from the redesign. When one ships, add it to `WHATS_NEW` with the time of its first production deploy (Vercel's deployment record); it leaves the page and the More menu 30 days later on its own. List only what the live site has.
- The Daily (`/daily`) reads nba_darko's `rating_moves`, `game_updates` and `player_seasons` tables (`src/lib/server/daily.js`). What it shows (windows, thresholds, counts, the headline's words) lives in `src/lib/utils/daily.js`, so the content can change without a publish. A game's update is the next row minus the game's row; the watchlist is the browser's (`utils/watchlist.js`, `WatchStar.svelte`). With the Time Machine set, the page shows that date's board and that season's best instead.
- The former global “DARKO DPM by …” credits footer is intentionally removed in both Modern and Shiny views; do not restore it as a view-specific exception.
- In D3/SVG chart rendering, avoid hardcoded color literals; prefer CSS variables (`--text`, `--text-muted`, `--border-subtle`) so theme contrast remains correct.
- D3 charts must be mobile-responsive: when `svgEl.clientWidth < 500`, reduce margins (left/right), reduce tick counts (`ticks(5)` instead of `ticks(8)`), and use smaller tick label font sizes. `TrajectoryChart.svelte` uses an `isMobile` flag derived from the SVG width for this. Failing to reduce ticks causes overlapping x-axis labels on narrow viewports.
- Trajectory / trend charts (`TrajectoryChart.svelte`, `TalentTrendChart.svelte`) filter out rows where the selected metric is null (`getY(row)` returns null → row excluded by `prepareRows()`). A column that is only partially populated in the pipeline (e.g. `sal_market_fixed` for recent seasons only) will appear as a sparse chart — this is correct behaviour and **not** a frontend bug. If a chart shows "only a handful of games," check column coverage in Supabase before modifying frontend code.
- When adding a new column to the data pipeline:
  1. Add it to `RATING_COLUMNS` in `src/lib/server/supabase.js` or Supabase won't return it.
  2. Add it to the relevant chart component's metric sets (e.g. `MONEY_METRICS`, `SIGNED_METRICS`, `PERCENT_METRICS`) for correct formatting.
  3. Add metric tooltip text in `src/lib/utils/metricDefinitions.js`.
  4. Add CSV column definition in `src/lib/utils/csvPresets.js`.
  5. Update `SUPABASE_SCHEMA.md` with the column schema.

## File Pointers

- Data/API helpers: `src/lib/server/supabase.js`
- Shared sorting utility: `src/lib/utils/sortableTable.js`
- Shared CSV utility + presets: `src/lib/utils/csvPresets.js`
- Standings page implementation: `src/routes/standings/+page.svelte`
- Conference chart component: `src/lib/components/ConferenceChart.svelte`
- Trajectory chart component: `src/lib/components/TrajectoryChart.svelte`
- Active leaderboard: `src/routes/+page.svelte`
- Player profile trend chart: `src/lib/components/TalentTrendChart.svelte`
- Client-side API helpers: `src/lib/api.js`
- Metric tooltip definitions: `src/lib/utils/metricDefinitions.js`
- Fantasy Lab (`/projections`) scoring and per-game conversion: `src/lib/utils/fantasyScoring.js`
- Current-player comparisons: `src/lib/utils/currentPlayerComps.js`, shown by `CurrentPlayerComps.svelte`. The top ten use standardized, weighted differences in current ratings, age and projected box-score style; the active player includes himself at 100. Retired players use their latest recorded profile as the reference. Historical Comps & futures remain separate.
- Shared game-history and formatting helpers remain in `src/lib/utils/seismograph.js`; the Seismograph UI has been removed.
- Time Machine (`?asof=YYYY-MM-DD`): helpers in `src/lib/utils/timeMachine.js`, the strip in
  `src/lib/components/TimeMachine.svelte`, kept across navigation by `beforeNavigate` in `+layout.svelte`.
  Date-aware routes: `/`, `/player/*`, `/lab`, `/rewind`; snapshots come from `getPlayersAsOf` in `supabase.js`.
  The strip folds into a nav button. It starts folded and opens by itself while a date is set or on
  `/rewind` (`isTimeMachineFolded`); a reader's own choice (`darko-time-machine` in localStorage) wins.
  `app.html` applies the same rule before first paint, and `--time-machine-height` drops to 0 so sticky
  offsets follow. Its colour, `--time`, is each theme's `--accent` by design.
- History tables `season_calendar` and `rating_frames` (Rewind, the strip's trace) come from nba_darko's
  `pipeline_scripts/publish/website.py` (`build_season_calendar`, `build_rating_frames`), read in
  `src/lib/server/history.js`.
  In `npm run dev` only, `DARKO_LOCAL_DATA_DIR` points at JSON files from the same builder.
- Roster Lab math: `src/lib/utils/rosterLab.js`; Rewind helpers: `src/lib/utils/rewind.js`.
- The leaderboard's players and a player page's career history ship column by column
  (`packRows` in the loader, `unpackRows` in the page; `src/lib/utils/columnar.js`).
- `/lineups` loads the selected size's rows plus every size's counts (`getLineupSizeCounts`), and ships
  them packed (`packLineups` / `unpackLineups` in `src/lib/utils/lineupTransport.js`).
- Supabase schema, column mappings, API data layer, the pipeline publisher, and freshness: `SUPABASE_SCHEMA.md`

## Workflow Notes

- `npm run dev`: local server
- `npm run build`: production build
- `npm run preview`: preview build
- Version policy is **Policy B**: only shipped/runtime behavior changes bump `package.json`'s version.

- Crawl and database load (#945):
  - `/`, `/player/[id]`, `/team/[team]`, `/compare`, `/trajectories`, `/daily`, `/projections`, `/wowy`, `/lineups` and `/api/player/[id]/history` and `/seasons` keep only the query parameters listed in `src/lib/server/queryAllowlist.js`. The leaderboard's own parameters come from `LEADERBOARD_STATE_PARAMS` in `src/lib/utils/leaderboardState.js`. Anything else gets a cached 301 to the stripped URL (`hooks.server.js`). If you add a URL parameter to one of these routes, add it there, or the redirect will drop it.
  - Compare (up to `MAX_COMPARE_PLAYERS`, six) loads each player in the browser from one compact request, `/api/player/[id]/compare` (`apiPlayerCompare`). The payload (`src/lib/utils/compareTransport.js`, `formatVersion` 1) is the latest row at full precision for the cards, Head to Head and the CSV, the chart's columns at four decimals, and games played, and it is the per-player Compare file the static release will serve (#975). A Compare card that charts a new stat must add it to `COMPARE_CHART_COLUMNS`. Adding or removing a player loads only the new one; a player whose load failed is retried when chosen again. Its server load only sets cache headers; never read the database there.
  - Pages that load several player histories fetch them at most `HISTORY_FETCH_CONCURRENCY` (three) at a time (`settleWithConcurrency`): Compare and Career Trajectories.
  - Team logos are the 30 bundled SVGs in `static/logos/<team id>.svg`, cached for a year (`vercel.json`), through `teamLogoUrl` (`src/lib/utils/teamLogos.js`); give a changed logo a new file name. Headshots load straight from the NBA's CDN (`nbaHeadshotUrl`). `/api/img/*` stays only for outside links and ids outside the 30.
  - Trajectories' server load only builds link-preview metadata. Its player names come from `getPlayerNames`, which caches each name per player (`src/lib/server/playerNameCache.js`), so a new combination of IDs reads nothing for players already seen. Never cache by the combination of IDs: there are effectively unlimited combinations. The page is cached at the edge for 24 h.
  - Every Supabase read goes through `src/lib/server/boundedFetch.js`: a 12 s timeout and at most 16 concurrent requests per instance. Player pages and the per-player endpoints are cached at the edge for 24 h. The nightly publish redeploys the site, which refreshes them.
  - Pages and endpoints whose data changes only with a publish use `DAILY_EDGE_CACHE` (24 h at the edge) from `src/lib/server/cacheHeaders.js`; the DPM and WOWY publishes both redeploy the site. Browsers keep `setEdgeCache` data and API responses for five minutes (`BROWSER_MAX_AGE`); HTML documents revalidate, since a document held across a redeploy names script files the new deployment lacks (until Vercel Skew Protection is on). Anything that changes per request or per vote sends its own `no-store` (Elo's `/api/rate/*`).
  - What the edge keeps is settled after rendering (`src/lib/server/edgeCacheGuard.js`, applied in `hooks.server.js`):
    - **Failed:** SvelteKit sends a client navigation whose load threw as HTTP 200 carrying the load's cache headers, so `handleError` marks the request, and it (like any 5xx) goes out `private, no-store`. `handleError` never sees an expected error: throw `error(5xx)` before `setEdgeCache`.
    - **Partial:** a read the page can do without falls back through `.catch(partialFallback(value))`, never a bare `.catch(() => null)` (a test checks the routes). That response is kept at the edge for 5 minutes, not a day. Not `no-store`: a read that failed every time would otherwise take the page's edge cache away entirely.
    - **Documents:** HTML always revalidates in the browser; only data and API responses use `BROWSER_MAX_AGE`.
  - Links preload their code on hover and their data only on tap (`app.html`). The Time Machine strip fetches `/api/history/timeline` only once it is shown (`timeMachineFold` in `src/lib/timeMachineState.svelte.js`), and Ask DARKO loads its data only when opened.
  - A player page's talent percentiles are ranked on the server (`playerPercentiles` in `src/lib/utils/playerPercentiles.js`) against the active list its load already reads. Don't make the browser download the active-player list to rank one player.
  - The MCP route caches the reads that have no cache of their own (`withCachedReads` in `src/lib/server/mcp/cachedSources.js`). Never limit `/mcp` per IP address: Claude and ChatGPT call it from shared addresses.
  - `.github/workflows/site-health.yml` checks the live site hourly from outside Vercel (`scripts/check-site-health.mjs`): the leaderboard, a player page, the active-player API, the assistant endpoint, and freshness from `/api/status`: a status generated in the last 15 minutes, ratings no more than 4 days past their last game day, and a build no more than 4 days old (every nightly publish redeploys; over 36 hours only warns, for days without games). A failed run emails the repo owner. Repository variables tune it: `DARKO_HEALTH_FRESHNESS=off` between seasons, `DARKO_HEALTH_MAX_BUILD_HOURS`, `DARKO_HEALTH_MAX_DATA_DAYS`.
  - Ask DARKO and the Time Machine strip load on first use (`+layout.svelte`): the strip when it unfolds, Ask DARKO when it opens. Their shortcuts (⌘K, Ctrl+K, /) and `openAskDarko`'s `darko:ask` event are handled in the layout so they work before the code arrives; the question reaches the box as `pendingQuery`. A placeholder holds the strip's height until it loads.
  - The player page's trend chart (`TalentTrendChart.svelte`) smooths once per player, metric and view (`trendModel`); a resize only redraws. Its points are drawn on a canvas and placed as one `<image>` where the circles were, so exports keep them; a theme switch redraws them. LOESS (`loess.js`) multiplies its tricube weights rather than calling `Math.pow` (about 12 times faster, identical to three decimals on real careers).
  - The Daily's movers (`packWindows`) and the Scatterplot's players (`packRows`) ship column by column. Leaderboard cells carry a per-column class only for columns in `STYLED_COLUMN_KEYS`; a test fails if a stylesheet targets one that isn't there. The watch star is one `<symbol>` in the layout (`#watch-star-shape`).
  - **Static release (#975 Phase 2.2).** `npm run build` first runs `scripts/static-release/materialize.mjs`: with `DARKO_STATIC_RELEASE_DIR` (a local release) or all five `DARKO_STATIC_R2_*` settings it verifies the release (latest.json's manifest digest; every file's SHA-256, size and name; every manifest reference; and the format this site reads, decoding a sample of careers; any failure fails the build) and writes it to `static/data/` (immutable, a year at the edge, `vercel.json`) plus a small server index (`src/lib/server/release/generated/`, gitignored). With neither, the site reads Supabase as before.
    - The server reads release files from its own deployment's static output (`src/lib/server/release/index.js`, through SvelteKit's `fetch`), never from R2 or the database at request time, and never bundles the careers into a function. `hooks.server.js`'s `init` installs it; the readers (`supabase.js`, `daily.js`, `history.js`, `comps.js`, the status and Compare routes) ask `staticRelease()` (`release/source.js`) first. Keep those files free of `$app/server`, `import.meta.glob` and `release/index.js`: the publisher's exporter imports them under a plain Node harness (a test checks).
    - Release-backed: active players, players index, search (`staticReleaseSearch.js`), leaderboard seasons, standings, win distributions, teams, team pages, lineups, the timeline, latest game date, rating moves and single-game updates, each player's page (panel + profile view), comps, seasons, longevity trajectory, and the history (four decimals) and Compare APIs, active-player longevity (releases from nba_darko#1123 on), and the career chart and link-preview images (the release's trajectory and debut evidence). Still from Supabase: dated (`?asof=`) views, WOWY, The Daily's sparklines, minutes and age records, season games, the About page's totals and rookies, and the MCP tools' histories; those degrade to a partial page when the database is down.
    - The format decoder is `src/lib/utils/staticReleaseFormat.js` (the publisher's `static_release_views.mjs`). `/api/status` reports `data_source` (`static` or `supabase`), `release_id` and `static_read` (a fresh read of a release file through the same fetch, which on Vercel goes over the network to the site's own origin; `site-health.yml` fails when it does); with a release built in, `ratings_through` is that release's cutoff, never the database's. The server reads Supabase with `SUPABASE_SERVER_KEY` when set (else the anon key), so the anon role's reads can be revoked later.
  - `static/robots.txt` keeps general crawlers off `/api/` (except `/api/charts/`), `/mcp`, `/compare` and the `asof`/`ids` URL variants. Link-preview bots may fetch anything.
- App is read-only for analytics tables (`player_ratings`, `players`, `season_sim`, `win_distribution`). The Elo voting feature (`elo_ratings`, `elo_votes` tables) is the exception — it performs writes via `/api/rate/vote`.
- Every Postgres function is a migration in `supabase/migrations/`; the publisher never defines one. **Never make a database object depend on a table the publisher replaces** (`player_ratings`, `lineup_ratings`, `season_calendar`, `rating_frames`, `player_comps`, `player_seasons`, `game_updates`, `rating_moves`). Each publish drops them with a plain `DROP TABLE`, so a view, a foreign key, a rule, a policy or constraint trigger on another table that reads one, a function or column of its row type or an array of it (`returns setof public.player_ratings`), or a `BEGIN ATOMIC` function that reads one makes every later publish fail and roll back. Write string-bodied (`as $function$ ... $function$`) `language sql` or `plpgsql` functions that return a scalar, `jsonb`, `setof record` or `table(...)` with explicit columns. An index, trigger, policy or grant a migration adds to one of those tables is lost at its next replacement. Run `npm run migrations:replay` before applying a migration; it fails, naming it, on such a dependent of any of the eight. Details: `SUPABASE_SCHEMA.md` (Ownership) and `DEPLOY.md`.

## MCP Servers
You have access to:
- **Svelte MCP**: Use to look up Svelte 5 runes, SvelteKit APIs, routing, load functions
- **Supabase MCP**: Use to inspect the database schema, list tables, check migrations
- **Vercel MCP**: Use to check deployment logs and look up Vercel docs
