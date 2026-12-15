import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { careerGames, formatHeight } from '../src/lib/utils/playerProfile.js';
import {
    LOWER_IS_BETTER,
    percentileAmong,
    SKILL_FIELDS,
    SKILL_LABELS,
    SKILL_METRICS,
    withSkillRates
} from '../src/lib/utils/playerSkills.js';
import {
    PERCENTILE_GROUPS,
    PERCENTILE_METRICS,
    PERCENTILE_PRESETS,
    playerPercentiles,
    selectedPercentiles
} from '../src/lib/utils/playerPercentiles.js';

const read = (file) => fs.readFile(path.resolve(process.cwd(), file), 'utf8');
const near = (a, b) => Math.abs(a - b) < 1e-9;

test("the prototype's ten skills, each named for the skill", () => {
    assert.equal(SKILL_METRICS.length, 10);
    assert.deepEqual(Object.keys(SKILL_LABELS).sort(), [...SKILL_METRICS].sort());
    assert.equal(SKILL_LABELS.x_blk_100, 'Rim protection (blk per 100)');
    assert.ok(LOWER_IS_BETTER.has('tov_pct') && LOWER_IS_BETTER.size === 1);
});

test('true shooting and turnovers per play come from the per-100 projections', () => {
    const row = withSkillRates({ x_pts_100: 38.1, x_fga_100: 26.0, x_fta_100: 9.8, x_tov_100: 4.4 });
    const trueShots = 26.0 + 0.44 * 9.8;
    assert.ok(near(row.ts_pct, 38.1 / (2 * trueShots)));
    assert.ok(near(row.tov_pct, 4.4 / (trueShots + 4.4)));
    // Missing inputs leave the rates empty instead of zero.
    assert.deepEqual(withSkillRates({ x_pts_100: 20 }), { x_pts_100: 20, ts_pct: null, tov_pct: null });
    assert.equal(withSkillRates(null), null);
});

test('percentiles: the share of the position a player beats; fewer turnovers beat more', () => {
    const values = [1, 2, 3, 4];
    assert.equal(percentileAmong(3.5, values, 'x_blk_100'), 75);
    assert.equal(percentileAmong(1.5, values, 'tov_pct'), 75);
    assert.equal(percentileAmong(null, values, 'x_blk_100'), null);
    assert.equal(percentileAmong(2, [], 'x_blk_100'), null);
});

test('height in feet and inches, and career games from the season table', () => {
    assert.equal(formatHeight(82), `6'10"`);
    assert.equal(formatHeight('88'), `7'4"`);
    assert.equal(formatHeight(null), null);
    assert.deepEqual(
        careerGames([
            { games: 70, playoff_games: 7 },
            { games: '65', playoff_games: 0 },
            { games: null, playoff_games: null }
        ]),
        { regular: 135, playoffs: 7 }
    );
});

