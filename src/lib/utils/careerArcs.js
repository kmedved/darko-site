import { unpackRows } from './columnar.js';
import { searchByName } from './nameSearch.js';
import { seasonLabelFromEndYear } from './timeMachine.js';

export const CAREER_ARCS_PLAYER_KEY_RE = /^-?[1-9]\d*$/;

export function parseCareerArcsPlayerKey(raw) {
    const text = String(raw ?? '').trim();
    return CAREER_ARCS_PLAYER_KEY_RE.test(text) ? text : null;
}

/** One player's payload as the page reads it: his forecast years, past seasons and simulated careers. */
export function unpackCareerArcsPlayer(raw) {
    if (!raw || typeof raw !== 'object' || !raw.meta || !raw.years) return null;
    return {
        meta: raw.meta,
        years: unpackRows(raw.years).map((row) => ({ ...row, seasonLabel: seasonLabelFromEndYear(row.target_season) })),
        // Releases built without these two inputs draw the forecast alone.
        history: raw.history ? unpackRows(raw.history) : [],
        careers: raw.careers ?? null,
        careerSalaries: raw.career_fair_salary ?? null,
        careerTiers: raw.career_tiers == null ? [] : raw.career_tiers.split(' ')
    };
}

export function formatArcSigned(value, decimals = 1) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    const num = Number(value);
    const body = decimals === 0
        ? Math.round(Math.abs(num)).toLocaleString('en-US')
        : Math.abs(num).toFixed(decimals);
    if (Number(body.replaceAll(',', '')) === 0) return body;
    return `${num > 0 ? '+' : '−'}${body}`;
}

export function formatArcInt(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return Math.round(Number(value)).toLocaleString('en-US');
}

/** A simulated chance. Simulations never prove 0% or 100%, so the ends read "<1%" and ">99%". */
export function formatArcOdds(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    const percent = Number(value) * 100;
    if (percent < 1) return '<1%';
    if (percent > 99) return '>99%';
    return `${Math.round(percent)}%`;
}

/** Prose with its hyphens made unbreakable, so a season like 2031-32 never splits across two lines. */
export const unbroken = (text) => text.replaceAll('-', '\u2011');

export const ARC_SIDES = Object.freeze({
    total: Object.freeze({ label: 'Overall', color: 'var(--accent)' }),
    o: Object.freeze({ label: 'Offense', color: 'var(--offense)' }),
    d: Object.freeze({ label: 'Defense', color: 'var(--defense)' })
});

const sideValue = (row, side) => {
    if (side !== 'total') return row[side] ?? null;
    return row.o == null || row.d == null ? null : row.o + row.d;
};

/**
 * A player's career as one line, oldest season first: past seasons, his rating now, then the
 * forecast. Ages are the forecast's own (his age in each season's February), so a past season and a
 * future one sit on the same scale. `play` is the chance he plays that season: 1 in the past, and
 * what every mark of the forecast fades by.
 */
export function careerPoints(player, side = 'total') {
    const { meta, years, history } = player;
    const first = years[0];
    if (!first) return [];
    const ageIn = (season) => meta.age_at_first_season - (first.target_season - season);
    const point = (kind, season, values) => ({ kind, season, seasonLabel: seasonLabelFromEndYear(season), age: ageIn(season), play: 1, ...values });
    const points = history.map((row) => point('past', row.season, {
        value: sideValue(row, side), o: row.o, d: row.d, games: row.games, minutes: row.minutes
    }));
    const now = sideValue({ o: meta.o_now, d: meta.d_now }, side);
    if (now !== null) points.push(point('now', first.target_season - 1, { value: now, o: meta.o_now, d: meta.d_now }));
    for (const row of years) {
        if (row[`${side}_display`] == null) continue;
        points.push(point('future', row.target_season, {
            h: row.h,
            fairSalary: row.fair_salary,
            value: row[`${side}_display`],
            o: row.o_display,
            d: row.d_display,
            play: row.p_play ?? 0,
            low: row[`${side}_p10`],
            midLow: row[`${side}_p25`],
            midHigh: row[`${side}_p75`],
            high: row[`${side}_p90`],
            minutes: row.p_play > 0 ? row.minutes / row.p_play : null,
            sparse: Boolean(row.age_extrapolation)
        }));
    }
    return points;
}

