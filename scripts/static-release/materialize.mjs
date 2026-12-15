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

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const STATIC_DIR = join(ROOT, 'static/data');
export const GENERATED = join(ROOT, 'src/lib/server/release/generated/release.js');
const sha256 = (body) => createHash('sha256').update(body).digest('hex');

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
            if (!/^[a-z0-9-]+(\/[a-z0-9-]+)?\.[0-9a-f]{8}\.json$/.test(name)) throw new Error(`Unexpected release file name: ${name}`);
            const body = await reader.read(name);
            if (body.length !== expected.bytes || sha256(body) !== expected.sha256) throw new Error(`Release file failed its checksum: ${name}`);
            files.set(name, body);
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
    return { pointer, manifest, files };
}

/** What the server needs to find any file: kept small, since it ships in the function. */
export function serverIndex({ pointer, manifest }) {
    return {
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
    mkdirSync(dirname(GENERATED), { recursive: true });
    if (!release) {
        writeFileSync(GENERATED, '// No static release configured: the site reads Supabase.\nexport default null;\n');
        return { files: 0, bytes: 0 };
    }
    let bytes = 0;
    for (const [name, body] of release.files) {
        const path = join(STATIC_DIR, name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, body);
        bytes += body.length;
    }
    writeFileSync(GENERATED, `// Generated by scripts/static-release/materialize.mjs; do not edit.\nexport default ${JSON.stringify(serverIndex(release))};\n`);
    return { files: release.files.size, bytes };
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
