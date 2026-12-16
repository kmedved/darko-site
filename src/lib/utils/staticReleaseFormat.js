/**
 * Reading DARKO static release format v1 (kmedved/nba_darko docs/research/darko-static-release-v1.md;
 * reference decoder pipeline_scripts/publish/static_release_views.mjs, which this follows exactly).
 *
 * A career file `h/<id>.<hash8>.json` stores the public history once (`history`: packRows columns,
 * some run-length or delta encoded, plus `absent` cells) and the trajectory and profile views as the
 * cells that differ from it (`keys`, complete `dense` columns, sparse `patches`).
 */
import { unpackRows } from './columnar.js';

export function compactValue(value) {
    return typeof value === 'number' && !Number.isInteger(value) ? (Math.round(value * 1e4) / 1e4 || 0) : value;
}

function unpackDeltas([scale, deltas]) {
    let ticks = 0;
    return deltas.map((delta) => {
        if (delta === null) return null;
        ticks += delta;
        return ticks / scale;
    });
}

export function unpackHistory({ absent = {}, runs = {}, deltas = {}, keys, values }) {
    const rows = unpackRows({
        keys,
        values: values.map((column, index) => {
            if (column !== null) return column;
            const key = keys[index];
            return deltas[key] ? unpackDeltas(deltas[key]) : runs[key].flatMap(([value, count]) => Array(count).fill(value));
        })
    });
    for (const [key, indices] of Object.entries(absent)) {
        for (const index of indices) delete rows[index][key];
    }
    return rows;
}

export function unpackView(base, { keys, dense = {}, patches = {} }, round = false) {
    const rows = base.map((row) =>
        Object.fromEntries(keys.filter((key) => Object.hasOwn(row, key)).map((key) => [key, round ? compactValue(row[key]) : row[key]]))
    );
    for (const [key, column] of Object.entries(dense)) {
        for (let i = 0; i < rows.length; i++) rows[i][key] = column[i];
    }
    for (const [key, column] of Object.entries(patches)) {
        for (const [index, ...value] of column) {
            if (value.length) rows[index][key] = value[0];
            else delete rows[index][key];
        }
    }
    return rows;
}

/** A career file's three views: `full` (the public history API rows), `trajectory` and `profile`. */
export function unpackCareer(artifact) {
    const full = unpackHistory(artifact.history);
    return {
        full,
        trajectory: unpackView(full, artifact.trajectory),
        profile: unpackView(full, artifact.profile),
        coverage: artifact.coverage ?? null,
        maxRows: artifact.maxRows ?? null,
        truncated: Boolean(artifact.truncated)
    };
}