/** The simulated careers as lines of { age, seasonLabel, value } from next season on; a missed season is null. */
export function careerPaths(player, side = 'total') {
    const { meta, careers, years } = player;
    if (!careers) return [];
    return careers.o.map((offense, index) => offense.map((o, season) => ({
        age: meta.age_at_first_season + season,
        seasonLabel: seasonLabelFromEndYear(years[0].target_season + season),
        value: side === 'total' && careers.total ? careers.total[index][season] : sideValue({ o, d: careers.d[index][season] }, side)
    })));
}

/** One simulated career's best season (null if he's never rated in it) and its last one (null if there's none). */
export function describePath(path) {
    const best = path.reduce((top, point) => (point.value !== null && point.value > (top?.value ?? -Infinity) ? point : top), null);
    return { last: path.at(-1) ?? null, best };
}

/** Rank the displayed simulations by career value. Older files have only ratings. */
export function extremePaths(paths, salaries = null) {
    const size = (path) => path.reduce((sum, point) => sum + Math.max(0, point.value ?? 0) + 0.01, 0);
    const order = paths.map((path, index) => ({ index, size: salaries?.[index] ?? size(path) })).sort((a, b) => b.size - a.size);
    return { best: order[0]?.index ?? null, worst: order.at(-1)?.index ?? null };
}

/** The first season he is less likely than not to play, or null when it's past the forecast. */
export function evenOddsPoint(points) {
    return points.find((point) => point.kind === 'future' && point.play < 0.5) ?? null;
}

/**
 * What a season amounts to, best first, ending with not playing at all. The order is the publisher's
 * TIERS in static_release_career_arcs.py, and `is` finishes the sentence "in 2030-31 he's …".
 */
export const CAREER_TIERS = Object.freeze([
    { name: 'MVP candidate', short: 'MVP', is: 'an MVP candidate' },
    { name: 'Max player', short: 'Max', is: 'a max player' },
    { name: 'All-Star', short: 'All-Star', is: 'an All-Star' },
    { name: 'Starter', short: 'Starter', is: 'a starter' },
    { name: 'Rotation player', short: 'Rotation', is: 'a rotation player' },
    { name: 'Bench', short: 'Bench', is: 'on the bench' },
    { name: 'Out of the league', short: 'Out', is: 'out of the league' }
].map(Object.freeze));
export const OUT_TIER = CAREER_TIERS.length - 1;

/** The tier one simulated career is in, `h` seasons after this one. */
export function tierAt(career, h) {
    const code = career[h - 1];
    return code === undefined || code === '-' ? OUT_TIER : Number(code);
}

/** Each tier's share of the simulated careers, `h` seasons after this one. */
export function tierOdds(careers, h) {
    const odds = Array(CAREER_TIERS.length).fill(0);
    for (const career of careers) odds[tierAt(career, h)] += 1 / careers.length;
    return odds;
}

/**
 * The seasons to draw his careers at, as `h`: evenly spaced, at most `most` of them, from this season
 * (when he has a tier now) to roughly the season where `over` of his careers are over.
 */
export function flowStops(careers, tierNow, most, over = 0.9) {
    const longest = Math.max(...careers.map((career) => career.length));
    let last = 1;
    while (last < longest && tierOdds(careers, last)[OUT_TIER] < over) last += 1;
    const from = tierNow == null ? 1 : 0;
    const step = Math.max(1, Math.round((last - from) / (most - 1)));
    const count = Math.min(most, Math.max(4, Math.ceil((last - from) / step) + 1));
    return Array.from({ length: count }, (_, index) => from + index * step);
}

/**
 * How many careers are in each tier at each stop, and how many move between each pair on the way to
 * the next. `through` ({ stop, tier }) keeps only the careers that are in that tier at that stop.
 */
