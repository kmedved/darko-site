// Checks the server's reads of its own static release files the way Vercel runs them (#975). On
// Vercel, SvelteKit's fetch of a static asset is a network request back to the site, so on a
// protected Preview it meets Deployment Protection; `vite preview` and `dev` read the files from disk
// and never take that path. This runs the built adapter-vercel functions (.vercel/output) behind a
// small stand-in for a protected deployment: static files and pages are served only to requests with
// the SSO cookie (`_vercel_jwt=ok`) or the bypass header (`x-vercel-protection-bypass: bypass-ok`);
// anything else gets a 302 to a login URL or an HTML login page. Like Skew Protection, it sends a
// /data/ request pinned to another deployment (the `x-deployment-id` header, else a `__vdpl` cookie)
// there, where none of this release's files exist: a 404. Every /data/ request the functions make
// is recorded, with the credentials and deployment pin it carried.
//
// Usage, after a build with a release (DARKO_STATIC_RELEASE_DIR=... npm run build):
//   node scripts/check-vercel-self-fetch.mjs [.vercel/output]
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CREDENTIAL = { cookie: '_vercel_jwt=ok', bypass: 'bypass-ok' };
// A visitor whose tab was opened on the previous deployment carries Skew Protection's cookie for it.
const OLD_DEPLOYMENT_COOKIE = '__vdpl=dpl_old';
const LOGIN = '/__vercel-login';
// The stand-in listens on loopback only.
const HOST = '127.0.0.1';

if (process.argv[2] === '--serve') serve(...process.argv.slice(3));
else await main(resolve(process.argv[2] || '.vercel/output'));

// The stand-in: `gate` is all (pages and files), data (only /data/), or none; `answer` is redirect or
// html; `vercelEnv` is what the functions see as VERCEL_ENV.
async function serve(out, gate, answer, vercelEnv, log) {
    Object.assign(process.env, { VERCEL: '1', VERCEL_ENV: vercelEnv });
    const config = JSON.parse(readFileSync(join(out, 'config.json'), 'utf8'));
    const routes = config.routes.slice(config.routes.findIndex((r) => r.handle === 'filesystem') + 1).filter((r) => r.src && r.dest);
    const functions = new Map();
    const handler = (dest) => {
        if (!functions.has(dest)) {
            const dir = join(out, 'functions', `${dest === '/' ? '/index' : dest}.func`);
            const { handler: entry } = JSON.parse(readFileSync(join(dir, '.vc-config.json'), 'utf8'));
            functions.set(dest, import(pathToFileURL(join(dir, entry)).href).then((module) => module.default));
        }
        return functions.get(dest);
    };
    const TYPES = { '.json': 'application/json; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
    const staticRoot = resolve(out, 'static');
    // A path under static/, or null: never a file outside it, whatever the URL says.
    const staticFile = (pathname) => {
        let decoded;
        try {
            decoded = decodeURIComponent(pathname);
        } catch {
            return null;
        }
        const file = resolve(staticRoot, `.${decoded}`);
        return file.startsWith(staticRoot + sep) && existsSync(file) && statSync(file).isFile() ? file : null;
    };
    // The deployment a request is pinned to: the header first, else Skew Protection's cookie.
    const pinnedTo = (headers) => headers['x-deployment-id'] || /(?:^|;\s*)(?:__Host-|__Secure-)?__vdpl=([^;]*)/i.exec(headers.cookie ?? '')?.[1] || null;
    const authorized = (headers) => (headers.cookie ?? '').split(/;\s*/).includes(CREDENTIAL.cookie) || headers['x-vercel-protection-bypass'] === CREDENTIAL.bypass;
    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, `http://${HOST}:${server.address().port}`);
        if (url.pathname.startsWith('/data/') || url.pathname === LOGIN) {
            appendFileSync(log, `${JSON.stringify({ path: url.pathname, cookie: req.headers.cookie ?? null, bypass: req.headers['x-vercel-protection-bypass'] ?? null, setBypassCookie: req.headers['x-vercel-set-bypass-cookie'] ?? null, accept: req.headers.accept ?? null, deploymentId: req.headers['x-deployment-id'] ?? null })}\n`);
        }
        const gated = gate === 'all' || (gate === 'data' && url.pathname.startsWith('/data/'));
        if (gated && !authorized(req.headers)) {
            if (answer === 'redirect') {
                res.writeHead(302, { location: `${LOGIN}?nonce=secret-nonce#token=secret-token` });
                return res.end();
            }
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
            return res.end('<!DOCTYPE html><html><head><title>Login</title></head><body>Log in to continue</body></html>');
        }
        const pinned = url.pathname.startsWith('/data/') ? pinnedTo(req.headers) : null;
        if (pinned && pinned !== (process.env.VERCEL_DEPLOYMENT_ID || null)) {
            // Routed to the other deployment, which has none of this release's hashed files.
            res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
            return res.end(`The page could not be found (deployment ${pinned})`);
        }
        const file = url.pathname.endsWith('/') ? null : staticFile(url.pathname);
        if (file) {
            res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
            return res.end(readFileSync(file));
        }
        try {
            const route = routes.find((r) => new RegExp(r.src).test(url.pathname));
            const headers = new Headers();
            for (const [key, value] of Object.entries(req.headers)) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
            headers.set('x-forwarded-for', '127.0.0.1');
            const response = await (await handler(route.dest)).fetch(new Request(url, { method: req.method, headers }));
            const outHeaders = {};
            response.headers.forEach((value, key) => { if (key !== 'set-cookie') outHeaders[key] = value; });
            res.writeHead(response.status, outHeaders);
            res.end(Buffer.from(await response.arrayBuffer()));
        } catch (error) {
            res.writeHead(500, { 'content-type': 'text/plain' });
            res.end(`stand-in error: ${error?.message ?? error}`);
        }
    });
    server.listen(0, HOST, () => console.log(`listening ${server.address().port}`));
}

