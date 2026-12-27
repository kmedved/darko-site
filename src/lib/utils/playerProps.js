import { NBA_TEAMS } from './teamAbbreviations.js';

const ABBR = new Map(NBA_TEAMS.map((team) => [Number(team.id), team.abbr]));

/** The release's props file as one row per player, with his name, opponent and totals, most points first. */
export function propsRows(games, players, active) {
    const gameById = new Map(games.map((game) => [game.game_id, game]));
    const activeById = new Map(active.map((player) => [Number(player.nba_id), player]));
    return players
        .map((row) => {
            const game = gameById.get(row.game_id);
            const player = activeById.get(row.nba_id);
            const home = row.tm_id === game.home;
            const reb = row.orb + row.drb;
            return {
                nba_id: row.nba_id,
                player_name: player?.player_name ?? null,
                position: player?.position ?? null,
                team: ABBR.get(row.tm_id) ?? null,
                opponent: ABBR.get(home ? game.away : game.home) ?? null,
                home,
                game_id: row.game_id,
                date: game.date,
                tip: game.tip,
                minutes: row.minutes,
                pts: row.pts,
                reb: rounded(reb),
                orb: row.orb,
                drb: row.drb,
                ast: row.ast,
                fg3m: row.fg3m,
                fg3a: row.fg3a,
                stl: row.stl,
                blk: row.blk,
                pra: rounded(row.pts + reb + row.ast)
            };
        })
        .filter((row) => row.player_name)
        .sort((a, b) => b.pts - a.pts);
}

function rounded(value) {
    return Math.round(value * 1000) / 1000;
}