export function careerFlow(careers, stops, tierNow, through = null) {
    const empty = () => Array(CAREER_TIERS.length).fill(0);
    const nodes = stops.map(empty);
    const links = stops.slice(1).map(() => CAREER_TIERS.map(empty));
    const routes = [];
    for (const career of careers) {
        const route = stops.map((h) => (h === 0 ? tierNow : tierAt(career, h)));
        if (through && route[through.stop] !== through.tier) continue;
        routes.push(route);
        route.forEach((tier, stop) => {
            nodes[stop][tier] += 1;
            if (stop) links[stop - 1][route[stop - 1]][tier] += 1;
        });
    }
    return { total: routes.length, nodes, links, routes };
}

export function bestTier(career) {
    return Math.min(OUT_TIER, ...Array.from(career, (_, index) => tierAt(career, index + 1)));
}

/** The share of the simulated careers whose best season still to come is in each tier. */
export function bestTierOdds(careers) {
    const odds = Array(CAREER_TIERS.length).fill(0);
    for (const career of careers) {
        odds[bestTier(career)] += 1 / careers.length;
    }
    return odds;
}

/** Three seasons to look at one by one, as `h`: nearer ones for a player whose career is nearly over. */
export function outcomeSeasons(careers) {
    if (!careers.length) return [];
    return tierOdds(careers, 10)[OUT_TIER] < 0.95 ? [3, 5, 10] : [1, 3, 5];
}

/** The best outcome he's likelier than not to match or beat. */
export function likelyTier(odds) {
    let reach = 0;
    const tier = odds.findIndex((share) => (reach += share) >= 0.5);
    return tier === -1 ? OUT_TIER : tier;
}

/**
 * His chance of matching or beating an outcome, as a sentence: in `season`, or at any time from here
 * on when that's null. Without a `picked` tier it's his likelyTier.
 */
export function becomes(odds, tierNow, season = null, picked = null) {
    const tier = picked ?? likelyTier(odds);
    const chance = odds.slice(0, tier + 1).reduce((sum, share) => sum + share, 0);
    if (tier === OUT_TIER) {
        const out = season ? `he’s out of the league in ${season}` : tierNow == null ? 'he doesn’t play in the NBA' : 'this is his last season';
        return `${formatArcOdds(odds[OUT_TIER])} chance ${out}.`;
    }
    const lead = `${formatArcOdds(chance)} chance he`;
    if (tier === OUT_TIER - 1) return season ? `${lead}’s in the league in ${season}.` : `${lead} plays ${tierNow == null ? 'in the NBA' : 'another season'}.`;
    const level = `${CAREER_TIERS[tier].is}${tier === 0 ? '' : ' or better'}`;
    if (season) return `${lead}’s ${level} in ${season}.`;
    return tierNow != null && tierNow <= tier ? `${lead} has another season as ${level}.` : `${lead} becomes ${level}.`;
}

/** What a picked outcome's own number means, next to the bigger one in the sentence above it. */
export function outcomeDetail(odds, tier, season = null, ranks = []) {
    const share = formatArcOdds(odds[tier]);
    if (tier === OUT_TIER) return `${formatArcOdds(1 - odds[OUT_TIER])} chance he’s ${season ? 'still playing' : 'back for more'}.`;
    if (tier === 0) return ranks[0] ? `As valuable per game as today’s top ${ranks[0]}.` : '';
    if (tier === OUT_TIER - 1) return `${share} chance he${season ? '’s on' : ' never gets off'} the bench.`;
    if (season) return `${share} chance he’s exactly that, and no better.`;
    return `${share} chance that’s as good as he gets.`;
}

/**
 * The chance each season is his last, by season, from this one to the point where nearly every
 * simulated career is over; the final bar takes the rest.
 */
export function lastSeasonOdds(careers, firstSeason) {
    if (!careers.length) return [];
    const ends = [];
    for (const { length } of careers) ends[length] = (ends[length] ?? 0) + 1 / careers.length;
    const odds = Array.from(ends, (share) => share ?? 0);
    let left = 1;
    const end = Math.max(5, odds.findIndex((share) => (left -= share) < 0.03));
    const bars = odds.slice(0, end + 1);
    bars[end] = (bars[end] ?? 0) + odds.slice(end + 1).reduce((sum, share) => sum + share, 0);
    return Array.from(bars, (share, seasons) => ({
        season: firstSeason - 1 + seasons,
        orLater: seasons === end && odds.length > end + 1,
        odds: share ?? 0
    }));
}

