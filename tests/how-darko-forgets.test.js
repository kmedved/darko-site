import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DPM_BLEND, HALF_LIVES } from '../src/lib/utils/aboutDarko.js';

const read = (file) => fs.readFile(path.resolve(process.cwd(), file), 'utf8');
const MD = 'src/lib/content/research/how-darko-forgets.md';
const FIGURES = 'src/lib/utils/howDarkoForgetsFigures.js';
const DATA = 'src/lib/content/research/how-darko-forgets-data.json';

test('every figure the essay draws has its markup in the Markdown', async () => {
	const [md, code] = await Promise.all([read(MD), read(FIGURES)]);
	const roots = [...code.matchAll(/\$\('#(fig-[a-z-]+)'\)/g)].map((m) => m[1]);
	assert.ok(roots.length >= 30, `found ${roots.length} figure roots`);
	for (const id of new Set(roots)) assert.match(md, new RegExp(`id="${id}"`), id);
});

test('the essay data carries every dataset the figures read', async () => {
	const [code, data] = await Promise.all([read(FIGURES), read(DATA).then(JSON.parse)]);
	// halflives and blend come from aboutDarko.js at mount, so the About page and the essay agree.
	const fromSite = new Set(['halflives', 'blend']);
	for (const [, id] of code.matchAll(/readData\('([a-z]+)'\)/g)) {
		if (fromSite.has(id)) continue;
		assert.ok(data[id], `missing dataset ${id}`);
	}
	assert.ok(!('halflives' in data), 'half-lives belong to aboutDarko.js, not the essay data');
});

test("the essay's half-life presets and DPM blend match the About page", async () => {
	const md = await read(MD);
	const dial = md.slice(md.indexOf('id="fig-dial"'), md.indexOf('</figure>', md.indexOf('id="fig-dial"')));
	const presets = [...dial.matchAll(/data-v="([\d.]+)"/g)].map((m) => Number(m[1]));
	assert.equal(presets.length, 4);
	const days = new Set(HALF_LIVES.map((d) => d.days));
	for (const v of presets) assert.ok(days.has(v), `dial preset ${v} days is not a published half-life`);
	assert.match(md, new RegExp(`${DPM_BLEND.offense.toLocaleString('en-US')} possessions on offense`));
	assert.match(md, new RegExp(`${DPM_BLEND.defense.toLocaleString('en-US')} on defense`));
});

test('the essay keeps its photos and stays free of em-dashes', async () => {
	const [md, code, css] = await Promise.all([
		read(MD),
		read(FIGURES),
		read('src/lib/components/research/howDarkoForgets.css')
	]);
	for (const [, src] of md.matchAll(/<img [^>]*src="([^"]+)"/g)) {
		await fs.access(path.resolve(process.cwd(), 'static', src.slice(1)));
	}
	for (const text of [code, css]) assert.doesNotMatch(text, /—/);
});
