import { lastPlayedDate, seasonOfRow } from './seismograph.js';

const toNumber = (value) => {
    const n = typeof value === 'number' ? value : Number.parseFloat(value);
    return Number.isFinite(n) ? n : null;
};

/**
 * The few career rows a player page renders on the server (#975 Phase 2.2b): the browser loads the
 * full history itself from the static release, so the HTML carries only what its first render
 * reads from the history:
 * - each season's last real-team row (Comps & futures' season-end line, comps.js seasonEndLine);
 * - the rows from the last game played on (the latest row, "so far" and the last game played);
 * - with the Time Machine set, the row at that date (the header's dated rating).
 * Every other history-driven part (the trend chart) draws in the browser.
 */
export function profileShellRows(rows, { asOf = null } = {}) {
    const list = Array.isArray(rows) ? rows : [];
    if (list.length === 0) return [];
    const keep = new Set([list.length - 1]);

    const seasonEnd = new Map();
    list.forEach((row, index) => {
        if (!(toNumber(row?.tm_id) > 0) || toNumber(row?.future_game) === 1) return;
        const season = seasonOfRow(row);
        const date = typeof row.date === 'string' ? row.date.slice(0, 10) : null;
        if (season === null || toNumber(row.dpm) === null || toNumber(row.age) === null || !date) return;
        const previous = seasonEnd.get(season);
        if (!previous || date >= previous.date) seasonEnd.set(season, { date, index });
    });
    for (const { index } of seasonEnd.values()) keep.add(index);

    const lastPlayed = lastPlayedDate(list);
    if (lastPlayed) {
        let index = list.length - 1;
        while (index > 0 && lastPlayedDate([list[index]]) !== lastPlayed) index -= 1;
        for (let i = index; i < list.length; i++) keep.add(i);
    }

    if (asOf) {
        let match = null;
        list.forEach((row, index) => {
            const date = typeof row?.date === 'string' ? row.date.slice(0, 10) : null;
            if (date && date <= asOf && Number(row.tm_id) > 0) match = index;
        });
        if (match !== null) keep.add(match);
    }

    return [...keep].sort((a, b) => a - b).map((index) => list[index]);
}