/**
 * The shortest run of seasons that holds at least half of his careers' endings: `from` and `to` index
 * the bars above. No one season stands out from its neighbors, so this is what the bars can answer.
 */
export function likelyEnding(bars) {
    let best = null;
    for (let from = 0; from < bars.length; from += 1) {
        let odds = 0;
        for (let to = from; to < bars.length; to += 1) {
            odds += bars[to].odds;
            if (odds < 0.5) continue;
            const longer = best ? to - from - (best.to - best.from) : -1;
            if (longer < 0 || (longer === 0 && odds > best.odds)) best = { from, to, odds };
            break;
        }
    }
    return best;
}

/**
 * His typical age in the best season he has left, whether or not it beats his best so far; that chance
 * is `p_best_ahead`. It comes from each simulated career's own best season (`peak_h`, 1 for next season,
 * published with the careers): the projected line can't show it, because the weaker careers end first
 * and lift the average of those still going.
 */
export function bestAheadAge(row) {
    return row.peak_h == null ? null : row.age_at_first_season + Math.round(row.peak_h) - 1;
}

/** The rating `p_best_ahead` is measured against, in words: today's, or a past season's average if that was higher. */
export function bestSoFar({ meta, history }) {
    const now = meta.o_now + meta.d_now;
    const past = history.reduce((top, row) => (row.o + row.d > (top ? top.o + top.d : now) ? row : top), null);
    return past ? `his best so far, ${formatArcSigned(past.o + past.d)} in ${seasonLabelFromEndYear(past.season)}` : `today’s ${formatArcSigned(now)}`;
}

/** The share of his career minutes already played, this season's included, or null without past seasons. */
export function careerShareBehind({ meta, history }) {
    if (meta.p_best_ahead == null) return null;
    const behind = history.reduce((sum, row) => sum + row.minutes, meta.prev_min ?? 0);
    return behind > 0 ? behind / (behind + meta.future_minutes) : null;
}

/** The forecast in one line. */
export function arcHeadline(player) {
    const { meta, years } = player;
    const next = years[0];
    if (!next) return '';
    if (next.p_play < 0.5) return `${formatArcOdds(next.p_play)} chance of playing in ${next.seasonLabel}.`;
    const seasons = Math.round(meta.remaining_qual_seasons);
    const left = seasons < 1 ? 'less than one more season' : `about ${seasons} more season${seasons === 1 ? '' : 's'}`;
    // Someone who hasn't been rated yet has no best to beat.
    if (meta.p_best_ahead == null) return `Projected at ${formatArcSigned(next.total_display)} next season, with ${left} after this one.`;
    return `${formatArcOdds(meta.p_best_ahead)} chance of a season rated above ${bestSoFar(player)}. ${left[0].toUpperCase()}${left.slice(1)} after this one.`;
}

/** Expected career dollars among the draws that pass through a chosen outcome. */
export function outcomeValue(player, matches) {
    if (!player.careerSalaries) return null;
    let sum = 0, count = 0;
    player.careerTiers.forEach((career, index) => {
        if (matches(career)) {
            sum += player.careerSalaries[index];
            count++;
        }
    });
    return count ? sum / count : null;
}

/** Cumulative fair salary including missed seasons. Older releases only have points above average. */
export function cumulativeValue(player, seasons = player.years.length) {
    let sum = 0;
    return player.years.slice(0, seasons).map((year) => (sum += year.fair_salary ?? year.expected_value ?? 0));
}

/**
 * Who has added up the most after each number of seasons, as runs: { index, from, to } in seasons.
 * With `ties`, a season whose top two print as the same value has no leader: its index is null.
 */
