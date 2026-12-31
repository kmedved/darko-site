import { unpackRows } from './columnar.js';
import { searchByName } from './nameSearch.js';
import { seasonLabelFromEndYear } from './timeMachine.js';

export const CAREER_ARCS_PLAYER_KEY_RE = /^-?[1-9]\d*$/;

export function parseCareerArcsPlayerKey(raw) {
    const text = String(raw ?? '').trim();
    return CAREER_ARCS_PLAYER_KEY_RE.test(text) ? text : null;
}

export function unpackCareerArcsPlayer(raw) {
    if (!raw || typeof raw !== 'object' || !raw.meta || !raw.years) return null;
    const years = unpackRows(raw.years).map((row) => ({
        ...row,
        seasonLabel: seasonLabelFromEndYear(row.target_season)
    }));
    return { meta: raw.meta, years };
}

export function formatArcSigned(value, decimals = 2) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    const num = Number(value);
    const abs = Math.abs(num);
    const body = decimals === 0 ? Math.round(abs).toLocaleString('en-US') : abs.toFixed(decimals);
    if (num > 0) return `+${body}`;
    if (num < 0) return `−${body}`;
    return body;
}

export function formatArcPercent(value, decimals = 1) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return `${(Number(value) * 100).toFixed(decimals)}%`;
}

export function formatArcInt(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return Math.round(Number(value)).toLocaleString('en-US');
}

/**
 * Map a Career Arcs directory entry into the p1..p12 percentage shape expected by
 * LongevityCareerLengthChart, so player profile pages immediately use Career Arcs survival.
 */
export function careerArcsLongevityProfile(entry, metadata = null) {
    if (!entry || typeof entry !== 'object') return null;
    const out = {
        player_name: entry.player_name,
        player_key: entry.player_key,
        remaining_qual_seasons: Number.isFinite(Number(entry.remaining_qual_seasons))
            ? Number(entry.remaining_qual_seasons)
            : null,
        model_version: metadata?.modelVersion ?? null,
        issue_date: metadata?.issueDate ?? null
    };
    let hasAny = false;
    for (let k = 1; k <= 12; k += 1) {
        const raw = Number.parseFloat(entry[`s${k}`]);
        if (Number.isFinite(raw)) {
            out[`p${k}`] = raw <= 1 ? raw * 100 : raw;
            hasAny = true;
        } else {
            out[`p${k}`] = null;
        }
    }
    return hasAny ? out : null;
}

/**
 * Detect when survivor selection makes a raw mean diverge noticeably from within-career change
 * (e.g., flat raw means caused by weaker simulated paths exiting the league first).
 */
export function survivorSelectionNotice(yearRow, y1Row, side = 'total', draws = null) {
    if (!yearRow || !y1Row) return null;
    if (yearRow.age_extrapolation) {
        return {
            kind: 'extrapolation',
            title: 'Age 42+ extrapolation zone',
            body: `Historical NBA samples past age 42 are sparse. Treat late-age play odds (${formatArcPercent(yearRow.p_play, 1)}) as illustrative tail behavior.`
        };
    }
    const rawKey = side === 'o' ? 'o' : side === 'd' ? 'd' : 'total';
    const deltaKey =
        side === 'o'
            ? 'same_careers_delta_o'
            : side === 'd'
              ? 'same_careers_delta_d'
              : 'same_careers_delta_total';
    const rawCur = yearRow[rawKey];
    const rawY1 = y1Row[rawKey];
    const matched = yearRow[deltaKey];
    const matchedCount =
        yearRow.p_both != null && Number.isFinite(Number(draws)) && Number(draws) > 0
            ? Math.round(Number(yearRow.p_both) * Number(draws))
            : null;
    if (yearRow.h <= 1 || rawCur == null || rawY1 == null || matched == null) {
        return {
            kind: 'neutral',
            title: 'Same-career trajectory check',
            body:
                yearRow.h <= 1
                    ? 'Year +1 is the first full projected season. Select any later year on the chart to compare raw survivor means against matched-career change.'
                    : `Rated draws in this season: ${formatArcInt(yearRow.rated_draws)}.`
        };
    }
    const rawDiff = rawCur - rawY1;
    const gap = rawDiff - matched;
    const sampleText =
        matchedCount != null
            ? `${formatArcInt(matchedCount)} paths rated in both years`
            : `${formatArcInt(yearRow.rated_draws)} rated paths in this year`;
    if (Math.abs(gap) >= 0.15) {
        const directionNote =
            gap > 0
                ? 'weaker paths exit the league first.'
                : 'delayed-entry or returning paths enter the active pool.';
        return {
            kind: 'survivorship',
            title: `Pool-composition effect (${formatArcSigned(gap, 2)} vs. matched)`,
            body: `Raw survivor mean moves ${formatArcSigned(rawDiff, 2)} from Year +1, while the same simulated careers (${sampleText}) move ${formatArcSigned(matched, 2)} — ${directionNote}`
        };
    }
    return {
        kind: 'neutral',
        title: 'Same-career trajectory check',
        body: `Raw survivor mean moves ${formatArcSigned(rawDiff, 2)} from Year +1 vs. ${formatArcSigned(matched, 2)} within the same simulated careers (${sampleText}).`
    };
}

