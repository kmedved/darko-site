// Pure helpers for serving WOWY leaderboards and player histories from the static WOWY release
// (#1177). Kept free of $app and release/index.js imports so node --test and the exporter harness
// can load it directly.

import { teamOptionsFromRows } from '../utils/wowyFilterOptions.js';

function nonEmptyStrings(value) {
    const values = Array.isArray(value) ? value : [value];
    const unique = new Set();
    for (const item of values) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (trimmed) unique.add(trimmed);
    }
    return [...unique];
}

function normalizedText(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed || null;
}

function normalizeHeightInches(value) {
    const height = Number.parseFloat(value);
    return Number.isFinite(height) && height >= 60 && height <= 96 ? height : null;
}

/** Linear-time SQL `LIKE '%' || pattern || '%'` matcher (`%` = any chars, `_` = any 1 char). */
function matchSqlLikeSubstring(text, pattern) {
    const p = `%${pattern.replace(/%+/g, '%')}%`;
    let ti = 0;
    let pi = 0;
    let starIdx = -1;
    let matchIdx = 0;
    while (ti < text.length) {
        if (pi < p.length && (p[pi] === '_' || p[pi] === text[ti])) {
            ti += 1;
            pi += 1;
        } else if (pi < p.length && p[pi] === '%') {
            starIdx = pi;
            matchIdx = ti;
            pi += 1;
        } else if (starIdx !== -1) {
            pi = starIdx + 1;
            matchIdx += 1;
            ti = matchIdx;
        } else {
            return false;
        }
    }
    while (pi < p.length && p[pi] === '%') pi += 1;
    return pi === p.length;
}

function buildSearchMatcher(search) {
    if (!search) return null;
    const needle = search.toLowerCase();
    if (!needle.includes('%') && !needle.includes('_')) {
        return (haystack) => haystack.includes(needle);
    }
    return (haystack) => matchSqlLikeSubstring(haystack, needle);
}

/**
 * Normalize raw unpacked rows from `wowy/leaderboard.<hash8>.json` (`adjusted`) once per instance,
 * precomputing the lowercase search haystack and team filter choices so every `/wowy` request runs
 * in a few milliseconds without re-normalizing all ~21k rows.
 */
export function prepareStaticWowyAdjustedLeaderboard(rawRows = [], rawHeights = []) {
    const entries = [];
    for (const raw of Array.isArray(rawRows) ? rawRows : []) {
        const nbaId = Number(raw?.nba_id);
        const season = Number(raw?.season);
        if (!Number.isInteger(nbaId) || nbaId === 0 || !Number.isInteger(season) || season < 1957) continue;

        const leaderboardRank = Number(raw?.leaderboard_rank);
        const teamName = normalizedText(raw?.team_name);
        const teamCode = normalizedText(raw?.team_code);
        const teamCodes = nonEmptyStrings(raw?.team_codes);
        const teamNames = nonEmptyStrings(raw?.team_names);
        if (teamCodes.length === 0 && teamCode) teamCodes.push(teamCode);
        if (teamNames.length === 0 && teamName) teamNames.push(teamName);
        const teamSortLabel = (teamCodes.length > 0 ? teamCodes : teamNames).join(' / ');
        const filterPosition = normalizedText(raw?.filter_position);
        const exposure = raw?.exposure ?? null;
        const lastDate = raw?.last_date ?? null;

        const row = {
            nba_id: nbaId,
            season,
            leaderboard_rank: Number.isInteger(leaderboardRank) && leaderboardRank > 0 ? leaderboardRank : null,
            player_name: raw?.player_name ?? null,
            league: 'NBA',
            cross_league_level_identified: true,
            team_name: teamName,
            team_code: teamCode ?? teamCodes[0] ?? null,
            team_codes: teamCodes,
            team_names: teamNames,
            team_sort_label: teamSortLabel,
            tm_id: null,
            position: null,
            filter_position: filterPosition,
            height_inches: normalizeHeightInches(raw?.height_inches),
            snapshot_context: 'season-adjusted',
            wowy_rapm: raw?.wowy_rapm ?? null,
            wowy_orapm: raw?.wowy_orapm ?? null,
            wowy_drapm: raw?.wowy_drapm ?? null,
            exposure,
            season_possessions: exposure,
            minutes: raw?.minutes ?? null,
            bpm: raw?.bpm ?? null,
            date: lastDate,
            career_game_num: null,
            season_games: raw?.season_games ?? null,
            playoff_games: raw?.playoff_games ?? null,
            playoff_possessions: raw?.playoff_possessions ?? null,
            first_date: raw?.first_date ?? null,
            last_date: lastDate,
            method_version: raw?.method_version ?? null,
            application_model: raw?.application_model ?? null
        };

        // Match Postgres `lower(concat_ws(' ', player_name, team_code, team_name,
        // array_to_string(team_codes, ' '), array_to_string(team_names, ' '),
        // league, filter_position, season::text))`.
        const searchParts = [
            row.player_name,
            row.team_code,
            row.team_name,
            teamCodes.join(' '),
            teamNames.join(' '),
            row.league,
            row.filter_position,
            String(row.season)
        ].filter((part) => part !== null && part !== undefined);

        entries.push({
            row,
            searchText: searchParts.join(' ').toLowerCase(),
            positionParts: filterPosition ? filterPosition.split('-') : [],
            playerNameLower: typeof row.player_name === 'string' ? row.player_name.toLowerCase() : null,
            teamSortLower: typeof row.team_sort_label === 'string' ? row.team_sort_label.toLowerCase() : null
        });
    }

    const heights = [...new Set(
        (Array.isArray(rawHeights) ? rawHeights : [])
            .map((value) => Number(value))
            .filter((value) => Number.isFinite(value) && value >= 60 && value <= 96)
            .map((value) => Math.round(value))
    )].sort((a, b) => a - b);

    const teams = teamOptionsFromRows(entries.map((entry) => entry.row));

    return { entries, teams, heights };
}