export function valueLeaders(series, { ties = false, unit = 1 } = {}) {
    const runs = [];
    for (let season = 0; season < series[0].length; season += 1) {
        const leader = series.reduce((top, values, item) => (values[season] > series[top][season] ? item : top), 0);
        const tied = ties && series.some((values, item) => item !== leader && formatArcSigned(values[season] / unit, 0) === formatArcSigned(series[leader][season] / unit, 0));
        const index = tied ? null : leader;
        if (runs.at(-1)?.index === index) runs.at(-1).to = season + 1;
        else runs.push({ index, from: season + 1, to: season + 1 });
    }
    return runs;
}

/** The answer to "who would you rather have?", which often depends on for how long. */
export function ratherHave(names, series, firstSeason, dollars = false) {
    // Dollars are displayed to the nearest tenth of a million.
    const runs = valueLeaders(series, { ties: true, unit: dollars ? 100_000 : 1 });
    if (runs.length === 1) return runs[0].index === null ? 'About even, however long you keep them.' : `${names[runs[0].index]}, however long you keep him.`;
    return runs.map(({ index, to }, item) => {
        const name = names[index] ?? 'About even';
        if (item === runs.length - 1) return `${name} if it’s any longer.`;
        return `${name} ${item || index === null ? '' : 'if you keep him '}through ${seasonLabelFromEndYear(firstSeason + to - 1)}.`;
    }).join(' ');
}

/**
 * Pairs of players worth arguing over, from their published files: one is worth more at first and the
 * other in the long run. The best pairs are two big futures, far apart in age; nobody is in two.
 * Each is { keys, values, careers }, whoever wins the long run first: what both have added up after
 * each season, and their whole careers as [season, rating], a future rating shrunk by the chance he's
 * done by then.
 */
export function careerMatchups(payloads, count = 3) {
    const entries = payloads
        .map((payload) => ({ payload, meta: payload.meta, values: cumulativeValue({ years: unpackRows(payload.years) }) }))
        .sort((a, b) => b.values.at(-1) - a.values.at(-1))
        .slice(0, 30);
    const pairs = entries.flatMap((later, index) => entries.slice(index + 1).flatMap((first) => {
        const runs = valueLeaders([later.values, first.values]);
        if (runs.length !== 2) return [];
        const apart = Math.abs(later.meta.age_at_first_season - first.meta.age_at_first_season);
        return [{ both: [later, first], worth: first.values.at(-1) * Math.sqrt(apart) }];
    })).sort((a, b) => b.worth - a.worth);
    const chosen = [];
    for (const { both } of pairs) {
        const keys = both.map(({ meta }) => String(meta.player_key));
        if (chosen.length === count) break;
        if (chosen.some((matchup) => matchup.keys.some((key) => keys.includes(key)))) continue;
        const league = buildCareerArcsLeague(both.map(({ payload }) => payload));
        const careers = keys.map((key) => leagueCareer(league, key).map(({ season, rating, play }) => [season, Number((rating * play).toFixed(2))]));
        chosen.push({ keys, values: both.map(({ values }) => values.map(Math.round)), careers });
    }
    return chosen;
}

/** Seasons ahead the league view and the directory's small lines cover. */
export const LEAGUE_SEASONS = 15;

/**
 * Every player's rating, chance of playing and expected value by season, in one small file: the
 * league views and the directory's lines need all 549 players at once, and a player's own file is
 * twenty times bigger. `past` runs season by season from `since` to last season, null where he had
 * no rating. Built from the player files at deploy (materialize.mjs).
 */
export function buildCareerArcsLeague(payloads) {
    const round = (value, digits) => (value == null ? null : Number(value.toFixed(digits)));
    const league = { firstSeason: null, players: {} };
    if (payloads[0]?.meta.future_fair_salary != null) league.fairSalary = true;
    for (const { meta, years, history } of payloads) {
        const rows = unpackRows(years).slice(0, LEAGUE_SEASONS);
        league.firstSeason ??= rows[0].target_season;
        const past = new Map((history ? unpackRows(history) : []).map((row) => [row.season, row]));
        const since = past.size ? Math.min(...past.keys()) : null;
        const seasons = since === null ? [] : Array.from({ length: league.firstSeason - 1 - since }, (_, index) => past.get(since + index));
        league.players[meta.player_key] = {
            since,
            past: seasons.map((row) => row ? round(row.o + row.d, 2) : null),
            now: meta.o_now == null || meta.d_now == null ? null : round(meta.o_now + meta.d_now, 2),
            ...(league.fairSalary && { salaryHistory: [...seasons.map((row) => row?.fair_salary ?? null), meta.fair_salary_pace ?? null] }),
            total: rows.map((row) => round(row.total_display, 2)),
            play: rows.map((row) => round(row.p_play, 3)),
            value: rows.map((row) => league.fairSalary ? Math.round(row.fair_salary) : round(row.expected_value, 1))
        };
    }
    return league;
}