test('the player page ranks skills, offers the presets, and names size and games', async () => {
    const [page, views, chart, board, shinyCss] = await Promise.all([
        read('src/routes/player/[nbaId]/+page.svelte'),
        read('src/lib/server/playerViews.js'),
        read('src/lib/components/TalentPercentilesChart.svelte'),
        read('src/routes/+page.svelte'),
        read('src/shiny-view.css')
    ]);
    // Every skill input is in the API's percentiles view of the active players.
    const percentilesView = views.match(/percentiles: \[([\s\S]*?)\]/)[1];
    for (const field of SKILL_FIELDS) assert.match(percentilesView, new RegExp(`'${field}'`), field);

    assert.deepEqual(PERCENTILE_PRESETS.skills, [...SKILL_METRICS]);
    // The Ratings button is the Ratings group, and it is what the chart opens on.
    assert.equal(PERCENTILE_GROUPS[0].label, 'Ratings');
    assert.deepEqual(PERCENTILE_PRESETS.ratings, ['dpm', 'o_dpm', 'd_dpm', 'on_off_dpm', 'bayes_rapm_total']);
    assert.match(page, /let selectedPercentileMetrics = \$state\(\[\.\.\.PERCENTILE_PRESETS\.ratings\]\);/);
    // The server ranks the player (#945); the page only picks the chosen metrics.
    assert.match(page, /const percentileValues = \$derived\(data\.percentiles \?\? null\);/);
    assert.match(page, /selectedPercentiles\(percentileValues, selectedPercentileMetrics\)/);
    assert.doesNotMatch(page, /apiActivePlayers/);
    assert.match(page, /rawValues=\{skillInfo\}\s*labels=\{SKILL_LABELS\}/);
    assert.match(chart, /return labels\[metric\] \?\? getMetricDisplayLabel\(metric\);/);
    assert.match(page, /const since = Number\(playerInfo\.rookie_season\) < 1997 \? ' since 1996-97' : '';/);
    // The Shiny view's sidebar scrolls when its controls outgrow the window, and its items keep
    // their height instead of shrinking to fit.
    assert.match(shinyCss, /max-height: calc\(100dvh - var\(--nav-sticky-offset\) - 48px\);\s*overflow-y: auto;/);
    assert.match(shinyCss, /\.player-profile-page \.profile-sidebar > \* \{\s*flex-shrink: 0;/);

    // The leaderboard shows age under the name, beside the position.
    // On a phone the team leads that line, in place of the Team column.
    assert.match(board, /<small>\{#if player\.team_name\}<span class="player-team-inline">\{teamAbbr\(player\.team_name\)\}[\s\S]*?<\/span>\{\/if\}\{positionAndAge\(player\)\}<\/small>/);
});

test('the server ranks a player among his peer group on every metric the picker offers (#945)', () => {
    const guard = (id, dpm, extra = {}) => ({ nba_id: id, position: 'G', dpm, x_fga_100: 20, x_fta_100: 5, x_pts_100: 25, x_tov_100: 3, ...extra });
    const active = [
        guard(1, 1),
        guard(2, 2),
        guard(3, 3, { x_tov_100: 1 }),
        guard(4, 4),
        { nba_id: 9, position: 'C', dpm: 99, x_tov_100: 0 }
    ];
    const ranks = playerPercentiles(guard(5, 3.5, { x_tov_100: 2 }), active);
    // Among the four guards only; the center's 99 doesn't count.
    assert.equal(ranks.dpm, 75);
    // Fewer turnovers per play is better: three of four guards turn it over more.
    assert.equal(ranks.tov_pct, 75);
    // No value for the player (or none among peers) leaves the metric out, not at the 0th.
    assert.equal('bayes_rapm_total' in ranks, false);
    assert.ok(Object.keys(ranks).every((metric) => PERCENTILE_METRICS.includes(metric)));

    // Without an active list there is nothing to rank against, and the page says so.
    assert.equal(playerPercentiles(guard(5, 3.5), []), null);
    assert.equal(playerPercentiles(null, active), null);
    // A player whose group has no active peers still gets a (blank) chart.
    assert.deepEqual(playerPercentiles({ position: 'F', dpm: 1 }, [{ position: 'G', dpm: 0 }]), {});
});

test('the chart shows the chosen metrics in the order chosen, skipping ones without a rank', () => {
    const values = { dpm: 90, o_dpm: 0, d_dpm: 40 };
    assert.deepEqual(selectedPercentiles(values, ['d_dpm', 'dpm', 'bayes_rapm_total', 'o_dpm']), [
        { metric: 'd_dpm', value: 40 },
        { metric: 'dpm', value: 90 },
        { metric: 'o_dpm', value: 0 }
    ]);
    assert.deepEqual(selectedPercentiles(null, ['dpm']), []);
});

test('the player page load sends the percentiles with the page', async () => {
    const server = await read('src/routes/player/[nbaId]/+page.server.js');
    assert.match(server, /percentiles: playerPercentiles\(displayedPlayer, await active\)/);
});
