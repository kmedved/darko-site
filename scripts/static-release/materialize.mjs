// Build step (#975 Phase 2.2): put a verified DARKO static release into the site's static output and
// tell the server where it is. Sources, in order:
//   DARKO_STATIC_RELEASE_DIR   a local release directory (latest.json, manifest.json, files)
//   DARKO_STATIC_R2_*          the private R2 bucket the nightly publisher writes (read-only)
// With neither, it writes an empty pointer and the site reads Supabase exactly as before, so this is
// safe to merge before R2 is configured in Vercel. Every file is checked against the manifest's
// SHA-256 and size, and the manifest against latest.json's digest; any mismatch fails the build, so
// a broken release never replaces the deployed one.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signGet } from './sigv4.mjs';
import { unpackCareer } from '../../src/lib/utils/staticReleaseFormat.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const STATIC_DIR = join(ROOT, 'static/data');
export const GENERATED = join(ROOT, 'src/lib/server/release/generated/release.js');
export const POINTER = join(ROOT, 'static/release.json');
const sha256 = (body) => createHash('sha256').update(body).digest('hex');
const SAFE_FILE = /^[a-z0-9-]+(\/[a-z0-9-]+)?\.([0-9a-f]{8})\.json$/;
const SAFE_MANIFEST_KEY = /^releases\/[A-Za-z0-9_.-]+\/manifest\.json$/;
const REQUIRED_SHARED = ['active-players', 'search-index', 'daily', 'standings', 'teams', 'lineups', 'timeline', 'longevity'];
const PANEL_FIELDS = ['playerInfo', 'comps', 'seasons', 'compareSnapshot', 'currentComps', 'dpmRank', 'percentiles', 'longevity'];

function incompatible(message) {
    return new Error(`Incompatible static release: ${message}`);
}