/**
 * Rank each season by the same series the replay plots. Use season points to
 * break rating ties and rating to break dollar ties. A gap is never a zero.
 */
function replaySeasons(league, rows, draw, salary, linkedPlayer) {
    const players = rows.map(({ player_key: key, player_name: name }) => {
        const { past, now, salaryHistory } = league.players[key];
        const path = draw[key] ?? [];
        const history = salary ? salaryHistory ?? [null] : [...past, now];
        const series = [...history, ...path.map((point) => point?.[salary ? 3 : 0] ?? null)];
        return { key, name, series, offset: history.length, path };
    });
    const last = Math.max(...players.map((p) => p.path.length)) - 1;
    const seasons = [];
    const seen = new Set();
    let previous = new Map();
    for (let h = -1; h <= last; h++) {
        const rated = players.flatMap((player) => {
            const score = player.series[player.offset + h];
            return score == null ? [] : [{ player, score, tie: player.path[h]?.[salary ? 0 : 1] ?? 0 }];
        });
        rated.sort((a, b) => b.score - a.score || b.tie - a.tie || Number(a.player.key) - Number(b.player.key));
        const leaders = rated.slice(0, 10);
        if (h >= 0) {
            const board = leaders.map(({ player, score }, i) => {
                const change = previous.has(player) ? previous.get(player) - i : seen.has(player) ? 'Back' : 'New';
                return { player, score, change, rank: i + 1 };
            });
            // A player's best-ever season can still be outside the top ten.
            // Keep all ten leaders and show his actual position separately.
            const linkedIndex = linkedPlayer ? rated.findIndex(({ player }) => player.key === linkedPlayer) : -1;
            if (linkedIndex >= 10) {
                const { player, score } = rated[linkedIndex];
                board.push({ player, score, rank: linkedIndex + 1, change: null });
            }
            const playing = players.filter((p) => p.path[h] != null).length;
            const contenders = rated.slice(0, 20).map((r) => r.player);
            if (linkedIndex >= 20) contenders.push(rated[linkedIndex].player);
            seasons.push({ board, playing, contenders });
        }
        previous = new Map(leaders.map(({ player }, i) => [player, i]));
        for (const { player } of leaders) seen.add(player);
    }
    return seasons;
}

/** One colour per player across both metrics and every season, including returns after a gap. */
export function replayStandings(league, rows, draw, linkedPlayer = null) {
    const views = { rating: replaySeasons(league, rows, draw, false, linkedPlayer) };
    if (league.fairSalary) views.salary = replaySeasons(league, rows, draw, true, linkedPlayer);
    const appearances = new Map();
    for (const { board } of Object.values(views).flat()) {
        const used = new Set();
        for (const { player } of board) {
            if (!appearances.has(player.key)) appearances.set(player.key, []);
            appearances.get(player.key).push({ player, used });
        }
    }
    for (const boards of appearances.values()) {
        let slot = 0;
        while (boards.some(({ used }) => used.has(slot))) slot++;
        for (const { player, used } of boards) {
            player.slot = slot;
            used.add(slot);
        }
    }
    return views;
}

/** One player's league entry as a line through his whole career: { season, rating, play }, oldest first. */
export function leagueCareer(league, key) {
    const entry = league.players[key];
    if (!entry) return [];
    const at = (season, rating, play) => ({ season, rating, play });
    return [
        ...(entry.past ?? []).map((rating, index) => at(entry.since + index, rating, 1)),
        at(league.firstSeason - 1, entry.now, 1),
        ...entry.total.map((rating, index) => at(league.firstSeason + index, rating, entry.play[index]))
    ].filter((point) => point.rating !== null);
}

