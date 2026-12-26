import test from 'node:test';
import assert from 'node:assert/strict';

import { moveHighlight } from '../src/lib/utils/playerSearch.js';
import { tooltipCentre } from '../src/lib/utils/tooltipPosition.js';

test('arrow keys move through the player search results and stop at either end', () => {
    const walk = (keys, count) => keys.reduce((index, key) => moveHighlight(key, index, count), 0);
    assert.equal(walk(['ArrowDown', 'ArrowDown'], 12), 2);
    assert.equal(walk(['ArrowDown', 'ArrowDown', 'ArrowUp'], 12), 1);
    assert.equal(walk(['ArrowUp'], 12), 0);
    assert.equal(walk(Array(20).fill('ArrowDown'), 12), 11);
    assert.equal(walk(['ArrowDown'], 1), 0);
});

test('a chart tooltip stays whole inside its chart', () => {
    // Over its point when there is room.
    assert.equal(tooltipCentre(150, 90, 316), 150);
    // The newest game, at the right edge, and the first, at the left.
    assert.equal(tooltipCentre(314, 90, 316), 271);
    assert.equal(tooltipCentre(3, 90, 316), 45);
    // Wider than the chart: its start stays readable.
    assert.equal(tooltipCentre(50, 200, 120), 100);
});
