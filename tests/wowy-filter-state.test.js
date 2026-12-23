import test from 'node:test';
import assert from 'node:assert/strict';

import { allowlistedUrl } from '../src/lib/server/queryAllowlist.js';
import { readWowyFilters, writeWowyFilters } from '../src/lib/utils/wowyFilterState.js';

test('a WOWY link carries its filters, and the server keeps them', () => {
    const filters = { q: 'bird', pos: 'F', sort: 'season', dir: 'asc', min_height: '80', max_height: '', min_possessions: '2000', max_possessions: '' };
    const url = new URL('https://www.darko.app/wowy?team=BOS');
    writeWowyFilters(url.searchParams, filters);
    assert.equal(url.search, '?team=BOS&q=bird&pos=F&sort=season&dir=asc&min_height=80&min_possessions=2000');
    assert.deepEqual(readWowyFilters(url.searchParams), filters);
    assert.equal(allowlistedUrl(url), null, 'nothing is stripped');
    // Defaults and junk leave a clean address.
    writeWowyFilters(url.searchParams, readWowyFilters(new URLSearchParams('pos=X&dir=up&min_height=tall')));
    assert.equal(url.search, '?team=BOS');
});