function compareNullableStrings(left, right, sign) {
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    if (left === right) return 0;
    return sign * left.localeCompare(right, 'en');
}

function compareNullableNumbers(left, right, sign) {
    const a = typeof left === 'number' && Number.isFinite(left) ? left : null;
    const b = typeof right === 'number' && Number.isFinite(right) ? right : null;
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    if (a === b) return 0;
    return sign * (a - b);
}

function compareNullableDates(left, right, sign) {
    const a = typeof left === 'string' && left ? left : null;
    const b = typeof right === 'string' && right ? right : null;
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    if (a === b) return 0;
    return sign * (a < b ? -1 : 1);
}

function compareAllTimeTieBreak(a, b) {
    const rapm = compareNullableNumbers(a.row.wowy_rapm, b.row.wowy_rapm, -1);
    if (rapm !== 0) return rapm;
    const season = compareNullableNumbers(a.row.season, b.row.season, -1);
    if (season !== 0) return season;
    return a.row.nba_id - b.row.nba_id;
}

function entryComparator(sortColumn, sortDirection) {
    const sign = sortDirection === 'asc' ? 1 : -1;
    return (a, b) => {
        let primary = 0;
        if (sortColumn === 'player_name') {
            primary = compareNullableStrings(a.playerNameLower, b.playerNameLower, sign);
        } else if (sortColumn === 'team_sort_label') {
            primary = compareNullableStrings(a.teamSortLower, b.teamSortLower, sign);
        } else if (sortColumn === 'last_date') {
            primary = compareNullableDates(a.row.last_date, b.row.last_date, sign);
        } else {
            primary = compareNullableNumbers(a.row[sortColumn], b.row[sortColumn], sign);
        }
        return primary !== 0 ? primary : compareAllTimeTieBreak(a, b);
    };
}

/**
 * Filter, sort and slice Season-Adjusted all-time WOWY rows with exact parity to
 * `public.get_wowy_all_time_player_seasons_page('adjusted', ...)`.
 */
