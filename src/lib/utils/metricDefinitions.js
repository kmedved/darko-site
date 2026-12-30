export const metricDefinitions = {
    dpm: 'Daily Plus Minus: the points per 100 possessions a player adds to his team\'s margin over an average player, forecast for his next game. Zero is average.',
    o_dpm: 'The offensive part of DPM, in points per 100 possessions. Higher is better.',
    d_dpm: 'The defensive part of DPM, in points per 100 possessions. Higher is better.',
    box_dpm: 'Box-score-only DPM, built from core on-court box-score components.',
    on_off_dpm: 'On/off DPM, incorporating team-level impact when a player is on vs. off the court.',
    bayes_rapm_total: 'RAPM (regularized adjusted plus-minus) total, in points per 100 possessions above league average. Play-by-play only, with no box-score prior; updated daily.',
    market_rating: 'Player rating implied by closing betting spreads (points per 100 possessions). Teammates who play together are hard to tell apart, so it can differ from DPM by a point or two. Experimental.',
    market_playoff_rating: 'Playoff rating implied by closing betting spreads: the market rating plus a persistent playoff adjustment (points per 100 possessions). Experimental.',
    wowy_rapm: 'Daily-grain synthetic RAPM estimate built consistently from the 1956-57 season onward. A retrospective, smoothed rating: each game\'s value can use the player\'s games both before and after that date, and the whole history is recomputed by the current model. It is not a before-game forecast.',
    wowy_orapm: 'Daily-grain synthetic offensive RAPM estimate, smoothed the same way as the total. Offensive and defensive attribution is less stable than total impact.',
    wowy_drapm: 'Daily-grain synthetic defensive RAPM estimate, smoothed the same way as the total, where positive values mean better defense. Offensive and defensive attribution is less stable than total impact.',
    wowy_exposure: 'Model exposure at the latest observed game. It is a sample-support measure, not minutes or possessions.',
    wowy_sample_games: 'Played games in the available WOWY sample, including postseason games. It starts at the player\'s first published WOWY appearance.',
    tr_minutes: 'Time-decayed running-average minutes.',
    x_minutes: 'Projected minutes per game.',
    x_pace: 'Projected pace for the rest of the season: possessions per team per 48 minutes while he is on the floor, against an average opponent. It is a forecast for the player, so it need not match his team\'s pace so far.',
    pace_impact: 'How many possessions per 48 minutes he adds or takes away compared with an average player, given who he plays with and against. Positive is faster. Offensive rebounds keep a possession going, so strong offensive rebounders tend to look slower.',
    off_pace_impact: 'The part of his pace impact from his own team\'s possessions. Positive means they end sooner with him on the floor.',
    def_pace_impact: 'The part of his pace impact from opponents\' possessions. Positive means they end sooner with him on the floor.',
    late_clock_shot_share: 'Share of his team\'s late-clock field-goal attempts (≤4 seconds left on a live shot clock) taken by this player while on the floor this regular season. Smoothed toward the 20% 1-of-5 baseline with 39 team late attempts of prior weight, shown alongside exact raw counts.',
    x_pts_100: 'Projected points per 100 possessions for the rest of the season, against an average opponent.',
    x_ast_100: 'Projected assists per 100 possessions for the rest of the season, against an average opponent.',
    x_fg_pct: 'Projected field-goal percentage for the rest of the season, against an average opponent.',
    x_fg3_pct: 'Projected three-point percentage for the rest of the season, against an average opponent.',
    x_ft_pct: 'Projected free-throw percentage for the rest of the season.',
    sal_market_fixed: 'Annualized on-court value estimate based on DPM above replacement and DARKO’s time-decayed minutes estimate.',
    surplus_value: 'Difference between fair salary and actual salary. Positive means underpaid.',
    lineup_net_pm: 'Projected net plus/minus per 100 possessions for this lineup, relative to league average.',
    lineup_off_pm: 'Projected offensive plus/minus per 100 possessions for this lineup, relative to league average.',
    lineup_def_pm: 'Projected defensive plus/minus per 100 possessions for this lineup, relative to league average.',
    lineup_poss: 'Number of possessions this lineup has played together this season.',
    lineup_off_synergy: 'Offensive synergy — the gap between this lineup\'s projected offensive rating and the sum of its individual players\' offensive ratings.',
    lineup_def_synergy: 'Defensive synergy — the gap between this lineup\'s projected defensive rating and the sum of its individual players\' defensive ratings.'
};

export function getMetricDefinition(metric) {
    return metricDefinitions[metric];
}