/**
 * The biggest careers in the league, past and future together, ordered by when each one is centred.
 * A season counts by how far above average it is, times the chance he plays it. `include` adds one
 * more player by key, wherever he belongs.
 */
export function biggestCareers(league, rows, count, include = null) {
    const careers = rows.map((row) => {
        const points = leagueCareer(league, row.player_key);
        const weight = (point) => Math.max(0, point.rating) * point.play;
        const size = points.reduce((sum, point) => sum + weight(point), 0);
        return {
            key: row.player_key,
            name: row.player_name,
            points,
            size,
            centre: size ? points.reduce((sum, point) => sum + point.season * weight(point), 0) / size : 0
        };
    }).sort((a, b) => b.size - a.size);
    const shown = careers.slice(0, count);
    const extra = careers.slice(count).find((career) => career.key === include && career.size > 0);
    return (extra ? [...shown, extra] : shown).sort((a, b) => a.centre - b.centre);
}

/**
 * The players whose careers most resemble his: close in age, in rating now and in the seasons ahead,
 * each season counted by the chance both are still playing it.
 */
export function similarArcs(league, rows, key, count = 4) {
    const self = league.players[key];
    const row = rows.find((item) => item.player_key === key);
    if (!self || !row) return [];
    const distance = (other, item) => {
        let gap = ((item.age_at_first_season - row.age_at_first_season) / 2) ** 2;
        let weight = 1;
        self.total.forEach((rating, index) => {
            const share = Math.sqrt(self.play[index] * (other.play[index] ?? 0));
            if (rating === null || other.total[index] == null) return;
            gap += share * (rating - other.total[index]) ** 2;
            weight += share;
        });
        return gap / weight;
    };
    return rows
        .filter((item) => item.player_key !== key && league.players[item.player_key])
        .map((item) => ({ row: item, gap: distance(league.players[item.player_key], item) }))
        .sort((a, b) => a.gap - b.gap)
        .slice(0, count)
        .map((item) => item.row);
}