export function queryStaticWowyAdjustedAllTimePage(prepared, normalized) {
    const {
        limit,
        offset,
        minPossessions,
        maxPossessions,
        search,
        team,
        position,
        minHeight,
        maxHeight,
        sortColumn,
        sortDirection
    } = normalized;
    const matchesSearch = buildSearchMatcher(search);

    const filtered = [];
    for (const entry of prepared?.entries ?? []) {
        const { row } = entry;
        if (minPossessions !== null && !(typeof row.season_possessions === 'number' && row.season_possessions >= minPossessions)) {
            continue;
        }
        if (maxPossessions !== null && !(typeof row.season_possessions === 'number' && row.season_possessions <= maxPossessions)) {
            continue;
        }
        if (team !== null && !row.team_codes.includes(team) && !row.team_names.includes(team)) {
            continue;
        }
        if (position !== null && !entry.positionParts.includes(position)) {
            continue;
        }
        if (minHeight !== null && !(typeof row.height_inches === 'number' && row.height_inches >= minHeight)) {
            continue;
        }
        if (maxHeight !== null && !(typeof row.height_inches === 'number' && row.height_inches <= maxHeight)) {
            continue;
        }
        if (matchesSearch && !matchesSearch(entry.searchText)) {
            continue;
        }
        filtered.push(entry);
    }

    filtered.sort(entryComparator(sortColumn, sortDirection));
    const totalCount = filtered.length;
    const players = filtered.slice(offset, offset + limit).map((entry) => entry.row);
    return {
        players,
        totalCount,
        hasMore: offset + players.length < totalCount,
        activated: true
    };
}

/**
 * Season-view rows for `/wowy?season=YYYY`, matching `get_wowy_adjusted_season_player_ratings(p_season)`
 * + `wowy_season_box_context` joined and sorted by `wowy_rapm DESC, player_name ASC`.
 */
export function filterStaticWowyAdjustedSeasonPlayers(prepared, seasonEndYear) {
    const rows = [];
    for (const entry of prepared?.entries ?? []) {
        if (entry.row.season !== seasonEndYear) continue;
        rows.push({
            ...entry.row,
            leaderboard_rank: null,
            league: null,
            cross_league_level_identified: null,
            season_possessions: null
        });
    }
    return rows.sort((a, b) => {
        const left = Number.parseFloat(a?.wowy_rapm);
        const right = Number.parseFloat(b?.wowy_rapm);
        if (!Number.isFinite(left) && !Number.isFinite(right)) {
            return String(a?.player_name || '').localeCompare(String(b?.player_name || ''));
        }
        if (!Number.isFinite(left)) return 1;
        if (!Number.isFinite(right)) return -1;
        if (right !== left) return right - left;
        return String(a?.player_name || '').localeCompare(String(b?.player_name || ''));
    });
}

/**
 * Join the current DARKO active roster with the latest observed WOWY ratings and player bio metadata
 * for `/wowy?view=current`. Players without an observed WOWY game are omitted, matching
 * `get_active_wowy_player_ratings()`.
 */
export function buildStaticActiveWowyRows({ activePlayers = [], latestWowyRows = [], playerDimMap = null } = {}) {
    const latestById = new Map();
    for (const row of latestWowyRows ?? []) {
        const id = Number(row?.nba_id);
        if (Number.isInteger(id) && id !== 0) latestById.set(id, row);
    }
    const rows = [];
    for (const active of activePlayers ?? []) {
        const nbaId = Number(active?.nba_id);
        if (!Number.isInteger(nbaId) || nbaId === 0) continue;
        const latest = latestById.get(nbaId);
        if (!latest) continue;
        const dim = playerDimMap?.get?.(nbaId) ?? null;
        rows.push({
            nba_id: nbaId,
            player_name: dim?.player_name ?? active.player_name ?? latest.player_name ?? null,
            team_name: active.team_name ?? dim?.current_team ?? null,
            tm_id: active.tm_id ?? null,
            position: active.position ?? dim?.position ?? null,
            height_inches: dim?.height ?? active.height ?? null,
            wowy_rapm: latest.wowy_rapm ?? null,
            wowy_orapm: latest.wowy_orapm ?? null,
            wowy_drapm: latest.wowy_drapm ?? null,
            exposure: latest.exposure ?? null,
            date: latest.date ?? null,
            career_game_num: latest.career_game_num ?? null
        });
    }
    return rows;
}
