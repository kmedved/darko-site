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
import { buildCareerArcsLeague, careerMatchups } from '../../src/lib/utils/careerArcs.js';
import { packRows, unpackRows } from '../../src/lib/utils/columnar.js';
import { COMPARE_CHART_COLUMNS } from '../../src/lib/utils/compareTransport.js';
import { isValidLongevityProvenance } from '../../src/lib/utils/longevityProvenance.js';
import { profileShellRows } from '../../src/lib/utils/profileShell.js';
import { unpackCareer } from '../../src/lib/utils/staticReleaseFormat.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const STATIC_DIR = join(ROOT, 'static/data');
export const GENERATED = join(ROOT, 'src/lib/server/release/generated/release.js');
export const POINTER = join(ROOT, 'static/release.json');
const sha256 = (body) => createHash('sha256').update(body).digest('hex');
const SAFE_FILE = /^[a-z0-9-]+(\/[a-z0-9-]+)?\.([0-9a-f]{8})\.json$/;
const SAFE_MANIFEST_KEY = /^releases\/[A-Za-z0-9_.-]+\/manifest\.json$/;
const SAFE_WOWY_FILE = /^wowy\/(?:[a-z0-9-]+|h\/-?\d+)\.([0-9a-f]{8})\.json$/;
const SAFE_WOWY_MANIFEST_KEY = /^wowy\/releases\/[A-Za-z0-9_.-]+\/manifest\.json$/;
const WOWY_PLAYER_FILE = /^wowy\/h\/(-?\d+)\.[0-9a-f]{8}\.json$/;
const SAFE_CAREER_ARCS_FILE = /^career-arcs\/(?:[a-z0-9-]+|h\/-?[1-9]\d*)\.([0-9a-f]{8})\.json$/;
const SAFE_CAREER_ARCS_MANIFEST_KEY = /^career-arcs\/releases\/[A-Za-z0-9_.-]+\/manifest\.json$/;
const CAREER_ARCS_PLAYER_FILE = /^career-arcs\/h\/(-?[1-9]\d*)\.[0-9a-f]{8}\.json$/;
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

export function wowyReleaseSource(env = process.env, mainSource = releaseSource(env)) {
    if (env.DARKO_STATIC_WOWY_RELEASE_DIR) {
        return { kind: 'dir', dir: resolve(env.DARKO_STATIC_WOWY_RELEASE_DIR), optional: false };
    }
    if (!mainSource) return null;
    return { ...mainSource, optional: true };
}

export function careerArcsReleaseSource(env = process.env, mainSource = releaseSource(env)) {
    if (env.DARKO_STATIC_CAREER_ARCS_RELEASE_DIR) {
        return { kind: 'dir', dir: resolve(env.DARKO_STATIC_CAREER_ARCS_RELEASE_DIR), optional: false };
    }
    if (!mainSource) return null;
    return { ...mainSource, optional: true };
}

function dirReader({ dir }) {
    const readPath = (path, optional) => {
        try {
            return readFileSync(path);
        } catch (error) {
            if (optional && error?.code === 'ENOENT') return null;
            throw error;
        }
    };
    return {
        describe: dir,
        // A local release keeps its manifest beside the data rather than under releases/<id>/.
        read: async (key, { manifest = false, optional = false } = {}) => {
            if (manifest) {
                const candidates = key.startsWith('wowy/')
                    ? [key, 'wowy/manifest.json', 'manifest.json']
                    : key.startsWith('career-arcs/')
                        ? [key, 'career-arcs/manifest.json', 'manifest.json']
                        : ['manifest.json', key];
                for (const candidate of candidates) {
                    const body = readPath(join(dir, candidate), true);
                    if (body !== null) return body;
                }
                if (optional) return null;
                const fallback = key.startsWith('wowy/')
                    ? 'wowy/manifest.json'
                    : key.startsWith('career-arcs/')
                        ? 'career-arcs/manifest.json'
                        : 'manifest.json';
                return readFileSync(join(dir, fallback));
            }
            if (key === 'wowy/latest.json' || key === 'career-arcs/latest.json') {
                const prefix = key.startsWith('wowy/') ? 'wowy/' : 'career-arcs/';
                for (const candidate of [key, 'latest.json']) {
                    const body = readPath(join(dir, candidate), true);
                    if (body === null) continue;
                    if (candidate === 'latest.json') {
                        const parsed = JSON.parse(body.toString('utf8'));
                        if (!String(parsed?.manifest ?? '').startsWith(prefix)) continue;
                    }
                    return body;
                }
                if (optional) return null;
                return readFileSync(join(dir, key));
            }
            return readPath(join(dir, key), optional);
        }
    };
}

