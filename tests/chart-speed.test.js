import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import { loess } from '../src/lib/utils/loess.js';
import { packRows, packWindows, unpackRows, unpackWindows } from '../src/lib/utils/columnar.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// The smoother as it was, with Math.pow, to hold the faster weights to it.
function powLoess(xVals, yVals, bandwidth) {
    const n = xVals.length;
    const k = Math.min(n, Math.max(2, Math.ceil(bandwidth * n)));
    const smoothed = new Array(n);
    let start = 0;
    for (let i = 0; i < n; i++) {
        const xi = xVals[i];
        while (start + k < n && xVals[start + k] - xi < xi - xVals[start]) start += 1;
        if (start < i - k + 1) start = i - k + 1;
        const end = start + k - 1;
        const maxDist = Math.max(Math.abs(xVals[start] - xi), Math.abs(xVals[end] - xi)) || 1;
        let sumW = 0, sumWx = 0, sumWy = 0, sumWxx = 0, sumWxy = 0;
        for (let j = start; j <= end; j++) {
            const u = Math.abs(xVals[j] - xi) / (maxDist * 1.001);
            const w = u < 1 ? Math.pow(1 - Math.pow(u, 3), 3) : 0;
            sumW += w; sumWx += w * xVals[j]; sumWy += w * yVals[j]; sumWxx += w * xVals[j] * xVals[j]; sumWxy += w * xVals[j] * yVals[j];
        }
        const denom = sumW * sumWxx - sumWx * sumWx;
        smoothed[i] = Math.abs(denom) < 1e-10
            ? (sumW > 0 ? sumWy / sumW : yVals[i])
            : (sumWxx * sumWy - sumWx * sumWxy) / denom + ((sumW * sumWxy - sumWx * sumWy) / denom) * xi;
    }
    return smoothed;
}

test('LOESS with multiplied weights matches the Math.pow version to display precision', () => {
    // A long career's dates (ms since 1970, with off-season gaps) and a DPM-like walk.
    let seed = 11;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const xs = [];
    const ys = [];
    let t = Date.UTC(2003, 9, 28);
    let v = -1;
    for (let i = 0; i < 2_183; i++) {
        t += (i % 82 === 81 ? 150 : 2) * 86_400_000;
        v += (random() - 0.5) * 0.4;
        xs.push(t);
        ys.push(v);
    }
    for (const bandwidth of [0.15, 0.25, 0.35]) {
        const fast = loess(xs, ys, bandwidth);
        const slow = powLoess(xs, ys, bandwidth);
        let worst = 0;
        for (let i = 0; i < xs.length; i++) worst = Math.max(worst, Math.abs(fast[i] - slow[i]));
        assert.ok(worst < 1e-8, `max difference ${worst}`);
        assert.ok(fast.every((value, i) => value.toFixed(3) === slow[i].toFixed(3)), 'no value changes at three decimals');
    }
    assert.deepEqual(loess([], [], 0.3), []);
    assert.deepEqual(loess([1], [5], 0.3), [5]);
});

test('the trend chart smooths once per player, metric and view, and draws its points as one image', () => {
    const chart = read('src/lib/components/TalentTrendChart.svelte');
    assert.match(chart, /const trendModel = \$derived\.by\(\(\) => \{/);
    assert.equal((chart.match(/loess\(xNumeric, yVals, bandwidth\)/g) ?? []).length, 1, 'LOESS only in the model');
    assert.match(chart, /const model = trendModel;/);
    assert.doesNotMatch(chart, /join\('circle'\)/);
    assert.match(chart, /function drawPoints\(g, points,/);
    assert.match(chart, /context\.arc\(/);
    assert.match(chart, /\.append\('image'\)[\s\S]{0,300}canvas\.toDataURL\('image\/png'\)/);
    // A resize redraws without smoothing again; a theme switch redraws the points' colour.
    assert.match(chart, /withResizeObserver\(\{ element: containerEl, onResize: renderChart \}\)/);
    assert.match(chart, /attributeFilter: \['data-theme'\]/);
});

test('the Daily’s movers and the Scatterplot’s players ship column by column', () => {
    const windows = {
        7: { start: '2026-12-08', end: '2026-12-15', rows: [{ id: 1, name: 'A', delta: 0.5 }, { id: 2, name: 'B', delta: null }] },
        season: { start: '2026-10-20', end: '2026-12-15', rows: [] }
    };
    const packed = JSON.parse(JSON.stringify(packWindows(windows)));
    assert.deepEqual(packed['7'].rows.keys, ['id', 'name', 'delta']);
    assert.deepEqual(unpackWindows(packed), windows);
    assert.deepEqual(unpackWindows(undefined), {});
    const players = [{ nba_id: 1, dpm: 2.5 }, { nba_id: 2, dpm: null }];
    assert.deepEqual(unpackRows(JSON.parse(JSON.stringify(packRows(players)))), players);

    assert.match(read('src/routes/daily/+page.server.js'), /windows: packWindows\(byWindow\)/);
    assert.match(read('src/routes/daily/+page.svelte'), /const windows = \$derived\(unpackWindows\(data\.windows\)\);/);
    assert.match(read('src/routes/scatterplot/+page.server.js'), /players: packRows\(projectPlayers\(/);
    assert.match(read('src/routes/scatterplot/+page.svelte'), /const players = \$derived\(unpackRows\(data\.players\)\);/);
});

test('every leaderboard cell class a stylesheet uses is still on the cells', () => {
    const board = read('src/routes/+page.svelte');
    const styled = board.match(/const STYLED_COLUMN_KEYS = new Set\(\[([^\]]*)\]\)/)[1].match(/'([a-z0-9_]+)'/g).map((key) => key.slice(1, -1).replaceAll('_', '-'));
    // Classes the page adds by column type, and the trend cell's own.
    const typed = ['rank', 'player', 'team', 'num', 'trend', 'drawn'];
    const sources = ['src/routes/+page.svelte', 'src/app.css', 'src/shiny-view.css'];
    for (const file of readdirSync(new URL('../src/lib/components', import.meta.url))) if (file.endsWith('.svelte')) sources.push(`src/lib/components/${file}`);
    for (const path of sources) {
        for (const [, name] of read(path).matchAll(/\.leaderboard-cell--([a-z0-9-]+)/g)) {
            assert.ok(typed.includes(name) || styled.includes(name), `${path} styles .leaderboard-cell--${name}, which no cell carries`);
        }
    }
});

test('the watch star is drawn once and reused on every row', () => {
    assert.match(read('src/lib/components/WatchStar.svelte'), /<use href="#watch-star-shape" \/>/);
    assert.match(read('src/routes/+layout.svelte'), /<symbol id="watch-star-shape" viewBox="0 0 16 16">/);
    assert.match(read('src/lib/components/WatchStar.svelte'), /\.watch-star\.watched svg \{\s*fill: currentColor;/);
});