export function releaseSource(env = process.env) {
    if (env.DARKO_STATIC_RELEASE_DIR) return { kind: 'dir', dir: resolve(env.DARKO_STATIC_RELEASE_DIR) };
    const names = ['ACCOUNT_ID', 'BUCKET', 'PREFIX', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY'].map((name) => `DARKO_STATIC_R2_${name}`);
    const present = names.filter((name) => env[name]);
    if (present.length === names.length) {
        const [account, bucket, prefix, accessKeyId, secretAccessKey] = names.map((name) => env[name]);
        if (!/^[0-9a-f]{32}$/.test(account)) throw new Error('DARKO_STATIC_R2_ACCOUNT_ID is not a Cloudflare account ID');
        return { kind: 'r2', account, bucket, prefix: prefix.replace(/^\/+|\/+$/g, ''), accessKeyId, secretAccessKey };
    }
    if (present.length > 0) throw new Error(`Static release R2 settings are incomplete: missing ${names.filter((n) => !env[n]).join(', ')}`);
    return null;
}

function dirReader({ dir }) {
    return {
        describe: dir,
        // A local release keeps its manifest beside the data rather than under releases/<id>/.
        read: async (key, { manifest = false } = {}) => readFileSync(join(dir, manifest ? 'manifest.json' : key))
    };
}

function r2Reader(source, { fetchImpl = fetch, attempts = 3 } = {}) {
    const base = `https://${source.account}.r2.cloudflarestorage.com/${source.bucket}/${source.prefix}`;
    return {
        describe: `r2://${source.bucket}/${source.prefix}`,
        read: async (key) => {
            const url = `${base}/${key}`;
            for (let attempt = 1; ; attempt += 1) {
                try {
                    const response = await fetchImpl(url, { headers: signGet({ url, accessKeyId: source.accessKeyId, secretAccessKey: source.secretAccessKey }) });
                    if (!response.ok) throw new Error(`R2 answered HTTP ${response.status} for ${key}`);
                    return Buffer.from(await response.arrayBuffer());
                } catch (error) {
                    if (attempt >= attempts) throw error;
                    await new Promise((done) => setTimeout(done, 500 * attempt));
                }
            }
        }
    };
}

/** Read, verify and return { pointer, manifest, files: Map<name, Buffer> }. */
export async function loadRelease(reader, { concurrency = 16 } = {}) {
    const pointer = JSON.parse((await reader.read('latest.json')).toString('utf8'));
    if (pointer.formatVersion !== 1) throw new Error(`Unsupported static release format ${pointer.formatVersion}`);
    const releaseDir = typeof pointer.manifest === 'string' ? pointer.manifest.split('/')[1] : null;
    if (!SAFE_MANIFEST_KEY.test(pointer.manifest ?? '') || releaseDir === '.' || releaseDir === '..') throw new Error(`Unsafe release manifest key: ${pointer.manifest}`);
    const manifestBody = await reader.read(pointer.manifest, { manifest: true });
    if (sha256(manifestBody) !== pointer.manifestSha256) throw new Error('The release manifest does not match latest.json');
    const manifest = JSON.parse(manifestBody.toString('utf8'));
    if (manifest.releaseId !== pointer.releaseId || manifest.cutoffGameDate !== pointer.cutoffGameDate) {
        throw new Error('The release manifest and latest.json name different releases');
    }
    const names = Object.keys(manifest.files);
    const files = new Map();
    let next = 0;
    const worker = async () => {
        while (next < names.length) {
            const name = names[next++];
            const expected = manifest.files[name];
            const match = SAFE_FILE.exec(name);
            if (!match) throw new Error(`Unexpected release file name: ${name}`);
            if (match[2] !== String(expected.sha256).slice(0, 8)) throw new Error(`Release file name does not match its checksum: ${name}`);
            const body = await reader.read(name);
            if (body.length !== expected.bytes || sha256(body) !== expected.sha256) throw new Error(`Release file failed its checksum: ${name}`);
            files.set(name, body);
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
    const release = { pointer, manifest, files };
    validateReferences(release);
    validateSchema(release);
    return release;
}

/**
 * Every file the manifest points at is one of the verified files: each player's career and panel
 * shard, every panel shard and every shared dataset the site reads. A release that names a file it
 * doesn't carry fails the build here rather than a page later.
 */
export function validateReferences({ manifest, files }) {
    const need = (name, what) => {
        if (typeof name !== 'string' || !files.has(name)) throw new Error(`The release manifest names a file it doesn't carry for ${what}: ${name}`);
    };
    // And the file is the one its name says: h/<id> for player <id>, panels/<shard>, <dataset>. A
    // swapped reference (LeBron's career under Jordan's id) would pass every checksum.
    const named = (name, stem, what) => {
        need(name, what);
        if (!new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.[0-9a-f]{8}\\.json$`).test(name)) throw new Error(`The release manifest names the wrong file for ${what}: ${name}`);
    };
    for (const key of REQUIRED_SHARED) need(manifest.shared?.[key], `the ${key} dataset`);
    for (const [key, name] of Object.entries(manifest.shared ?? {})) named(name, key, `the ${key} dataset`);
    for (const [shard, name] of Object.entries(manifest.panelShards ?? {})) {
        if (!/^\d{2}$/.test(shard)) throw new Error(`Unexpected panel shard name: ${shard}`);
        named(name, `panels/${shard}`, `panel shard ${shard}`);
    }
    const players = Object.entries(manifest.players ?? {});
    if (players.length === 0) throw new Error('The release manifest lists no players');
    for (const [id, entry] of players) {
        if (!/^-?\d+$/.test(id)) throw new Error(`Unexpected player id in the release manifest: ${id}`);
        named(entry?.history, `h/${id}`, `player ${id}'s career`);
        if (!Object.hasOwn(manifest.panelShards ?? {}, entry.panelShard)) throw new Error(`Player ${id} names a panel shard the release doesn't have: ${entry?.panelShard}`);
    }
}

const isPacked = (value) => Array.isArray(value?.keys) && Array.isArray(value?.values) && value.keys.length === value.values.length;
const isView = (value) => Array.isArray(value?.keys);

/**
 * The files have the shape this site reads (format v1 as of nba_darko#989): every career has the
 * public history and its trajectory and profile views, every panel the fields the player page
 * reads, every shared dataset its parts, and a sample of careers decodes. An older draft (e.g. one
 * whose careers lack the trajectory view) passes its checksums but would fail on a page, so it
 * fails the build instead.
 */
export function validateSchema({ manifest, files }) {
    const parse = (name) => JSON.parse(files.get(name).toString('utf8'));
    const players = Object.entries(manifest.players);
    const sample = new Set([0, Math.floor(players.length / 2), players.length - 1]);
    let largest = null;
    players.forEach(([id, entry], index) => {
        const career = parse(entry.history);
        if (!isPacked(career?.history)) throw incompatible(`player ${id}'s career has no public history`);
        if (!isView(career.trajectory) || !isView(career.profile)) throw incompatible(`player ${id}'s career lacks the trajectory and profile views`);
        const bytes = files.get(entry.history).length;
        if (!largest || bytes > largest.bytes) largest = { id, career, bytes };
        if (sample.has(index)) decodes(id, career);
    });
    if (largest) decodes(largest.id, largest.career);

    for (const [shard, name] of Object.entries(manifest.panelShards)) {
        const panels = parse(name);
        for (const [id, panel] of Object.entries(panels)) {
            const missing = PANEL_FIELDS.filter((field) => !Object.hasOwn(panel ?? {}, field));
            if (missing.length) throw incompatible(`player ${id}'s panel (shard ${shard}) lacks ${missing.join(', ')}`);
        }
    }
    for (const [id, entry] of players) {
        if (!Object.hasOwn(parse(manifest.panelShards[entry.panelShard]), id)) throw incompatible(`player ${id} is missing from panel shard ${entry.panelShard}`);
    }

    const isSeasonedPacked = (v) => v == null || (Number.isInteger(v?.season) && isPacked(v.rows));
    const shared = Object.fromEntries(REQUIRED_SHARED.map((key) => [key, parse(manifest.shared[key])]));
    const checks = {
        'active-players': (v) => isPacked(v),
        'search-index': (v) => isPacked(v.players) && isPacked(v.snapshots) && isPacked(v.wowyPlayers),
        daily: (v) => v.ratingsThrough === manifest.cutoffGameDate && isPacked(v.gameUpdates) && isPacked(v.ratingMoves) && isSeasonedPacked(v.seasonGames) && isSeasonedPacked(v.ageRecords),
        standings: (v) => isPacked(v.east) && isPacked(v.west) && isPacked(v.winDistribution),
        teams: (v) => Array.isArray(v?.sim) && Array.isArray(v?.ratings),
        lineups: (v) => v && typeof v.sizes === 'object' && Object.values(v.sizes).every(isPacked),
        timeline: (v) => Array.isArray(v?.calendar) && Array.isArray(v?.frames?.frames),
        longevity: (v) => isPacked(v)
    };
    for (const [key, ok] of Object.entries(checks)) {
        if (!ok(shared[key] ?? {})) throw incompatible(`the ${key} dataset doesn't have the shape this site reads`);
    }
    if (manifest.shared.about) {
        const about = parse(manifest.shared.about);
        const rookiesOk = about?.rookies == null || (Number.isInteger(about.rookies.year) && isPacked(about.rookies.players));
        const totalsOk = about?.totals == null || (typeof about.totals === 'object' && Number.isInteger(about.totals.players));
        if (!about || typeof about !== 'object' || !rookiesOk || !totalsOk) {
            throw incompatible("the about dataset doesn't have the shape this site reads");
        }
    }
}

function decodes(id, career) {
    try {
        const { full, trajectory, profile } = unpackCareer(career);
        if (trajectory.length !== full.length || profile.length !== full.length) throw new Error('views of different lengths');
    } catch (error) {
        throw incompatible(`player ${id}'s career doesn't decode (${error.message})`);
    }
}

const hashedName = (stem, body) => `${stem}.${sha256(body).slice(0, 8)}.json`;

/**
 * Files the browser reads besides the release's own (#975 Phase 2.2b), derived from the verified
 * release: each player's Compare snapshot (`s/<id>.<hash8>.json`, from his panel, so Compare never
 * downloads the panel shards) and the client manifest (`client.<hash8>.json`: players to their
 * career and snapshot files, and the search index).
 */
export function clientFiles({ manifest, files }) {
    const out = new Map();
    const snapshots = {};
    for (const [shard, name] of Object.entries(manifest.panelShards)) {
        const panels = JSON.parse(files.get(name).toString('utf8'));
        for (const [id, panel] of Object.entries(panels)) {
            if (!/^-?\d+$/.test(id) || !Object.hasOwn(manifest.players, id)) throw new Error(`Panel shard ${shard} has an unexpected player id: ${id}`);
            // The snapshot is this player's: a panel keyed wrongly would pair one career with another's snapshot.
            if (String(panel?.compareSnapshot?.nba_id) !== String(id)) throw new Error(`Player ${id}'s Compare snapshot belongs to player ${panel?.compareSnapshot?.nba_id}`);
            const body = Buffer.from(JSON.stringify(panel.compareSnapshot ?? null));
            const file = hashedName(`s/${id}`, body);
            if (!new RegExp(`^s/${id}\\.[0-9a-f]{8}\\.json$`).test(file)) throw new Error(`Unexpected snapshot file name: ${file}`);
            out.set(file, body);
            snapshots[id] = file;
        }
        if (!shard) throw new Error('Unnamed panel shard');
    }
    const players = Object.fromEntries(Object.entries(manifest.players).map(([id, { history }]) => [id, [history, snapshots[id] ?? null]]));
    const body = Buffer.from(JSON.stringify({ formatVersion: 1, releaseId: manifest.releaseId, cutoffGameDate: manifest.cutoffGameDate, search: manifest.shared['search-index'], players }));
    const client = hashedName('client', body);
    out.set(client, body);
    return { files: out, client };
}

/** What the server needs to find any file: kept small, since it ships in the function. */
export function serverIndex({ pointer, manifest }, client = null) {
    return {
        client,
        releaseId: manifest.releaseId,
        cutoffGameDate: manifest.cutoffGameDate,
        generation: manifest.generation,
        manifestSha256: pointer.manifestSha256,
        darkoSiteCommit: manifest.darkoSiteCommit,
        nbaDarkoCommit: manifest.nbaDarkoCommit,
        counts: manifest.counts,
        shared: manifest.shared,
        panelShards: manifest.panelShards,
        players: Object.fromEntries(Object.entries(manifest.players).map(([id, { history, panelShard }]) => [id, [history, panelShard]]))
    };
}

export function writeOutputs(release) {
    rmSync(STATIC_DIR, { recursive: true, force: true });
    rmSync(POINTER, { force: true });
    mkdirSync(dirname(GENERATED), { recursive: true });
    if (!release) {
        writeFileSync(GENERATED, '// No static release configured: the site reads Supabase.\nexport default null;\n');
        return { files: 0, bytes: 0 };
    }
    const derived = clientFiles(release);
    let bytes = 0;
    for (const [name, body] of [...release.files, ...derived.files]) {
        const path = join(STATIC_DIR, name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, body);
        bytes += body.length;
    }
    writeFileSync(GENERATED, `// Generated by scripts/static-release/materialize.mjs; do not edit.\nexport default ${JSON.stringify(serverIndex(release, derived.client))};\n`);
    // Not content-addressed and never cached long: a tab whose release files have gone (a newer
    // deploy) reads it to learn whether to reload (src/lib/release/client.js).
    writeFileSync(POINTER, JSON.stringify({ releaseId: release.manifest.releaseId, cutoffGameDate: release.manifest.cutoffGameDate, client: derived.client }));
    return { files: release.files.size + derived.files.size, bytes };
}

async function main() {
    const started = Date.now();
    const source = releaseSource();
    if (!source) {
        writeOutputs(null);
        console.log('static release: none configured; the site reads Supabase.');
        return;
    }
    const reader = source.kind === 'dir' ? dirReader(source) : r2Reader(source);
    const release = await loadRelease(reader);
    const { files, bytes } = writeOutputs(release);
    console.log(`static release ${release.manifest.releaseId} (games through ${release.manifest.cutoffGameDate}) from ${reader.describe}: ` +
        `${files} files, ${(bytes / 1048576).toFixed(1)} MiB, verified in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((error) => {
        console.error(`static release: ${error.message}`);
        process.exit(1);
    });
}
