import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { canonicalUrl, leaderboardDescription, playerDescription } from '../src/lib/utils/pageMeta.js';
import { NIGHTLY_PAGES, OTHER_PAGES, sitemapXml } from '../src/lib/utils/sitemap.js';
import { RESEARCH_POSTS } from '../src/lib/utils/research.js';

const NOW = new Date('2026-12-25T12:00:00Z');
const active = {
    nba_id: 203999, player_name: 'Nikola Jokić', active_roster: 1, season: 2027, date: '2026-12-26', dpm: 8.31, o_dpm: 6.5, d_dpm: 1.81
};

test('a page has one canonical address, and a team only one', () => {
    assert.equal(canonicalUrl('/player/203999'), 'https://www.darko.app/player/203999');
    assert.equal(canonicalUrl('/team/Boston%20Celtics', 'Boston Celtics'), 'https://www.darko.app/team/BOS');
    assert.equal(canonicalUrl('/standings/Boston%20Celtics', 'Boston Celtics'), 'https://www.darko.app/team/BOS');
});

test("a player's description carries his rating and the date it is from", () => {
    // The last game in the ratings, not his row's date, which is his next game.
    assert.match(playerDescription(active, '2026-12-23', NOW), /^Nikola Jokić's latest DARKO DPM is \+8\.3 \(offense \+6\.5, defense \+1\.8\), as of December 23, 2026\. /);
    assert.doesNotMatch(playerDescription(active, null, NOW), /as of/);
    const past = { ...active, player_name: 'Larry Bird', active_roster: 0, season: 1992, date: '1992-05-17' };
    assert.match(playerDescription(past, '2026-12-23', NOW), /^Larry Bird's final DARKO DPM was \+8\.3 .*, as of May 17, 1992\. /);
    assert.doesNotMatch(playerDescription({ player_name: 'No Rating' }, '2026-12-23', NOW), /DPM/);
});

test('only a dated board names its leaders', () => {
    const board = [active, { ...active, player_name: 'B', dpm: 7 }, { ...active, player_name: 'C', dpm: 6 }];
    assert.match(leaderboardDescription(board, '2026-12-23'), /through games of December 23, 2026: Nikola Jokić \(\+8\.3\), B \(\+7\.0\) and C \(\+6\.0\)\.$/);
    assert.doesNotMatch(leaderboardDescription(board, null), /leaders/);
});

test('the sitemap lists every page crawlers may open, once', () => {
    const pages = [];
    const walk = (dir, route) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) walk(path.join(dir, entry.name), `${route}/${entry.name}`);
            else if (entry.name === '+page.svelte' && !route.includes('[')) pages.push(route || '/');
        }
    };
    walk('src/routes', '');
    const listed = [...NIGHTLY_PAGES, ...OTHER_PAGES, ...RESEARCH_POSTS.map((post) => `/research/${post.slug}`), '/compare'];
    assert.deepEqual(listed.sort(), pages.sort());

    const xml = sitemapXml({ players: [active, { nba_id: 1449, dpm: null }], ratingsThrough: '2026-12-23' });
    assert.match(xml, /<loc>https:\/\/www\.darko\.app\/player\/203999<\/loc><lastmod>2026-12-23<\/lastmod>/);
    assert.match(xml, /<loc>https:\/\/www\.darko\.app\/player\/1449<\/loc><\/url>/);
    assert.equal(xml.match(/\/team\/[A-Z]{3}</g).length, 30);
    assert.doesNotMatch(xml, /\/compare</);
    assert.match(fs.readFileSync('static/robots.txt', 'utf8'), /^Sitemap: https:\/\/www\.darko\.app\/sitemap\.xml$/m);
});

test("the pick column says it is the team's own slot, before trades and swaps", () => {
    for (const file of ['src/routes/standings/+page.svelte', 'src/lib/utils/csvPresets.js', 'src/lib/components/TeamDetailView.svelte']) {
        const source = fs.readFileSync(file, 'utf8');
        assert.match(source, /Own draft position before trades\/swaps/, file);
        assert.doesNotMatch(source, /E\[Pick\]|Expected pick/, file);
    }
    // The table's header is short, so the board fits a 1280px window; its hint has the full wording.
    assert.match(fs.readFileSync('src/routes/standings/+page.svelte', 'utf8'), /label: 'Own pick',\s*hint: "Own draft position before trades\/swaps:/);
});
