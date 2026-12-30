import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { formatLateClockShare } from '../src/lib/utils/lateClockShare.js';
import { getMetricDefinition } from '../src/lib/utils/metricDefinitions.js';
import { setStaticRelease } from '../src/lib/server/release/source.js';
import { getLateClockShare } from '../src/lib/server/lateClockShare.js';

const read = (file) => fs.readFile(path.resolve(process.cwd(), file), 'utf8');

test('formatLateClockShare formats shrunk and raw shares with exact counts and handles edge cases', () => {
	const formatted = formatLateClockShare({
		season: 2027,
		through: '2026-12-28',
		priorShare: 0.2,
		priorWeight: 39,
		shrunk_share: 0.2817,
		raw_share: 0.321,
		player_late_fga: 26,
		team_on_floor_late_fga: 81
	});
	assert.deepEqual(formatted, {
		seasonLabel: '2026-27',
		shrunkPct: '28.2%',
		rawPct: '32.1%',
		playerLateFga: 26,
		teamOnFloorLateFga: 81,
		countsLabel: '26 of 81 team late FGA',
		throughLabel: 'Dec 28, 2026',
		barPct: (0.2817 / 0.5) * 100,
		baselinePct: 40,
		aboveBaseline: true
	});

	// Zero attempts taken out of positive on-floor team opportunities is valid (no arbitrary cutoff).
	const zero = formatLateClockShare({
		season: 2027,
		through: '2026-12-28',
		shrunk_share: 0.1472,
		raw_share: 0,
		player_late_fga: 0,
		team_on_floor_late_fga: 14
	});
	assert.equal(zero.shrunkPct, '14.7%');
	assert.equal(zero.rawPct, '0.0%');
	assert.equal(zero.countsLabel, '0 of 14 team late FGA');
	assert.equal(zero.aboveBaseline, false);

	// Zero opportunities, invalid counts or missing inputs omit the strip.
	assert.equal(formatLateClockShare(null), null);
	assert.equal(formatLateClockShare({ shrunk_share: 0.2, player_late_fga: 0, team_on_floor_late_fga: 0 }), null);
	assert.equal(formatLateClockShare({ shrunk_share: 0.2, player_late_fga: 5, team_on_floor_late_fga: 4 }), null);
});

test('getLateClockShare reads optional static-release dataset and degrades cleanly when absent', async () => {
	try {
		setStaticRelease(null);
		assert.equal(await getLateClockShare(), null);

		setStaticRelease({ index: { shared: {} }, shared: async () => { throw new Error('should not read'); } });
		assert.equal(await getLateClockShare(), null);

		setStaticRelease({
			index: { shared: { 'late-clock-share': 'late-clock-share.12345678.json' } },
			shared: async (name) => {
				assert.equal(name, 'late-clock-share');
				return {
					season: 2027,
					through: '2026-12-28',
					priorShare: 0.2,
					priorWeight: 39,
					players: [
						{ nba_id: 203999, shrunk_share: 0.2817, raw_share: 0.321, player_late_fga: 26, team_on_floor_late_fga: 81 },
						{ nba_id: 1, shrunk_share: 0.2, raw_share: 0, player_late_fga: 0, team_on_floor_late_fga: 0 }
					]
				};
			}
		});
		const loaded = await getLateClockShare();
		assert.equal(loaded.season, 2027);
		assert.equal(loaded.through, '2026-12-28');
		assert.equal(loaded.players.size, 1);
		assert.deepEqual(loaded.players.get(203999), {
			shrunk_share: 0.2817,
			raw_share: 0.321,
			player_late_fga: 26,
			team_on_floor_late_fga: 81
		});
	} finally {
		setStaticRelease(null);
	}
});

test('player page places the late-clock strip above the Season by season table and hides it in Time Machine', async () => {
	const [page, server, strip] = await Promise.all([
		read('src/routes/player/[nbaId]/+page.svelte'),
		read('src/routes/player/[nbaId]/+page.server.js'),
		read('src/lib/components/LateClockStrip.svelte')
	]);
	assert.ok(getMetricDefinition('late_clock_shot_share'));
	assert.match(server, /getLateClockShare\(\)\.catch\(partialFallback\(null\)\)/);
	assert.match(server, /lateClockShare:\s*lateClockEntry/);
	const stripIdx = page.indexOf('<LateClockStrip');
	const seasonTableIdx = page.indexOf('<SeasonBySeason');
	assert.ok(stripIdx > 0 && seasonTableIdx > stripIdx, 'LateClockStrip must render directly above SeasonBySeason');
	assert.match(page, /\{#if data\.lateClockShare && !asOfDate\}\s*<LateClockStrip/);
	assert.match(strip, /getMetricDefinition\('late_clock_shot_share'\)/);
});
