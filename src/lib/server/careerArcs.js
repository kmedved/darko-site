import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { unpackRows } from '../utils/columnar.js';
import { parseCareerArcsPlayerKey } from '../utils/careerArcs.js';
import { staticRelease } from './release/source.js';

let localCache = null;

function readLocalCareerArcsSlice() {
    const dir = process.env.DARKO_STATIC_CAREER_ARCS_RELEASE_DIR?.trim();
    if (!dir) return null;
    const resolved = resolve(dir);
    if (localCache?.dir === resolved) return localCache;

    const readCandidate = (paths) => {
        for (const rel of paths) {
            try {
                return JSON.parse(readFileSync(join(resolved, rel), 'utf8'));
            } catch (error) {
                if (error?.code !== 'ENOENT') throw error;
            }
        }
        return null;
    };

    const manifest = readCandidate(['career-arcs/manifest.json', 'manifest.json']);
    if (!manifest?.shared?.directory) return null;
    const directoryRaw = readCandidate([manifest.shared.directory]);
    if (!directoryRaw?.metadata || !directoryRaw?.players) return null;

    const players = unpackRows(directoryRaw.players);
    const playerFiles = {};
    for (const key of Object.keys(manifest.files ?? {})) {
        const match = /^career-arcs\/h\/(-?[1-9]\d*)\.[0-9a-f]{8}\.json$/.exec(key);
        if (match) playerFiles[match[1]] = key;
    }

    localCache = {
        dir: resolved,
        directory: {
            metadata: directoryRaw.metadata,
            players
        },
        playerFiles,
        byKey: new Map(players.map((row) => [String(row.player_key), row])),
        byNbaId: new Map(
            players
                .filter((row) => Number.isInteger(row.nba_id))
                .map((row) => [row.nba_id, row])
        )
    };
    return localCache;
}

/**
 * The Career Arcs directory ({ metadata, players, matchups, byKey, byNbaId }), or null when neither
 * the built static release nor DARKO_STATIC_CAREER_ARCS_RELEASE_DIR carries a Career Arcs slice.
 */
export async function getCareerArcsDirectory() {
    const release = staticRelease();
    if (release?.careerArcsHas?.()) {
        const dir = await release.careerArcsDirectory();
        if (!dir) return null;
        return {
            metadata: dir.metadata,
            players: dir.players,
            matchups: dir.matchups ?? [],
            byKey: new Map(dir.players.map((row) => [String(row.player_key), row])),
            byNbaId: new Map(
                dir.players
                    .filter((row) => Number.isInteger(row.nba_id))
                    .map((row) => [row.nba_id, row])
            )
        };
    }
    const local = readLocalCareerArcsSlice();
    if (!local) return null;
    return {
        metadata: local.directory.metadata,
        players: local.directory.players,
        matchups: [],
        byKey: local.byKey,
        byNbaId: local.byNbaId
    };
}

/**
 * One player's raw Career Arcs payload ({ meta, years }), or null when absent.
 */
export async function getCareerArcsPlayer(rawKey) {
    const key = parseCareerArcsPlayerKey(rawKey);
    if (!key) return null;
    const release = staticRelease();
    if (release?.careerArcsHas?.()) {
        return release.careerArcsPlayer(key);
    }
    const local = readLocalCareerArcsSlice();
    const rel = local?.playerFiles?.[key];
    if (!rel) return null;
    return JSON.parse(readFileSync(join(local.dir, rel), 'utf8'));
}