function r2Reader(source, { fetchImpl = fetch, attempts = 3 } = {}) {
    const base = `https://${source.account}.r2.cloudflarestorage.com/${source.bucket}/${source.prefix}`;
    return {
        describe: `r2://${source.bucket}/${source.prefix}`,
        read: async (key, { optional = false } = {}) => {
            const url = `${base}/${key}`;
            for (let attempt = 1; ; attempt += 1) {
                try {
                    const response = await fetchImpl(url, { headers: signGet({ url, accessKeyId: source.accessKeyId, secretAccessKey: source.secretAccessKey }) });
                    if (optional && response.status === 404) return null;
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
export async function loadRelease(reader, { concurrency = 32 } = {}) {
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
 * Read, verify and return the independent WOWY slice (`wowy/latest.json`, `wowy/manifest.json`,
 * `wowy/h/<id>.<hash8>.json`, and `wowy/*` shared datasets), or null when `optional` is true and
 * `wowy/latest.json` does not exist yet. Any checksum, reference or schema error fails the build.
 */
export async function loadWowyRelease(reader, { concurrency = 32, optional = true } = {}) {
    const pointerBody = await reader.read('wowy/latest.json', { optional });
    if (pointerBody === null) return null;
    const pointer = JSON.parse(pointerBody.toString('utf8'));
    if (pointer.formatVersion !== 1) throw new Error(`Unsupported static WOWY release format ${pointer.formatVersion}`);
    const releaseDir = typeof pointer.manifest === 'string' ? pointer.manifest.split('/')[2] : null;
    if (!SAFE_WOWY_MANIFEST_KEY.test(pointer.manifest ?? '') || releaseDir === '.' || releaseDir === '..') {
        throw new Error(`Unsafe WOWY release manifest key: ${pointer.manifest}`);
    }
    const manifestBody = await reader.read(pointer.manifest, { manifest: true });
    if (sha256(manifestBody) !== pointer.manifestSha256) throw new Error('The WOWY release manifest does not match wowy/latest.json');
    const manifest = JSON.parse(manifestBody.toString('utf8'));
    if (manifest.releaseId !== pointer.releaseId || manifest.cutoffGameDate !== pointer.cutoffGameDate) {
        throw new Error('The WOWY release manifest and wowy/latest.json name different releases');
    }
    const names = Object.keys(manifest.files ?? {});
    const files = new Map();
    let next = 0;
    const worker = async () => {
        while (next < names.length) {
            const name = names[next++];
            const expected = manifest.files[name];
            const match = SAFE_WOWY_FILE.exec(name);
            if (!match) throw new Error(`Unexpected WOWY release file name: ${name}`);
            if (match[1] !== String(expected?.sha256).slice(0, 8)) throw new Error(`WOWY release file name does not match its checksum: ${name}`);
            const body = await reader.read(name);
            if (body.length !== expected.bytes || sha256(body) !== expected.sha256) throw new Error(`WOWY release file failed its checksum: ${name}`);
            files.set(name, body);
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
    const wowy = { pointer, manifest, files, players: {} };
    wowy.players = validateWowyReferences(wowy);
    validateWowySchema(wowy);
    return wowy;
}

export function validateWowyReferences({ manifest, files }) {
    const need = (name, what) => {
        if (typeof name !== 'string' || !files.has(name)) {
            throw new Error(`The WOWY release manifest names a file it doesn't carry for ${what}: ${name}`);
        }
    };
    const named = (name, stem, what) => {
        need(name, what);
        if (!new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.[0-9a-f]{8}\\.json$`).test(name)) {
            throw new Error(`The WOWY release manifest names the wrong file for ${what}: ${name}`);
        }
    };
    need(manifest.shared?.['search-index'], 'the WOWY search-index dataset');
    const sharedValues = new Set();
    for (const [key, name] of Object.entries(manifest.shared ?? {})) {
        named(name, `wowy/${key}`, `the WOWY ${key} dataset`);
        sharedValues.add(name);
    }
    const players = {};
    for (const name of files.keys()) {
        if (sharedValues.has(name)) continue;
        const match = WOWY_PLAYER_FILE.exec(name);
        if (!match || match[1] === '0') throw new Error(`Unexpected unreferenced WOWY release file: ${name}`);
        const id = match[1];
        if (Object.hasOwn(players, id)) throw new Error(`Duplicate WOWY history file for player ${id}: ${name}`);
        players[id] = name;
    }
    const playerCount = Object.keys(players).length;
    if (playerCount === 0) throw new Error('The WOWY release manifest lists no player histories');
    if (Number.isInteger(manifest.counts?.players) && playerCount !== manifest.counts.players) {
        throw new Error(`WOWY release player history count (${playerCount}) differs from manifest.counts.players (${manifest.counts.players})`);
    }
    return players;
}

const hasKeys = (packed, required) => isPacked(packed) && required.every((key) => packed.keys.includes(key));

export function validateWowySchema({ manifest, files, players }) {
    const parse = (name) => JSON.parse(files.get(name).toString('utf8'));
    const searchIndex = parse(manifest.shared['search-index']);
    if (!Array.isArray(searchIndex) || searchIndex.length === 0) {
        throw incompatible('the WOWY search-index dataset must be a non-empty array');
    }
    for (const entry of [searchIndex[0], searchIndex.at(-1)]) {
        if (!Number.isInteger(entry?.nba_id) || typeof entry?.player_name !== 'string' || !entry.player_name) {
            throw incompatible('the WOWY search-index entries must carry integer nba_id and player_name');
        }
    }
    const playerEntries = Object.entries(players);
    for (const index of new Set([0, Math.floor(playerEntries.length / 2), playerEntries.length - 1])) {
        const [id, file] = playerEntries[index];
        const history = parse(file);
        if (!hasKeys(history, ['nba_id', 'date', 'career_game_num', 'wowy_rapm']) || !Array.isArray(history.values[0]) || history.values[0].length === 0) {
            throw incompatible(`WOWY player ${id}'s history doesn't have the shape this site reads`);
        }
    }
    if (manifest.shared.publication) {
        const pub = parse(manifest.shared.publication);
        const pubOk = pub?.publication && typeof pub.publication === 'object' && typeof pub.publication.publication_id === 'string' && typeof pub.publication.data_through === 'string';
        const adjOk = pub?.adjustedPublication == null || (typeof pub.adjustedPublication === 'object' && typeof pub.adjustedPublication.publication_id === 'string' && Number.isInteger(pub.adjustedPublication.season_through));
        const seasonsOk = Array.isArray(pub?.seasons) && pub.seasons.every((season) => Number.isInteger(season));
        if (!pubOk || !adjOk || !seasonsOk) {
            throw incompatible("the WOWY publication dataset doesn't have the shape this site reads");
        }
    }
    if (manifest.shared['latest-players']) {
        const latest = parse(manifest.shared['latest-players']);
        if (!hasKeys(latest, ['nba_id', 'wowy_rapm', 'date'])) {
            throw incompatible("the WOWY latest-players dataset doesn't have the shape this site reads");
        }
    }
    if (manifest.shared['player-dim']) {
        const dim = parse(manifest.shared['player-dim']);
        if (!hasKeys(dim, ['nba_id', 'player_name'])) {
            throw incompatible("the WOWY player-dim dataset doesn't have the shape this site reads");
        }
    }
    if (manifest.shared.leaderboard) {
        const board = parse(manifest.shared.leaderboard);
        const adjustedOk = hasKeys(board?.adjusted, ['leaderboard_rank', 'season', 'nba_id', 'wowy_rapm']);
        const heightsOk = Array.isArray(board?.heights) && board.heights.every((height) => Number.isFinite(Number(height)));
        if (!adjustedOk || !heightsOk) {
            throw incompatible("the WOWY leaderboard dataset doesn't have the shape this site reads");
        }
    }
}

/**
 * Read, verify and return the independent Career Arcs slice (`career-arcs/latest.json`,
 * `career-arcs/manifest.json`, `career-arcs/directory.<hash8>.json`, and `career-arcs/h/<key>.<hash8>.json`),
 * or null when `optional` is true and `career-arcs/latest.json` does not exist yet.
 */
export async function loadCareerArcsRelease(reader, { concurrency = 32, optional = true } = {}) {
    const pointerBody = await reader.read('career-arcs/latest.json', { optional });
    if (pointerBody === null) return null;
    const pointer = JSON.parse(pointerBody.toString('utf8'));
    if (pointer.formatVersion !== 1) throw new Error(`Unsupported static Career Arcs release format ${pointer.formatVersion}`);
    const releaseDir = typeof pointer.manifest === 'string' ? pointer.manifest.split('/')[2] : null;
    if (!SAFE_CAREER_ARCS_MANIFEST_KEY.test(pointer.manifest ?? '') || releaseDir === '.' || releaseDir === '..') {
        throw new Error(`Unsafe Career Arcs release manifest key: ${pointer.manifest}`);
    }
    const manifestBody = await reader.read(pointer.manifest, { manifest: true });
    if (sha256(manifestBody) !== pointer.manifestSha256) throw new Error('The Career Arcs release manifest does not match career-arcs/latest.json');
    const manifest = JSON.parse(manifestBody.toString('utf8'));
    if (manifest.releaseId !== pointer.releaseId || manifest.cutoffGameDate !== pointer.cutoffGameDate) {
        throw new Error('The Career Arcs release manifest and career-arcs/latest.json name different releases');
    }
    const names = Object.keys(manifest.files ?? {});
    const files = new Map();
    let next = 0;
    const worker = async () => {
        while (next < names.length) {
            const name = names[next++];
            const expected = manifest.files[name];
            const match = SAFE_CAREER_ARCS_FILE.exec(name);
            if (!match) throw new Error(`Unexpected Career Arcs release file name: ${name}`);
            if (match[1] !== String(expected?.sha256).slice(0, 8)) throw new Error(`Career Arcs release file name does not match its checksum: ${name}`);
            const body = await reader.read(name);
            if (body.length !== expected.bytes || sha256(body) !== expected.sha256) throw new Error(`Career Arcs release file failed its checksum: ${name}`);
            files.set(name, body);
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
    const careerArcs = { pointer, manifest, files, players: {} };
    careerArcs.players = validateCareerArcsReferences(careerArcs);
    validateCareerArcsSchema(careerArcs);
    return careerArcs;
}

export function validateCareerArcsReferences({ manifest, files }) {
    const need = (name, what) => {
        if (typeof name !== 'string' || !files.has(name)) {
            throw new Error(`The Career Arcs release manifest names a file it doesn't carry for ${what}: ${name}`);
        }
    };
    const named = (name, stem, what) => {
        need(name, what);
        if (!new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.[0-9a-f]{8}\\.json$`).test(name)) {
            throw new Error(`The Career Arcs release manifest names the wrong file for ${what}: ${name}`);
        }
    };
    need(manifest.shared?.directory, 'the Career Arcs directory dataset');
    const sharedValues = new Set();
    for (const [key, name] of Object.entries(manifest.shared ?? {})) {
        named(name, `career-arcs/${key}`, `the Career Arcs ${key} dataset`);
        sharedValues.add(name);
    }
    const players = {};
    for (const name of files.keys()) {
        if (sharedValues.has(name)) continue;
        const match = CAREER_ARCS_PLAYER_FILE.exec(name);
        if (!match) throw new Error(`Unexpected unreferenced Career Arcs release file: ${name}`);
        const key = match[1];
        if (Object.hasOwn(players, key)) throw new Error(`Duplicate Career Arcs file for player ${key}: ${name}`);
        players[key] = name;
    }
    const playerCount = Object.keys(players).length;
    if (playerCount === 0) throw new Error('The Career Arcs release manifest lists no players');
    if (Number.isInteger(manifest.counts?.players) && playerCount !== manifest.counts.players) {
        throw new Error(`Career Arcs release player count (${playerCount}) differs from manifest.counts.players (${manifest.counts.players})`);
    }
    return players;
}

export function validateCareerArcsSchema({ manifest, files, players }) {
    const parse = (name) => JSON.parse(files.get(name).toString('utf8'));
    const directory = parse(manifest.shared.directory);
    const meta = directory?.metadata;
    if (
        !meta ||
        typeof meta !== 'object' ||
        typeof meta.modelVersion !== 'string' ||
        !meta.modelVersion ||
        typeof meta.issueDate !== 'string' ||
        !hasKeys(directory?.players, ['player_key', 'player_name', 'remaining_qual_seasons', 'future_value', 's1', 's5'])
    ) {
        throw incompatible("the Career Arcs directory dataset doesn't have the shape this site reads");
    }
    const playerEntries = Object.entries(players);
    for (const index of new Set([0, Math.floor(playerEntries.length / 2), playerEntries.length - 1])) {
        const [key, file] = playerEntries[index];
        const detail = parse(file);
        if (
            String(detail?.meta?.player_key) !== key ||
            !hasKeys(detail?.years, ['h', 'target_season', 'total_display', 'o_display', 'd_display', 'p_play', 'minutes', 'expected_value']) ||
            !Array.isArray(detail.years.values[0]) ||
            detail.years.values[0].length === 0
        ) {
            throw incompatible(`Career Arcs player ${key} doesn't have the shape this site reads`);
        }
    }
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
    if (manifest.shared['late-clock-share']) {
        const lateClock = parse(manifest.shared['late-clock-share']);
        const sampleRow = Array.isArray(lateClock?.players) ? lateClock.players[0] : null;
        const sampleOk =
            sampleRow == null ||
            (Number.isInteger(sampleRow.nba_id) &&
                Number.isFinite(sampleRow.shrunk_share) &&
                Number.isInteger(sampleRow.player_late_fga) &&
                Number.isInteger(sampleRow.team_on_floor_late_fga) &&
                sampleRow.team_on_floor_late_fga > 0);
        if (!lateClock || typeof lateClock !== 'object' || !Number.isInteger(lateClock.season) || !Array.isArray(lateClock.players) || !sampleOk) {
            throw incompatible("the late-clock-share dataset doesn't have the shape this site reads");
        }
    }
    if (manifest.shared['longevity-provenance']) {
        const provenance = parse(manifest.shared['longevity-provenance']);
        if (!isValidLongevityProvenance(provenance)) {
            throw incompatible("the longevity-provenance dataset doesn't have the shape this site reads");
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

const SEARCH_COLUMNS = ['nba_id', 'player_name', 'team_name', 'position', 'dpm', 'date'];
const pickKeys = (object, wanted) => object && Object.fromEntries(Object.entries(object).filter(([key]) => wanted.has(key)));

/**
 * A career file as pages read it (#1174): the same format and views, with only the history columns that
 * the trajectory and profile views and Compare's charts use (31 of the public history's 75), plus the
 * player's Compare snapshot. The full history stays in the release's own `h/<id>` file, for the API.
 */
export function pageCareer(career, snapshot) {
    const wanted = new Set([...career.trajectory.keys, ...career.profile.keys, ...COMPARE_CHART_COLUMNS]);
    const { keys, values, absent, runs, deltas } = career.history;
    const columns = keys.flatMap((key, index) => (wanted.has(key) ? [index] : []));
    const history = {
        keys: columns.map((index) => keys[index]),
        values: columns.map((index) => values[index]),
        absent: pickKeys(absent, wanted),
        runs: pickKeys(runs, wanted),
        deltas: pickKeys(deltas, wanted)
    };
    return { ...career, history, snapshot };
}

/**
 * The search index as the browser searches it: the columns results show or rank by, a latest rating only
 * for the retired players who take one, and from WOWY only the players DARKO doesn't have.
 */
export function browserSearch({ players, snapshots, wowyPlayers }) {
    const pick = (packed, columns, keep = () => true) => {
        const rows = unpackRows(packed).filter(keep);
        const keys = columns.filter((key) => packed.keys.includes(key));
        return { keys, values: keys.map((key) => rows.map((row) => row[key])) };
    };
    const rows = unpackRows(players);
    const ids = new Set(rows.map((row) => row.nba_id));
    const undated = new Set(rows.filter((row) => row.date == null).map((row) => row.nba_id));
    return {
        players: pick(players, SEARCH_COLUMNS),
        snapshots: pick(snapshots, SEARCH_COLUMNS, (row) => undated.has(row.nba_id)),
        wowyPlayers: pick(wowyPlayers, SEARCH_COLUMNS, (row) => !ids.has(row.nba_id))
    };
}

/** The publisher batches whole draws, including the rating and value of each season.
 * Older releases only have outcome levels for all draws. They cannot replay the ratings. */
function leagueWithReplays(arcs, manifest) {
    const league = buildCareerArcsLeague(arcs);
    const { replayBatchSize: size, draws: count, shared } = manifest;
    if (!size) return league;
    const files = [];
    for (let first = 1; first <= count; first += size) {
        const name = shared[`replay-${first}`];
        if (!name) throw incompatible(`Career Arcs replay batch starting at ${first} is missing`);
        files.push(name);
    }
    return { ...league, replays: { size, count, files } };
}

/**
 * Files derived from the verified release (#975 Phase 2.2b, #1174):
 * - `c/<id>.<hash8>.json`, each player's career as pages read it (pageCareer);
 * - `p/<id>.<hash8>.json`, what his page renders on the server: his panel and the few history rows of
 *   its first render (profileShell.js), so a render reads neither a panel shard nor a career;
 * - `search.<hash8>.json`, the browser's search index (browserSearch);
 * - `career-arcs/league.<hash8>.json`, every player's forecast by season (buildCareerArcsLeague);
 * - `client.<hash8>.json`, the browser's manifest: that search file, and each player's career hash.
 */
export function derivedFiles({ manifest, files }, careerArcs = null) {
    const out = new Map();
    const add = (stem, value) => {
        const body = Buffer.from(JSON.stringify(value));
        const name = hashedName(stem, body);
        out.set(name, body);
        return name;
    };
    const parse = (name) => JSON.parse(files.get(name).toString('utf8'));
    const pages = {};
    const careers = {};
    for (const [shard, name] of Object.entries(manifest.panelShards)) {
        for (const [id, panel] of Object.entries(parse(name))) {
            if (!/^-?\d+$/.test(id) || !Object.hasOwn(manifest.players, id)) throw new Error(`Panel shard ${shard} has an unexpected player id: ${id}`);
            // The snapshot is this player's: a panel keyed wrongly would pair one career with another's snapshot.
            if (String(panel?.compareSnapshot?.nba_id) !== String(id)) throw new Error(`Player ${id}'s Compare snapshot belongs to player ${panel?.compareSnapshot?.nba_id}`);
            const career = pageCareer(parse(manifest.players[id].history), panel.compareSnapshot);
            const { profile, truncated, maxRows } = unpackCareer(career);
            careers[id] = add(`c/${id}`, career).split('.')[1];
            pages[id] = add(`p/${id}`, { ...panel, history: packRows(profileShellRows(profile)), historyMeta: { truncated, maxRows } }).split('.')[1];
        }
    }
    const arcs = careerArcs ? Object.values(careerArcs.players).map((name) => JSON.parse(careerArcs.files.get(name).toString('utf8'))) : [];
    const search = add('search', browserSearch(parse(manifest.shared['search-index'])));
    const clientPayload = {
        formatVersion: 1,
        releaseId: manifest.releaseId,
        cutoffGameDate: manifest.cutoffGameDate,
        search,
        players: careers,
        ...(careerArcs ? {
            careerArcs: {
                releaseId: careerArcs.manifest.releaseId,
                modelVersion: careerArcs.manifest.modelVersion,
                issueDate: careerArcs.manifest.issueDate,
                directory: careerArcs.manifest.shared.directory,
                league: add('career-arcs/league', leagueWithReplays(arcs, careerArcs.manifest)),
                players: Object.fromEntries(
                    Object.entries(careerArcs.players).map(([key, file]) => [key, file.split('.')[1]])
                )
            }
        } : {})
    };
    const client = add('client', clientPayload);
    return { files: out, client, pages, careers, matchups: careerMatchups(arcs) };
}

/** What the server needs to find any file: kept small, since it ships in the function. */
export function serverIndex({ pointer, manifest }, { client = null, pages = {}, careers = {}, matchups = [] } = {}, wowy = null, careerArcs = null) {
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
        // The hashes of each player's p/, c/ and h/ files, which are named by his id.
        players: Object.fromEntries(Object.entries(manifest.players).map(([id, { history }]) => [id, [pages[id], careers[id], history.split('.')[1]]])),
        wowy: wowy ? {
            releaseId: wowy.manifest.releaseId,
            cutoffGameDate: wowy.manifest.cutoffGameDate,
            generation: wowy.manifest.generation,
            manifestSha256: wowy.pointer.manifestSha256,
            counts: wowy.manifest.counts,
            shared: wowy.manifest.shared,
            players: wowy.players
        } : null,
        careerArcs: careerArcs ? {
            releaseId: careerArcs.manifest.releaseId,
            modelVersion: careerArcs.manifest.modelVersion,
            clock: careerArcs.manifest.clock ?? 'bridge',
            issueDate: careerArcs.manifest.issueDate,
            firstSeason: careerArcs.manifest.firstSeason,
            draws: careerArcs.manifest.draws,
            horizons: careerArcs.manifest.horizons,
            historyAvailable: Boolean(careerArcs.manifest.historyAvailable),
            generation: careerArcs.manifest.generation,
            manifestSha256: careerArcs.pointer.manifestSha256,
            counts: careerArcs.manifest.counts,
            shared: careerArcs.manifest.shared,
            matchups,
            players: careerArcs.players
        } : null
    };
}

export function writeOutputs(release, wowy = null, careerArcs = null) {
    rmSync(STATIC_DIR, { recursive: true, force: true });
    rmSync(POINTER, { force: true });
    mkdirSync(dirname(GENERATED), { recursive: true });
    if (!release) {
        writeFileSync(GENERATED, '// No static release configured: the site reads Supabase.\nexport default null;\n');
        return { files: 0, bytes: 0 };
    }
    const derived = derivedFiles(release, careerArcs);
    // Nothing reads the panel shards once each player has his own page file.
    const published = [...release.files].filter(([name]) => !name.startsWith('panels/'));
    const allFiles = [...published, ...derived.files, ...(wowy ? wowy.files : []), ...(careerArcs ? careerArcs.files : [])];
    let bytes = 0;
    for (const [name, body] of allFiles) {
        const path = join(STATIC_DIR, name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, body);
        bytes += body.length;
    }
    writeFileSync(GENERATED, `// Generated by scripts/static-release/materialize.mjs; do not edit.\nexport default ${JSON.stringify(serverIndex(release, derived, wowy, careerArcs))};\n`);
    // Not content-addressed and never cached long: a tab whose release files have gone (a newer
    // deploy) reads it to learn whether to reload (src/lib/release/client.js).
    writeFileSync(POINTER, JSON.stringify({ releaseId: release.manifest.releaseId, cutoffGameDate: release.manifest.cutoffGameDate, client: derived.client }));
    return { files: allFiles.length, bytes };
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
    const wowySource = wowyReleaseSource(process.env, source);
    let wowy = null;
    if (wowySource) {
        const wowyReader = wowySource.kind === source.kind && wowySource.dir === source.dir
            ? reader
            : (wowySource.kind === 'dir' ? dirReader(wowySource) : r2Reader(wowySource));
        wowy = await loadWowyRelease(wowyReader, { optional: wowySource.optional });
    }
    const caSource = careerArcsReleaseSource(process.env, source);
    let careerArcs = null;
    if (caSource) {
        const caReader = caSource.kind === source.kind && caSource.dir === source.dir
            ? reader
            : (caSource.kind === 'dir' ? dirReader(caSource) : r2Reader(caSource));
        careerArcs = await loadCareerArcsRelease(caReader, { optional: caSource.optional });
    }
    const { files, bytes } = writeOutputs(release, wowy, careerArcs);
    const wowySummary = wowy
        ? ` + WOWY ${wowy.manifest.releaseId} (through ${wowy.manifest.cutoffGameDate}, ${wowy.files.size} files)`
        : '';
    const caSummary = careerArcs
        ? ` + CareerArcs ${careerArcs.manifest.modelVersion} (${careerArcs.manifest.issueDate}, ${careerArcs.files.size} files)`
        : '';
    console.log(`static release ${release.manifest.releaseId} (games through ${release.manifest.cutoffGameDate})${wowySummary}${caSummary} from ${reader.describe}: ` +
        `${files} files, ${(bytes / 1048576).toFixed(1)} MiB, verified in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((error) => {
        console.error(`static release: ${error.message}`);
        process.exit(1);
    });
}
