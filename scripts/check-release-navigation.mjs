// Acceptance check for the static release in the browser (#975 Phase 2.2b). Drives a real Chrome over
// the DevTools protocol against a site built with a release and proves:
//   1. Profile -> Compare -> Trajectories (client-side navigation) fetches each player's career file
//      /data/h/<id>.<hash8>.json exactly once, and never the history/compare/search APIs;
//   2. the search box and Ask DARKO search the release's index in the browser (no /api/search-players),
//      with retired players' latest DPM (Jordan) and WOWY-only careers in Trajectories;
//   3. hovering a player link preloads his career file before the click;
//   4. a tab whose release files are gone after a newer deploy (404 + a different /release.json)
//      reloads once onto the new release, and never loops.
// Usage: node scripts/check-release-navigation.mjs http://localhost:4173 [path-to-chrome]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = (process.argv[2] || 'http://localhost:4173').replace(/\/$/, '');
const chromePath = process.argv[3] || process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profileDir = mkdtempSync(join(tmpdir(), 'darko-release-nav-'));
const port = 9300 + Math.floor(Math.random() * 400);
const chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${profileDir}`, `--remote-debugging-port=${port}`, '--window-size=1400,1800', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };

let ws;
try {
    let target = null;
    for (let i = 0; i < 60 && !target; i++) {
        await sleep(250);
        target = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((list) => list.find((t) => t.type === 'page')).catch(() => null);
    }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done) => ws.addEventListener('open', done, { once: true }));
    let id = 0;
    const pending = new Map();
    const listeners = [];
    ws.addEventListener('message', (event) => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
        if (message.method) for (const listener of listeners) listener(message);
    });
    const send = (method, params = {}) => new Promise((done) => { const i = ++id; pending.set(i, done); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const waitFor = async (expression, label, timeout = 20_000) => {
        const until = Date.now() + timeout;
        while (Date.now() < until) { if (await evaluate(expression).catch(() => false)) return true; await sleep(150); }
        check(false, `timed out waiting for ${label}`);
        return false;
    };
    const requests = [];
    let loads = 0;
    listeners.push((message) => {
        if (message.method === 'Network.requestWillBeSent') requests.push(new URL(message.params.request.url).pathname);
        if (message.method === 'Page.loadEventFired') loads += 1;
    });
    const count = (pattern) => requests.filter((path) => pattern.test(path)).length;
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: false });
    await send('Page.enable');
    await send('Runtime.enable');

    // 1. Profile -> Compare -> Trajectories
    await send('Page.navigate', { url: `${origin}/player/2544` });
    await waitFor(`!!document.querySelector('.trend-chart-container svg image.trend-points')`, 'the profile chart from the release');
    check(count(/^\/data\/h\/2544\./) === 1, `profile loaded LeBron's career file once (${count(/^\/data\/h\/2544\./)})`);
    await evaluate(`document.querySelector('a[href="/compare?ids=2544"]').click()`);
    await waitFor(`document.querySelectorAll('.player-card').length === 1`, 'Compare with LeBron');
    await evaluate(`document.querySelector('a.compare-careers').click()`);
    await waitFor(`location.pathname === '/trajectories' && /LeBron James/.test(document.body.innerText)`, 'Trajectories with LeBron');
    await sleep(1500);
    check(count(/^\/data\/h\/2544\./) === 1, `Profile -> Compare -> Trajectories: LeBron's career file fetched once in all (${count(/^\/data\/h\/2544\./)})`);
    check(count(/^\/data\/s\/2544\./) === 1, `Compare read his small snapshot file once (${count(/^\/data\/s\/2544\./)})`);
    check(count(/^\/api\/player\//) === 0, `no history or Compare API requests (${count(/^\/api\/player\//)})`);
    check(loads === 1, `one full page load; the rest were client-side navigations (${loads})`);

    // 2. Local search: the Trajectories search box (WOWY-only careers too) and Ask DARKO
    const pointer = await fetch(`${origin}/release.json`).then((r) => r.json());
    const client = await fetch(`${origin}/data/${pointer.client}`).then((r) => r.json());
    const index = await fetch(`${origin}/data/${client.search}`).then((r) => r.json());
    const ratedIds = new Set(index.players.values[index.players.keys.indexOf('nba_id')]);
    const wowyIds = index.wowyPlayers.values[index.wowyPlayers.keys.indexOf('nba_id')];
    const wowyNames = index.wowyPlayers.values[index.wowyPlayers.keys.indexOf('player_name')];
    const wowyOnly = wowyIds.map((nbaId, i) => [nbaId, wowyNames[i]]).find(([nbaId, name]) => nbaId < 0 && !ratedIds.has(nbaId) && /^[A-Za-z .'-]{6,}$/.test(name ?? ''));
    const typeInto = async (selector, text) => {
        await evaluate(`(() => { const input = document.querySelector('${selector}'); input.focus(); input.select?.(); return true; })()`);
        await send('Input.insertText', { text });
    };
    const searchBefore = count(/^\/data\/search-index\./);
    await typeInto('.search-input', 'Michael Jordan');
    await waitFor(`[...document.querySelectorAll('.search-result-item')].some((row) => /Michael Jordan/.test(row.innerText) && /\\+1\\.4/.test(row.innerText))`, 'the search box listing Michael Jordan at +1.4');
    // Trajectories offers WOWY-only careers when a WOWY metric is selected.
    await evaluate(`(() => { const select = document.querySelector('#talent-type'); select.value = 'wowy_rapm'; select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await waitFor(`document.querySelector('#talent-type').value === 'wowy_rapm' && !!document.querySelector('.search-input')`, 'the WOWY RAPM metric');
    await typeInto('.search-input', wowyOnly[1]);
    await waitFor(`[...document.querySelectorAll('.search-result-item')].some((row) => row.innerText.includes(${JSON.stringify(wowyOnly[1])}))`, `Trajectories search finding WOWY-only ${wowyOnly[1]} (${wowyOnly[0]})`);
    await evaluate(`window.dispatchEvent(new CustomEvent('darko:ask', { detail: { query: 'Michael Jordan' } }))`);
    await waitFor(`[...document.querySelectorAll('.ask-option')].some((option) => /Michael Jordan/.test(option.innerText))`, 'Ask DARKO listing Michael Jordan');
    check(count(/^\/api\/search-players/) === 0, `search box and Ask DARKO made no /api/search-players request (${count(/^\/api\/search-players/)})`);
    check(count(/^\/data\/search-index\./) - searchBefore === 1, `the release's search index downloaded once for all three searches (${count(/^\/data\/search-index\./) - searchBefore})`);
    check(Boolean(wowyOnly), `the release's index has WOWY-only careers (e.g. ${wowyOnly?.[1]}, ${wowyOnly?.[0]})`);

    // 3. Hover preloading: resting on a player link fetches his career before any click
    await send('Page.navigate', { url: `${origin}/` });
    await waitFor(`document.querySelectorAll('a.player-link[href^="/player/"]').length > 10`, 'the leaderboard');
    const hoverId = await evaluate(`document.querySelectorAll('a.player-link[href^="/player/"]')[7].getAttribute('href').split('/')[2]`);
    const box = await evaluate(`(() => { const r = document.querySelectorAll('a.player-link[href^="/player/"]')[7].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
    await sleep(800);
    check(count(new RegExp(`^/data/h/${hoverId}\\.`)) === 1, `hovering player ${hoverId}'s link preloaded his career file (${count(new RegExp(`^/data/h/${hoverId}\\.`))})`);

    // 4. A newer deploy: this tab's files are gone and /release.json names another release
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/data/h/201939.*' }, { urlPattern: '*/release.json' }] });
    listeners.push((message) => {
        if (message.method !== 'Fetch.requestPaused') return;
        const url = message.params.request.url;
        const body = url.endsWith('/release.json') ? Buffer.from(JSON.stringify({ releaseId: 'a-newer-release' })).toString('base64') : Buffer.from('gone').toString('base64');
        send('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: url.endsWith('/release.json') ? 200 : 404, body });
    });
    const loadsBefore = loads;
    await send('Page.navigate', { url: `${origin}/compare?ids=2544,201939` });
    await sleep(6000);
    check(loads - loadsBefore === 2, `a missing release file reloaded the tab onto the new release once, then stopped (${loads - loadsBefore - 1} reload)`);
    check(await evaluate(`/could not be loaded/.test(document.body.innerText)`), 'with the file still missing after that one reload, Compare names the player it could not load');
} catch (error) {
    failures.push(error.message);
    console.log(`FAIL ${error.stack}`);
} finally {
    ws?.close();
    chrome.kill();
    await sleep(300);
    try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Chrome may still hold its profile */ }
}
console.log(failures.length ? `${failures.length} FAILED` : 'all release navigation checks passed');
process.exit(failures.length ? 1 : 0);
