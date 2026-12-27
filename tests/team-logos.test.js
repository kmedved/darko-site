import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

import { NBA_TEAMS } from '../src/lib/utils/teamAbbreviations.js';
import { teamLogoUrl } from '../src/lib/utils/teamLogos.js';
import { nbaHeadshotUrl } from '../src/lib/utils/headshots.js';

const root = (path) => new URL(`../${path}`, import.meta.url);

test('the 30 teams use their bundled logo; other ids fall back to the proxy; no id, no logo', () => {
    assert.equal(NBA_TEAMS.length, 30);
    for (const { id } of NBA_TEAMS) {
        assert.equal(teamLogoUrl(id), `/logos/${id}.svg`);
        assert.equal(teamLogoUrl(String(id)), `/logos/${id}.svg`);
        const svg = readFileSync(root(`static/logos/${id}.svg`), 'utf8');
        assert.match(svg.slice(0, 300), /<svg/, `${id} is an SVG`);
        assert.doesNotMatch(svg, /<script|javascript:|\son[a-z]+=/i, `${id} has no script`);
    }
    assert.equal(readdirSync(root('static/logos')).length, 30);
    assert.equal(teamLogoUrl(1610612999), '/api/img/logo/1610612999');
    for (const missing of [null, undefined, 0, -999, 'abc', 1.5]) assert.equal(teamLogoUrl(missing), null, String(missing));
});

test('bundled logos are cached for a year, and pages no longer build proxy logo URLs', () => {
    const vercel = JSON.parse(readFileSync(root('vercel.json'), 'utf8'));
    const rule = vercel.headers.find((entry) => entry.source === '/logos/(.*)');
    assert.ok(rule);
    assert.ok(rule.headers.some((h) => h.key === 'Cache-Control' && h.value === 'public, max-age=31536000, immutable'));
    for (const path of [
        'src/routes/+page.svelte', 'src/routes/teams/+page.svelte', 'src/routes/standings/+page.svelte',
        'src/routes/lineups/+page.svelte', 'src/routes/lab/+page.svelte', 'src/routes/longevity/+page.svelte',
        'src/routes/projections/+page.svelte', 'src/routes/props/+page.svelte', 'src/routes/wowy/+page.svelte', 'src/lib/components/AskDarko.svelte',
        'src/lib/components/WinRangesChart.svelte', 'src/lib/components/TeamDetailView.svelte'
    ]) {
        const source = readFileSync(root(path), 'utf8');
        assert.doesNotMatch(source, /\/api\/img\/logo\/|cdn\.nba\.com\/logos/, path);
        assert.match(source, /teamLogos\.js/, path);
    }
    // The dark-theme edge applies to the bundled files too.
    assert.match(readFileSync(root('src/app.css'), 'utf8'), /img\[src\^='\/logos\/'\]/);
    assert.ok(existsSync(root('src/routes/api/img/[type]/[id]/+server.js')), 'the proxy stays for outside links');
});

test('leaderboard headshots load from the NBA CDN, as player pages do', () => {
    assert.equal(nbaHeadshotUrl(2544), 'https://cdn.nba.com/headshots/nba/latest/260x190/2544.png');
    assert.equal(nbaHeadshotUrl('0'), null);
    const board = readFileSync(root('src/routes/+page.svelte'), 'utf8');
    assert.match(board, /return nbaHeadshotUrl\(player\?\.nba_id\);/);
    assert.doesNotMatch(board, /\/api\/img\/headshot\//);
});
