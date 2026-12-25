// External uptime and freshness check for darko.app, run hourly by .github/workflows/site-health.yml
// (independent of Vercel's own observability). Exits 1, which fails the run and emails the repo
// owner, when a page is down or the data is stale. Usage: node scripts/check-site-health.mjs [origin]
import { appendFileSync } from 'node:fs';
import { freshnessProblems, freshnessWarnings, limitsFromEnv } from './site-health.mjs';

const origin = (process.argv[2] || 'https://www.darko.app').replace(/\/$/, '');
const USER_AGENT = 'darko-site-health/1.0 (+https://github.com/kmedved/darko-site)';
const results = [];
const warnings = [];

async function check(name, run) {
    const started = Date.now();
    try {
        const detail = await run();
        results.push({ name, ok: true, detail: detail ?? '', ms: Date.now() - started });
    } catch (error) {
        results.push({ name, ok: false, detail: error?.message || String(error), ms: Date.now() - started });
    }
}

async function get(path, { accept = '*/*' } = {}) {
    const response = await fetch(origin + path, { headers: { 'user-agent': USER_AGENT, accept }, signal: AbortSignal.timeout(30_000) });
    if (response.status !== 200) throw new Error(`${path} answered HTTP ${response.status}`);
    return response;
}

await check('Leaderboard page', async () => {
    const html = await (await get('/')).text();
    if (!html.includes('DARKO')) throw new Error('/ is missing its content');
});

await check('Player page', async () => {
    const html = await (await get('/player/203999')).text();
    if (!/Nikola Joki/.test(html)) throw new Error('/player/203999 is missing the player');
});

await check('Active players API', async () => {
    const rows = await (await get('/api/active-players?view=search', { accept: 'application/json' })).json();
    if (!Array.isArray(rows) || rows.length < 300) throw new Error(`expected 300+ active players, got ${Array.isArray(rows) ? rows.length : typeof rows}`);
    return `${rows.length} players`;
});

await check('Assistant endpoint (MCP)', async () => {
    const response = await fetch(origin + '/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': USER_AGENT },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'darko-site-health', version: '1.0.0' } } }),
        signal: AbortSignal.timeout(30_000)
    });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`/mcp answered HTTP ${response.status}`);
    const line = text.startsWith('{') ? text : text.split('\n').find((entry) => entry.startsWith('data: '))?.slice(6);
    const name = line ? JSON.parse(line)?.result?.serverInfo?.name : null;
    if (name !== 'DARKO') throw new Error('/mcp did not identify itself as DARKO');
});

await check('Data freshness', async () => {
    const status = await (await get('/api/status', { accept: 'application/json' })).json();
    const limits = limitsFromEnv();
    const problems = freshnessProblems(status, limits);
    warnings.push(...freshnessWarnings(status, limits));
    if (problems.length > 0) throw new Error(problems.join(' '));
    const source = status.data_source === 'static' ? `static release ${status.release_id}` : `${status.data_source ?? 'unknown'} data`;
    return `ratings through ${status.ratings_through}, built ${status.built_at}, ${source}${limits.freshness ? '' : ' (age limits off)'}${limits.requireStatic ? ' (static required)' : ''}`;
});

const lines = [`DARKO site health: ${origin}`, '', '| Check | Result | Time | Detail |', '| --- | --- | --- | --- |'];
for (const { name, ok, detail, ms } of results) lines.push(`| ${name} | ${ok ? 'ok' : 'FAILED'} | ${ms} ms | ${String(detail).replaceAll('|', '/')} |`);
for (const warning of warnings) {
    lines.push('', `Warning: ${warning}`);
    // A GitHub annotation on the run, without failing it (no email).
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=DARKO site health::${warning}`);
}
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
process.exit(results.every((result) => result.ok) ? 0 : 1);