/** One moment of the league view: `t` seasons past the first forecast one, blended between seasons. */
export function leagueFrame(league, rows, t) {
    const from = Math.floor(t);
    const mix = t - from;
    const blend = (series) => {
        const a = series[from] ?? null;
        const b = series[from + 1] ?? null;
        if (mix === 0 || b === null) return a;
        return a === null ? b : a + (b - a) * mix;
    };
    const frame = [];
    for (const row of rows) {
        const entry = league.players[row.player_key];
        const rating = entry && blend(entry.total);
        if (rating == null) continue;
        frame.push({
            key: String(row.player_key),
            name: row.player_name,
            age: row.age_at_first_season + t,
            rating,
            play: blend(entry.play) ?? 0,
            value: blend(entry.value) ?? 0
        });
    }
    return frame.sort((a, b) => b.value - a.value);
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

export function filterCareerArcsRows(rows, query = '') {
    const trimmed = String(query ?? '').trim();
    if (!trimmed) return rows;
    if (/^-?\d+$/.test(trimmed)) {
        const exact = rows.filter(
            (row) => String(row.player_key) === trimmed || (row.nba_id != null && String(row.nba_id) === trimmed)
        );
        if (exact.length > 0) return exact;
    }
    const byName = searchByName(rows, trimmed, { name: (row) => row.player_name ?? '' });
    if (byName.length > 0) return byName;
    const needle = trimmed.toLowerCase();
    return rows.filter(
        (row) =>
            String(row.player_name ?? '').toLowerCase().includes(needle) ||
            String(row.player_key ?? '').includes(needle) ||
            (row.draft_slot != null && `#${row.draft_slot}`.includes(needle))
    );
}

// Bounds use the units in the table, including whole ages, percentages and millions of dollars.
export function filterProjectionTable(rows, { query, team, draft, pick, ranges }) {
    const [first, last = first] = pick.split('-').map(Number);
    const limits = Object.entries(ranges);
    return filterCareerArcsRows(rows, query).filter((row) => {
        if (team && (row.team_abbr || 'none') !== team) return false;
        if (draft && row.draft_year !== Number(draft)) return false;
        if (pick === 'none' ? row.draft_slot != null : pick && !(row.draft_slot >= first && row.draft_slot <= last)) return false;
        return limits.every(([key, { min, max }]) => {
            let value = row[key];
            if (value == null) return false;
            if (key === 'best_age' || key === 'age_at_first_season') value = Math.floor(value);
            else if (key === 'mvp_odds') value *= 100;
            else {
                if (key === 'future_fair_salary') value /= 1e6;
                value = Number(value.toFixed(key === 'future_value' ? 0 : 1));
            }
            return (min == null || value >= min) && (max == null || value <= max);
        });
    });
}

export const CAREER_ARCS_SORT_CONFIG = Object.freeze({
    player_name: { type: 'text' },
    age_at_first_season: { type: 'number' },
    rating_now: { type: 'number' },
    y1_total: { type: 'number' },
    peak_rating: { type: 'number' },
    best_age: { type: 'number' },
    mvp_odds: { type: 'number' },
    p_best_ahead: { type: 'number' },
    remaining_qual_seasons: { type: 'number' },
    s5: { type: 'number' },
    all_star: { type: 'number' },
    future_value: { type: 'number' },
    future_fair_salary: { type: 'number' }
});

export const CAREER_ARCS_CSV_COLUMNS = Object.freeze([
    { header: 'Player Key', accessor: 'player_key' },
    { header: 'NBA ID', accessor: 'nba_id' },
    { header: 'Key Type', accessor: 'key_type' },
    { header: 'Player', accessor: 'player_name' },
    { header: 'Team', accessor: 'team_name' },
    { header: 'Draft Year', accessor: 'draft_year' },
    { header: 'Draft Pick', accessor: 'draft_slot' },
    { header: 'First Season Age', accessor: 'age_at_first_season', format: (v) => (v == null ? '' : Number(v).toFixed(2)) },
    { header: 'Current NPI-RAPM', accessor: 'rating_now', format: (v) => v == null ? '' : v.toFixed(3) },
    { header: 'Y1 Total NPI-RAPM', accessor: 'y1_total', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: 'Y1 Offense', accessor: 'y1_o', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: 'Y1 Defense', accessor: 'y1_d', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: '3-Yr Mean Total', accessor: 'total_1_3', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: 'P(Total > 0, Y1)', accessor: 'p_positive_total', format: (v) => (v == null ? '' : Number(v).toFixed(4)) },
    { header: 'P(Total > 0, Y1-3)', accessor: 'p_positive_total_1_3', format: (v) => (v == null ? '' : Number(v).toFixed(4)) },
    { header: 'Median Peak NPI-RAPM (Rated Careers)', accessor: 'peak_rating', format: (v) => v == null ? '' : v.toFixed(3) },
    { header: 'Typical Age in Best Season Ahead', accessor: 'best_age', format: (v) => (v == null ? '' : Number(v).toFixed(1)) },
    { header: 'P(Ever MVP Candidate Level)', accessor: 'mvp_odds', format: (v) => v == null ? '' : v.toFixed(4) },
    { header: 'P(Season Rated Above Best So Far)', accessor: 'p_best_ahead', format: (v) => (v == null ? '' : Number(v).toFixed(4)) },
    { header: 'P(Ever All-Star Level)', accessor: 'all_star', format: (v) => (v == null ? '' : Number(v).toFixed(4)) },
    { header: 'Exp. Qualifying Seasons', accessor: 'remaining_qual_seasons', format: (v) => (v == null ? '' : Number(v).toFixed(3)) },
    { header: 'Future Minutes', accessor: 'future_minutes', format: (v) => (v == null ? '' : Number(v).toFixed(1)) },
    { header: 'Career Fair Salary (2026-27 USD)', accessor: 'future_fair_salary', format: (v) => v == null ? '' : Math.round(v) },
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