async function main(out) {
    if (!existsSync(join(out, 'config.json')) || !existsSync(join(out, 'static', 'release.json'))) {
        console.error(`No release build in ${out}: run DARKO_STATIC_RELEASE_DIR=<release> npm run build first.`);
        process.exit(1);
    }
    const work = mkdtempSync(join(tmpdir(), 'darko-self-fetch-'));
    let failed = 0;
    const check = (name, ok, detail = '') => {
        if (!ok) failed++;
        console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
    };

    async function scenario(name, { gate, answer = 'redirect', vercelEnv, env = {} }, run) {
        const log = join(work, `${name}.jsonl`);
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--serve', out, gate, answer, vercelEnv, log], { env: { ...process.env, VERCEL_AUTOMATION_BYPASS_SECRET: '', VERCEL_DEPLOYMENT_ID: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        const port = await new Promise((done, fail) => {
            child.stdout.on('data', (chunk) => { const match = /listening (\d+)/.exec(String(chunk)); if (match) done(Number(match[1])); });
            child.on('exit', () => fail(new Error(`stand-in exited: ${stderr.slice(-500)}`)));
        });
        const get = async (path, headers = {}) => {
            const response = await fetch(`http://${HOST}:${port}${path}`, { headers, redirect: 'manual' });
            const text = await response.text();
            let body = null;
            try { body = JSON.parse(text); } catch { /* a page */ }
            return { status: response.status, text, body };
        };
        const requests = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
        try {
            await run({ get, requests, check: (what, ok, detail) => check(`${name}: ${what}`, ok, detail) });
        } finally {
            child.kill();
        }
    }

    const statusOk = (status) => status.status === 200 && status.body?.data_source === 'static' && Boolean(status.body?.release_id) && status.body?.static_read === 'ok';

    await scenario('preview, SSO cookie, tab from the previous deployment', { gate: 'all', vercelEnv: 'preview', env: { VERCEL_DEPLOYMENT_ID: 'dpl_new' } }, async ({ get, requests, check }) => {
        const visitor = { cookie: `${CREDENTIAL.cookie}; ${OLD_DEPLOYMENT_COOKIE}; theme=dark` };
        check('a page without credentials is sent to log in', (await get('/')).status === 302);
        const status = await get('/api/status', visitor);
        check('/api/status reads the release', statusOk(status), JSON.stringify(status.body));
        const players = await get('/api/active-players', visitor);
        const id = Array.isArray(players.body) ? players.body[0]?.nba_id : null;
        check('/api/active-players', players.status === 200 && id != null, `HTTP ${players.status}`);
        for (const path of ['/', '/standings', `/player/${id}`, `/api/player/${id}/compare`]) {
            const page = await get(path, visitor);
            check(path, page.status === 200, `HTTP ${page.status}`);
        }
        const escape = await get('/%2e%2e/config.json', visitor);
        check('the stand-in serves nothing outside static/', !escape.text.includes('"routes"'), `HTTP ${escape.status}`);
        const reads = requests().filter((r) => r.path.startsWith('/data/'));
        check('the functions read release files over the network', reads.length >= 4, `${reads.length} reads`);
        check('every read carried the SSO cookie and asked for JSON', reads.every((r) => (r.cookie ?? '').includes(CREDENTIAL.cookie) && r.accept === 'application/json'));
        check('no read asked Vercel for a bypass cookie', reads.every((r) => !r.setBypassCookie));
        check("no read carried the visitor's __vdpl cookie", reads.every((r) => !/__vdpl/i.test(r.cookie ?? '')));
        check('every read was pinned to this deployment (x-deployment-id = VERCEL_DEPLOYMENT_ID)', reads.every((r) => r.deploymentId === 'dpl_new'));
    });

    await scenario('preview, bypass header', { gate: 'all', vercelEnv: 'preview' }, async ({ get, requests, check }) => {
        const status = await get('/api/status', { 'x-vercel-protection-bypass': CREDENTIAL.bypass });
        check('/api/status reads the release', statusOk(status), JSON.stringify(status.body));
        const reads = requests().filter((r) => r.path.startsWith('/data/'));
        check("every read carried the visitor's bypass header", reads.length > 0 && reads.every((r) => r.bypass === CREDENTIAL.bypass && !r.setBypassCookie));
        check('no x-deployment-id without VERCEL_DEPLOYMENT_ID', reads.every((r) => r.deploymentId === null));
    });

    await scenario('production, automation secret', { gate: 'data', vercelEnv: 'production', env: { VERCEL_AUTOMATION_BYPASS_SECRET: CREDENTIAL.bypass, VERCEL_DEPLOYMENT_ID: 'dpl_prod' } }, async ({ get, requests, check }) => {
        const status = await get('/api/status', { cookie: `theme=dark; ${OLD_DEPLOYMENT_COOKIE}; sb-access-token=user-token; _vercel_jwt=x` });
        check('/api/status reads the release with the automation secret', statusOk(status), JSON.stringify(status.body));
        const reads = requests().filter((r) => r.path.startsWith('/data/'));
        check("reads carry only Vercel's auth cookies (no __vdpl), pinned to this deployment", reads.length > 0 && reads.every((r) => r.cookie === '_vercel_jwt=x' && r.bypass === CREDENTIAL.bypass && r.deploymentId === 'dpl_prod'), JSON.stringify(reads[0]));
    });

    for (const [answer, category, httpStatus] of [['redirect', 'redirect', 302], ['html', 'non_json', 200]]) {
        await scenario(`no credentials, ${answer}`, { gate: 'data', answer, vercelEnv: 'preview' }, async ({ get, requests, check }) => {
            const status = await get('/api/status');
            check(`/api/status reports static_read failed: ${category}`, status.status === 200 && status.body?.static_read === 'failed' && status.body?.static_read_error === category && status.body?.static_read_status === httpStatus, JSON.stringify(status.body));
            check('/api/status shows no file, redirect target, nonce or token', !/\.json|vercel-login|nonce|token|secret/.test(status.text));
            check('a release-backed page fails instead of rendering a login page', (await get('/standings')).status === 500);
            check('no redirect was followed', !requests().some((r) => r.path === LOGIN));
        });
    }

    rmSync(work, { recursive: true, force: true });
    console.log(failed ? `${failed} FAILED` : 'all self-fetch checks passed');
    process.exit(failed ? 1 : 0);
}