export function filterCareerArcsRows(rows, query = '', scope = 'all') {
    if (!Array.isArray(rows) || rows.length === 0) return [];
    let filtered = rows;
    if (scope === 'linked') {
        filtered = filtered.filter((row) => row.nba_id != null);
    } else if (scope === 'unlinked') {
        filtered = filtered.filter((row) => row.nba_id == null);
    }
    const trimmed = String(query ?? '').trim();
    if (!trimmed) return filtered;
    if (/^-?\d+$/.test(trimmed)) {
        const exact = filtered.filter(
            (row) => String(row.player_key) === trimmed || (row.nba_id != null && String(row.nba_id) === trimmed)
        );
        if (exact.length > 0) return exact;
    }
    const byName = searchByName(filtered, trimmed, { name: (row) => row.player_name ?? '' });
    if (byName.length > 0) return byName;
    const needle = trimmed.toLowerCase();
    return filtered.filter(
        (row) =>
            String(row.player_name ?? '').toLowerCase().includes(needle) ||
            String(row.player_key ?? '').includes(needle) ||
            (row.draft_slot != null && `#${row.draft_slot}`.includes(needle))
    );
}

export const CAREER_ARCS_SORT_CONFIG = Object.freeze({
    player_name: { type: 'text' },
    age_at_first_season: { type: 'number' },
    y1_total: { type: 'number' },
    y1_o: { type: 'number' },
    y1_d: { type: 'number' },
    total_1_3: { type: 'number' },
    p_positive_total_1_3: { type: 'number' },
    remaining_qual_seasons: { type: 'number' },
    s1: { type: 'number' },
    s5: { type: 'number' },
    s10: { type: 'number' },
    future_minutes: { type: 'number' },
    future_value: { type: 'number' }
});

export const CAREER_ARCS_CSV_COLUMNS = Object.freeze([
    { header: 'Player Key', accessor: 'player_key' },
    { header: 'NBA ID', accessor: 'nba_id' },
    { header: 'Key Type', accessor: 'key_type' },
    { header: 'Player', accessor: 'player_name' },
    { header: 'Draft Year', accessor: 'draft_year' },
    { header: 'Draft Pick', accessor: 'draft_slot' },
    { header: 'First Season Age', accessor: 'age_at_first_season', format: (v) => (v == null ? '' : Number(v).toFixed(2)) },
    { header: 'Y1 Total NPI-RAPM', accessor: 'y1_total', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: 'Y1 Offense', accessor: 'y1_o', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: 'Y1 Defense', accessor: 'y1_d', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: '3-Yr Mean Total', accessor: 'total_1_3', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: 'P(Total > 0, Y1)', accessor: 'p_positive_total', format: (v) => (v == null ? '' : Number(v).toFixed(4)) },
    { header: 'P(Total > 0, Y1-3)', accessor: 'p_positive_total_1_3', format: (v) => (v == null ? '' : Number(v).toFixed(4)) },
    { header: 'Exp. Qualifying Seasons', accessor: 'remaining_qual_seasons', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: 'Future Minutes', accessor: 'future_minutes', format: (v) => (v == null ? '' : Number(v).toFixed(1)) },
    { header: 'Future Value (Pts vs Avg)', accessor: 'future_value', format: (v) => (v == null ? '' : Number(v).toFixed(2)) },
    ...Array.from({ length: 15 }, (_, idx) => {
        const k = idx + 1;
        return {
            header: `S(${k})`,
            accessor: `s${k}`,
            format: (v) => (v == null ? '' : Number(v).toFixed(4))
        };
    })
]);
