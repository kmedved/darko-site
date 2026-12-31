// Figures for the research essay "How DARKO Forgets" (/research/how-darko-forgets).
//
// Ported from the essay's standalone D3 build. Each viz() block draws one figure into markup that
// lives in src/lib/content/research/how-darko-forgets.md; the data comes from
// how-darko-forgets-data.json (rebuilt from nba_darko's stores, see
// pipeline_scripts/research/blog_posts/how_darko_forgets/) plus the About page's HALF_LIVES and
// DPM_BLEND. Colors are CSS variables defined on the essay root (.hdf), which map to the site's
// theme tokens, so every theme works without redrawing.
//
// mountHowDarkoForgets(root, data) draws every figure and returns destroy(), which disconnects the
// observers and listeners the figures registered.

import * as d3 from 'd3';

let ROOT = null;
let DATA = {};
let DISPOSERS = [];
let REDUCED = false;
const onDispose = (fn) => DISPOSERS.push(fn);

/* ── core.js ── */
/* Core helpers shared by every figure. */
const $ = (s, el = ROOT) => el.querySelector(s);
const $$ = (s, el = ROOT) => Array.from(el.querySelectorAll(s));
const EPISODE = {
	seconds: 8493,
	spotify: 'https://open.spotify.com/episode/2S4dqtsdntTNwxdlYuA7pr',
	apple: 'https://podcasts.apple.com/us/podcast/8-kostya-medvedovsky-darko-and-assorted-nba-analytics/id1469516033?i=1000549030577'
};

function readData(id) {
	return DATA[id] ?? null;
}

/* Seeded random numbers so simulations are reproducible until the reader reshuffles. */
function makeRng(seed) {
	let a = seed >>> 0;
	const next = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	let spare = null;
	next.normal = () => {
		if (spare !== null) { const s = spare; spare = null; return s; }
		let u = 0, v = 0;
		while (u === 0) u = next();
		v = next();
		const m = Math.sqrt(-2 * Math.log(u));
		spare = m * Math.sin(2 * Math.PI * v);
		return m * Math.cos(2 * Math.PI * v);
	};
	next.binomial = (n, p) => { let k = 0; for (let i = 0; i < n; i++) if (next() < p) k++; return k; };
	return next;
}

const fmt = {
	ord: (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'),
	ordWord: (n) => ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][n - 1] ?? fmt.ord(n),
	month: (d) => d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
	pct: (v, d = 1) => (v == null || !isFinite(v) ? '–' : (v * 100).toFixed(d) + '%'),
	num: (v, d = 1) => (v == null || !isFinite(v) ? '–' : (+v).toFixed(d)),
	signed: (v, d = 1) => (v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d)),
	int: (v) => (v == null || !isFinite(v) ? '–' : Math.round(v).toLocaleString('en-US')),
	days: (d) => {
		if (d < 1.5) return Math.round(d * 24) + ' hours';
		if (d < 60) return Math.round(d) + ' days';
		if (d < 540) return Math.round(d) + ' days';
		return (d / 365).toFixed(1) + ' years';
	},
	daysAdj: (d) => {
		if (d < 1.5) return Math.round(d * 24) + '-hour';
		if (d < 540) return Math.round(d) + '-day';
		return (d / 365).toFixed(1) + '-year';
	},
	hms: (s) => {
		s = Math.max(0, Math.round(s));
		const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
		return (h ? h + ':' : '') + String(m).padStart(h ? 2 : 1, '0') + ':' + String(x).padStart(2, '0');
	},
	date: (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
};

/* Keep every label inside its SVG: a <text> that spills past an edge is nudged back in. The SVGs
   draw at 1:1 (viewBox width = rendered width), so screen pixels are user units. */
function clampTexts(el) {
	for (const svg of el.querySelectorAll('svg')) {
		const box = svg.getBoundingClientRect();
		if (!box.width || !box.height) continue;
		for (const t of svg.querySelectorAll('text')) {
			if (!t.textContent) continue;
			const r = t.getBoundingClientRect();
			if (!r.width) continue;
			let dx = 0, dy = 0;
			if (r.right > box.right - 1) dx = box.right - 1 - r.right;
			if (r.left + dx < box.left + 1) dx = box.left + 1 - r.left;
			if (r.top < box.top) dy = box.top - r.top;
			else if (r.bottom > box.bottom) dy = box.bottom - r.bottom;
			if (dx) t.setAttribute('x', (+t.getAttribute('x') || 0) + dx);
			if (dy) t.setAttribute('y', (+t.getAttribute('y') || 0) + dy);
		}
	}
}

/* The widest of some strings as SVG text of a given class and size, measured in place. */
function textWidth(svg, strings, cls, size) {
	const probe = svg.append('text').attr('class', cls).style('font-size', size).attr('opacity', 0);
	let max = 0;
	for (const s of strings) { probe.text(s); max = Math.max(max, probe.node().getComputedTextLength()); }
	probe.remove();
	return max;
}

/* Draw on mount and whenever the container's width changes. */
function responsive(el, draw) {
	let w = 0;
	const paint = (nw) => { draw(nw); clampTexts(el); };
	const run = () => {
		const nw = Math.round(el.getBoundingClientRect().width);
		if (nw > 0 && nw !== w) { w = nw; paint(w); }
	};
	if ('ResizeObserver' in window) {
		const ro = new ResizeObserver(() => requestAnimationFrame(run));
		ro.observe(el);
		onDispose(() => ro.disconnect());
	} else {
		window.addEventListener('resize', run);
		onDispose(() => window.removeEventListener('resize', run));
	}
	run();
	return () => { w = Math.round(el.getBoundingClientRect().width) || w; if (w) paint(w); };
}

function svgFor(el, w, h) {
	return d3.select(el).selectAll('svg.main').data([0]).join('svg')
		.attr('class', 'main')
		.attr('viewBox', `0 0 ${w} ${h}`)
		.attr('width', w)
		.attr('height', h)
		.attr('role', 'img');
}

/* One tooltip per chart, filled with DOM nodes (never innerHTML of data). */
function makeTip(container) {
	const tip = document.createElement('div');
	tip.className = 'tip';
	tip.setAttribute('role', 'status');
	container.appendChild(tip);
	return {
		show(rows, x, y) {
			tip.replaceChildren();
			for (const r of rows) {
				const line = document.createElement('div');
				if (r.cls) line.className = r.cls;
				line.textContent = r.text;
				tip.appendChild(line);
			}
			const cw = container.clientWidth;
			tip.classList.add('on');
			const tw = tip.offsetWidth, th = tip.offsetHeight;
			let left = x + 14, top = y - th - 10;
			if (left + tw > cw) left = x - tw - 14;
			if (left < 0) left = 4;
			if (top < 0) top = y + 16;
			tip.style.left = left + 'px';
			tip.style.top = top + 'px';
		},
		hide() { tip.classList.remove('on'); }
	};
}

function paintRange(input) {
	const min = +input.min || 0, max = +input.max || 100, v = +input.value;
	input.style.setProperty('--fill', ((v - min) / (max - min)) * 100 + '%');
}
function bindRange(input, onInput) {
	const f = () => { paintRange(input); onInput(+input.value); };
	input.addEventListener('input', f);
	paintRange(input);
	return f;
}
function bindSeg(group, onPick) {
	const buttons = $$('button', group);
	buttons.forEach((b) => b.addEventListener('click', () => {
		buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
		onPick(b.dataset.v, b);
	}));
}

/* Theme changes for anything drawn with resolved colors (canvas). */
function onThemeChange(cb) {
	const mo = new MutationObserver(cb);
	mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-view'] });
	onDispose(() => mo.disconnect());
}
function cssVar(name) { return getComputedStyle(ROOT).getPropertyValue(name).trim(); }

/* Run a callback once when an element first scrolls near view; complete-at-rest pages call draw first. */
function whenNear(el, cb, margin = '200px') {
	if (!('IntersectionObserver' in window)) { cb(); return; }
	const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); cb(); } }, { rootMargin: margin });
	io.observe(el);
	onDispose(() => io.disconnect());
}

function tableView(details, columns, rows) {
	const holder = details.querySelector('.tv');
	const table = document.createElement('table');
	const thead = document.createElement('thead');
	const hr = document.createElement('tr');
	columns.forEach((c) => { const th = document.createElement('th'); th.textContent = c; hr.appendChild(th); });
	thead.appendChild(hr); table.appendChild(thead);
	const tb = document.createElement('tbody');
	rows.forEach((r) => { const tr = document.createElement('tr'); r.forEach((v) => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); }); tb.appendChild(tr); });
	table.appendChild(tb);
	holder.replaceChildren(table);
}

/* ── Episode rail: the whole 2:21:33 conversation, with the current section lit. ── */
function initRail() {
	const rail = $('.rail');
	if (!rail) return;
	const track = $('.rail-track', rail);
	const now = $('.rail-now', rail);
	const secs = $$('[data-t]').map((el) => ({
		el,
		t: +el.dataset.t,
		t2: +(el.dataset.t2 || el.dataset.t),
		title: el.dataset.short || ($('h2', el) ? $('h2', el).textContent : '')
	}));
	if (!secs.length) return;
	let current = -1;
	const draw = (w) => {
		const h = track.clientHeight || 40;
		const x = d3.scaleLinear().domain([0, EPISODE.seconds]).range([0, w]);
		const svg = d3.select(track).selectAll('svg').data([0]).join('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('aria-hidden', 'true');
		const mid = h / 2;
		svg.selectAll('line.base').data([0]).join('line').attr('class', 'base').attr('x1', 0).attr('x2', w).attr('y1', mid).attr('y2', mid).attr('stroke', 'var(--rule)').attr('stroke-width', 2).attr('stroke-linecap', 'round');
		svg.selectAll('rect.seg').data(secs).join('rect').attr('class', 'seg')
			.attr('x', (d) => x(d.t)).attr('y', mid - 1.5).attr('height', 3).attr('rx', 1.5)
			.attr('width', (d) => Math.max(2, x(d.t2) - x(d.t)))
			.attr('fill', (d, i) => (i === current ? 'var(--signal)' : 'transparent'));
		svg.selectAll('line.tick').data(secs).join('line').attr('class', 'tick')
			.attr('x1', (d) => x(d.t)).attr('x2', (d) => x(d.t)).attr('y1', mid - 5).attr('y2', mid + 5)
			.attr('stroke', (d, i) => (i === current ? 'var(--signal)' : 'var(--ink-3)')).attr('stroke-width', 1.2);
		svg.selectAll('circle.head').data(current >= 0 ? [secs[current]] : []).join('circle').attr('class', 'head')
			.attr('cx', (d) => x(d.t)).attr('cy', mid).attr('r', 4.5).attr('fill', 'var(--signal)').attr('stroke', 'var(--paper)').attr('stroke-width', 2);
	};
	const redraw = responsive(track, draw);
	const update = () => {
		const y = window.innerHeight * 0.35;
		let idx = -1;
		secs.forEach((s, i) => { if (s.el.getBoundingClientRect().top < y) idx = i; });
		if (idx !== current) {
			current = idx;
			now.replaceChildren();
			const t = document.createElement('span'); t.className = 't';
			const rest = document.createElement('span');
			if (idx >= 0) {
				t.textContent = fmt.hms(secs[idx].t);
				rest.className = 'rail-title'; rest.textContent = ' · ' + secs[idx].title;
			} else {
				t.textContent = fmt.hms(EPISODE.seconds);
				rest.className = 'rail-long'; rest.textContent = ' of conversation';
			}
			now.append(t, rest);
			redraw();
		}
	};
	let ticking = false;
	const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; update(); }); } };
	window.addEventListener('scroll', onScroll, { passive: true });
	onDispose(() => window.removeEventListener('scroll', onScroll));
	track.addEventListener('click', (ev) => {
		const r = track.getBoundingClientRect();
		const t = ((ev.clientX - r.left) / r.width) * EPISODE.seconds;
		let best = secs[0];
		secs.forEach((s) => { if (s.t <= t + 60) best = s; });
		best.el.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' });
	});
	track.setAttribute('title', 'Jump to a point in the conversation');
	update();
}

/* A subtle "#" after each section heading and figure title: it copies a deep link to that spot. */
function addAnchors() {
	const targets = [
		...$$('section.sec[id] > .sec-head h2').map((h) => [h, h.closest('section').id, 'section']),
		...$$('figure.fig[id] .fig-title').map((t) => [t, t.closest('figure').id, 'figure'])
	];
	for (const [el, id, kind] of targets) {
		if (el.querySelector('.anchor')) continue;
		const a = document.createElement('a');
		a.className = 'anchor';
		a.href = '#' + id;
		a.textContent = '#';
		a.setAttribute('aria-label', `Copy a link to this ${kind}`);
		a.addEventListener('click', (ev) => {
			ev.preventDefault();
			history.replaceState(history.state, '', '#' + id);
			const done = () => {
				a.classList.add('copied');
				setTimeout(() => a.classList.remove('copied'), 1600);
			};
			if (navigator.clipboard?.writeText) navigator.clipboard.writeText(location.href).then(done, () => {});
		});
		el.append(' ', a);
	}
}

const VIZ = [];
function viz(name, fn) { VIZ.push({ name, fn }); }
function boot() {
	initRail();
	for (const v of VIZ) {
		try { v.fn(); } catch (e) { console.error('figure failed:', v.name, e); }
	}
	addAnchors();
}

/* Shared chart chrome: recessive horizontal grid with left labels, and a bottom axis. */
function gridY(svg, y, m, w, ticks, format, cls = 'gy') {
	const g = svg.selectAll('g.' + cls).data([0]).join('g').attr('class', 'grid ' + cls);
	g.selectAll('line').data(ticks).join('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', (d) => y(d)).attr('y2', (d) => y(d));
	const t = svg.selectAll('g.' + cls + '-t').data([0]).join('g').attr('class', 'axis ' + cls + '-t');
	t.selectAll('text').data(ticks).join('text').attr('x', m.l - 6).attr('y', (d) => y(d)).attr('dy', '0.32em').attr('text-anchor', 'end').text(format);
}
function axisX(svg, x, y0, ticks, format, cls = 'gx') {
	const g = svg.selectAll('g.' + cls).data([0]).join('g').attr('class', 'axis ' + cls);
	g.selectAll('text').data(ticks).join('text').attr('x', (d) => x(d)).attr('y', y0 + 16).attr('text-anchor', 'middle').text(format);
}
function zeroLine(svg, y, m, w, v = 0, cls = 'zero') {
	svg.selectAll('line.' + cls).data([0]).join('line').attr('class', 'baseline ' + cls).attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(v)).attr('y2', y(v));
}
function hitRect(svg, m, w, h) {
	return svg.selectAll('rect.hit').data([0]).join('rect').attr('class', 'hit').attr('x', m.l).attr('y', m.t)
		.attr('width', Math.max(0, w - m.l - m.r)).attr('height', Math.max(0, h - m.t - m.b)).attr('fill', 'transparent');
}


function registerFigures() {
	/* ── viz-01-hero.js ── */
	/* Hero: real game logs, faded by how much each game still counts. */
	viz('hero', () => {
		const root = $('#fig-hero');
		const D = readData('hero');
		if (!root || !D) return;
		const chartEl = $('#hero-chart', root);
		const hlIn = $('#hero-hl', root), hlOut = $('#hero-hl-out', root);
		const dayIn = $('#hero-day', root), dayOut = $('#hero-day-out', root);
		const readout = $('#hero-readout', root);
		const titleEl = $('.fig-title', root);
		const tip = makeTip(chartEl);
		const epoch = new Date(D.epoch + 'T12:00:00');
		const dateOf = (d) => new Date(epoch.getTime() + d * 86400000);
		const HL_MIN = 2, HL_MAX = 2500;
		const toHl = (v) => HL_MIN * Math.pow(HL_MAX / HL_MIN, v / 100);
		const toV = (hl) => (Math.log(hl / HL_MIN) / Math.log(HL_MAX / HL_MIN)) * 100;

		let P = D.players.find((p) => p.key === 'curry') || D.players[0];
		let S = D.stats[P.stat];
		let hl = S.hl;
		let T = P.d.length - 1;
		let est = [], after = [], clock = [], mu = [];
		// A 14-day memory chasing the same games, shown faintly until the reader moves the dial.
		const GHOST_HL = 14;
		let ghost = [], ghostOn = true;

		const seasonOf = (i) => { let s = P.seasons[0].season; for (const x of P.seasons) if (i >= x.first) s = x.season; return s; };
		const leagueRate = (season) => { const L = D.league[String(season)]; return L ? (P.stat === 'fg3' ? L.fg3_pct : L.ft_pct) : 0.36; };

		function compute() {
			const n = P.d.length;
			clock = new Array(n); est = new Array(n); after = new Array(n); mu = new Array(n);
			let t = 0;
			for (let i = 0; i < n; i++) {
				if (i > 0) t += Math.min(P.d[i] - P.d[i - 1], S.cap);
				clock[i] = t;
				mu[i] = leagueRate(seasonOf(i));
			}
			let sm = 0, sa = 0, gm = 0, ga = 0;
			ghost = new Array(n);
			for (let i = 0; i < n; i++) {
				if (i > 0) {
					const f = Math.pow(0.5, (clock[i] - clock[i - 1]) / hl);
					sm = f * (sm + P.m[i - 1]); sa = f * (sa + P.a[i - 1]);
					const fg = Math.pow(0.5, (clock[i] - clock[i - 1]) / GHOST_HL);
					gm = fg * (gm + P.m[i - 1]); ga = fg * (ga + P.a[i - 1]);
				}
				est[i] = (sm + S.k * mu[i]) / (sa + S.k);
				after[i] = (sm * 1 + P.m[i] + S.k * mu[i]) / (sa + P.a[i] + S.k);
				ghost[i] = (gm + S.k * mu[i]) / (ga + S.k);
			}
		}

		let geom = null;
		function draw(w) {
			const h = w < 560 ? 270 : Math.min(340, Math.max(290, w * 0.29));
			const m = { t: 14, r: w < 560 ? 12 : 78, b: 30, l: 40 };
			const n = P.d.length;
			const svg = svgFor(chartEl, w, h);
			svg.attr('aria-label', `${P.title}: ${n} games, with a decayed estimate line`);
			const x = d3.scaleLinear().domain([-1, n]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([0, 1]).range([h - m.b, m.t]);
			const rmax = w < 560 ? 4.6 : 6.2;
			const amax = d3.max(P.a) || 1;
			const r = d3.scaleSqrt().domain([0, amax]).range([0.8, rmax]);
			geom = { x, y, m, w, h };

			svg.selectAll('g.grid').data([0]).join('g').attr('class', 'grid')
				.selectAll('line').data([0.25, 0.5, 0.75, 1]).join('line')
				.attr('x1', m.l).attr('x2', w - m.r).attr('y1', (d) => y(d)).attr('y2', (d) => y(d));
			svg.selectAll('g.yax').data([0]).join('g').attr('class', 'axis yax').attr('transform', `translate(${m.l},0)`)
				.call(d3.axisLeft(y).tickValues([0, 0.25, 0.5, 0.75, 1]).tickFormat(d3.format('.0%')).tickSize(0).tickPadding(6));

			// season bands
			const seasons = P.seasons.map((s, i) => ({ ...s, end: i + 1 < P.seasons.length ? P.seasons[i + 1].first : n }));
			const sg = svg.selectAll('g.seasons').data([0]).join('g').attr('class', 'seasons');
			sg.selectAll('line').data(seasons.slice(1)).join('line')
				.attr('x1', (s) => x(s.first - 0.5)).attr('x2', (s) => x(s.first - 0.5)).attr('y1', m.t).attr('y2', h - m.b + 4)
				.attr('stroke', 'var(--rule)').attr('stroke-width', 1);
			sg.selectAll('text').data(seasons.filter((s) => s.end - s.first >= (w < 560 ? 30 : 12))).join('text')
				.attr('class', 'lbl-mono').attr('text-anchor', 'middle')
				.attr('x', (s) => x((s.first + s.end - 1) / 2)).attr('y', h - m.b + 18)
				.text((s) => (w < 560 ? "'" + String(s.season).slice(2) : `${s.season - 1}–${String(s.season).slice(2)}`));

			// league average for the season
			const lg = svg.selectAll('g.league').data([0]).join('g').attr('class', 'league');
			lg.selectAll('line').data(seasons).join('line')
				.attr('x1', (s) => x(s.first - 0.45)).attr('x2', (s) => x(s.end - 0.55))
				.attr('y1', (s) => y(leagueRate(s.season))).attr('y2', (s) => y(leagueRate(s.season)))
				.attr('stroke', 'var(--ink-3)').attr('stroke-width', 1).attr('opacity', 0.6);

			svg.selectAll('g.dots').data([0]).join('g').attr('class', 'dots')
				.selectAll('circle').data(d3.range(n).filter((i) => P.a[i] > 0), (i) => i).join('circle')
				.attr('cx', (i) => x(i)).attr('cy', (i) => y(P.m[i] / P.a[i])).attr('r', (i) => r(P.a[i]))
				.attr('class', 'noise-dot');

			svg.selectAll('path.ghost-line').data([0]).join('path').attr('class', 'ghost-line')
				.attr('fill', 'none').attr('stroke', 'var(--ink-3)').attr('stroke-width', 1.4).attr('stroke-dasharray', '4 3');
			svg.selectAll('text.ghost-lbl').data([0]).join('text').attr('class', 'ghost-lbl lbl-mono lbl-halo');
			svg.selectAll('path.signal-line').data([0]).join('path').attr('class', 'signal-line');
			svg.selectAll('path.future-line').data([0]).join('path').attr('class', 'future-line')
				.attr('fill', 'none').attr('stroke', 'var(--signal)').attr('stroke-width', 1.5).attr('opacity', 0.35);
			svg.selectAll('line.today').data([0]).join('line').attr('class', 'today').attr('stroke', 'var(--cool)').attr('stroke-width', 1.5);
			svg.selectAll('circle.now').data([0]).join('circle').attr('class', 'now').attr('r', 5.5).attr('fill', 'var(--signal)').attr('stroke', 'var(--surface)').attr('stroke-width', 2.5);
			svg.selectAll('text.now-lbl').data([0]).join('text').attr('class', 'now-lbl lbl-strong lbl-halo');
			svg.selectAll('text.lg-lbl').data([0]).join('text').attr('class', 'lg-lbl lbl-mono lbl-halo').attr('text-anchor', 'start');

			// hover layer
			svg.selectAll('rect.hit').data([0]).join('rect').attr('class', 'hit')
				.attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b)
				.attr('fill', 'transparent')
				.on('pointermove', (ev) => {
					const [px, py] = d3.pointer(ev, svg.node());
					const i = Math.max(0, Math.min(n - 1, Math.round(x.invert(px))));
					const pct = P.a[i] > 0 ? P.m[i] / P.a[i] : null;
					tip.show([
						{ cls: 'k', text: fmt.date(dateOf(P.d[i])) },
						{ cls: 'v', text: P.a[i] > 0 ? `${P.m[i]} of ${P.a[i]} (${fmt.pct(pct, 0)})` : 'no attempts' },
						{ text: `Belief before the game: ${fmt.pct(est[i], 1)}` },
						{ text: `Weight today: ${i <= T ? fmt.pct(Math.pow(0.5, (clock[T] - clock[i]) / hl), 0) : 'not played yet'}` }
					], px, py);
				})
				.on('pointerleave', () => tip.hide());
			update();
		}

		function update() {
			if (!geom) return;
			const { x, y, m, h, w } = geom;
			const svg = d3.select(chartEl).select('svg');
			const n = P.d.length;
			const line = d3.line().x((d) => x(d[0])).y((d) => y(d[1])).curve(d3.curveMonotoneX);
			const pts = d3.range(n).map((i) => [i, est[i]]);
			svg.select('path.signal-line').attr('d', line(pts.slice(0, T + 1).concat([[T + 0.0001, after[T]]])));
			svg.select('path.future-line').attr('d', T < n - 1 ? line(pts.slice(T + 1)) : null);
			svg.select('path.ghost-line').attr('d', line(d3.range(T + 1).map((i) => [i, ghost[i]]))).classed('off', !ghostOn);
			const gx = Math.max(m.l + 4, x(T) - (w < 560 ? 90 : 150));
			const gi = Math.max(0, Math.min(T, Math.round(x.invert(gx))));
			svg.select('text.ghost-lbl').classed('off', !ghostOn).attr('text-anchor', 'middle')
				.attr('x', x(gi)).attr('y', Math.min(h - m.b - 4, y(Math.min(1, ghost[gi])) + (ghost[gi] > est[gi] ? -10 : 18)))
				.text('14-day memory');
			svg.select('g.dots').selectAll('circle')
				.attr('opacity', (i) => (i > T ? 0.08 : 0.1 + 0.9 * Math.pow(0.5, (clock[T] - clock[i]) / hl)))
				.attr('fill', (i) => (i > T ? 'none' : null))
				.attr('stroke', (i) => (i > T ? 'var(--noise)' : null));
			svg.select('line.today').attr('x1', x(T)).attr('x2', x(T)).attr('y1', m.t).attr('y2', h - m.b);
			svg.select('circle.now').attr('cx', x(T)).attr('cy', y(after[T]));
			const leftSide = x(T) > w - 150;
			svg.select('text.now-lbl').attr('x', x(T) + (leftSide ? -9 : 9)).attr('y', y(after[T]) - 9)
				.attr('text-anchor', leftSide ? 'end' : 'start').text(fmt.pct(after[T], 1));
			// "league avg" sits in the right margin, level with the last season's league line (the legend
			// carries it on phones, where there is no margin to spare).
			const sLast = P.seasons[P.seasons.length - 1];
			svg.select('text.lg-lbl').attr('x', x(n - 0.4) + 6).attr('y', y(leagueRate(sLast.season))).attr('dy', '0.33em')
				.text(w < 560 ? '' : 'league avg');

			// readout
			const wts = d3.range(T + 1).map((i) => Math.pow(0.5, (clock[T] - clock[i]) / hl) * P.a[i]);
			const tot = d3.sum(wts) + S.k;
			const last20 = d3.sum(wts.slice(Math.max(0, T - 19)));
			const priorShare = S.k / tot;
			const yearAgo = d3.range(T + 1).reverse().find((i) => P.d[T] - P.d[i] >= 365);
			const yrW = yearAgo != null ? Math.pow(0.5, (clock[T] - clock[yearAgo]) / hl) : null;
			const name = P.name.split(' ').slice(-1)[0];
			readout.innerHTML = `After ${fmt.date(dateOf(P.d[T]))}, a ${fmt.daysAdj(hl)} memory puts ${name} at <span class="hl">${fmt.pct(after[T], 1)}</span> from ${S.label === 'free-throw' ? 'the line' : 'three'} (league average ${fmt.pct(leagueRate(seasonOf(T)), 1)}). ` +
				`The last 20 games carry ${fmt.pct(last20 / tot, 0)} of the evidence` +
				(yrW != null ? `; a game from a year earlier counts ${fmt.pct(yrW, 0)} as much as the latest.` : '.') +
				(priorShare > 0.3 ? ` The league-average prior still supplies ${fmt.pct(priorShare, 0)}.` : '');
			dayOut.textContent = fmt.date(dateOf(P.d[T]));
			clampTexts(chartEl);
		}

		compute();
		const redraw = responsive(chartEl, draw);
		const ghostKey = $('.ghost-key', root);
		const setHl = (v) => {
			if (ghostOn) { ghostOn = false; ghostKey?.classList.add('off'); }
			hl = toHl(v); hlOut.textContent = fmt.days(hl) + (Math.abs(hl - S.hl) / S.hl < 0.03 ? ' (DARKO)' : ''); compute(); update();
		};
		bindRange(hlIn, setHl);
		bindRange(dayIn, (v) => { T = Math.round((v / 1000) * (P.d.length - 1)); update(); });

		const picker = $('#hero-pick', root);
		if (picker) bindSeg(picker, (key) => {
			P = D.players.find((p) => p.key === key) || P;
			S = D.stats[P.stat];
			hl = S.hl; hlIn.value = toV(hl); paintRange(hlIn);
			hlOut.textContent = fmt.days(hl) + ' (DARKO)';
			T = P.d.length - 1; dayIn.value = 1000; paintRange(dayIn);
			titleEl.firstChild.nodeValue = P.title + ', one game at a time';
			compute(); redraw();
		});
		hlIn.value = toV(hl); paintRange(hlIn);
		hlOut.textContent = fmt.days(hl) + ' (DARKO)';
		compute();
		redraw();
	});

	/* ── viz-02-dial.js ── */
	/* The memory dial: weights of past games for a chosen half-life (in games). */
	viz('dial', () => {
		const root = $('#fig-dial');
		if (!root) return;
		const chartEl = $('#dial-chart', root);
		const slider = $('#dial-hl', root);
		const out = $('#dial-hl-out', root);
		const readout = $('#dial-readout', root);
		const HL = readData('halflives') || [];
		const byDays = Object.fromEntries(HL.map((d) => [String(d.days), d]));
		const N = 410; // five seasons of games
		const toHl = (v) => Math.pow(10, (v / 100) * Math.log10(1200)); // 1 → 1200 games
		const toV = (hl) => (Math.log10(hl) / Math.log10(1200)) * 100;
		let hl = 30.7;
		let preset = byDays['66.5'];

		const draw = (w) => {
			const h = Math.max(220, Math.min(300, w * 0.42));
			const m = { t: 18, r: 36, b: 34, l: 40 };
			const svg = svgFor(chartEl, w, h);
			const x = d3.scaleLinear().domain([0, N]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([0, 1]).range([h - m.b, m.t]);
			const weights = d3.range(N).map((k) => Math.pow(0.5, k / hl));
			const total = d3.sum(weights);
			let acc = 0, halfAt = 0;
			for (let k = 0; k < N; k++) { acc += weights[k]; if (acc >= total / 2) { halfAt = k; break; } }
			svg.attr('aria-label', `Weights of the last ${N} games with a half-life of ${hl.toFixed(1)} games`);

			svg.selectAll('g.grid').data([0]).join('g').attr('class', 'grid')
				.selectAll('line').data([0.25, 0.5, 0.75, 1]).join('line')
				.attr('x1', m.l).attr('x2', w - m.r).attr('y1', (d) => y(d)).attr('y2', (d) => y(d));
			svg.selectAll('g.yax').data([0]).join('g').attr('class', 'axis yax').attr('transform', `translate(${m.l},0)`)
				.call(d3.axisLeft(y).tickValues([0, 0.5, 1]).tickFormat((d) => (d === 1 ? '100%' : d === 0.5 ? '50%' : '0')).tickSize(0).tickPadding(6));
			// A full season label needs about 80px. Keep the ends of the scale on phones.
			const seasons = x(82) - x(0) >= 80 ? [82, 164, 246, 328, 410] : [164, 410];
			svg.selectAll('g.xax').data([0]).join('g').attr('class', 'axis xax').attr('transform', `translate(0,${h - m.b})`)
				.call(d3.axisBottom(x).tickValues([0, ...seasons]).tickFormat((d) => (d === 0 ? 'last night' : (d / 82) + (d === 82 ? ' season ago' : ' seasons'))).tickSize(4).tickPadding(6));

			// half-weight shading
			svg.selectAll('rect.halfzone').data([0]).join('rect').attr('class', 'halfzone')
				.attr('x', x(0)).attr('y', m.t).attr('width', Math.max(1.5, x(halfAt + 1) - x(0))).attr('height', h - m.b - m.t)
				.attr('fill', 'var(--signal-wash)');
			const bw = Math.max(1, (x(1) - x(0)) * 0.78);
			svg.selectAll('rect.bar').data(weights).join('rect').attr('class', 'bar')
				.attr('x', (d, i) => x(i)).attr('width', bw)
				.attr('y', (d) => y(d)).attr('height', (d) => Math.max(0, y(0) - y(d)))
				.attr('fill', (d, i) => (i <= halfAt ? 'var(--signal)' : 'var(--noise)'))
				.attr('opacity', (d, i) => (i <= halfAt ? 1 : 0.75));
			const lx = Math.min(x(halfAt + 1) + 8, w - m.r - 170);
			const lab = svg.selectAll('g.halflab').data([0]).join('g').attr('class', 'halflab');
			lab.selectAll('text').data([
				halfAt + 1 === 1 ? 'Half the weight: last night alone' : `Half the weight: the last ${halfAt + 1} games`
			]).join('text').attr('class', 'lbl-strong lbl-halo').attr('x', lx).attr('y', m.t + 14).text((d) => d);
		};
		const redraw = responsive(chartEl, draw);

		const describe = () => {
			const seasonAgo = Math.pow(0.5, 82 / hl);
			const parts = [];
			if (preset) {
				const beta = Math.pow(0.5, 1 / preset.days);
				parts.push(`<b>${preset.label}</b>: DARKO's half-life is ${preset.days} days, about ${preset.games} games in season (β = ${beta.toFixed(4)} per day).`);
			}
			parts.push(`A game from one season ago counts <span class="hl">${seasonAgo < 0.001 ? 'essentially nothing' : fmt.pct(seasonAgo, seasonAgo < 0.1 ? 1 : 0)}</span> as much as last night's.`);
			readout.innerHTML = parts.join(' ');
		};
		const set = (newHl, p) => {
			hl = newHl; preset = p || null;
			out.textContent = (hl < 10 ? hl.toFixed(1) : Math.round(hl)) + ' games';
			describe(); redraw();
		};
		bindRange(slider, (v) => {
			$$('#fig-dial .seg button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
			set(toHl(v), null);
		});
		bindSeg($('.seg', root), (v) => {
			const p = byDays[v];
			const g = p ? p.games : 30.7;
			slider.value = toV(g); paintRange(slider);
			set(g, p);
		});
		slider.value = toV(30.7); paintRange(slider);
		set(30.7, byDays['66.5']);
	});

	/* ── viz-03-halflives.js ── */
	/* DARKO's 36 published half-lives on one log axis. */
	viz('halflives', () => {
		const root = $('#fig-halflives');
		const HL = readData('halflives');
		if (!root || !HL) return;
		const chartEl = $('#halflives-chart', root);
		const tip = makeTip(chartEl);
		const rows = HL.slice().sort((a, b) => a.days - b.days);
		const kind = (d) => (d.group === 'role' ? 'role' : d.group === 'shooting' ? 'shooting' : 'other');
		const color = { role: 'var(--cool)', shooting: 'var(--signal)', other: 'var(--noise)' };
		const groupName = { role: 'Role', volume: 'Shot volume', scoring: 'Scoring', playmaking: 'Playmaking', rebounding: 'Rebounding', defense: 'Defense', shooting: 'Shooting' };
		const refs = [
			{ d: 7, t: '1 week' }, { d: 30.4, t: '1 month' }, { d: 365, t: '1 year' }, { d: 1461, t: '4 years' }
		];

		const draw = (w) => {
			const narrow = w < 600;
			const rowH = narrow ? 17 : 16.5;
			const m = { t: 30, r: narrow ? 56 : 70, b: 34, l: narrow ? 150 : 210 };
			const h = m.t + m.b + rows.length * rowH;
			const svg = svgFor(chartEl, w, h);
			svg.attr('aria-label', 'Half-lives of 36 stats in DARKO, from 1.9 days for starting to 1,503 days for corner three-point percentage');
			const x = d3.scaleLog().domain([1, 2200]).range([m.l, w - m.r]);
			const y = (i) => m.t + i * rowH + rowH / 2;

			svg.selectAll('g.refs').data([0]).join('g').attr('class', 'refs')
				.selectAll('g').data(refs).join((e) => {
					const g = e.append('g'); g.append('line'); g.append('text'); return g;
				})
				.each(function (r) {
					const g = d3.select(this);
					g.select('line').attr('x1', x(r.d)).attr('x2', x(r.d)).attr('y1', m.t - 6).attr('y2', h - m.b)
						.attr('stroke', 'var(--grid)').attr('stroke-width', 1);
					g.select('text').attr('class', 'lbl-mono').attr('x', x(r.d)).attr('y', m.t - 12).attr('text-anchor', 'middle').text(r.t);
				});
			axisX(svg, x, h - m.b + 2, [1, 10, 100, 1000], (d) => (d === 1 ? '1 day' : d3.format(',')(d) + ' days'));

			const g = svg.selectAll('g.rows').data([0]).join('g').attr('class', 'rows');
			const row = g.selectAll('g.row').data(rows, (d) => d.key).join((e) => {
				const r = e.append('g').attr('class', 'row');
				r.append('line').attr('class', 'stem');
				r.append('circle').attr('class', 'pt');
				r.append('text').attr('class', 'name');
				r.append('text').attr('class', 'val');
				return r;
			});
			row.select('line.stem').attr('x1', m.l).attr('x2', (d) => x(d.days)).attr('y1', (d, i) => y(i)).attr('y2', (d, i) => y(i))
				.attr('stroke', 'var(--grid)').attr('stroke-width', 1);
			row.select('circle.pt').attr('cx', (d) => x(d.days)).attr('cy', (d, i) => y(i)).attr('r', 4.8)
				.attr('fill', (d) => color[kind(d)]).attr('stroke', 'var(--surface)').attr('stroke-width', 2);
			row.select('text.name').attr('x', m.l - 10).attr('y', (d, i) => y(i)).attr('dy', '0.33em').attr('text-anchor', 'end')
				.attr('class', 'name lbl')
				.style('font-size', narrow ? '11px' : '12px')
				.text((d) => d.label);
			row.select('text.val').attr('x', (d) => x(d.days) + 9).attr('y', (d, i) => y(i)).attr('dy', '0.33em')
				.attr('class', 'val lbl-mono').text((d) => (d.featured || !narrow ? fmt.num(d.days, d.days < 10 ? 1 : 0) + 'd' : ''));

			// group bracket annotations
			const ann = svg.selectAll('g.ann').data([0]).join('g').attr('class', 'ann');
			const ftRow = rows.findIndex((d) => d.key === 'ft_pct');
			const notes = narrow ? [] : [
				{ i: 1, text: 'Role: forgotten in days', anchor: 'start', dx: 60 },
				// left of the dot, over its own row's stem: to the right there is no room
				{ i: ftRow, text: 'Shooting touch: remembered for a year or more', anchor: 'end', dx: -16 }
			];
			ann.selectAll('text').data(notes).join('text').attr('class', 'lbl-strong lbl-halo')
				.attr('x', (n) => x(rows[n.i].days) + n.dx).attr('y', (n) => y(n.i) + 4).attr('text-anchor', (n) => n.anchor).text((n) => n.text);

			row.on('pointerenter', function (ev, d) {
				const [px, py] = d3.pointer(ev, chartEl);
				tip.show([
					{ cls: 'k', text: groupName[d.group] },
					{ cls: 'v', text: d.label },
					{ text: `Half-life ${fmt.num(d.days, 1)} days, about ${fmt.num(d.games, d.games < 10 ? 1 : 0)} games in season` }
				], px, py);
			}).on('pointerleave', () => tip.hide());
		};
		responsive(chartEl, draw);
		tableView($('details.table-view', root), ['Stat', 'Group', 'Half-life (days)', 'In-season games'],
			rows.map((d) => [d.label, groupName[d.group], fmt.num(d.days, 1), fmt.num(d.games, 1)]));
	});

	/* ── viz-04-experiment.js ── */
	/* The half-life experiment: how much of the achievable forecast gain each memory length captures. */
	viz('experiment', () => {
		const root = $('#fig-experiment');
		const E = readData('experiment');
		if (!root || !E) return;
		const chartEl = $('#experiment-chart', root);
		const barsEl = $('#experiment-bars', root);
		const readout = $('#exp-readout', root);
		const pick = $('#exp-pick', root);
		const tip = makeTip(chartEl);
		const featured = ['min', 'pts', 'ast', 'dreb', 'stl', 'ft_pct', 'fg3_pct'];
		const short = { min: 'Minutes', pts: 'Points', ast: 'Assists', dreb: 'Def. rebounds', stl: 'Steals', ft_pct: 'Free-throw %', fg3_pct: 'Three-point %',
			fga: 'Shot attempts', fg3a: 'Three attempts', fta: 'Free-throw attempts', oreb: 'Off. rebounds', blk: 'Blocks', tov: 'Turnovers', pf: 'Fouls', fg2_pct: 'Two-point %' };
		const stats = E.stats;
		let sel = 'pts';
		const finite = E.h_days.filter((v) => v != null);
		const INF_X = 5200; // where "never forget" sits on the log axis

		featured.forEach((k) => {
			const b = document.createElement('button');
			b.type = 'button'; b.dataset.v = k; b.textContent = short[k];
			b.setAttribute('aria-pressed', String(k === sel));
			pick.appendChild(b);
		});
		// The seg buttons cover seven stats; clicking any bar on the right selects the other eight too.
		const select = (k) => {
			sel = k;
			$$('button', pick).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === k)));
			redraw(); redrawBars(); describe();
		};
		bindSeg(pick, select);

		const xs = E.h_days.map((v) => (v == null ? INF_X : v));
		const shareAt = (s, days) => {
			// linear interpolation of share on log(days) between grid points
			for (let i = 0; i < finite.length - 1; i++) {
				if (days >= finite[i] && days <= finite[i + 1]) {
					const t = (Math.log(days) - Math.log(finite[i])) / (Math.log(finite[i + 1]) - Math.log(finite[i]));
					return s.share[i] + t * (s.share[i + 1] - s.share[i]);
				}
			}
			return null;
		};

		const draw = (w) => {
			const h = w < 560 ? 270 : 330;
			const m = { t: 30, r: 16, b: 38, l: 44 };
			const svg = svgFor(chartEl, w, h);
			const x = d3.scaleLog().domain([2, INF_X]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([0, 1.02]).range([h - m.b, m.t]);
			svg.attr('aria-label', 'Share of the best achievable next-game forecast improvement, by memory length, for 15 stats');
			gridY(svg, y, m, w, [0, 0.25, 0.5, 0.75, 1], (d) => fmt.pct(d, 0));
			axisX(svg, x, h - m.b + 2, [2, 10, 30, 100, 365, 1000, INF_X], (d) => (d === INF_X ? 'never' : d === 365 ? '1 yr' : d + 'd'));
			svg.selectAll('text.xlab').data([0]).join('text').attr('class', 'xlab lbl-mono').attr('x', w - m.r).attr('y', h - 2).attr('text-anchor', 'end').text('memory (half-life, DARKO clock)');
			const line = d3.line().x((d) => x(d[0])).y((d) => y(d[1])).curve(d3.curveMonotoneX);
			const sorted = stats.slice().sort((a, b) => (a.key === sel) - (b.key === sel));
			svg.selectAll('path.exp').data(sorted, (s) => s.key).join('path').attr('class', 'exp')
				.attr('d', (s) => line(xs.map((xv, i) => [xv, s.share[i]])))
				.attr('fill', 'none')
				.attr('stroke', (s) => (s.key === sel ? 'var(--signal)' : 'var(--noise-soft)'))
				.attr('stroke-width', (s) => (s.key === sel ? 2.8 : 1.3))
				.raise();
			svg.selectAll('path.exp').filter((s) => s.key === sel).raise();
			const S = stats.find((s) => s.key === sel);
			const bestShare = shareAt(S, S.best_days) ?? 1;
			const darkoShare = S.at_darko ?? shareAt(S, S.darko_days);
			const marks = [
				{ k: 'best', x: S.best_days, y: bestShare, label: `best in test: ${Math.round(S.best_days)}d`, fill: 'var(--signal)' },
				{ k: 'darko', x: S.darko_days, y: darkoShare, label: `DARKO: ${fmt.num(S.darko_days, S.darko_days < 10 ? 1 : 0)}d`, fill: 'var(--cool)' }
			];
			const mk = svg.selectAll('g.mk').data(marks, (d) => d.k).join((e) => { const g = e.append('g').attr('class', 'mk'); g.append('circle'); g.append('text'); return g; });
			mk.select('circle').attr('cx', (d) => x(d.x)).attr('cy', (d) => y(d.y)).attr('r', 5.5).attr('fill', (d) => d.fill).attr('stroke', 'var(--surface)').attr('stroke-width', 2.2);
			const above = Math.abs(x(marks[0].x) - x(marks[1].x)) < 90;
			mk.select('text').attr('class', 'lbl-strong lbl-halo').attr('text-anchor', 'middle')
				.attr('x', (d) => Math.max(m.l + 50, Math.min(w - m.r - 50, x(d.x))))
				.attr('y', (d, i) => y(d.y) + (above ? (i === 0 ? -14 : 22) : -14))
				.text((d) => d.label);

			hitRect(svg, m, w, h).on('pointermove', (ev) => {
				const [px, py] = d3.pointer(ev, svg.node());
				const dv = x.invert(px);
				let idx = 0; let best = Infinity;
				xs.forEach((xv, i) => { const dd = Math.abs(Math.log(xv) - Math.log(dv)); if (dd < best) { best = dd; idx = i; } });
				tip.show([
					{ cls: 'k', text: xs[idx] === INF_X ? 'Never forget' : `Half-life ${xs[idx]} days` },
					{ cls: 'v', text: `${short[S.key] || S.label}: ${fmt.pct(S.share[idx], 0)} of the best gain` }
				], px, py);
			}).on('pointerleave', () => tip.hide());
		};

		const drawBars = (w) => {
			const rows = stats.slice().sort((a, b) => b.skill - a.skill);
			const rowH = 17;
			const m = { t: 8, r: 46, b: 6, l: 118 };
			const h = m.t + m.b + rows.length * rowH;
			const svg = svgFor(barsEl, w, h);
			svg.attr('aria-label', 'How much a player\'s history improves a next-game forecast over the league average, by stat');
			const x = d3.scaleLinear().domain([0, 70]).range([m.l, w - m.r]);
			const g = svg.selectAll('g.r').data(rows, (d) => d.key).join((e) => {
				const r = e.append('g').attr('class', 'r bar-pick').attr('tabindex', 0).attr('role', 'button');
				r.append('rect').attr('class', 'hit-row');
				r.append('rect').attr('class', 'bar'); r.append('text').attr('class', 'n'); r.append('text').attr('class', 'v');
				return r;
			});
			g.attr('transform', (d, i) => `translate(0,${m.t + i * rowH})`)
				.attr('aria-label', (d) => `Show the curve for ${short[d.key] || d.label}`)
				.attr('aria-pressed', (d) => String(d.key === sel))
				.on('click', (ev, d) => select(d.key))
				.on('keydown', (ev, d) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(d.key); } });
			g.select('rect.hit-row').attr('x', 0).attr('y', 0).attr('width', w).attr('height', rowH).attr('fill', 'transparent');
			g.select('rect.bar').attr('x', m.l).attr('y', 3).attr('height', rowH - 6).attr('rx', 2)
				.attr('width', (d) => Math.max(1.5, x(d.skill) - m.l))
				.attr('fill', (d) => (d.key === sel ? 'var(--signal)' : 'var(--noise-soft)'));
			g.select('text.n').attr('x', m.l - 8).attr('y', rowH / 2).attr('dy', '0.33em').attr('text-anchor', 'end')
				.attr('class', (d) => 'n ' + (d.key === sel ? 'lbl-strong' : 'lbl')).style('font-size', '11.5px').text((d) => short[d.key] || d.label);
			g.select('text.v').attr('x', (d) => x(d.skill) + 5).attr('y', rowH / 2).attr('dy', '0.33em').attr('class', 'v lbl-mono')
				.text((d) => (d.skill < 1 ? d.skill.toFixed(2) : Math.round(d.skill)) + '%');
		};

		const describe = () => {
			const S = stats.find((s) => s.key === sel);
			const name = (short[S.key] || S.label);
			const darkoCap = S.at_darko != null ? `Using DARKO's published ${fmt.num(S.darko_days, 0)} days captures ${S.at_darko >= 0.9995 ? 'essentially all' : fmt.pct(S.at_darko, 1)} of the best possible gain. ` : '';
			let noise = '';
			if (S.skill < 2) noise = ` That is how noisy a single game's ${name.toLowerCase()} is: the best forecast cuts next-game error by only ${S.skill.toFixed(2)}% compared with guessing the league average.`;
			else noise = ` At its best, memory cuts next-game error by ${Math.round(S.skill)}% compared with guessing the league average.`;
			readout.innerHTML = `<b>${name}</b>: the best memory in our test was about <span class="hl">${Math.round(S.best_days)} days</span>; anything from ${Math.round(S.near99[0])} to ${Math.round(S.near99[1])} days does nearly as well. ${darkoCap}${noise}`;
		};

		const redraw = responsive(chartEl, draw);
		const redrawBars = barsEl ? responsive(barsEl, drawBars) : () => {};
		describe();
	});

	/* ── viz-05-kalman.js ── */
	/* A local-level Kalman filter tracking a drifting talent through noisy games. */
	viz('kalman', () => {
		const root = $('#fig-kalman');
		if (!root) return;
		const chartEl = $('#kalman-chart', root);
		const qIn = $('#kf-q', root), rIn = $('#kf-r', root);
		const qOut = $('#kf-q-out', root), rOut = $('#kf-r-out', root);
		const readout = $('#kalman-readout', root);
		const gapBtn = $('#kf-gap', root);
		const tip = makeTip(chartEl);
		const N = 170, GAP0 = 80, GAP1 = 140, START = 36;
		const qOf = (v) => 0.05 * Math.pow(2.5 / 0.05, v / 100); // 0.05 → 2.5  // talent step per game, percentage points
		const rOf = (v) => 2 * Math.pow(30 / 2, v / 100);         // single-game noise, percentage points
		let seed = 7, gap = false, eps = [], nu = [];
		const reseed = () => { const r = makeRng(seed); eps = d3.range(N).map(() => r.normal()); nu = d3.range(N).map(() => r.normal()); };
		reseed();

		function simulate(q, r) {
			const truth = [], z = [], est = [], sd = [];
			let t = START + 2.5 * eps[0];
			let x = START, P = 5 * 5; // prior: league average, give or take 5 points
			for (let i = 0; i < N; i++) {
				if (i > 0) t += q * eps[i];
				if (gap && i >= GAP0 && i < GAP1) t -= 5 / (GAP1 - GAP0); // comes back a different player
				truth.push(t);
				P += q * q; // predict
				const missing = gap && i >= GAP0 && i < GAP1;
				if (!missing) {
					const zi = t + r * nu[i];
					const K = P / (P + r * r);
					x = x + K * (zi - x);
					P = (1 - K) * P;
					z.push([i, zi]);
				}
				est.push(x); sd.push(Math.sqrt(P));
			}
			return { truth, z, est, sd };
		}
		function steady(q, r) {
			const lam = (q * q) / (r * r);
			const pp = (lam + Math.sqrt(lam * lam + 4 * lam)) / 2; // predicted variance / r^2
			const K = pp / (pp + 1);
			return { K, half: Math.log(0.5) / Math.log(1 - K) };
		}

		let sim = null;
		const draw = (w) => {
			const q = qOf(+qIn.value), r = rOf(+rIn.value);
			sim = simulate(q, r);
			const h = w < 560 ? 270 : 330;
			const m = { t: 14, r: 14, b: 30, l: 40 };
			const svg = svgFor(chartEl, w, h);
			svg.attr('aria-label', 'Kalman filter simulation: hidden talent, noisy games and the filter estimate');
			const zs = sim.z.map((d) => d[1]).sort((a, b) => a - b);
			const allY = sim.truth.concat(sim.est.map((e, i) => e + sim.sd[i]), sim.est.map((e, i) => e - sim.sd[i]),
				[d3.quantile(zs, 0.03), d3.quantile(zs, 0.97)]);
			const lo = Math.min(d3.min(allY), START - 6), hi = Math.max(d3.max(allY), START + 6);
			const y = d3.scaleLinear().domain([lo, hi]).range([h - m.b, m.t]).nice();
			const clipId = 'kf-clip';
			svg.selectAll('clipPath').data([0]).join('clipPath').attr('id', clipId)
				.selectAll('rect').data([0]).join('rect').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b);
			const x = d3.scaleLinear().domain([0, N - 1]).range([m.l, w - m.r]);
			gridY(svg, y, m, w, y.ticks(5), (d) => d + '%');
			axisX(svg, x, h - m.b, [0, 40, 80, 120, 160], (d) => (d === 0 ? 'game 1' : 'game ' + d));

			svg.selectAll('rect.gapzone').data(gap ? [0] : []).join('rect').attr('class', 'gapzone')
				.attr('x', x(GAP0 - 0.5)).attr('width', x(GAP1 - 0.5) - x(GAP0 - 0.5)).attr('y', m.t).attr('height', h - m.b - m.t)
				.attr('fill', 'var(--paper-2)');
			svg.selectAll('text.gaplbl').data(gap ? [0] : []).join('text').attr('class', 'gaplbl lbl-mono').attr('text-anchor', 'middle')
				.attr('x', x((GAP0 + GAP1) / 2)).attr('y', m.t + 14).text('injured: no games, growing doubt');

			const zLo = Math.min(...sim.z.map((d) => d[1]));
			svg.selectAll('g.zdots').data([0]).join('g').attr('class', 'zdots').attr('clip-path', `url(#${clipId})`)
				.selectAll('circle.zd').data(sim.z).join('circle').attr('class', 'zd noise-dot')
				.attr('cx', (d) => x(d[0])).attr('cy', (d) => y(d[1])).attr('r', 2.6).attr('opacity', 0.55);
			const area = d3.area().x((d, i) => x(i)).y0((d, i) => y(sim.est[i] - sim.sd[i])).y1((d, i) => y(sim.est[i] + sim.sd[i])).curve(d3.curveMonotoneX);
			svg.selectAll('path.band').data([0]).join('path').attr('class', 'band').attr('d', area(sim.est));
			const line = d3.line().x((d, i) => x(i)).y((d) => y(d)).curve(d3.curveMonotoneX);
			svg.selectAll('path.truth-line').data([0]).join('path').attr('class', 'truth-line').attr('d', line(sim.truth));
			svg.selectAll('path.signal-line').data([0]).join('path').attr('class', 'signal-line').attr('d', line(sim.est));
			void zLo;

			hitRect(svg, m, w, h).on('pointermove', (ev) => {
				const [px, py] = d3.pointer(ev, svg.node());
				const i = Math.max(0, Math.min(N - 1, Math.round(x.invert(px))));
				const zi = sim.z.find((d) => d[0] === i);
				tip.show([
					{ cls: 'k', text: 'Game ' + (i + 1) },
					{ cls: 'v', text: `Belief ${fmt.num(sim.est[i], 1)}% ± ${fmt.num(sim.sd[i], 1)}` },
					{ text: `True talent ${fmt.num(sim.truth[i], 1)}%` },
					{ text: zi ? `That game: ${fmt.num(zi[1], 0)}%` : 'Did not play' }
				], px, py);
			}).on('pointerleave', () => tip.hide());
		};

		const describe = () => {
			const q = qOf(+qIn.value), r = rOf(+rIn.value);
			const s = steady(q, r);
			qOut.textContent = `±${fmt.num(q, q < 0.2 ? 2 : 1)} pct pts per game`;
			rOut.textContent = `±${fmt.num(r, 0)} pct pts`;
			let extra = '';
			if (gap && sim) {
				const before = sim.sd[GAP0 - 1], after = sim.sd[GAP1 - 1];
				const r2 = r * r;
				const Kback = (after * after) / (after * after + r2);
				extra = ` During the injury the player loses 5 percentage points of shooting, and the filter's uncertainty grows from ±${fmt.num(before, 1)} to ±${fmt.num(after, 1)}. So the first game back moves the belief <span class="hl">${fmt.pct(Kback, 0)}</span> of the way, against ${fmt.pct(s.K, 0)} normally, and the filter catches up faster than its usual memory would allow.`;
			}
			readout.innerHTML = `Once it settles, the filter moves <b>${fmt.pct(s.K, s.K < 0.1 ? 1 : 0)}</b> of the way toward each new game: exactly exponential decay with a half-life of <span class="hl">${s.half < 10 ? fmt.num(s.half, 1) : Math.round(s.half)} games</span>.` + extra;
		};

		const redraw = responsive(chartEl, (w) => { draw(w); describe(); });
		bindRange(qIn, () => redraw());
		bindRange(rIn, () => redraw());
		$('#kf-new', root).addEventListener('click', () => { seed += 1; reseed(); redraw(); });
		gapBtn.addEventListener('click', () => {
			gap = !gap;
			gapBtn.setAttribute('aria-pressed', String(gap));
			gapBtn.textContent = gap ? 'Remove the injury' : 'Add a 60-game injury';
			redraw();
		});
	});

	/* ── viz-06-ingram.js ── */
	/* Brandon Ingram: free throws and threes by season. */
	viz('ingram', () => {
		const root = $('#fig-ingram');
		const D = readData('ingram');
		if (!root || !D) return;
		const el = $('#ingram-chart', root);
		const tip = makeTip(el);
		const draw = (w) => {
			// Percentages on top; a strip of attempts per game underneath, so the 2019-20 jump in
			// three-point volume shows alongside the jump in accuracy.
			const stripH = 52;
			const h = (w < 520 ? 250 : 290) + stripH + 14;
			const m = { t: 18, r: w < 520 ? 70 : 96, b: 30, l: 42 };
			const yBot = h - m.b - stripH - 14;
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', "Brandon Ingram's free-throw and three-point percentages and attempts per game by season, 2016-17 to 2025-26");
			const x = d3.scalePoint().domain(D.map((d) => d.s)).range([m.l + 8, w - m.r]).padding(0.2);
			const y = d3.scaleLinear().domain([0.25, 0.95]).range([yBot, m.t]);
			gridY(svg, y, m, w, [0.3, 0.5, 0.7, 0.9], (d) => fmt.pct(d, 0));
			axisX(svg, x, h - m.b, D.map((d) => d.s).filter((s, i) => w > 620 || i % 3 === 0), (s) => s.slice(2, 4) + '–' + s.slice(5, 7));
			// breakout band
			const bx = x('2019-20'), step = x.step();
			svg.selectAll('rect.brk').data([0]).join('rect').attr('class', 'brk').attr('x', bx - step / 2).attr('width', step)
				.attr('y', m.t).attr('height', h - m.t - m.b).attr('fill', 'var(--signal-wash)');
			svg.selectAll('text.brk-l').data([0]).join('text').attr('class', 'brk-l lbl-mono').attr('x', bx).attr('y', m.t + 10).attr('text-anchor', 'middle').text('traded to N.O.');
			const series = [
				{ k: 'ft', label: 'Free-throw %', color: 'var(--cool)', size: 'fta' },
				{ k: 'fg3', label: 'Three-point %', color: 'var(--signal)', size: 'fg3a' }
			];
			// attempts strip
			const sb = h - m.b - 4;
			const vy = d3.scaleLinear().domain([0, 7]).range([0, stripH - 8]);
			const vbw = Math.max(3, Math.min(9, step * 0.22));
			svg.selectAll('line.vbase').data([0]).join('line').attr('class', 'vbase').attr('x1', m.l).attr('x2', w - m.r).attr('y1', sb).attr('y2', sb).attr('stroke', 'var(--rule)');
			const lastX = x(D[D.length - 1].s) + 12;
			svg.selectAll('text.vlab').data(['attempts', 'per game']).join('text').attr('class', 'vlab lbl-mono')
				.attr('x', lastX).attr('y', (d, i) => sb - 18 + i * 12).text((d) => d);
			const vols = D.flatMap((d) => series.map((s, j) => ({ d, s, j })));
			svg.selectAll('rect.vol').data(vols).join('rect').attr('class', 'vol')
				.attr('x', (v) => x(v.d.s) + (v.j === 0 ? -vbw - 1 : 1)).attr('width', vbw)
				.attr('y', (v) => sb - vy(v.d[v.s.size])).attr('height', (v) => vy(v.d[v.s.size])).attr('rx', 1.5)
				.attr('fill', (v) => v.s.color).attr('opacity', (v) => (v.d.s === '2019-20' ? 1 : 0.6));
			const before = D.find((d) => d.s === '2018-19'), jump = D.find((d) => d.s === '2019-20');
			if (before && jump) {
				svg.selectAll('text.jump').data([0]).join('text').attr('class', 'jump lbl-strong lbl-halo').attr('text-anchor', 'middle')
					.attr('x', bx).attr('y', sb - vy(jump.fg3a) - 7)
					.text(`${before.fg3a} → ${jump.fg3a} threes a game`);
			}
			const r = d3.scaleSqrt().domain([0, 7]).range([0, 9]);
			const line = d3.line().x((d) => x(d.s)).y((d) => y(d.v));
			const g = svg.selectAll('g.ser').data(series, (s) => s.k).join((e) => { const gg = e.append('g').attr('class', 'ser'); gg.append('path'); gg.append('text').attr('class', 'end'); return gg; });
			g.select('path').attr('d', (s) => line(D.map((d) => ({ s: d.s, v: d[s.k] })))).attr('fill', 'none').attr('stroke', (s) => s.color).attr('stroke-width', 2.2);
			g.selectAll('circle').data((s) => D.map((d) => ({ s, d }))).join('circle')
				.attr('cx', (p) => x(p.d.s)).attr('cy', (p) => y(p.d[p.s.k])).attr('r', (p) => Math.max(2.8, r(p.d[p.s.size])))
				.attr('fill', (p) => p.s.color).attr('stroke', 'var(--surface)').attr('stroke-width', 2)
				.on('pointerenter', (ev, p) => {
					const [px, py] = d3.pointer(ev, el);
					tip.show([{ cls: 'k', text: `${p.d.s} · ${p.d.team}` }, { cls: 'v', text: `${p.s.label} ${fmt.pct(p.d[p.s.k], 1)}` },
						{ text: `${p.d[p.s.size]} attempts per game` }], px, py);
				}).on('pointerleave', () => tip.hide());
			const last = D[D.length - 1];
			g.select('text.end').attr('class', 'end lbl-strong').attr('x', x(last.s) + 12).attr('y', (s) => y(last[s.k])).attr('dy', '0.33em').text((s) => s.label.replace(' %', ''));
		};
		responsive(el, draw);
		tableView($('details.table-view', root), ['Season', 'Team', 'FT%', 'FTA/g', '3P%', '3PA/g'],
			D.map((d) => [d.s, d.team, fmt.pct(d.ft, 1), d.fta, fmt.pct(d.fg3, 1), d.fg3a]));
	});

	/* ── viz-07-engine.js ── */
	/* The feature engine as dots: 85 stats, four features each, a few survivors, one tree model. */
	viz('engine', () => {
		const root = $('#fig-engine');
		if (!root) return;
		const el = $('#engine-chart', root);
		const rng = makeRng(42);
		// which of the 340 features survive selection (about 20), fixed for a stable picture
		const survivors = new Set();
		while (survivors.size < 20) survivors.add(Math.floor(rng() * 340));
		const kinds = [
			{ k: 'decay', label: 'decayed average', fill: 'var(--signal)' },
			{ k: 'kalman', label: 'Kalman estimate', fill: 'var(--cool)' },
			{ k: 'd1', label: 'speed (1st derivative)', fill: 'var(--aqua)' },
			{ k: 'd2', label: 'acceleration (2nd)', fill: 'var(--noise)' }
		];

		const draw = (w) => {
			const wide = w >= 760;
			const stages = [
				{ t: 'Every game', s: 'Box scores and play-by-play since 1997–98' },
				{ t: '85 stats', s: 'each measured against the league average that day, net of opponent' },
				{ t: '≈340 features', s: 'four per stat, plus height, weight and age' },
				{ t: '≈20 survive', s: 'feature selection per box-score stat (DPM keeps 100–120)' },
				{ t: 'Boosted trees', s: 'LightGBM turns them into projections and DPM' }
			];
			const colW = wide ? (w - 20) / 5 : w;
			const dot = wide ? Math.max(2.4, Math.min(4.2, (colW * 0.8 / 20 - 1.6) / 2)) : 3.4;
			const gapD = dot * 2 + 1.6;
			const blockH = wide ? 250 : 0;
			const svg = svgFor(el, w, wide ? blockH + 90 : 5 * 190);
			svg.attr('aria-label', 'Diagram: box scores become 85 stats, about 340 features, about 20 selected features, and a gradient-boosted tree model');
			svg.selectAll('*').remove();
			stages.forEach((st, si) => {
				const ox = wide ? 10 + si * colW : 0;
				const oy = wide ? 0 : si * 190;
				const g = svg.append('g').attr('transform', `translate(${ox},${oy})`);
				const cx = wide ? colW / 2 : 80;
				const gx = wide ? 0 : 0;
				// headline + sub
				const tx = wide ? colW / 2 : 175;
				const anchor = wide ? 'middle' : 'start';
				const ty = wide ? blockH + 26 : 60;
				g.append('text').attr('class', 'lbl-strong').attr('x', tx).attr('y', ty).attr('text-anchor', anchor).style('font-size', '14px').text(st.t);
				const words = st.s.split(' ');
				const maxChars = wide ? Math.max(18, Math.floor(colW / 7)) : Math.max(18, Math.floor((w - 175 - 10) / 6.4));
				const lines = [];
				let cur = '';
				words.forEach((wd) => { if ((cur + ' ' + wd).trim().length > maxChars) { lines.push(cur.trim()); cur = wd; } else cur += ' ' + wd; });
				if (cur.trim()) lines.push(cur.trim());
				lines.forEach((ln, i) => g.append('text').attr('class', 'lbl').attr('x', tx).attr('y', ty + 17 + i * 15).attr('text-anchor', anchor).style('font-size', '11.5px').text(ln));
				const area = g.append('g').attr('transform', wide ? `translate(${cx},${blockH / 2})` : `translate(${cx},85)`);
				if (si === 0) {
					// a tiny box score
					const rows = 9, cols = 7, cw = wide ? Math.min(14, colW / 9) : 12, rh = 9;
					const bw = cols * cw, bh = rows * rh;
					area.append('rect').attr('x', -bw / 2 - 6).attr('y', -bh / 2 - 8).attr('width', bw + 12).attr('height', bh + 16).attr('rx', 4)
						.attr('fill', 'var(--paper-2)').attr('stroke', 'var(--rule)');
					for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
						area.append('rect').attr('x', -bw / 2 + c * cw + 1).attr('y', -bh / 2 + r * rh + 1).attr('width', c === 0 ? cw * 1.6 - 2 : cw - 4).attr('height', 4).attr('rx', 2)
							.attr('fill', r === 0 ? 'var(--ink-2)' : 'var(--noise-soft)');
						if (c === 0) c += 0;
					}
				} else if (si === 1 || si === 2 || si === 3) {
					const n = si === 1 ? 85 : 340;
					const perRow = si === 1 ? 10 : 20;
					const rowsN = Math.ceil(n / perRow);
					for (let i = 0; i < n; i++) {
						const r = Math.floor(i / perRow), c = i % perRow;
						const x = (c - (perRow - 1) / 2) * gapD;
						const y = (r - (rowsN - 1) / 2) * gapD;
						let fill = 'var(--ink-3)', op = 0.9;
						if (si >= 2) { fill = kinds[Math.floor(i / 85)].fill; }
						if (si === 3) { op = survivors.has(i) ? 1 : 0.12; }
						area.append('circle').attr('cx', x).attr('cy', y).attr('r', si === 3 && survivors.has(i) ? dot * 1.15 : dot * 0.82)
							.attr('fill', fill).attr('opacity', op);
					}
				} else {
					// a little tree ensemble
					const tw = wide ? Math.min(colW * 0.75, 120) : 120;
					for (let t = 0; t < 3; t++) {
						const tg = area.append('g').attr('transform', `translate(${(t - 1) * tw * 0.36},${(t - 1) * 8})`).attr('opacity', 0.45 + t * 0.27);
						const s = tw * 0.16;
						const nodes = [[0, -2 * s], [-s, -s], [s, -s], [-1.5 * s, 0], [-0.5 * s, 0], [0.5 * s, 0], [1.5 * s, 0]];
						[[0, 1], [0, 2], [1, 3], [1, 4], [2, 5], [2, 6]].forEach(([a, b]) => tg.append('line').attr('x1', nodes[a][0]).attr('y1', nodes[a][1]).attr('x2', nodes[b][0]).attr('y2', nodes[b][1]).attr('stroke', 'var(--ink-3)').attr('stroke-width', 1.2));
						nodes.forEach(([nx, ny], i) => tg.append('circle').attr('cx', nx).attr('cy', ny).attr('r', i >= 3 ? 3.4 : 4).attr('fill', i >= 3 ? 'var(--signal)' : 'var(--ink-2)').attr('stroke', 'var(--surface)').attr('stroke-width', 1.5));
					}
					area.append('text').attr('class', 'lbl-mono').attr('x', 0).attr('y', tw * 0.42 + 6).attr('text-anchor', 'middle').text('+ … hundreds of trees');
				}
				if (si < 4) {
					// connector arrow
					if (wide) {
						g.append('path').attr('d', `M${colW - 8},${blockH / 2} l8,0`).attr('stroke', 'var(--rule)').attr('stroke-width', 2).attr('fill', 'none');
						g.append('path').attr('d', `M${colW - 2},${blockH / 2 - 4} l5,4 l-5,4`).attr('stroke', 'var(--ink-3)').attr('stroke-width', 1.5).attr('fill', 'none');
					} else {
						g.append('path').attr('d', `M80,${170} l0,14`).attr('stroke', 'var(--rule)').attr('stroke-width', 2);
					}
				}
				void gx;
			});
		};
		responsive(el, draw);
	});

	/* ── viz-08-illos.js ── */
	/* Illustrations: the morning run, the season boundary, the data plumbing. */
	viz('pc', () => {
		const el = $('#pc-illo');
		if (!el) return;
		const draw = (w) => {
			const narrow = w < 620;
			const h = narrow ? 330 : 250;
			const svg = svgFor(el, w, h);
			svg.attr('class', 'main illo').attr('aria-label', 'Illustration: a glowing gaming PC runs sixteen notebooks in a chain each morning, ending in the day\'s ratings');
			svg.selectAll('*').remove();
			const defs = svg.append('defs');
			const grad = defs.append('linearGradient').attr('id', 'neon').attr('x1', 0).attr('x2', 0).attr('y1', 0).attr('y2', 1);
			grad.append('stop').attr('offset', '0%').attr('stop-color', 'var(--signal)');
			grad.append('stop').attr('offset', '55%').attr('stop-color', 'var(--cool)');
			grad.append('stop').attr('offset', '100%').attr('stop-color', 'var(--aqua)');
			const glow = defs.append('filter').attr('id', 'glow').attr('x', '-50%').attr('y', '-50%').attr('width', '200%').attr('height', '200%');
			glow.append('feGaussianBlur').attr('stdDeviation', 6).attr('result', 'b');
			const mg = glow.append('feMerge'); mg.append('feMergeNode').attr('in', 'b'); mg.append('feMergeNode').attr('in', 'SourceGraphic');
			// the tower
			const tx = narrow ? w / 2 - 55 : 30, ty = 20, tw = 110, th = 190;
			const tower = svg.append('g').attr('transform', `translate(${tx},${ty})`);
			tower.append('rect').attr('x', -6).attr('y', -6).attr('width', tw + 12).attr('height', th + 12).attr('rx', 14).attr('fill', 'none').attr('stroke', 'url(#neon)').attr('stroke-width', 3).attr('filter', 'url(#glow)').attr('opacity', 0.75);
			tower.append('rect').attr('width', tw).attr('height', th).attr('rx', 10).attr('fill', 'var(--ink)');
			[0, 1, 2].forEach((i) => {
				const cy = 38 + i * 52;
				tower.append('circle').attr('cx', tw / 2).attr('cy', cy).attr('r', 21).attr('fill', 'none').attr('stroke', 'url(#neon)').attr('stroke-width', 2.5);
				for (let b = 0; b < 6; b++) {
					const a = (b / 6) * Math.PI * 2;
					tower.append('line').attr('x1', tw / 2).attr('y1', cy).attr('x2', tw / 2 + Math.cos(a) * 16).attr('y2', cy + Math.sin(a) * 16).attr('stroke', 'var(--noise)').attr('stroke-width', 2).attr('stroke-linecap', 'round');
				}
			});
			tower.append('rect').attr('x', 14).attr('y', th - 18).attr('width', tw - 28).attr('height', 4).attr('rx', 2).attr('fill', 'url(#neon)');
			tower.append('text').attr('x', tw / 2).attr('y', th + 24).attr('text-anchor', 'middle').attr('class', 'lbl-mono').text('every morning');
			// the notebook chain
			const n = 16;
			const startX = narrow ? 18 : tx + tw + 50, endX = w - (narrow ? 18 : 140);
			const cy = narrow ? ty + th + 66 : ty + th / 2 - 6;
			const cols = narrow ? 8 : 16;
			const rows = Math.ceil(n / cols);
			const cw = (endX - startX) / cols;
			const chain = svg.append('g');
			for (let i = 0; i < n; i++) {
				const r = Math.floor(i / cols), c = i % cols;
				const x = startX + c * cw + cw / 2, y = cy + r * 52;
				if (i < n - 1) {
					const nr = Math.floor((i + 1) / cols), nc = (i + 1) % cols;
					const nx = startX + nc * cw + cw / 2, ny = cy + nr * 52;
					chain.append('path').attr('d', nr === r ? `M${x + 11},${y} L${nx - 11},${ny}` : `M${x},${y + 16} C${x},${y + 34} ${nx},${ny - 34} ${nx},${ny - 16}`)
						.attr('stroke', 'var(--rule)').attr('stroke-width', 2).attr('fill', 'none');
				}
				const pg = chain.append('g').attr('transform', `translate(${x - 10},${y - 14})`);
				pg.append('rect').attr('width', 20).attr('height', 28).attr('rx', 3).attr('fill', 'var(--surface)').attr('stroke', 'var(--ink-3)').attr('stroke-width', 1.2);
				[7, 12, 17, 22].forEach((ly, j) => pg.append('line').attr('x1', 4).attr('x2', j % 2 ? 13 : 16).attr('y1', ly).attr('y2', ly).attr('stroke', j === 0 ? 'var(--signal)' : 'var(--noise-soft)').attr('stroke-width', 2).attr('stroke-linecap', 'round'));
				pg.append('text').attr('x', 10).attr('y', 40).attr('text-anchor', 'middle').attr('class', 'lbl-mono').style('font-size', '9px').text(i + 1);
			}
			if (!narrow) {
				// wire from tower to chain
				svg.append('path').attr('d', `M${tx + tw + 6},${cy} L${startX + cw / 2 - 12},${cy}`).attr('stroke', 'url(#neon)').attr('stroke-width', 2.5);
				const out = svg.append('g').attr('transform', `translate(${w - 122},${cy - 34})`);
				out.append('rect').attr('width', 112).attr('height', 68).attr('rx', 10).attr('fill', 'var(--ink)');
				// Inline fills: the stylesheet's `.illo text` rule would otherwise paint ink on the ink box.
				out.append('text').attr('x', 56).attr('y', 28).attr('text-anchor', 'middle').style('fill', 'var(--paper)').style('font-family', 'var(--font-display)').style('font-weight', 900).style('font-stretch', '125%').style('font-size', '17px').text('DARKO');
				out.append('text').attr('x', 56).attr('y', 48).attr('text-anchor', 'middle').style('fill', 'var(--paper)').style('opacity', 0.82).style('font-family', 'var(--font-mono)').style('font-size', '10px').text("today's ratings");
				svg.append('path').attr('d', `M${endX - cw / 2 + 12},${cy} L${w - 128},${cy}`).attr('stroke', 'var(--rule)').attr('stroke-width', 2);
			}
			svg.append('text').attr('class', 'lbl-mono').attr('x', narrow ? w / 2 : (startX + endX) / 2).attr('y', narrow ? cy + rows * 52 + 4 : cy + 50).attr('text-anchor', 'middle')
				.text('15 or 16 notebooks, run in order');
		};
		responsive(el, draw);
	});

	viz('boundary', () => {
		const el = $('#boundary-chart');
		if (!el) return;
		const draw = (w) => {
			const narrow = w < 620;
			const h = narrow ? 430 : 270;
			const svg = svgFor(el, w, h);
			svg.attr('class', 'main illo').attr('aria-label', 'Diagram: what happens to a player estimate over a summer: days of decay, aging, and resets for team or coach changes; no season flag');
			svg.selectAll('*').remove();
			const m = { l: 10, r: 10 };
			const y0 = 70;
			const x0 = m.l, x1 = narrow ? w - m.r : w * 0.62;
			// two seasons and a summer
			const s1 = [x0, x0 + (x1 - x0) * 0.36], gap = [s1[1], x0 + (x1 - x0) * 0.62], s2 = [gap[1], x1];
			const band = svg.append('g');
			band.append('rect').attr('x', s1[0]).attr('y', y0 - 18).attr('width', s1[1] - s1[0]).attr('height', 36).attr('rx', 6).attr('fill', 'var(--paper-2)');
			band.append('rect').attr('x', s2[0]).attr('y', y0 - 18).attr('width', s2[1] - s2[0]).attr('height', 36).attr('rx', 6).attr('fill', 'var(--paper-2)');
			band.append('text').attr('class', 'lbl-mono').attr('x', (s1[0] + s1[1]) / 2).attr('y', y0 - 26).attr('text-anchor', 'middle').text('season');
			band.append('text').attr('class', 'lbl-mono').attr('x', (s2[0] + s2[1]) / 2).attr('y', y0 - 26).attr('text-anchor', 'middle').text('next season');
			band.append('text').attr('class', 'lbl-mono').attr('x', (gap[0] + gap[1]) / 2).attr('y', y0 - 26).attr('text-anchor', 'middle').text('summer');
			// the estimate line: steady, then a summer drift, then fast relearning
			const pts = [];
			for (let i = 0; i <= 60; i++) {
				const t = i / 60, x = x0 + t * (x1 - x0);
				let v;
				if (x < gap[0]) v = 0.2 * Math.sin(i * 0.9);
				else if (x < gap[1]) v = -((x - gap[0]) / (gap[1] - gap[0])) * 0.9;
				else v = -0.9 + (1 - Math.exp(-(x - gap[1]) / 30)) * 1.25 + 0.15 * Math.sin(i * 1.3);
				pts.push([x, y0 - v * 12]);
			}
			svg.append('path').attr('d', d3.line().curve(d3.curveCatmullRom)(pts)).attr('class', 'signal-line');
			// ingredients
			const items = [
				{ t: 'Days pass', s: 'every game fades; each stat caps how much one gap can count', c: 'var(--signal)' },
				{ t: 'A year older', s: 'an aging curve nudges each stat', c: 'var(--signal)' },
				{ t: 'New team?', s: 'role stats like starting and usage reset; shooting travels', c: 'var(--cool)' },
				{ t: 'New coach?', s: 'a partial pull back toward average', c: 'var(--cool)' }
			];
			const ix = narrow ? m.l : w * 0.66, iw = narrow ? w - m.l - m.r : w * 0.34 - m.r;
			const iy = narrow ? 130 : 22;
			items.forEach((it, i) => {
				const g = svg.append('g').attr('transform', `translate(${ix},${iy + i * (narrow ? 62 : 56)})`);
				g.append('rect').attr('width', 6).attr('height', 40).attr('rx', 3).attr('fill', it.c);
				g.append('text').attr('class', 'lbl-strong').attr('x', 16).attr('y', 14).text(it.t);
				const words = it.s.split(' '); const lines = []; let cur = '';
				const max = Math.max(24, Math.floor((iw - 20) / 6.3));
				words.forEach((wd) => { if ((cur + ' ' + wd).trim().length > max) { lines.push(cur.trim()); cur = wd; } else cur += ' ' + wd; });
				lines.push(cur.trim());
				lines.forEach((ln, j) => g.append('text').attr('class', 'lbl').attr('x', 16).attr('y', 30 + j * 14).style('font-size', '11.5px').text(ln));
			});
			// the crossed-out flag
			const fy = narrow ? 395 : 150;
			const fx = narrow ? m.l : x0 + 20;
			const flag = svg.append('g').attr('transform', `translate(${fx},${fy})`);
			flag.append('rect').attr('width', 170).attr('height', 34).attr('rx', 17).attr('fill', 'none').attr('stroke', 'var(--rule)').attr('stroke-width', 1.5);
			flag.append('text').attr('class', 'lbl').attr('x', 85).attr('y', 21).attr('text-anchor', 'middle').text('“new season” switch');
			flag.append('line').attr('x1', 10).attr('x2', 160).attr('y1', 31).attr('y2', 3).attr('stroke', 'var(--signal)').attr('stroke-width', 2.5).attr('stroke-linecap', 'round');
			flag.append('text').attr('class', 'lbl-mono').attr('x', 182).attr('y', 21).text(narrow ? 'tried; added nothing' : 'tried it; it added nothing');
		};
		responsive(el, draw);
	});

	viz('pipes', () => {
		const el = $('#pipes-illo');
		if (!el) return;
		// A fork, as the prose describes it: daily box scores feed DARKO directly, while play-by-play
		// reaches it only through pbpstats, as RAPM training targets.
		const draw = (w) => {
			const narrow = w < 620;
			const BH = 58;
			const svg = svgFor(el, w, 10);
			svg.attr('class', 'main illo').attr('aria-label', "Diagram: NBA.com box scores feed DARKO's daily features directly; NBA.com play-by-play reaches DARKO only through pbpstats, as RAPM training targets");
			svg.selectAll('*').remove();
			let nodes, h;
			if (narrow) {
				const half = (w - 40 - 16) / 2;
				nodes = {
					nba: { x: 20, y: 34, w: w - 40, t: 'NBA.com', s: 'box scores and play-by-play' },
					box: { x: 20, y: 140, w: half, t: 'Box scores', s: 'every morning' },
					pbp: { x: 36 + half, y: 140, w: half, t: 'pbpstats', s: "one person's site", risky: true },
					rapm: { x: 36 + half, y: 240, w: half, t: 'RAPM targets', s: 'for training only' },
					darko: { x: 20, y: 340, w: w - 40, t: 'DARKO', s: 'features, models, DPM', ink: true }
				};
				h = 440;
			} else {
				const col = (w - 40) / 4, bw = col - 30;
				nodes = {
					nba: { x: 20, y: 96, w: bw, t: 'NBA.com', s: 'the raw game files' },
					box: { x: 20 + col, y: 30, w: bw, t: 'Box scores', s: 'daily, game level' },
					pbp: { x: 20 + col, y: 162, w: bw, t: 'pbpstats', s: "one person's site", risky: true },
					rapm: { x: 20 + 2 * col, y: 162, w: bw, t: 'RAPM targets', s: 'used only to train' },
					darko: { x: 20 + 3 * col, y: 96, w: bw, t: 'DARKO', s: 'features, models, DPM', ink: true }
				};
				h = 262;
			}
			svg.attr('viewBox', `0 0 ${w} ${h}`).attr('height', h);
			const mid = (n) => ({ l: [n.x, n.y + BH / 2], r: [n.x + n.w, n.y + BH / 2], t: [n.x + n.w / 2, n.y], b: [n.x + n.w / 2, n.y + BH] });
			const edges = narrow
				? [['nba', 'b', 'box', 't'], ['nba', 'b', 'pbp', 't'], ['box', 'b', 'darko', 't'], ['pbp', 'b', 'rapm', 't'], ['rapm', 'b', 'darko', 't']]
				: [['nba', 'r', 'box', 'l'], ['nba', 'r', 'pbp', 'l'], ['box', 'r', 'darko', 'l'], ['pbp', 'r', 'rapm', 'l'], ['rapm', 'r', 'darko', 'l']];
			const link = d3.link(narrow ? d3.curveBumpY : d3.curveBumpX);
			edges.forEach(([a, as, b, bs]) => {
				const p0 = mid(nodes[a])[as], p1 = mid(nodes[b])[bs];
				const end = narrow ? [p1[0], p1[1] - 6] : [p1[0] - 6, p1[1]];
				const lane = a === 'pbp' || b === 'pbp' || a === 'rapm';
				svg.append('path').attr('d', link({ source: p0, target: end })).attr('fill', 'none')
					.attr('stroke', lane ? 'var(--ink-3)' : 'var(--ink-2)').attr('stroke-width', lane ? 1.4 : 2)
					.attr('stroke-dasharray', lane ? '5 4' : null);
				const head = narrow ? `M${end[0] - 4},${end[1] - 1} L${end[0]},${end[1] + 5} L${end[0] + 4},${end[1] - 1}` : `M${end[0] - 1},${end[1] - 4} L${end[0] + 5},${end[1]} L${end[0] - 1},${end[1] + 4}`;
				svg.append('path').attr('d', head).attr('fill', 'none').attr('stroke', lane ? 'var(--ink-3)' : 'var(--ink-2)').attr('stroke-width', 1.5);
			});
			Object.values(nodes).forEach((nd) => {
				const g = svg.append('g').attr('transform', `translate(${nd.x},${nd.y})`);
				g.append('rect').attr('width', nd.w).attr('height', BH).attr('rx', 10)
					.attr('fill', nd.ink ? 'var(--ink)' : 'var(--surface)')
					.attr('stroke', nd.risky ? 'var(--signal)' : nd.ink ? 'var(--ink)' : 'var(--rule)').attr('stroke-width', nd.risky ? 2.5 : 1.2);
				// Inline fills: the stylesheet's `.illo text` rule would otherwise paint ink on the ink box.
				g.append('text').attr('x', 14).attr('y', 25).attr('class', 'lbl-strong').style('font-size', '14px')
					.style('fill', nd.ink ? 'var(--paper)' : null).text(nd.t);
				g.append('text').attr('x', 14).attr('y', 43).attr('class', 'lbl').style('font-size', '11.5px')
					.style('fill', nd.ink ? 'var(--paper)' : null).style('opacity', nd.ink ? 0.82 : null).text(nd.s);
				if (nd.risky) {
					// beside the edge that leaves the box's bottom on phones, centered under it otherwise
					g.append('text').attr('x', narrow ? nd.w / 2 - 6 : nd.w / 2).attr('y', BH + 16).attr('text-anchor', narrow ? 'end' : 'middle')
						.attr('class', 'lbl-mono').style('fill', 'var(--signal-deep)').text('could disappear');
				}
			});
			// The daily lane's label sits above the flat start of its edge, which only bends downward,
			// so the line never crosses the letters.
			const lane = narrow
				? { x: nodes.box.x + 4, y: nodes.box.y + BH + 72, a: 'start' }
				: { x: nodes.box.x + nodes.box.w + 12, y: nodes.box.y + BH / 2 - 10, a: 'start' };
			svg.append('text').attr('class', 'lbl-mono lbl-halo').attr('x', lane.x).attr('y', lane.y).attr('text-anchor', lane.a).text('daily inputs');
			svg.append('text').attr('class', 'lbl-mono').attr('x', 20).attr('y', narrow ? 20 : h - 4)
				.text(narrow ? 'Ideal: parse NBA.com yourself.' : "The ideal both agreed on: parse NBA.com's files yourself and depend on no one else's site.");
		};
		responsive(el, draw);
	});

	/* ── viz-09-league.js ── */
	/* Act II league charts: seasonality, the All-Star reset, home court, the whistle change, the run of misses. */
	const SEASON_STATS = [
		{ k: 'ortg', label: 'Offensive rating', unit: 'pts per 100', better: 'up', fmt: (v) => fmt.signed(v, 1) },
		{ k: 'tov100', label: 'Turnovers', unit: 'per 100 poss', better: 'down', fmt: (v) => fmt.signed(v, 2) },
		{ k: 'pace', label: 'Pace', unit: 'poss per 48', better: null, fmt: (v) => fmt.signed(v, 2) },
		{ k: 'ast_fgm', label: 'Assisted baskets', unit: 'pct of made FG', better: 'up', fmt: (v) => fmt.signed(v, 2) }
	];

	function segButtons(container, items, selected) {
		items.forEach((it) => {
			const b = document.createElement('button');
			b.type = 'button'; b.dataset.v = it.k; b.textContent = it.label;
			b.setAttribute('aria-pressed', String(it.k === selected));
			container.appendChild(b);
		});
	}

	viz('season', () => {
		const root = $('#fig-season');
		const D = readData('season');
		if (!root || !D) return;
		const el = $('#season-chart', root), readout = $('#season-readout', root), pick = $('#season-pick', root);
		const tip = makeTip(el);
		let sel = 'ortg';
		segButtons(pick, SEASON_STATS, sel);
		$('#season-title', root).textContent = 'NBA teams start every season sloppy and sharpen as it goes';
		$('#season-sub', root).textContent = "League-wide rates by week of the season, measured against each season's own average so that eras and rule changes cancel out. Bands show ±1 standard error across 25 seasons.";
		$('#season-cap', root).textContent = 'Regular seasons 1997–98 through 2025–26, excluding the lockout and pandemic seasons (1998–99, 2011–12, 2019–20, 2020–21). Offensive rating excludes garbage time. Source: NBA possession data.';
		const draw = (w) => {
			const S = SEASON_STATS.find((s) => s.k === sel);
			const pts = D.weeks.map((d) => ({ x: d.week, v: d[sel + '_dev'], se: d[sel + '_dev_se'] })).filter((d) => d.v != null);
			const h = w < 560 ? 250 : 290;
			const m = { t: 16, r: 30, b: 32, l: 46 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', `${S.label} by week of season relative to the season average`);
			const ext = d3.extent(pts.flatMap((d) => [d.v - d.se, d.v + d.se]));
			const pad = (ext[1] - ext[0]) * 0.12;
			const y = d3.scaleLinear().domain([Math.min(ext[0] - pad, -0.2), Math.max(ext[1] + pad, 0.2)]).range([h - m.b, m.t]).nice();
			const x = d3.scaleLinear().domain([1, d3.max(pts, (d) => d.x)]).range([m.l, w - m.r]);
			gridY(svg, y, m, w, y.ticks(5), (d) => fmt.signed(d, Math.abs(d) < 1 && d !== 0 ? 1 : 0));
			zeroLine(svg, y, m, w);
			axisX(svg, x, h - m.b, [1, 5, 10, 15, 20, 25].filter((v) => v <= x.domain()[1]), (d) => 'week ' + d);
			const area = d3.area().x((d) => x(d.x)).y0((d) => y(d.v - d.se)).y1((d) => y(d.v + d.se)).curve(d3.curveMonotoneX);
			const line = d3.line().x((d) => x(d.x)).y((d) => y(d.v)).curve(d3.curveMonotoneX);
			svg.selectAll('path.band').data([0]).join('path').attr('class', 'band').attr('d', area(pts));
			svg.selectAll('path.signal-line').data([0]).join('path').attr('class', 'signal-line').attr('d', line(pts));
			svg.selectAll('circle.pt').data(pts).join('circle').attr('class', 'pt').attr('cx', (d) => x(d.x)).attr('cy', (d) => y(d.v)).attr('r', 3)
				.attr('fill', 'var(--signal)').attr('stroke', 'var(--surface)').attr('stroke-width', 1.5);
			svg.selectAll('text.unit').data([0]).join('text').attr('class', 'unit lbl-mono').attr('x', m.l).attr('y', m.t - 4).text(S.unit + ', vs. season average');
			hitRect(svg, m, w, h).on('pointermove', (ev) => {
				const [px, py] = d3.pointer(ev, svg.node());
				const wk = Math.round(x.invert(px));
				const d = pts.find((p) => p.x === wk);
				if (!d) return;
				tip.show([{ cls: 'k', text: 'Week ' + wk }, { cls: 'v', text: `${S.label} ${S.fmt(d.v)}` }, { text: `± ${fmt.num(d.se, 2)} (1 SE)` }], px, py);
			}).on('pointerleave', () => tip.hide());
		};
		const describe = () => {
			const e = D.early, H = D.headline;
			const txt = {
				ortg: `Teams score <span class="hl">${fmt.num(Math.abs(e.ortg_ng.mean), 1)} fewer points per 100 possessions</span> in the first two weeks than over the rest of the season, in ${e.ortg_ng.seasons_positive === '0 of 25' ? 'all 25' : e.ortg_ng.seasons_positive} seasons. March and April run ${fmt.num(H.ortg_marapr_minus_octnov, 1)} points better than October and November.`,
				tov100: `Turnovers run <span class="hl">${fmt.num(e.tov100.mean, 1)} per 100 possessions higher</span> in the first two weeks, in ${e.tov100.seasons_positive} seasons, then fall steadily.`,
				pace: `Games are about <span class="hl">${fmt.num(e.pace.mean, 1)} possessions per 48 minutes faster</span> in the first two weeks (${e.pace.seasons_positive} seasons).`,
				ast_fgm: `A smaller share of baskets is assisted early: <span class="hl">${fmt.num(Math.abs(e.ast_fgm.mean), 1)} points lower</span> in the first two weeks, with the gap closing by spring.`
			};
			readout.innerHTML = txt[sel];
		};
		const redraw = responsive(el, draw);
		bindSeg(pick, (k) => { sel = k; redraw(); describe(); });
		describe();
	});

	viz('asb', () => {
		const root = $('#fig-asb');
		const D = readData('season');
		if (!root || !D) return;
		const el = $('#asb-chart', root), readout = $('#asb-readout', root), pick = $('#asb-pick', root);
		const tip = makeTip(el);
		let sel = 'pace';
		const stats = [SEASON_STATS[2], SEASON_STATS[0], SEASON_STATS[1], SEASON_STATS[3]];
		segButtons(pick, stats, sel);
		$('#asb-title', root).textContent = 'After the All-Star break, games get faster and sloppier for a few nights';
		$('#asb-sub', root).textContent = "Each team's ten games before and after the break, relative to its surrounding stretch, averaged over 28 seasons.";
		$('#asb-cap', root).textContent = 'Team-game index relative to the All-Star break (break dates found from the schedule gap). Bars show the deviation from the average of the surrounding 20 games; whiskers are ±1 standard error. NBA possession data, 1997–98 through 2025–26.';
		const draw = (w) => {
			const S = stats.find((s) => s.k === sel);
			const rows = D.asb.map((d) => ({ k: d.k, v: d[sel + '_dev'], se: d[sel + '_dev_se'] }));
			const h = w < 520 ? 240 : 270;
			const m = { t: 18, r: 12, b: 34, l: 44 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', `${S.label} in the ten games before and after the All-Star break`);
			const ks = rows.map((d) => d.k);
			const x = d3.scaleBand().domain(ks).range([m.l, w - m.r]).paddingInner(0.25);
			const ext = d3.extent(rows.flatMap((d) => [d.v - d.se, d.v + d.se]));
			const y = d3.scaleLinear().domain([Math.min(0, ext[0]), Math.max(0, ext[1])]).range([h - m.b, m.t]).nice();
			gridY(svg, y, m, w, y.ticks(4), (d) => fmt.signed(d, 1));
			zeroLine(svg, y, m, w);
			// the break itself
			const brkX = (x(-1) + x.bandwidth() + x(1)) / 2;
			svg.selectAll('line.brk').data([0]).join('line').attr('class', 'brk').attr('x1', brkX).attr('x2', brkX).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', 'var(--ink-3)').attr('stroke-width', 1);
			svg.selectAll('text.brk-l').data([0]).join('text').attr('class', 'brk-l lbl-mono').attr('x', brkX).attr('y', m.t - 6).attr('text-anchor', 'middle').text('All-Star break');
			const bw = Math.min(22, x.bandwidth());
			svg.selectAll('rect.b').data(rows).join('rect').attr('class', 'b')
				.attr('x', (d) => x(d.k) + (x.bandwidth() - bw) / 2).attr('width', bw)
				.attr('y', (d) => y(Math.max(0, d.v))).attr('height', (d) => Math.abs(y(d.v) - y(0)))
				.attr('rx', 2).attr('fill', (d) => (d.k >= 1 && d.k <= 3 ? 'var(--signal)' : 'var(--noise-soft)'));
			svg.selectAll('line.err').data(rows).join('line').attr('class', 'err')
				.attr('x1', (d) => x(d.k) + x.bandwidth() / 2).attr('x2', (d) => x(d.k) + x.bandwidth() / 2)
				.attr('y1', (d) => y(d.v - d.se)).attr('y2', (d) => y(d.v + d.se)).attr('stroke', 'var(--ink-3)').attr('stroke-width', 1);
			svg.selectAll('g.xk').data([0]).join('g').attr('class', 'xk axis').selectAll('text').data(rows.filter((d) => [-10, -5, -1, 1, 5, 10].includes(d.k))).join('text')
				.attr('x', (d) => x(d.k) + x.bandwidth() / 2).attr('y', h - m.b + 16).attr('text-anchor', 'middle').text((d) => (d.k < 0 ? d.k : '+' + d.k));
			svg.selectAll('text.unit').data([0]).join('text').attr('class', 'unit lbl-mono').attr('x', m.l).attr('y', h - 2).text('team games from the break · ' + S.unit);
			svg.selectAll('rect.b').on('pointerenter', (ev, d) => {
				const [px, py] = d3.pointer(ev, el);
				tip.show([{ cls: 'k', text: (d.k < 0 ? Math.abs(d.k) + ' games before' : d.k + ' games after') }, { cls: 'v', text: `${S.label} ${S.fmt(d.v)}` }], px, py);
			}).on('pointerleave', () => tip.hide());
		};
		const describe = () => {
			const A = D.asb_headline[sel === 'ortg' ? 'ortg' : sel];
			const c = A.post1_3_minus_pre10;
			const name = { pace: 'Pace', ortg: 'Offensive rating', tov100: 'Turnovers', ast_fgm: 'The share of assisted baskets' }[sel];
			const sign = c.mean > 0 ? 'up' : 'down';
			readout.innerHTML = `${name} in the first three games back: <span class="hl">${sign} ${fmt.num(Math.abs(c.mean), 2)}</span> (±${fmt.num(c.se, 2)}) compared with the ten games before the break; higher in ${c.seasons_positive} of ${c.n} seasons.`;
		};
		const redraw = responsive(el, draw);
		bindSeg(pick, (k) => { sel = k; redraw(); describe(); });
		describe();
	});

	viz('hca', () => {
		const root = $('#fig-hca');
		const D = readData('hca');
		if (!root || !D) return;
		const el = $('#hca-chart', root);
		const tip = makeTip(el);
		$('#hca-title', root).textContent = 'Home-court advantage had been fading, then crowds vanished';
		$('#hca-sub', root).textContent = 'Average home margin in regular-season games, in points. In 2020–21, games without fans and games with them are shown separately.';
		$('#hca-cap', root).textContent = `Official final scores; tied or incomplete games excluded. 2020–21 attendance split: ${fmt.int(D.fans2021.no_fans.g)} games with no fans, ${fmt.int(D.fans2021.with_fans.g)} with some.`;
		const draw = (w) => {
			const rows = D.rs;
			const h = w < 520 ? 260 : 300;
			const m = { t: 22, r: 16, b: 32, l: 40 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Average home margin by season, 1997-98 to 2025-26');
			const x = d3.scaleLinear().domain([1997.5, 2026.5]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([-1.5, 5]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [-1, 0, 1, 2, 3, 4, 5], (d) => (d > 0 ? '+' : '') + d);
			zeroLine(svg, y, m, w);
			axisX(svg, x, h - m.b, [2000, 2005, 2010, 2015, 2020, 2025], (d) => String(d - 1) + '–' + String(d).slice(2));
			svg.selectAll('line.se').data(rows).join('line').attr('class', 'se').attr('x1', (d) => x(d.end)).attr('x2', (d) => x(d.end))
				.attr('y1', (d) => y(d.mm - d.mm_se)).attr('y2', (d) => y(d.mm + d.mm_se)).attr('stroke', 'var(--noise-soft)').attr('stroke-width', 2);
			svg.selectAll('path.l').data([0]).join('path').attr('class', 'l').attr('d', d3.line().x((d) => x(d.end)).y((d) => y(d.mm))(rows))
				.attr('fill', 'none').attr('stroke', 'var(--noise)').attr('stroke-width', 1.5);
			// 2020-21 as a whole is ink; its two attendance halves get their own colored dots beside it.
			svg.selectAll('circle.p').data(rows).join('circle').attr('class', 'p').attr('cx', (d) => x(d.end)).attr('cy', (d) => y(d.mm)).attr('r', (d) => (d.end === 2021 ? 4.8 : 4))
				.attr('fill', (d) => (d.end === 2021 ? 'var(--ink)' : 'var(--ink-3)')).attr('stroke', 'var(--surface)').attr('stroke-width', 2)
				.on('pointerenter', (ev, d) => {
					const [px, py] = d3.pointer(ev, el);
					tip.show([{ cls: 'k', text: d.season }, { cls: 'v', text: `Home margin ${fmt.signed(d.mm, 2)}` }, { text: `Home teams won ${fmt.pct(d.hwp, 1)}` }], px, py);
				}).on('pointerleave', () => tip.hide());
			const nf = D.fans2021.no_fans, wf = D.fans2021.with_fans;
			const ann = [
				{ x: 2021 + 0.32, v: nf.mm, t: `no fans ${fmt.signed(nf.mm, 1)}`, c: 'var(--signal)' },
				{ x: 2021 + 0.32, v: wf.mm, t: `some fans ${fmt.signed(wf.mm, 1)}`, c: 'var(--cool)' }
			];
			svg.selectAll('g.ann').data(ann).join((e) => { const g = e.append('g').attr('class', 'ann'); g.append('circle'); g.append('text'); return g; })
				.each(function (a) {
					const g = d3.select(this);
					g.select('circle').attr('cx', x(a.x)).attr('cy', y(a.v)).attr('r', 4.5).attr('fill', a.c).attr('stroke', 'var(--surface)').attr('stroke-width', 2);
					const flip = x(a.x) + 110 > w; g.select('text').attr('class', 'lbl-strong lbl-halo').attr('x', x(a.x) + (flip ? -8 : 8)).attr('text-anchor', flip ? 'end' : 'start').attr('y', y(a.v)).attr('dy', '0.33em').text(a.t);
				});
			const all21 = rows.find((d) => d.end === 2021);
			svg.selectAll('text.all21').data(all21 ? [all21] : []).join('text').attr('class', 'all21 lbl-strong lbl-halo')
				.attr('x', (d) => x(d.end) - 8).attr('y', (d) => y(d.mm) + 18).attr('text-anchor', 'end').text((d) => `2020–21, all games ${fmt.signed(d.mm, 1)}`);
			const pre = D.headline.rs_1998_2019;
			svg.selectAll('text.prelab').data([0]).join('text').attr('class', 'prelab lbl lbl-halo').attr('x', x(1998.6)).attr('y', y(1.2))
				.text(`1998–2019: home teams won ${fmt.pct(pre.hwp, 1)}, by ${fmt.num(pre.mm, 1)} a game`);
		};
		responsive(el, draw);
		tableView($('details.table-view', root), ['Season', 'Games', 'Home win %', 'Home margin', '± SE'],
			D.rs.map((d) => [d.season, d.g, fmt.pct(d.hwp, 1), fmt.signed(d.mm, 2), fmt.num(d.mm_se, 2)]));
	});

	viz('ftrule', () => {
		const root = $('#fig-ftrule');
		const D = readData('ftrule');
		if (!root || !D) return;
		const el = $('#ftrule-chart', root), pel = $('#ftplayers-chart', root), readout = $('#ftrule-readout', root);
		const tip = makeTip(el);
		$('#ft-title', root).textContent = 'Free throws fell off a cliff in October 2021, then climbed back';
		$('#ft-sub', root).textContent = 'League free-throw attempts per 100 field-goal attempts, by month, regular season.';
		const months = D.months.filter((d) => d.g >= 20);
		// A season with fewer than six months of games is still being played.
		const lastSeason = months[months.length - 1].s;
		const tailMonths = months.filter((d) => d.s === lastSeason);
		const partial = tailMonths.length < 6 ? { tail: tailMonths, label: `${lastSeason.slice(0, 4)}–${lastSeason.slice(5)}` } : null;
		$('#ft-cap', root).textContent = 'League and player rates from NBA box scores, regular season. The lone August 2020 point is the bubble\'s seeding games' +
			(partial ? `; ${partial.label}, at the far right, is still under way` : '') + '. "First month" is each player\'s first 30 days of 2021–22.';
		const parse = (s) => new Date(s + '-15T12:00:00');
		const draw = (w) => {
			const h = w < 520 ? 230 : 260;
			const m = { t: 18, r: 14, b: 30, l: 36 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'League free-throw rate by month, 2019 to 2026');
			const x = d3.scaleTime().domain(d3.extent(months, (d) => parse(d.m))).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([20, 32]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [20, 24, 28, 32], (d) => d);
			axisX(svg, x, h - m.b, [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((yr) => new Date(yr + '-01-01T12:00:00')), (d) => d.getFullYear());
			// split each season's line wherever a month is missing (the 2020 pause)
			const monthIndex = (m) => +m.slice(0, 4) * 12 + +m.slice(5, 7);
			const bySeason = [];
			d3.groups(months, (d) => d.s).forEach(([s, arr]) => {
				let cur = [];
				arr.forEach((d, i) => {
					if (i && monthIndex(d.m) - monthIndex(arr[i - 1].m) > 1) { bySeason.push([s, cur]); cur = []; }
					cur.push(d);
				});
				bySeason.push([s, cur]);
			});
			svg.selectAll('path.seas').data(bySeason).join('path').attr('class', 'seas')
				.attr('d', ([, arr]) => d3.line().x((d) => x(parse(d.m))).y((d) => y(d.v))(arr))
				.attr('fill', 'none').attr('stroke', ([s]) => (s === '2021-22' ? 'var(--signal)' : 'var(--noise)')).attr('stroke-width', ([s]) => (s === '2021-22' ? 2.6 : 1.6));
			svg.selectAll('circle.mo').data(months).join('circle').attr('class', 'mo').attr('cx', (d) => x(parse(d.m))).attr('cy', (d) => y(d.v)).attr('r', 3.2)
				.attr('fill', (d) => (d.s === '2021-22' ? 'var(--signal)' : 'var(--noise)')).attr('stroke', 'var(--surface)').attr('stroke-width', 1.5)
				.on('pointerenter', (ev, d) => {
					const [px, py] = d3.pointer(ev, el);
					tip.show([{ cls: 'k', text: d3.timeFormat('%B %Y')(parse(d.m)) }, { cls: 'v', text: `${fmt.num(d.v, 1)} FTA per 100 FGA` }, { text: `${d.g} games` }], px, py);
				}).on('pointerleave', () => tip.hide());
			const oct = months.find((d) => d.m === '2021-10');
			if (oct) {
				svg.selectAll('text.oct').data([0]).join('text').attr('class', 'oct lbl-strong lbl-halo').attr('x', x(parse(oct.m)) + 8).attr('y', y(oct.v) + 4)
					.text(`Oct. 2021: ${fmt.num(oct.v, 1)}`);
			}
			// Two stragglers get names on wide screens (the caption names them everywhere): the lone
			// bubble month, and the season still in progress.
			const notes = [];
			const bubble = months.find((d) => d.m === '2020-08');
			if (bubble && w >= 560) notes.push({ d: bubble, t: 'Aug. 2020 bubble', a: 'middle', dx: 0, dy: -10 });
			if (partial && w >= 560) {
				const top = partial.tail.reduce((a, b) => (b.v > a.v ? b : a));
				notes.push({ d: { m: partial.tail[partial.tail.length - 1].m, v: top.v }, t: `${partial.label} so far`, a: 'end', dx: 4, dy: -12 });
			}
			svg.selectAll('text.mnote').data(notes).join('text').attr('class', 'mnote lbl-mono lbl-halo')
				.attr('x', (n) => x(parse(n.d.m)) + n.dx).attr('y', (n) => y(n.d.v) + n.dy).attr('text-anchor', (n) => n.a).text((n) => n.t);
		};
		responsive(el, draw);

		// players: 2020-21 rate, 2021-22 first 30 days, rest of 2021-22
		const P = D.players.filter((p) => p.early && p.rest);
		const ptip = makeTip(pel);
		const drawP = (w) => {
			const rowH = 26;
			const svg = svgFor(pel, w, 10);
			// The left margin fits the longest name, so no name runs off the edge (the legend is HTML,
			// above the chart).
			const m = { t: 6, r: 18, b: 40, l: Math.min(w * 0.5, Math.ceil(textWidth(svg, P.map((p) => p.name), 'lbl', '11.5px')) + 18) };
			const h = m.t + m.b + P.length * rowH;
			svg.attr('viewBox', `0 0 ${w} ${h}`).attr('height', h);
			svg.attr('aria-label', 'Free-throw attempts per 36 minutes for star foul-drawers: 2020-21, first month of 2021-22, rest of 2021-22');
			const vals = P.flatMap((p) => [p.seasons.find((s) => s.season === '2020-21')?.fta36, p.early.fta36, p.rest.fta36]).filter((v) => v != null);
			const x = d3.scaleLinear().domain([0, Math.ceil(d3.max(vals) + 1)]).range([m.l, w - m.r]).nice();
			const keys = [
				{ k: 'prev', label: '2020–21', fill: 'var(--noise)' },
				{ k: 'early', label: 'first month of 2021–22', fill: 'var(--signal)' },
				{ k: 'rest', label: 'rest of 2021–22', fill: 'var(--cool)' }
			];
			const ticks = x.ticks(w < 420 ? 4 : 6);
			svg.selectAll('line.vg').data(ticks).join('line').attr('class', 'vg').attr('x1', (d) => x(d)).attr('x2', (d) => x(d))
				.attr('y1', m.t).attr('y2', h - m.b + 2).attr('stroke', 'var(--grid)');
			axisX(svg, x, h - m.b + 2, ticks, (d) => d);
			svg.selectAll('text.xu').data([0]).join('text').attr('class', 'xu lbl-mono').attr('x', w - m.r).attr('y', h - 2).attr('text-anchor', 'end').text('FTA per 36 min');
			const rows = svg.selectAll('g.pr').data(P, (p) => p.name).join((e) => { const g = e.append('g').attr('class', 'pr'); g.append('text').attr('class', 'n'); g.append('line'); return g; })
				.attr('transform', (p, i) => `translate(0,${m.t + i * rowH + rowH / 2})`);
			rows.select('text.n').attr('class', 'n lbl').attr('x', m.l - 10).attr('dy', '0.33em').attr('text-anchor', 'end').style('font-size', '11.5px').text((p) => p.name);
			rows.select('line').attr('x1', (p) => x(Math.min(p.early.fta36, p.rest.fta36, p.seasons.find((s) => s.season === '2020-21')?.fta36 ?? p.rest.fta36)))
				.attr('x2', (p) => x(Math.max(p.early.fta36, p.rest.fta36, p.seasons.find((s) => s.season === '2020-21')?.fta36 ?? p.rest.fta36)))
				.attr('stroke', 'var(--rule)').attr('stroke-width', 2);
			rows.selectAll('circle').data((p) => [
				{ p, k: 'prev', v: p.seasons.find((s) => s.season === '2020-21')?.fta36 },
				{ p, k: 'rest', v: p.rest.fta36 },
				{ p, k: 'early', v: p.early.fta36 }
			].filter((d) => d.v != null)).join('circle')
				.attr('cx', (d) => x(d.v)).attr('r', 5).attr('fill', (d) => keys.find((k) => k.k === d.k).fill).attr('stroke', 'var(--surface)').attr('stroke-width', 2)
				.on('pointerenter', (ev, d) => {
					const [px, py] = d3.pointer(ev, pel);
					ptip.show([{ cls: 'k', text: d.p.name }, { cls: 'v', text: `${fmt.num(d.v, 1)} FTA per 36` }, { text: keys.find((k) => k.k === d.k).label }], px, py);
				}).on('pointerleave', () => ptip.hide());
		};
		responsive(pel, drawP);
		const H = D.headline;
		readout.innerHTML = `In their first month of the new rules, ${H.league.players_first30d_lower_than_2021} of these foul-drawers got to the line less than the season before, <span class="hl">${fmt.num(Math.abs(H.league.players_mean_first30d_vs_2021_pct), 0)}% less</span> on average. Then the rates came back. Over the full season, the league's free-throw rate ended almost exactly where it started: ${fmt.num(H.league.fta100fga_2021, 1)} per 100 shots in 2020–21, ${fmt.num(H.league.fta100fga_2022, 1)} in 2021–22.`;
	});

	viz('runs', () => {
		const root = $('#fig-runs');
		const D = readData('runs');
		if (!root || !D) return;
		const el = $('#runs-chart', root), readout = $('#runs-readout', root);
		const tip = makeTip(el);
		$('#runs-title', root).textContent = "The forecast's misses over each season's opening six weeks (the first 39 game nights)";
		$('#runs-sub', root).textContent = "A simple forecaster predicts each night's league free-throw rate from all earlier games. Orange marks a night it guessed too high; blue, too low.";
		$('#runs-cap', root).textContent = 'Forecast: exponentially weighted league FTA per 100 FGA with a 40-game-night half-life, carried across seasons. Early-season rates usually run a little above the previous spring, so ordinary seasons lean blue. ' + 'NBA box scores.';
		const seqs = D.seqs;
		const draw = (w) => {
			const rowH = 30;
			const m = { t: 8, r: 82, b: 22, l: 64 };
			const h = m.t + m.b + seqs.length * rowH;
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Signs of nightly forecast errors for the first 39 nights of seven seasons; 2021-22 is mostly too high');
			const n = d3.max(seqs, (s) => s.resid.length);
			const x = d3.scaleBand().domain(d3.range(n)).range([m.l, w - m.r]).paddingInner(0.18);
			const maxAbs = d3.max(seqs.flatMap((s) => s.resid.map(Math.abs)));
			const hh = d3.scaleLinear().domain([0, maxAbs]).range([0, rowH / 2 - 2]);
			const rows = svg.selectAll('g.sr').data(seqs, (s) => s.season).join((e) => { const g = e.append('g').attr('class', 'sr'); g.append('text').attr('class', 'n'); g.append('line').attr('class', 'mid'); g.append('text').attr('class', 'run'); return g; })
				.attr('transform', (s, i) => `translate(0,${m.t + i * rowH + rowH / 2})`);
			rows.select('text.n').attr('x', m.l - 10).attr('dy', '0.33em').attr('text-anchor', 'end')
				.attr('class', (s) => 'n ' + (s.season === '2021-22' ? 'lbl-strong' : 'lbl')).text((s) => s.season);
			rows.select('line.mid').attr('x1', m.l).attr('x2', w - m.r).attr('stroke', 'var(--grid)');
			rows.selectAll('rect').data((s) => s.resid.map((v, i) => ({ s, v, i }))).join('rect')
				.attr('x', (d) => x(d.i)).attr('width', x.bandwidth())
				.attr('y', (d) => (d.v < 0 ? 0 : -hh(d.v))).attr('height', (d) => Math.max(1, hh(Math.abs(d.v))))
				.attr('rx', 1.2)
				.attr('fill', (d) => (d.v < 0 ? 'var(--signal)' : 'var(--cool)'))
				.attr('opacity', (d) => (d.s.season === '2021-22' ? 1 : 0.55))
				.on('pointerenter', (ev, d) => {
					const [px, py] = d3.pointer(ev, el);
					tip.show([{ cls: 'k', text: `${d.s.season}, night ${d.i + 1} (${d.s.date[d.i]})` }, { cls: 'v', text: `${d.v < 0 ? 'Too high' : 'Too low'} by ${fmt.num(Math.abs(d.v), 1)}` }, { text: 'FTA per 100 FGA' }], px, py);
				}).on('pointerleave', () => tip.hide());
			const longest = (arr) => { let best = 0, bestSign = 0, cur = 0, sign = 0; arr.forEach((v) => { const s = v < 0 ? -1 : 1; if (s === sign) cur++; else { sign = s; cur = 1; } if (cur > best) { best = cur; bestSign = s; } }); return { best, bestSign }; };
			rows.select('text.run').attr('x', w - m.r + 8).attr('dy', '0.33em').attr('class', (s) => 'run ' + (s.season === '2021-22' ? 'lbl-strong' : 'lbl-mono'))
				.text((s) => { const L = longest(s.resid); return L.best + (L.bestSign < 0 ? ' too high' : ' too low'); });
			svg.selectAll('text.xl').data([0]).join('text').attr('class', 'xl lbl-mono').attr('x', m.l).attr('y', h - 4).text('night 1');
			svg.selectAll('text.xr').data([0]).join('text').attr('class', 'xr lbl-mono').attr('x', w - m.r).attr('y', h - 4).attr('text-anchor', 'end').text('night ' + n);
		};
		responsive(el, draw);
		const H = D.headline.s2021_22, O = D.headline.other_seasons;
		readout.innerHTML = `In 2021–22 the forecast guessed too high on the first <b>${H.opening_run}</b> nights in a row and on ${H.negative_nights} of the first ${H.nights}, including a run of <span class="hl">${H.longest_run}</span>. Across 27 other seasons, the median longest run was ${O.median_longest_run}, and none opened with even five straight nights too high. A fair coin produces a run that long only about ${Math.round(D.headline.p_fair_coin_longest_run_2021_22 * 1000) / 10}% of the time.`;
	});

	/* ── viz-10-evidence.js ── */
	/* Act III: the DPM blend, a RAPM toy, garbage time, the preseason and survivorship. */
	viz('blend', () => {
		const root = $('#fig-blend');
		if (!root) return;
		const el = $('#blend-chart', root), slider = $('#blend-p', root), out = $('#blend-p-out', root), readout = $('#blend-readout', root);
		const blend = readData('blend') ?? { offense: 10000, defense: 6000 };
		const PRIOR = { o: blend.offense, d: blend.defense };
		const SEASON = 5000; // possessions in a starter's season
		const toP = (v) => Math.round((v / 100) * 40000 / 100) * 100;
		let poss = toP(+slider.value);
		const draw = (w) => {
			const h = w < 520 ? 210 : 230;
			const m = { t: 20, r: 16, b: 34, l: 40 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Share of offensive and defensive DPM that comes from on/off data, by career possessions');
			const x = d3.scaleLinear().domain([0, 40000]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([0, 1]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [0, 0.5, 1], (d) => fmt.pct(d, 0));
			axisX(svg, x, h - m.b, [0, 10000, 20000, 30000, 40000], (d) => (d === 0 ? '0' : d / 1000 + 'k'));
			svg.selectAll('text.xu').data([0]).join('text').attr('class', 'xu lbl-mono').attr('x', w - m.r).attr('y', h - 2).attr('text-anchor', 'end').text(w < 560 ? 'career possessions' : 'career possessions (a starter plays about 5,000 a season)');
			const xs = d3.range(0, 40001, 400);
			const line = d3.line().x((p) => x(p)).curve(d3.curveMonotoneX);
			const series = [{ k: 'd', c: 'var(--cool)', label: 'Defense' }, { k: 'o', c: 'var(--signal)', label: 'Offense' }];
			svg.selectAll('path.bl').data(series).join('path').attr('class', 'bl').attr('fill', 'none').attr('stroke', (s) => s.c).attr('stroke-width', 2.6)
				.attr('d', (s) => line.y((p) => y(p / (p + PRIOR[s.k])))(xs));
			svg.selectAll('text.bll').data(series).join('text').attr('class', 'bll lbl-strong lbl-halo')
				.attr('x', x(30000)).attr('y', (s) => y(30000 / (30000 + PRIOR[s.k])) + (s.k === 'd' ? -10 : 18)).text((s) => s.label);
			svg.selectAll('line.half').data([0]).join('line').attr('class', 'half').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(0.5)).attr('y2', y(0.5)).attr('stroke', 'var(--ink-3)').attr('stroke-width', 1).attr('opacity', 0.5);
			svg.selectAll('line.now').data([0]).join('line').attr('class', 'now').attr('x1', x(poss)).attr('x2', x(poss)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', 'var(--ink-2)').attr('stroke-width', 1.2);
			svg.selectAll('circle.nd').data(series).join('circle').attr('class', 'nd').attr('cx', x(poss)).attr('cy', (s) => y(poss / (poss + PRIOR[s.k]))).attr('r', 5.5)
				.attr('fill', (s) => s.c).attr('stroke', 'var(--surface)').attr('stroke-width', 2);
		};
		const describe = () => {
			out.textContent = fmt.int(poss) + ` (≈${fmt.num(poss / SEASON, 1)} starter seasons)`;
			const o = poss / (poss + PRIOR.o), d = poss / (poss + PRIOR.d);
			readout.innerHTML = poss === 0
				? 'Before any possessions are played, DPM is all box score (and, before the first game, all prior).'
				: `At ${fmt.int(poss)} possessions, on/off data supplies <span class="hl">${fmt.pct(d, 0)}</span> of the defensive rating but only <b>${fmt.pct(o, 0)}</b> of the offensive one. Defense reaches the halfway point at 6,000 possessions, offense at 10,000.`;
		};
		const redraw = responsive(el, draw);
		bindRange(slider, (v) => { poss = toP(v); describe(); redraw(); });
		describe();
	});

	viz('rapm', () => {
		const root = $('#fig-rapm');
		if (!root) return;
		const el = $('#rapm-chart', root), readout = $('#rapm-readout', root);
		const apartIn = $('#rapm-apart', root), lamIn = $('#rapm-lam', root);
		const apartOut = $('#rapm-apart-out', root), lamOut = $('#rapm-lam-out', root);
		const TRUE = { a: 4, b: -1 }, BOX = { a: 2.5, b: -0.5 };
		const SEASONS = 80, POSS = 3000, NOISE_PER_POSS = 1.2; // points per possession SD (simplified)
		let prior = 'zero';
		const rng = makeRng(11);
		const shocks = d3.range(SEASONS).map(() => [rng.normal(), rng.normal(), rng.normal()]);
		const lamOf = (v) => (v === 0 ? 0 : 50 * Math.pow(400, v / 100)); // in possessions-equivalent units
		// Each season: three kinds of stints: both on (shared), only A, only B; the rest of the roster is average.
		function fitSeason(shareApart, lam, s) {
			const nApart = POSS * shareApart / 2; // possessions for A-only and for B-only
			const nBoth = POSS * (1 - shareApart);
			// observed per-100 margins in each stint type (noise shrinks with possessions)
			const sd = (n) => (NOISE_PER_POSS * 100) / Math.sqrt(Math.max(n, 1));
			const yBoth = TRUE.a + TRUE.b + sd(nBoth) * s[0];
			const yA = TRUE.a + sd(Math.max(nApart, 1)) * s[1];
			const yB = TRUE.b + sd(Math.max(nApart, 1)) * s[2];
			// weighted ridge: minimize sum_n w_n (y_n - x_n·β)^2 + lam * |β - μ|^2, weights = possessions / (100^2 noise) scale
			const w = { both: nBoth, a: nApart, b: nApart };
			const mu = prior === 'box' ? BOX : { a: 0, b: 0 };
			// normal equations (2x2)
			const A11 = w.both + w.a + lam, A22 = w.both + w.b + lam, A12 = w.both;
			const b1 = w.both * yBoth + w.a * yA + lam * mu.a;
			const b2 = w.both * yBoth + w.b * yB + lam * mu.b;
			const det = A11 * A22 - A12 * A12;
			if (Math.abs(det) < 1e-9) return null;
			return { a: (b1 * A22 - b2 * A12) / det, b: (A11 * b2 - A12 * b1) / det };
		}
		const draw = (w) => {
			const shareApart = (+apartIn.value) / 100 * 0.5; // up to 50% of minutes apart
			const lam = lamOf(+lamIn.value);
			const fits = shocks.map((s) => fitSeason(shareApart, lam, s)).filter(Boolean);
			const h = w < 520 ? 250 : 270;
			const m = { t: 18, r: 18, b: 34, l: 44 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Simulated plus-minus estimates for a star and a role player across 80 seasons');
			const all = fits.flatMap((f) => [f.a, f.b]);
			const lim = Math.min(24, Math.max(9, d3.quantile(all.map(Math.abs).sort(d3.ascending), 0.95) * 1.1));
			const x = d3.scaleLinear().domain([-lim, lim]).range([m.l, w - m.r]);
			const rows = { a: m.t + (h - m.t - m.b) * 0.3, b: m.t + (h - m.t - m.b) * 0.75 };
			svg.selectAll('g.gx').remove();
			axisX(svg, x, h - m.b, x.ticks(7), (d) => (d > 0 ? '+' : '') + d);
			svg.selectAll('line.z').data([0]).join('line').attr('class', 'z').attr('x1', x(0)).attr('x2', x(0)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', 'var(--rule)');
			const lab = [{ k: 'a', t: 'Star', c: 'var(--signal)' }, { k: 'b', t: 'Role player', c: 'var(--cool)' }];
			svg.selectAll('text.rl').data(lab).join('text').attr('class', 'rl lbl-strong').attr('x', m.l).attr('y', (d) => rows[d.k] - 22).text((d) => d.t);
			const jit = makeRng(5);
			const pts = fits.flatMap((f, i) => [{ k: 'a', v: f.a, j: (jit() - 0.5) * 22 }, { k: 'b', v: f.b, j: (jit() - 0.5) * 22 }]);
			svg.selectAll('circle.est').data(pts).join('circle').attr('class', 'est')
				.attr('cx', (d) => x(Math.max(-lim, Math.min(lim, d.v)))).attr('cy', (d) => rows[d.k] + d.j).attr('r', 3.3)
				.attr('fill', (d) => (d.k === 'a' ? 'var(--signal)' : 'var(--cool)')).attr('opacity', 0.55);
			svg.selectAll('line.truth').data(lab).join('line').attr('class', 'truth')
				.attr('x1', (d) => x(TRUE[d.k])).attr('x2', (d) => x(TRUE[d.k])).attr('y1', (d) => rows[d.k] - 16).attr('y2', (d) => rows[d.k] + 16)
				.attr('stroke', 'var(--ink)').attr('stroke-width', 2.5);
			svg.selectAll('text.tl').data(lab).join('text').attr('class', 'tl lbl-mono').attr('x', (d) => x(TRUE[d.k]) + 5).attr('y', (d) => rows[d.k] + 28).text((d) => 'true ' + (TRUE[d.k] > 0 ? '+' : '') + TRUE[d.k]);
			const sdA = d3.deviation(fits, (f) => f.a), meanA = d3.mean(fits, (f) => f.a);
			const sdB = d3.deviation(fits, (f) => f.b), meanB = d3.mean(fits, (f) => f.b);
			const rmse = Math.sqrt(d3.mean(fits, (f) => ((f.a - TRUE.a) ** 2 + (f.b - TRUE.b) ** 2) / 2));
			apartOut.textContent = fmt.pct(shareApart, 0) + ' of their minutes';
			lamOut.textContent = lam === 0 ? 'none (plain APM)' : fmt.int(lam);
			readout.innerHTML = `Across 80 simulated seasons the star's estimate averages ${fmt.signed(meanA, 1)} (spread ±${fmt.num(sdA, 1)}) and the role player's ${fmt.signed(meanB, 1)} (±${fmt.num(sdB, 1)}). Typical error: <span class="hl">${fmt.num(rmse, 1)} points</span>. ` +
				(lam === 0 ? 'With no penalty, the two estimates swing wildly whenever they rarely play apart.'
					: prior === 'zero'
						? ((meanA - meanB) < 0.6 * (TRUE.a - TRUE.b) ? 'The penalty steadies the estimates, but it drags both toward zero and splits the credit almost evenly: the role player borrows the star’s impact.' : 'The penalty steadies the estimates but drags both toward zero.')
						: 'Shrinking toward a sensible prior steadies the estimates without erasing the gap between the two players.');
		};
		const redraw = responsive(el, draw);
		bindRange(apartIn, () => redraw());
		bindRange(lamIn, () => redraw());
		bindSeg($('#rapm-prior', root), (v) => { prior = v; redraw(); });
	});

	viz('garbage', () => {
		const root = $('#fig-garbage');
		if (!root) return;
		const curveEl = $('#gt-curve', root), barsEl = $('#gt-bars', root), kIn = $('#gt-k', root), kOut = $('#gt-k-out', root), readout = $('#gt-readout', root);
		let k = +kIn.value / 100;
		const tr = (mg) => 10 * Math.pow(mg / 10, k); // rescaled so 10 stays 10
		const drawCurve = (w) => {
			const h = 230, m = { t: 14, r: 16, b: 32, l: 36 };
			const svg = svgFor(curveEl, w, h);
			svg.attr('aria-label', 'How margins are compressed by raising them to a power below one');
			const x = d3.scaleLinear().domain([0, 60]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([0, 60]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [0, 20, 40, 60], (d) => d);
			axisX(svg, x, h - m.b, [0, 10, 20, 30, 40, 50, 60], (d) => d);
			svg.selectAll('text.xu').data([0]).join('text').attr('class', 'xu lbl-mono').attr('x', w - m.r).attr('y', h - 2).attr('text-anchor', 'end').text('actual margin');
			svg.selectAll('text.yu').data([0]).join('text').attr('class', 'yu lbl-mono').attr('x', m.l).attr('y', m.t - 2).text('counts as');
			const xs = d3.range(0, 60.5, 0.5);
			svg.selectAll('path.id').data([0]).join('path').attr('class', 'id').attr('d', d3.line().x((v) => x(v)).y((v) => y(v))(xs)).attr('fill', 'none').attr('stroke', 'var(--noise-soft)').attr('stroke-width', 1.5);
			svg.selectAll('path.signal-line').data([0]).join('path').attr('class', 'signal-line').attr('d', d3.line().x((v) => x(v)).y((v) => y(tr(v)))(xs));
			svg.selectAll('circle.mk').data([10, 30, 50]).join('circle').attr('class', 'mk').attr('cx', (v) => x(v)).attr('cy', (v) => y(tr(v))).attr('r', 4.5).attr('fill', 'var(--signal)').attr('stroke', 'var(--surface)').attr('stroke-width', 2);
		};
		const drawBars = (w) => {
			const items = [{ m: 10 }, { m: 20 }, { m: 30 }, { m: 50 }];
			const h = 230, mg = { t: 18, r: 30, b: 10, l: 82 };
			const svg = svgFor(barsEl, w, h);
			svg.attr('aria-label', 'Actual versus counted margin for wins by 10, 20, 30 and 50 points');
			const x = d3.scaleLinear().domain([0, 50]).range([mg.l, w - mg.r]);
			const rowH = (h - mg.t - mg.b) / items.length;
			const g = svg.selectAll('g.it').data(items).join((e) => { const gg = e.append('g').attr('class', 'it'); gg.append('rect').attr('class', 'full'); gg.append('rect').attr('class', 'cnt'); gg.append('text').attr('class', 'n'); gg.append('text').attr('class', 'v'); return gg; })
				.attr('transform', (d, i) => `translate(0,${mg.t + i * rowH})`);
			g.select('rect.full').attr('x', mg.l).attr('y', rowH * 0.2).attr('height', rowH * 0.5).attr('rx', 3).attr('width', (d) => x(d.m) - mg.l).attr('fill', 'var(--paper-2)');
			g.select('rect.cnt').attr('x', mg.l).attr('y', rowH * 0.2).attr('height', rowH * 0.5).attr('rx', 3).attr('width', (d) => x(tr(d.m)) - mg.l).attr('fill', 'var(--signal)');
			g.select('text.n').attr('class', 'n lbl').attr('x', mg.l - 8).attr('y', rowH * 0.45).attr('dy', '0.33em').attr('text-anchor', 'end').text((d) => 'win by ' + d.m);
			g.select('text.v').attr('class', 'v lbl-mono').attr('x', (d) => x(tr(d.m)) + 6).attr('y', rowH * 0.45).attr('dy', '0.33em').text((d) => '→ ' + fmt.num(tr(d.m), 1));
		};
		const describe = () => {
			kOut.textContent = 'k = ' + k.toFixed(2);
			readout.innerHTML = k >= 0.995 ? 'At k = 1 nothing is shrunk: a 50-point win counts five times as much as a 10-point win.'
				: `With k = ${k.toFixed(2)}, a 30-point win counts as <span class="hl">${fmt.num(tr(30), 1)}</span> and a 50-point win as ${fmt.num(tr(50), 1)}: still more than a close game, but no longer five times as much.`;
		};
		const r1 = responsive(curveEl, drawCurve), r2 = responsive(barsEl, drawBars);
		bindRange(kIn, (v) => { k = v / 100; describe(); r1(); r2(); });
		describe();
	});

	viz('blowout', () => {
		const root = $('#fig-blowout');
		const D = readData('garbage');
		if (!root || !D) return;
		const el = $('#blowout-chart', root), sEl = $('#gtshare-chart', root), readout = $('#blowout-readout', root);
		const B = D.blowout;
		$('#blowout-title', root).textContent = 'The biggest blowout in NBA history, and how little of the league is garbage time';
		$('#blowout-sub', root).textContent = `${B.final.replace(',', ' –')} on ${fmt.date(new Date(B.date + 'T12:00:00'))}: the home team's lead, possession by possession, with garbage time shaded. Right: the share of all possessions that are garbage time, by season.`;
		$('#blowout-cap', root).textContent = "Garbage time follows Cleaning the Glass's definition: fourth quarter only, a margin of at least 25 points with more than 9 minutes left, 20 with 6 to 9 minutes, or 10 with 6 minutes or less, and no more than two starters on the floor. NBA possession data, 1997–98 through 2025–26.";
		const draw = (w) => {
			const h = 240, m = { t: 16, r: 12, b: 30, l: 36 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Home lead by game minute in Memphis 152, Oklahoma City 79, with garbage time shaded');
			const x = d3.scaleLinear().domain([0, 48]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([0, 80]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [0, 20, 40, 60, 80], (d) => (d > 0 ? '+' : '') + d);
			axisX(svg, x, h - m.b, [0, 12, 24, 36, 48], (d) => (d === 0 ? 'tip' : d === 48 ? 'end' : 'Q' + (d / 12 + 1)));
			// garbage spans
			const spans = [];
			let start = null;
			B.t_min.forEach((t, i) => { if (B.gt_ctg[i] && start === null) start = t; if (!B.gt_ctg[i] && start !== null) { spans.push([start, t]); start = null; } });
			if (start !== null) spans.push([start, 48]);
			svg.selectAll('rect.gt').data(spans).join('rect').attr('class', 'gt').attr('x', (s) => x(s[0])).attr('width', (s) => x(s[1]) - x(s[0])).attr('y', m.t).attr('height', h - m.t - m.b).attr('fill', 'var(--signal-wash)');
			svg.selectAll('text.gtl').data(spans.slice(0, 1)).join('text').attr('class', 'gtl lbl-mono').attr('x', (s) => x(s[0]) + 4).attr('y', m.t + 12).text('garbage time');
			const pts = B.t_min.map((t, i) => [t, B.margin_home[i]]);
			svg.selectAll('path.lead').data([0]).join('path').attr('class', 'lead').attr('d', d3.line().x((d) => x(d[0])).y((d) => y(Math.max(0, d[1]))).curve(d3.curveStepAfter)(pts))
				.attr('fill', 'none').attr('stroke', 'var(--ink)').attr('stroke-width', 1.8);
		};
		const drawS = (w) => {
			const rows = D.by_season;
			const h = 240, m = { t: 16, r: 10, b: 30, l: 36 };
			const svg = svgFor(sEl, w, h);
			svg.attr('aria-label', 'Share of possessions in garbage time by season');
			const x = d3.scaleBand().domain(rows.map((r) => r.end)).range([m.l, w - m.r]).paddingInner(0.25);
			const y = d3.scaleLinear().domain([0, 0.05]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [0, 0.01, 0.02, 0.03, 0.04, 0.05], (d) => fmt.pct(d, 0));
			svg.selectAll('rect.sh').data(rows).join('rect').attr('class', 'sh').attr('x', (r) => x(r.end)).attr('width', x.bandwidth())
				.attr('y', (r) => y(r.ctg)).attr('height', (r) => y(0) - y(r.ctg)).attr('rx', 1.5).attr('fill', 'var(--signal)').attr('opacity', 0.85);
			axisX(svg, (v) => x(v) + x.bandwidth() / 2, h - m.b, [2000, 2010, 2020, 2026], (d) => "'" + String(d).slice(2));
		};
		responsive(el, draw);
		responsive(sEl, drawS);
		const P = D.pooled, LT = D.leader_trailer, top = D.players[0];
		readout.innerHTML = `Across 29 seasons, garbage time is about <span class="hl">${fmt.pct(P.ctg_poss_share, 0)} of all possessions</span>. Inside it, the trailing team outscores the leader by ${fmt.num(LT.trailer_minus_leader_per100, 1)} points per 100 possessions, as starters sit and leads shrink. For most players it barely registers: the median regular played ${fmt.pct(D.median_share, 1)} of their possessions in garbage time. The most exposed recent case was ${top.name} in ${top.season}, at ${fmt.pct(top.share, 0)}.`;
	});

	viz('preseason', () => {
		const root = $('#fig-preseason');
		const D = readData('preseason');
		if (!root || !D) return;
		const el = $('#preseason-chart', root), readout = $('#pre-readout', root);
		const tip = makeTip(el);
		$('#pre-title', root).textContent = 'Preseason net rating against the regular season that followed';
		$('#pre-sub', root).textContent = 'Each dot is a team-season, 2005–06 through 2025–26. The 2021–22 Bulls and Blazers are highlighted.';
		$('#pre-cap', root).textContent = 'Preseason games between NBA teams only, played before the regular season (2 to 8 per team; the July 2020 bubble scrimmages are left out), from NBA.com’s preseason game logs and live box scores. Preseason net rating is estimated from box-score possessions; regular-season net rating uses play-by-play possessions.';
		const pts = D.points;
		const hl = new Set(D.hl.map((p) => p.season + p.team));
		const draw = (w) => {
			const h = w < 520 ? 280 : 320, m = { t: 14, r: 16, b: 38, l: 42 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', `Scatterplot of preseason net rating against regular-season net rating for ${pts.length} team-seasons`);
			const x = d3.scaleLinear().domain([-36, 36]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([-16, 14]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [-15, -10, -5, 0, 5, 10], (d) => (d > 0 ? '+' : '') + d);
			axisX(svg, x, h - m.b, [-30, -20, -10, 0, 10, 20, 30], (d) => (d > 0 ? '+' : '') + d);
			svg.selectAll('text.xu').data([0]).join('text').attr('class', 'xu lbl-mono').attr('x', w - m.r).attr('y', h - 4).attr('text-anchor', 'end').text('preseason net rating');
			svg.selectAll('text.yu').data([0]).join('text').attr('class', 'yu lbl-mono').attr('x', m.l).attr('y', m.t - 2).text('regular-season net rating');
			// least-squares line
			const xm = d3.mean(pts, (p) => p.pre_net), ym = d3.mean(pts, (p) => p.rs_net);
			const b = d3.sum(pts, (p) => (p.pre_net - xm) * (p.rs_net - ym)) / d3.sum(pts, (p) => (p.pre_net - xm) ** 2);
			svg.selectAll('line.fit').data([0]).join('line').attr('class', 'fit').attr('x1', x(-36)).attr('x2', x(36)).attr('y1', y(ym + b * (-36 - xm))).attr('y2', y(ym + b * (36 - xm))).attr('stroke', 'var(--ink-3)').attr('stroke-width', 1.5);
			const sorted = pts.slice().sort((a, c) => hl.has(a.season + a.team) - hl.has(c.season + c.team));
			svg.selectAll('circle.t').data(sorted).join('circle').attr('class', 't').attr('cx', (p) => x(Math.max(-36, Math.min(36, p.pre_net)))).attr('cy', (p) => y(p.rs_net))
				.attr('r', (p) => (hl.has(p.season + p.team) ? 6.5 : 3)).attr('fill', (p) => (hl.has(p.season + p.team) ? (p.team === 'CHI' ? 'var(--cool)' : 'var(--signal)') : 'var(--noise)'))
				.attr('opacity', (p) => (hl.has(p.season + p.team) ? 1 : 0.45)).attr('stroke', 'var(--surface)').attr('stroke-width', (p) => (hl.has(p.season + p.team) ? 1.5 : 0.75))
				.on('pointerenter', (ev, p) => {
					const [px, py] = d3.pointer(ev, el);
					tip.show([{ cls: 'k', text: `${p.season} ${p.team}` }, { cls: 'v', text: `Preseason ${fmt.signed(p.pre_net, 1)} → season ${fmt.signed(p.rs_net, 1)}` }, { text: `${p.pre_g} preseason games; ${fmt.pct(p.rs_wpct, 0)} wins` }], px, py);
				}).on('pointerleave', () => tip.hide());
			svg.selectAll('text.hlab').data(D.hl).join('text').attr('class', 'hlab lbl-strong lbl-halo')
				.attr('x', (p) => x(Math.max(-36, Math.min(36, p.pre_net))) + (p.pre_net > 0 ? -9 : 9)).attr('y', (p) => y(p.rs_net) - 10)
				.attr('text-anchor', (p) => (p.pre_net > 0 ? 'end' : 'start')).text((p) => `2021–22 ${p.team === 'CHI' ? 'Bulls' : 'Blazers'}`);
		};
		responsive(el, draw);
		const P = D.pooled;
		readout.innerHTML = `Two to eight exhibition games carry a real but modest signal: a correlation of <span class="hl">${fmt.num(P.r_pre_rsnet, 2)}</span> with the season's net rating, against ${fmt.num(P.r_prior_rsnet, 2)} for the previous season's. It isn't redundant with last season, though. Adding the preseason to last year's rating raises the share of variation explained from ${fmt.pct(P.r2_prior_only, 0)} to ${fmt.pct(P.r2_prior_plus_pre, 0)}.`;
	});

	viz('survivors', () => {
		const root = $('#fig-survivors');
		const D = readData('survivors');
		if (!root || !D) return;
		const el = $('#surv-chart', root), readout = $('#surv-readout', root);
		const tip = makeTip(el);
		let view = 'aging';
		$('#surv-title', root).textContent = 'Average the players who are still around and aging looks gentle. Follow the same players and it doesn’t.';
		$('#surv-sub', root).textContent = 'DPM by age, from every NBA season since 1997–98: the average of everyone still playing (dashed), against the same players followed from one season to the next.';
		$('#surv-cap', root).textContent = 'DPM values are retrospective: today’s model replayed through history, not ratings published at the time. “Same players” uses the delta method (each player’s change from one season to the next, weighted by games), chained from age 19. Survival: players whose DPM at 25 was in each band, share still playing at 30, 33 and 36 (players who were 25 in 1997–98 or later and old enough to reach each age by 2024–25).';
		const tiers = ['< -2', '-2 to 0', '0 to 2', '> 2'];
		const tierColor = { '< -2': 'var(--noise)', '-2 to 0': 'var(--cool)', '0 to 2': 'var(--aqua)', '> 2': 'var(--signal)' };
		const draw = (w) => {
			const h = w < 520 ? 280 : 320, m = { t: 18, r: w < 520 ? 70 : 96, b: 34, l: 44 };
			const svg = svgFor(el, w, h);
			svg.selectAll('g.view').remove();
			const g = svg.append('g').attr('class', 'view');
			svg.selectAll('g.gy, g.gy-t, g.gx').remove();
			if (view === 'survival') {
				svg.selectAll('text.xu').remove();
				svg.attr('aria-label', 'Share still playing at ages 30, 33 and 36 by DPM at age 25');
				const x = d3.scalePoint().domain([25, 30, 33, 36]).range([m.l + 10, w - m.r]);
				const y = d3.scaleLinear().domain([0, 1]).range([h - m.b, m.t]);
				gridY(svg, y, m, w, [0, 0.25, 0.5, 0.75, 1], (d) => fmt.pct(d, 0));
				axisX(svg, x, h - m.b, [25, 30, 33, 36], (d) => 'age ' + d);
				tiers.forEach((t) => {
					const rows = [{ age: 25, p: 1 }].concat(D.survival.filter((r) => r.tier === t).map((r) => ({ age: r.age, p: r.p_still_playing })));
					g.append('path').attr('d', d3.line().x((r) => x(r.age)).y((r) => y(r.p))(rows)).attr('fill', 'none').attr('stroke', tierColor[t]).attr('stroke-width', 2.4);
					g.selectAll(null).data(rows.slice(1)).join('circle').attr('cx', (r) => x(r.age)).attr('cy', (r) => y(r.p)).attr('r', 4).attr('fill', tierColor[t]).attr('stroke', 'var(--surface)').attr('stroke-width', 1.5);
					const last = rows[rows.length - 1];
					g.append('text').attr('class', 'lbl-strong').attr('x', x(last.age) + 9).attr('y', y(last.p)).attr('dy', '0.33em').text('DPM ' + t.replace('-', '−').replace('< ', '< ').replace('> ', '> ') + ': ' + fmt.pct(last.p, 0));
				});
				return;
			}
			svg.attr('aria-label', 'Average DPM of players still playing, by age, against the delta-method aging curve that follows the same players');
			const x = d3.scaleLinear().domain([19, 38]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([-5, 1]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [-5, -4, -3, -2, -1, 0, 1], (d) => (d > 0 ? '+' : '') + d);
			axisX(svg, x, h - m.b, [19, 22, 25, 28, 31, 34, 37], (d) => d);
			svg.selectAll('text.xu').data([0]).join('text').attr('class', 'xu lbl-mono').attr('x', w - m.r).attr('y', h - 4).attr('text-anchor', 'end').text('age');
			const raw = D.ages.map((a, i) => ({ a, v: D.avg[i], n: D.players[i] }));
			const curve = D.curve_ages.map((a, i) => ({ a, v: D.curve[i] })).filter((d) => d.a <= 38);
			const line = d3.line().x((d) => x(d.a)).y((d) => y(d.v)).curve(d3.curveMonotoneX);
			const at = (arr, a) => arr.find((d) => d.a === a)?.v ?? 0;
			// everyone still playing: muted and dashed, the flattering average
			g.append('path').attr('d', line(raw)).attr('fill', 'none').attr('stroke', 'var(--noise)').attr('stroke-width', 2).attr('stroke-dasharray', '6 4');
			g.selectAll(null).data(raw).join('circle').attr('cx', (d) => x(d.a)).attr('cy', (d) => y(d.v)).attr('r', (d) => Math.max(2.2, Math.sqrt(d.n) / 6.5))
				.attr('fill', 'var(--noise-soft)').attr('opacity', 0.9).attr('stroke', 'var(--surface)').attr('stroke-width', 1.2)
				.on('pointerenter', (ev, d) => { const [px, py] = d3.pointer(ev, el); tip.show([{ cls: 'k', text: 'Age ' + d.a }, { cls: 'v', text: 'Average DPM ' + fmt.signed(d.v, 2) }, { text: fmt.int(d.n) + ' player-seasons' }], px, py); })
				.on('pointerleave', () => tip.hide());
			g.append('text').attr('class', 'lbl lbl-halo').attr('x', x(33)).attr('text-anchor', 'middle').attr('y', y(at(raw, 33)) - 12).text('Everyone still playing');
			// the same players, year over year: the honest curve
			g.append('path').attr('d', line(curve)).attr('fill', 'none').attr('stroke', 'var(--signal)').attr('stroke-width', 3);
			// just left of the curve's slide, under it, so it can only belong to the orange line
			g.append('text').attr('class', 'lbl-strong lbl-halo').attr('x', x(34) - 12).attr('text-anchor', 'end').attr('y', y(at(curve, 34)) + 6)
				.text(w < 560 ? 'Same players' : 'Same players, year over year');
			g.append('circle').attr('cx', x(D.peak)).attr('cy', y(at(curve, D.peak))).attr('r', 5).attr('fill', 'var(--signal)').attr('stroke', 'var(--surface)').attr('stroke-width', 2);
			g.append('text').attr('class', 'lbl-mono lbl-halo').attr('x', x(D.peak)).attr('y', y(at(curve, D.peak)) - 10).attr('text-anchor', 'middle').text('peak at ' + D.peak);
			const c36 = at(curve, 36);
			g.append('circle').attr('cx', x(36)).attr('cy', y(c36)).attr('r', 5).attr('fill', 'var(--signal)').attr('stroke', 'var(--surface)').attr('stroke-width', 2);
			g.append('text').attr('class', 'lbl-strong lbl-halo').attr('x', x(36) - 9).attr('y', y(c36) + 4).attr('text-anchor', 'end').text(`${fmt.signed(c36, 1)} at 36`);
		};
		const describe = () => {
			const raw36 = D.avg[D.ages.indexOf(36)], raw29 = D.avg[D.ages.indexOf(29)];
			const c36 = D.curve[D.curve_ages.indexOf(36)];
			const sv = (tier, age) => D.survival.find((r) => r.tier === tier && r.age === age)?.p_still_playing;
			const txt = {
				aging: `Averaged over whoever is still playing, DPM looks nearly flat from 29 to 36 (${fmt.signed(raw29, 1)} to ${fmt.signed(raw36, 1)}). Follow the same players from one season to the next and it peaks at <b>${D.peak}</b>; by 36 the typical player has lost <span class="hl">${fmt.num(Math.abs(c36), 1)} points</span>. The gap is survivorship: the sample shrinks from ${fmt.int(D.players[D.ages.indexOf(29)])} player-seasons at 29 to ${fmt.int(D.players[D.ages.indexOf(36)])} at 36, and the ones who remain were good enough to stay. Offense peaks at ${D.o_peak}; defense at ${D.d_peak}.`,
				survival: `Survival depends heavily on quality. Of players who were below −2 at 25, ${fmt.pct(sv('< -2', 30), 0)} were still in the league at 30 and ${fmt.pct(sv('< -2', 36), 0)} at 36. Of those above +2, ${fmt.pct(sv('> 2', 36), 0)} lasted to 36. Modeling who survives separately from how players age is what lets an aging curve be honest.`
			};
			readout.innerHTML = txt[view];
		};
		const redraw = responsive(el, draw);
		bindSeg($('#surv-pick', root), (v) => { view = v; redraw(); describe(); });
		describe();
	});

	/* ── viz-11-keepingscore.js ── */
	/* Act IV: luck in DFS, Durant's return, coaches, the playoffs, DRIP, the midwit, the coin paradox. */
	viz('dfs', () => {
		const root = $('#fig-dfs');
		if (!root) return;
		const el = $('#dfs-chart', root), edgeIn = $('#dfs-edge', root), edgeOut = $('#dfs-edge-out', root), readout = $('#dfs-readout', root);
		const PLAYERS = 1000, DAYS = 150, ENTRY = 100, DRAWN = 260; // DRAWN grey lines, plus the luckiest of all 1,000
		// A large-field payout table: most entries lose; a few win big. Expected return with no skill = 85% (15% rake).
		const base = [{ p: 0.15, pay: 200 }, { p: 0.05, pay: 600 }, { p: 0.01, pay: 2500 }];
		let seed = 1;
		function season(skill) {
			// skill scales the chance of every paying finish; 0 = the field average
			const rng = makeRng(seed * 7919);
			const tiers = base.map((t) => ({ ...t, p: t.p * (1 + skill) }));
			const all = [];
			const finals = new Float64Array(PLAYERS);
			let best = 0;
			for (let i = 0; i < PLAYERS; i++) {
				let bank = 0;
				const path = [0];
				for (let d = 0; d < DAYS; d++) {
					const u = rng();
					let pay = 0, acc = 0;
					for (const t of tiers) { acc += t.p; if (u < acc) { pay = t.pay; break; } }
					bank += pay - ENTRY;
					if (d % 3 === 2 || d === DAYS - 1) path.push(bank);
				}
				finals[i] = bank;
				all.push(path);
				if (bank > finals[best]) best = i;
			}
			// The highlighted line is the luckiest of all 1,000, the same player the readout names.
			return { paths: all.slice(0, DRAWN), best: all[best], finals };
		}
		const skillOf = (v) => (v / 100) * 0.35; // up to 35% better finishing odds
		let res = null;
		const draw = (w) => {
			const skill = skillOf(+edgeIn.value);
			res = season(skill);
			const h = w < 520 ? 260 : 300, m = { t: 22, r: 34, b: 30, l: 56 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Simulated cumulative profit of daily fantasy players over a 150-day season');
			const steps = res.paths[0].length;
			const x = d3.scaleLinear().domain([0, steps - 1]).range([m.l, w - m.r]);
			const shown = res.paths.flat().concat(res.best);
			const lo = Math.min(-16000, d3.min(shown)), hi = Math.max(8000, d3.max(shown));
			const y = d3.scaleLinear().domain([lo, hi]).range([h - m.b, m.t]).nice();
			gridY(svg, y, m, w, y.ticks(5), (d) => (d === 0 ? '$0' : (d > 0 ? '+$' : '−$') + Math.abs(d / 1000) + 'k'));
			zeroLine(svg, y, m, w);
			axisX(svg, x, h - m.b, [0, Math.floor((steps - 1) / 2), steps - 1], (d) => (d === 0 ? 'day 1' : 'day ' + Math.round((d / (steps - 1)) * DAYS)));
			const line = d3.line().x((d, i) => x(i)).y((d) => y(d));
			svg.selectAll('path.sp').data(res.paths).join('path').attr('class', 'sp').attr('d', line).attr('fill', 'none').attr('stroke', 'var(--noise)').attr('stroke-width', 1).attr('opacity', 0.16);
			svg.selectAll('path.best').data([res.best]).join('path').attr('class', 'best signal-line').attr('d', line);
			svg.selectAll('text.bl').data([res.best]).join('text').attr('class', 'bl lbl-strong lbl-halo').attr('x', x(steps - 1) - 4).attr('y', (b) => y(b[b.length - 1]) - 8).attr('text-anchor', 'end').text('the luckiest of 1,000');
		};
		const describe = () => {
			const skill = skillOf(+edgeIn.value);
			const ev = base.reduce((s, t) => s + t.p * (1 + skill) * t.pay, 0) - ENTRY;
			edgeOut.textContent = skill === 0 ? 'none: you pay the 15% rake' : `${fmt.signed((ev / ENTRY) * 100, 1)}% per contest`;
			const ahead = res.finals.filter((v) => v > 0).length;
			const sorted = Array.from(res.finals).sort((a, b) => b - a);
			readout.innerHTML = `After 150 contests, <span class="hl">${ahead} of 1,000</span> players are ahead${skill === 0 ? ', despite having no skill at all' : ''}. The luckiest is up $${fmt.int(sorted[0])}, and the tenth luckiest $${fmt.int(sorted[9])}. ${skill === 0 ? 'From the inside, each of them would feel like a winning system.' : `Expected result for everyone: ${ev >= 0 ? '+' : '−'}$${fmt.int(Math.abs(ev * DAYS))} over the season.`}`;
		};
		const redraw = responsive(el, (w) => { draw(w); describe(); });
		bindRange(edgeIn, () => redraw());
		$('#dfs-run', root).addEventListener('click', () => { seed += 1; redraw(); });
	});

	viz('durant', () => {
		const root = $('#fig-durant');
		const D = readData('durant');
		if (!root || !D) return;
		const el = $('#durant-chart', root), readout = $('#durant-readout', root);
		const tip = makeTip(el);
		const S = D.summary;
		$('#durant-title', root).textContent = "Kevin Durant's DPM, before and after the Achilles";
		$('#durant-sub', root).textContent = `Pregame DPM, game by game, 2018–19 through 2021–22. Durant went ${S.days_between_games} days between games.`;
		$('#durant-cap', root).textContent = "DPM values are retrospective: today's model replayed through history, not what DARKO published in 2021, so they include changes made since. Points are games played. While Durant sat, the rating was still re-solved on each Nets game day as everyone else's data moved, which is why the dashed stretch drifts without a game from him. The grey dashed line is an illustration, not a model DARKO ran: the same player under calendar decay alone (a 110-day half-life with no cap on a long gap), shrunk toward an average player and relearned at a fixed rate per game.";
		const parse = (s) => new Date(s + 'T12:00:00');
		const rows = D.series.map((r) => ({ d: parse(r[1]), dpm: r[2], played: r[5], phase: r[6] }));
		// The illustration: one weighted average with a single calendar half-life. History before the
		// gap weighs 1 against a prior worth PRIOR_W at an average player (0); every game back adds
		// GAME_W at that game's replayed DPM, and all weight fades by the calendar.
		const HL_DAYS = 110, PRIOR_W = 0.05, GAME_W = 0.0125;
		const g0d = parse(S.last_game_before_gap);
		const illus = (() => {
			let w = 1, sum = S.dpm_pregame_last_game_before_gap, t = g0d;
			const out = [{ d: g0d, v: sum }];
			for (const r of rows) {
				if (r.d <= g0d) continue;
				const f = Math.pow(0.5, (r.d - t) / 86400000 / HL_DAYS);
				w *= f; sum *= f; t = r.d;
				out.push({ d: r.d, v: sum / (w + PRIOR_W), played: r.played });
				if (r.played) { w += GAME_W; sum += GAME_W * r.dpm; }
			}
			return out;
		})();
		const g1d = parse(S.first_game_back);
		const illusBack = illus.find((p) => p.d >= g1d);
		const illusWithin1 = (() => {
			let games = 0;
			for (const p of illus) {
				if (p.d < g1d || !p.played) continue;
				if (p.v >= S.dpm_pregame_last_game_before_gap - 1) return games;
				games++;
			}
			return null;
		})();
		const draw = (w) => {
			const h = w < 520 ? 250 : 290, m = { t: 18, r: 16, b: 30, l: 36 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', "Kevin Durant's DPM from 2018 to 2022 with the Achilles absence");
			const x = d3.scaleTime().domain(d3.extent(rows, (r) => r.d)).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([1, 7]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [2, 3, 4, 5, 6, 7], (d) => '+' + d);
			axisX(svg, x, h - m.b, [2019, 2020, 2021, 2022].map((yy) => new Date(yy + '-01-01T12:00:00')), (d) => d.getFullYear());
			const g0 = parse(S.last_game_before_gap), g1 = parse(S.first_game_back);
			svg.selectAll('rect.gap').data([0]).join('rect').attr('class', 'gap').attr('x', x(g0)).attr('width', x(g1) - x(g0)).attr('y', m.t).attr('height', h - m.t - m.b).attr('fill', 'var(--paper-2)');
			svg.selectAll('text.gapl').data([0]).join('text').attr('class', 'gapl lbl-mono').attr('x', (x(g0) + x(g1)) / 2).attr('y', m.t + 14).attr('text-anchor', 'middle').text(`${S.days_between_games} days between games`);
			const line = d3.line().x((r) => x(r.d)).y((r) => y(r.dpm)).curve(d3.curveMonotoneX);
			// Solid where he played, a thin dashed bridge across the 561 days without a game.
			const seg = [rows.filter((r) => r.d <= g0), rows.filter((r) => r.d >= g0 && r.d <= g1), rows.filter((r) => r.d >= g1)];
			svg.selectAll('path.signal-line').data([seg[0], seg[2]]).join('path').attr('class', 'signal-line').attr('d', line);
			svg.selectAll('path.absent').data([seg[1]]).join('path').attr('class', 'absent').attr('d', line)
				.attr('fill', 'none').attr('stroke', 'var(--signal)').attr('stroke-width', 1.6).attr('stroke-dasharray', '2 4').attr('opacity', 0.8);
			const il = d3.line().x((p) => x(p.d)).y((p) => y(Math.max(1, p.v))).curve(d3.curveMonotoneX);
			svg.selectAll('path.illus').data([illus]).join('path').attr('class', 'illus').attr('d', il)
				.attr('fill', 'none').attr('stroke', 'var(--ink-3)').attr('stroke-width', 1.8).attr('stroke-dasharray', '6 4');
			svg.selectAll('circle.g').data(rows.filter((r) => r.played)).join('circle').attr('class', 'g').attr('cx', (r) => x(r.d)).attr('cy', (r) => y(r.dpm)).attr('r', 2.4).attr('fill', 'var(--signal)').attr('opacity', 0.75);
			const ann = [
				{ d: g0, v: S.dpm_pregame_last_game_before_gap, t: `before: ${fmt.signed(S.dpm_pregame_last_game_before_gap, 1)}`, a: 'end', dx: -8 },
				{ d: g1, v: S.dpm_pregame_first_game_back, t: `first game back: ${fmt.signed(S.dpm_pregame_first_game_back, 1)}`, a: 'start', dx: 8 }
			];
			if (illusBack) {
				svg.selectAll('circle.ib').data([illusBack]).join('circle').attr('class', 'ib').attr('cx', (p) => x(p.d)).attr('cy', (p) => y(p.v)).attr('r', 4.5)
					.attr('fill', 'var(--surface)').attr('stroke', 'var(--ink-3)').attr('stroke-width', 2);
				svg.selectAll('text.ibl').data([illusBack]).join('text').attr('class', 'ibl lbl lbl-halo').attr('x', (p) => x(p.d) + 9).attr('y', (p) => y(p.v) + 4)
					.text((p) => `no cap on the gap: ${fmt.signed(p.v, 1)}`);
			}
			svg.selectAll('g.ann').data(ann).join((e) => { const g = e.append('g').attr('class', 'ann'); g.append('circle'); g.append('text'); return g; }).each(function (a) {
				const g = d3.select(this);
				g.select('circle').attr('cx', x(a.d)).attr('cy', y(a.v)).attr('r', 5).attr('fill', 'var(--ink)').attr('stroke', 'var(--surface)').attr('stroke-width', 2);
				g.select('text').attr('class', 'lbl-strong lbl-halo').attr('x', x(a.d) + a.dx).attr('y', y(a.v) + 18).attr('text-anchor', a.a).text(a.t);
			});
			hitRect(svg, m, w, h).on('pointermove', (ev) => {
				const [px, py] = d3.pointer(ev, svg.node());
				const dt = x.invert(px);
				const r = rows.reduce((a, b) => (Math.abs(b.d - dt) < Math.abs(a.d - dt) ? b : a));
				tip.show([{ cls: 'k', text: fmt.date(r.d) + (r.played ? '' : ' (did not play)') }, { cls: 'v', text: 'DPM ' + fmt.signed(r.dpm, 2) }], px, py);
			}).on('pointerleave', () => tip.hide());
		};
		responsive(el, draw);
		const before = S.dpm_pregame_last_game_before_gap, back = S.dpm_pregame_first_game_back;
		const absence = before - back < 1
			? `Replayed with today's model, Durant barely moves: ${fmt.signed(before, 1)} before the injury and <span class="hl">${fmt.signed(back, 1)}</span> in the first game back, ${S.days_between_games} days later.`
			: `Replayed with today's model, Durant's rating slides from ${fmt.signed(before, 1)} to ${fmt.signed(back, 1)} during the absence, then recovers within a point after <span class="hl">${S.appearances_back_until_within_1pt} games</span>.`;
		const pure = illusBack
			? ` Calendar decay with no cap on the gap (the dashed illustration) would have started him at ${fmt.signed(illusBack.v, 1)}` +
				(illusWithin1 != null ? ` and needed ${illusWithin1} games to get back within a point.` : ' and never got back within a point that season.')
			: '';
		readout.innerHTML = `${absence} He finished 2020–21 at ${fmt.signed(S.dpm_end_2020_21_regular_season, 1)}, scoring ${S.box_2020_21_regular_season.pts36} points per 36 minutes on ${fmt.pct(S.box_2020_21_regular_season.ts, 1)} true shooting. The version DARKO ran in 2021 had him near +2 and took much longer to come around.${pure}`;
	});

	viz('coach', () => {
		const root = $('#fig-coach');
		if (!root) return;
		const illo = $('#coach-illo', root), el = $('#coach-chart', root), lamIn = $('#coach-lam', root), lamOut = $('#coach-lam-out', root), readout = $('#coach-readout', root);
		const rng = makeRng(99);
		const N = 24;
		const coaches = d3.range(N).map(() => {
			const truth = (rng() * 2 - 1);
			const roster = rng.normal() * 2.6; // roster quality the regression cannot fully separate
			return { truth, raw: truth + roster };
		});
		const evidence = 6; // effective, unconfounded evidence per coach (small)
		const lamOf = (v) => 0.2 * Math.pow(400, v / 100);
		const drawIllo = (w) => {
			const h = 220;
			const svg = svgFor(illo, w, h);
			svg.attr('class', 'main illo').attr('aria-label', 'Illustration: a basketball court with five players per team plus each coach counted as a sixth player who never leaves');
			svg.selectAll('*').remove();
			const cw = Math.min(w - 20, 330), ch = 150, cx = (w - cw) / 2, cy = 26;
			svg.append('rect').attr('x', cx).attr('y', cy).attr('width', cw).attr('height', ch).attr('rx', 6).attr('fill', 'var(--paper-2)').attr('stroke', 'var(--rule)');
			svg.append('line').attr('x1', cx + cw / 2).attr('x2', cx + cw / 2).attr('y1', cy).attr('y2', cy + ch).attr('stroke', 'var(--rule)');
			svg.append('circle').attr('cx', cx + cw / 2).attr('cy', cy + ch / 2).attr('r', 18).attr('fill', 'none').attr('stroke', 'var(--rule)');
			const side = (left, color) => {
				const xs = left ? [0.12, 0.2, 0.3, 0.18, 0.36] : [0.88, 0.8, 0.7, 0.82, 0.64];
				const ys = [0.25, 0.6, 0.4, 0.85, 0.68];
				xs.forEach((fx, i) => svg.append('circle').attr('cx', cx + fx * cw).attr('cy', cy + ys[i] * ch).attr('r', 8).attr('fill', color).attr('stroke', 'var(--surface)').attr('stroke-width', 2));
				const coachX = cx + (left ? 0.22 : 0.78) * cw;
				svg.append('rect').attr('x', coachX - 11).attr('y', cy + ch + 10).attr('width', 22).attr('height', 22).attr('rx', 5).attr('fill', 'none').attr('stroke', color).attr('stroke-width', 2.5);
				svg.append('text').attr('x', coachX).attr('y', cy + ch + 25).attr('text-anchor', 'middle').attr('class', 'lbl-strong').style('font-size', '11px').text('C');
			};
			side(true, 'var(--signal)');
			side(false, 'var(--cool)');
			svg.append('text').attr('class', 'lbl-mono').attr('x', w / 2).attr('y', 16).attr('text-anchor', 'middle').text('12 “players” per possession: 5 + coach, twice');
		};
		const draw = (w) => {
			const lam = lamOf(+lamIn.value);
			const est = coaches.map((c) => ({ ...c, est: c.raw * evidence / (evidence + lam) }));
			const h = 220, m = { t: 16, r: 16, b: 30, l: 16 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Estimated coach ratings shrinking toward zero as the penalty grows');
			const x = d3.scaleLinear().domain([-6, 6]).range([m.l, w - m.r]);
			axisX(svg, x, h - m.b, [-6, -4, -2, 0, 2, 4, 6], (d) => (d > 0 ? '+' : '') + d);
			svg.selectAll('line.z').data([0]).join('line').attr('class', 'z').attr('x1', x(0)).attr('x2', x(0)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', 'var(--rule)');
			const sorted = est.slice().sort((a, b) => a.est - b.est);
			const y = d3.scalePoint().domain(d3.range(N)).range([m.t + 6, h - m.b - 10]);
			svg.selectAll('line.tr').data(sorted).join('line').attr('class', 'tr').attr('x1', (c) => x(c.truth)).attr('x2', (c) => x(Math.max(-6, Math.min(6, c.est)))).attr('y1', (c, i) => y(i)).attr('y2', (c, i) => y(i)).attr('stroke', 'var(--grid)');
			svg.selectAll('circle.t').data(sorted).join('circle').attr('class', 't').attr('cx', (c) => x(c.truth)).attr('cy', (c, i) => y(i)).attr('r', 2.5).attr('fill', 'var(--ink-3)');
			svg.selectAll('circle.e').data(sorted).join('circle').attr('class', 'e').attr('cx', (c) => x(Math.max(-6, Math.min(6, c.est)))).attr('cy', (c, i) => y(i)).attr('r', 4).attr('fill', 'var(--signal)').attr('stroke', 'var(--surface)').attr('stroke-width', 1.5);
			const r = d3.mean(est, (c) => c.est * c.truth) / Math.sqrt(d3.mean(est, (c) => c.est ** 2) * d3.mean(est, (c) => c.truth ** 2));
			const spread = d3.deviation(est, (c) => c.est);
			lamOut.textContent = lam < 1 ? 'as low as for players' : lam > 200 ? 'as high as the data wants' : fmt.num(lam, 0);
			readout.innerHTML = `Estimated coach effects (orange) spread ±${fmt.num(spread, 1)} points; true effects (grey) span only ±1. At a low penalty the ranking is mostly roster noise. Let the penalty rise to where the data puts it and every coach collapses toward <b>zero</b>.`;
			void r;
		};
		responsive(illo, drawIllo);
		const redraw = responsive(el, draw);
		bindRange(lamIn, () => redraw());
	});

	viz('playoffs', () => {
		const root = $('#fig-playoffs');
		const D = readData('playoffs');
		if (!root || !D) return;
		const el = $('#playoffs-chart', root), readout = $('#po-readout', root), pick = $('#po-pick', root);
		const tip = makeTip(el);
		const opts = [
			{ k: 'top5', label: 'Minutes for the top five', rs: 'rs_top5', po: 'po_top5', f: (v) => fmt.pct(v, 0), dom: [0.5, 0.78] },
			{ k: 'pace', label: 'Pace', rs: 'rs_pace', po: 'po_pace', f: (v) => fmt.num(v, 1), dom: null },
			{ k: 'ortg', label: 'Points per 100', rs: 'rs_ortg', po: 'po_ortg', f: (v) => fmt.num(v, 1), dom: null }
		];
		let sel = 'top5';
		segButtons(pick, opts, sel);
		$('#po-title', root).textContent = 'In the playoffs, stars play more and games slow down; scoring efficiency barely moves';
		$('#po-sub', root).textContent = 'Regular season (grey) against playoffs (orange), each season since 1997–98. The 2020 bubble is marked.';
		$('#po-cap', root).textContent = "Minutes share: the fraction of a team's on-court minutes played by its five most-used players, averaged across playoff teams. Pace: possessions per 48 minutes. NBA possession data; play-in games excluded.";
		const draw = (w) => {
			const O = opts.find((o) => o.k === sel);
			const rows = D.by_season.filter((r) => r[O.rs] != null && r[O.po] != null);
			const h = w < 520 ? 260 : 290, m = { t: 16, r: 14, b: 30, l: 46 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', `${O.label}: regular season versus playoffs by season`);
			const x = d3.scaleBand().domain(rows.map((r) => r.end)).range([m.l, w - m.r]).paddingInner(0.3);
			const vals = rows.flatMap((r) => [r[O.rs], r[O.po]]);
			const dom = O.dom || [d3.min(vals) - 1, d3.max(vals) + 1];
			const y = d3.scaleLinear().domain(dom).range([h - m.b, m.t]).nice();
			gridY(svg, y, m, w, y.ticks(5), O.f);
			axisX(svg, (v) => x(v) + x.bandwidth() / 2, h - m.b, [1998, 2005, 2010, 2015, 2020, 2026].filter((v) => rows.some((r) => r.end === v)), (d) => String(d - 1) + '–' + String(d).slice(2));
			const cx = (r) => x(r.end) + x.bandwidth() / 2;
			svg.selectAll('line.db').data(rows).join('line').attr('class', 'db').attr('x1', cx).attr('x2', cx).attr('y1', (r) => y(r[O.rs])).attr('y2', (r) => y(r[O.po])).attr('stroke', 'var(--rule)').attr('stroke-width', 2);
			svg.selectAll('circle.rs').data(rows).join('circle').attr('class', 'rs').attr('cx', cx).attr('cy', (r) => y(r[O.rs])).attr('r', 3.6).attr('fill', 'var(--noise)').attr('stroke', 'var(--surface)').attr('stroke-width', 1.5);
			svg.selectAll('circle.po').data(rows).join('circle').attr('class', 'po').attr('cx', cx).attr('cy', (r) => y(r[O.po])).attr('r', 4.2).attr('fill', (r) => (r.bubble ? 'var(--cool)' : 'var(--signal)')).attr('stroke', 'var(--surface)').attr('stroke-width', 1.5);
			const bub = rows.find((r) => r.bubble);
			if (bub) svg.selectAll('text.bub').data([bub]).join('text').attr('class', 'bub lbl-mono lbl-halo').attr('x', cx(bub)).attr('y', (r) => Math.min(y(r[O.po]), y(r[O.rs])) - 10).attr('text-anchor', 'middle').text('bubble');
			else svg.selectAll('text.bub').remove();
			hitRect(svg, m, w, h).on('pointermove', (ev) => {
				const [px, py] = d3.pointer(ev, svg.node());
				const r = rows.reduce((a, b) => (Math.abs(cx(b) - px) < Math.abs(cx(a) - px) ? b : a));
				tip.show([{ cls: 'k', text: r.season + (r.bubble ? ' (bubble)' : '') }, { cls: 'v', text: `Playoffs ${O.f(r[O.po])}` }, { text: `Regular season ${O.f(r[O.rs])}` }], px, py);
			}).on('pointerleave', () => tip.hide());
		};
		const describe = () => {
			const H = D.headline;
			const t5 = H.minutes_paired_team_seasons.top5_full_rs, t1 = H.minutes_paired_team_seasons.top1_full_rs;
			const txt = {
				top5: `A playoff team's top five players take <span class="hl">${fmt.pct(t5.po, 0)}</span> of its minutes, up from ${fmt.pct(t5.rs, 0)} in the regular season, and the single most-used player goes from ${fmt.num(t1.rs_min48, 1)} to ${fmt.num(t1.po_min48, 1)} minutes a game. That held for ${t5.teams_po_higher} team-seasons.`,
				pace: `Playoff games run about <span class="hl">${fmt.num(Math.abs(H.pace.diff), 1)} possessions slower</span> per 48 minutes; the playoffs were faster in only ${H.pace.seasons_po_higher} seasons.`,
				ortg: `Scoring efficiency barely changes: playoff offenses average ${fmt.num(H.ortg.po, 1)} points per 100 possessions against ${fmt.num(H.ortg.rs, 1)} in the regular season. What changes is who is on the floor.`
			};
			readout.innerHTML = txt[sel];
		};
		const redraw = responsive(el, draw);
		bindSeg(pick, (k) => { sel = k; redraw(); describe(); });
		describe();
	});

	viz('drip', () => {
		const root = $('#fig-drip');
		const D = readData('drip');
		if (!root || !D) return;
		const el = $('#drip-chart', root), readout = $('#drip-readout', root);
		const tip = makeTip(el);
		$('#drip-cap', root).textContent = 'Projections as quoted on the episode (DARKO did not have a quoted Curry figure; DRIP had Curry near 48 to 50 percent at times). Actual three-point percentages from NBA box scores. Bars show ±1 standard error of the actual rate.';
		const draw = (w) => {
			const P = D.players;
			const rowH = 76, m = { t: 30, r: 20, b: 34, l: w < 520 ? 90 : 130 };
			const h = m.t + m.b + P.length * rowH;
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'DRIP and DARKO three-point projections against what three players shot afterward');
			const x = d3.scaleLinear().domain([0.28, 0.52]).range([m.l, w - m.r]);
			gridY(svg, () => 0, m, w, [], () => '');
			axisX(svg, x, h - m.b + 2, [0.3, 0.35, 0.4, 0.45, 0.5], (d) => fmt.pct(d, 0));
			svg.selectAll('line.vg').data([0.3, 0.35, 0.4, 0.45, 0.5]).join('line').attr('class', 'vg').attr('x1', (d) => x(d)).attr('x2', (d) => x(d)).attr('y1', m.t - 6).attr('y2', h - m.b).attr('stroke', 'var(--grid)');
			const keys = [
				{ k: 'drip', label: 'DRIP projection', fill: 'var(--cool)', shape: 'diamond' },
				{ k: 'darko', label: 'DARKO projection', fill: 'var(--signal)', shape: 'diamond' },
				{ k: 'after', label: 'rest of 2021–22', fill: 'var(--ink)', shape: 'circle' },
				{ k: 'next', label: '2022–23', fill: 'none', shape: 'circle' }
			];
			svg.selectAll('g.k').data(keys).join((e) => { const g = e.append('g').attr('class', 'k'); g.append('path'); g.append('text'); return g; })
				.attr('transform', (d, i) => `translate(${m.l + i * Math.min(150, (w - m.l) / 4)},10)`)
				.each(function (d) {
					const g = d3.select(this);
					g.select('path').attr('d', d3.symbol(d.shape === 'diamond' ? d3.symbolDiamond : d3.symbolCircle, 70)()).attr('transform', 'translate(5,0)')
						.attr('fill', d.fill).attr('stroke', d.k === 'next' ? 'var(--ink)' : 'var(--surface)').attr('stroke-width', 1.5);
					g.select('text').attr('class', 'lbl').style('font-size', '11px').attr('x', 15).attr('dy', '0.33em').text(d.label);
				});
			const rows = svg.selectAll('g.pl').data(P, (p) => p.name).join((e) => { const g = e.append('g').attr('class', 'pl'); g.append('text').attr('class', 'n'); g.append('text').attr('class', 's'); return g; })
				.attr('transform', (p, i) => `translate(0,${m.t + i * rowH + rowH / 2})`);
			rows.select('text.n').attr('class', 'n lbl-strong').attr('x', m.l - 12).attr('y', -6).attr('text-anchor', 'end').text((p) => p.name.split(' ').slice(-1)[0]);
			rows.select('text.s').attr('class', 's lbl-mono').attr('x', m.l - 12).attr('y', 10).attr('text-anchor', 'end')
				.text((p) => `before: ${fmt.pct(p.before_jan26_2022.fg3_pct, 0)}`);
			rows.each(function (p) {
				const g = d3.select(this);
				g.selectAll('.dyn').remove();
				const marks = [];
				if (p.quoted.drip != null) marks.push({ k: 'drip', v: p.quoted.drip });
				if (p.quoted.darko != null) marks.push({ k: 'darko', v: p.quoted.darko });
				const after = p.jan26_to_end_2021_22;
				const next = p.season_2022_23;
				if (after && after.fg3a > 0) marks.push({ k: 'after', v: after.fg3_pct, se: after.se, n: after.fg3a });
				if (next && next.fg3a > 0) marks.push({ k: 'next', v: next.fg3_pct, se: next.se, n: next.fg3a });
				marks.filter((mk) => mk.se).forEach((mk) => {
					g.append('line').attr('class', 'dyn').attr('x1', x(mk.v - mk.se)).attr('x2', x(mk.v + mk.se)).attr('y1', mk.k === 'after' ? -4 : 8).attr('y2', mk.k === 'after' ? -4 : 8).attr('stroke', 'var(--ink-3)').attr('stroke-width', 1.2);
				});
				marks.forEach((mk) => {
					const kd = keys.find((k) => k.k === mk.k);
					g.append('path').attr('class', 'dyn').attr('d', d3.symbol(kd.shape === 'diamond' ? d3.symbolDiamond : d3.symbolCircle, 110)())
						.attr('transform', `translate(${x(Math.max(0.28, Math.min(0.52, mk.v)))},${mk.k === 'after' ? -4 : mk.k === 'next' ? 8 : 2})`)
						.attr('fill', kd.fill).attr('stroke', mk.k === 'next' ? 'var(--ink)' : 'var(--surface)').attr('stroke-width', 1.6)
						.on('pointerenter', (ev) => { const [px, py] = d3.pointer(ev, el); tip.show([{ cls: 'k', text: `${p.name}: ${kd.label}` }, { cls: 'v', text: fmt.pct(mk.v, 1) }].concat(mk.n ? [{ text: `${mk.n} attempts` }] : []), px, py); })
						.on('pointerleave', () => tip.hide());
				});
				if (!(after && after.fg3a > 0)) g.append('text').attr('class', 'dyn lbl-mono').attr('x', x(0.442)).attr('y', -14).attr('text-anchor', 'middle').text('never played again after Jan. 16');
				if (p.name.includes('Curry')) {
					g.append('rect').attr('class', 'dyn').attr('x', x(0.48)).attr('width', x(0.50) - x(0.48)).attr('y', -6).attr('height', 12).attr('rx', 6).attr('fill', 'var(--cool-wash)').attr('stroke', 'var(--cool)').attr('stroke-width', 1.2);
					g.append('text').attr('class', 'dyn lbl-mono').attr('x', x(0.49)).attr('y', -12).attr('text-anchor', 'middle').text('DRIP at times');
				}
			});
		};
		responsive(el, draw);
		const W = D.players.find((p) => p.name.includes('Wiggins')), C = D.players.find((p) => p.name.includes('Curry'));
		readout.innerHTML = `Neither system was clearly vindicated. Wiggins shot ${fmt.pct(W.jan26_to_end_2021_22.fg3_pct, 1)} the rest of that season, a little closer to DARKO's 36, then ${fmt.pct(W.season_2022_23.fg3_pct, 1)} the next season, closer to DRIP's 40; both gaps are within noise. Valentine never played again after mid-January, so that case can't be scored. Curry shot <span class="hl">${fmt.pct(C.jan26_to_end_2021_22.fg3_pct, 1)}</span> after the episode and ${fmt.pct(C.season_2022_23.fg3_pct, 1)} the season after, well short of the high-40s DRIP had at times projected.`;
	});

	viz('midwit', () => {
		const el = $('#midwit-illo');
		if (!el) return;
		const draw = (w) => {
			const narrow = w < 600;
			const h = narrow ? 360 : 352;
			const svg = svgFor(el, w, h);
			svg.attr('class', 'main illo').attr('aria-label', 'A bell curve: on the left a simple believer in the hot hand, in the middle a confident skeptic, on the right the believer again with better reasons');
			svg.selectAll('*').remove();
			const m = { l: 16, r: 16, b: narrow ? 46 : 58 };
			const x = d3.scaleLinear().domain([-3.2, 3.2]).range([m.l, w - m.r]);
			const top = narrow ? 175 : 160;
			const y = d3.scaleLinear().domain([0, 0.42]).range([h - m.b, top]);
			const xs = d3.range(-3.2, 3.21, 0.05);
			svg.append('path').attr('d', d3.area().x((v) => x(v)).y0(h - m.b).y1((v) => y(Math.exp(-v * v / 2) / Math.sqrt(2 * Math.PI))).curve(d3.curveBasis)(xs))
				.attr('fill', 'var(--paper-2)').attr('stroke', 'var(--ink-3)').attr('stroke-width', 1.5);
			svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', h - m.b).attr('y2', h - m.b).attr('stroke', 'var(--ink-3)');
			const people = [
				{ at: -2.3, says: 'Hot hand! Keep shooting.', tone: 'var(--cool)', sub: 'the fan' },
				{ at: 0, says: 'Shots are independent events. The hot hand is a fallacy.', tone: 'var(--ink-2)', sub: 'the confident middle' },
				{ at: 2.3, says: 'Hot hand. Keep shooting.', tone: 'var(--signal)', sub: 'players play hurt; the old studies counted wrong' }
			];
			people.forEach((p, i) => {
				const px = x(p.at);
				const py = y(Math.exp(-p.at * p.at / 2) / Math.sqrt(2 * Math.PI)) - 4;
				const g = svg.append('g').attr('transform', `translate(${px},${py})`);
				// an original stick figure: round head, simple body
				g.append('line').attr('x1', 0).attr('x2', 0).attr('y1', -26).attr('y2', -6).attr('stroke', 'var(--ink)').attr('stroke-width', 2.2).attr('stroke-linecap', 'round');
				g.append('line').attr('x1', 0).attr('x2', -7).attr('y1', -6).attr('y2', 4).attr('stroke', 'var(--ink)').attr('stroke-width', 2.2).attr('stroke-linecap', 'round');
				g.append('line').attr('x1', 0).attr('x2', 7).attr('y1', -6).attr('y2', 4).attr('stroke', 'var(--ink)').attr('stroke-width', 2.2).attr('stroke-linecap', 'round');
				g.append('line').attr('x1', -9).attr('x2', 9).attr('y1', -19).attr('y2', i === 1 ? -24 : -16).attr('stroke', 'var(--ink)').attr('stroke-width', 2.2).attr('stroke-linecap', 'round');
				g.append('circle').attr('cx', 0).attr('cy', -35).attr('r', 9).attr('fill', 'var(--surface)').attr('stroke', p.tone).attr('stroke-width', 2.5);
				if (i === 1) { g.append('line').attr('x1', -4).attr('x2', -1).attr('y1', -37).attr('y2', -37).attr('stroke', 'var(--ink)').attr('stroke-width', 1.5); g.append('line').attr('x1', 1).attr('x2', 4).attr('y1', -37).attr('y2', -37).attr('stroke', 'var(--ink)').attr('stroke-width', 1.5); }
				else { g.append('circle').attr('cx', -3).attr('cy', -36).attr('r', 1.2).attr('fill', 'var(--ink)'); g.append('circle').attr('cx', 3).attr('cy', -36).attr('r', 1.2).attr('fill', 'var(--ink)'); g.append('path').attr('d', 'M-3,-32 Q0,-29 3,-32').attr('fill', 'none').attr('stroke', 'var(--ink)').attr('stroke-width', 1.3); }
				// speech bubble
				const bw = narrow ? (i === 1 ? 150 : 108) : (i === 1 ? 210 : 150);
				const words = p.says.split(' '); const lines = []; let cur = '';
				const max = Math.floor(bw / 6.6);
				words.forEach((wd) => { if ((cur + ' ' + wd).trim().length > max) { lines.push(cur.trim()); cur = wd; } else cur += ' ' + wd; });
				lines.push(cur.trim());
				const bh = 16 + lines.length * 15;
				const bx = Math.max(-px + 4, Math.min(w - px - bw - 4, -bw / 2));
				const by = -58 - bh - (i === 1 ? (narrow ? 34 : 18) : 0);
				g.append('rect').attr('x', bx).attr('y', by).attr('width', bw).attr('height', bh).attr('rx', 10).attr('fill', 'var(--surface)').attr('stroke', p.tone).attr('stroke-width', 1.5);
				g.append('path').attr('d', `M-5,${by + bh} L0,${by + bh + 9} L5,${by + bh}`).attr('fill', 'var(--surface)').attr('stroke', p.tone).attr('stroke-width', 1.5);
				lines.forEach((ln, j) => g.append('text').attr('x', bx + bw / 2).attr('y', by + 20 + j * 15).attr('text-anchor', 'middle').attr('class', 'lbl-strong').style('font-size', '12px').text(ln));
				// the long caption on the right breaks after its semicolon, so it stays under its figure
				const sub = narrow ? [['the fan', 'the middle', 'better reasons'][i]] : p.sub.split(/(?<=;) /);
				sub.forEach((ln, j) => svg.append('text').attr('class', 'lbl-mono').attr('x', px).attr('y', h - m.b + 18 + j * 13).attr('text-anchor', 'middle').text(ln));
			});
			svg.append('text').attr('class', 'lbl-mono').attr('x', w / 2).attr('y', h - 6).attr('text-anchor', 'middle').text('how much you know about the hot-hand debate →');
		};
		responsive(el, draw);
	});

	viz('coins', () => {
		const root = $('#fig-coins');
		if (!root) return;
		const seqEl = $('#coin-seq', root), el = $('#coin-chart', root), readout = $('#coin-readout', root);
		const all16 = $('#coin-16', root);
		let n = 4, rng = makeRng(2026), history = [], last = null;
		// exact expectation of the per-sequence proportion for n flips (fair coin), by enumeration for small n
		const exact = (nn) => {
			if (nn > 16) return null;
			let sum = 0, cnt = 0;
			for (let mask = 0; mask < (1 << nn); mask++) {
				let after = 0, hits = 0;
				for (let i = 0; i < nn - 1; i++) if (mask >> i & 1) { after++; if (mask >> (i + 1) & 1) hits++; }
				if (after > 0) { sum += hits / after; cnt++; }
			}
			return sum / cnt;
		};
		const flip = () => {
			const seq = d3.range(n).map(() => (rng() < 0.5 ? 1 : 0));
			let after = 0, hits = 0;
			for (let i = 0; i < n - 1; i++) if (seq[i]) { after++; if (seq[i + 1]) hits++; }
			return { seq, p: after ? hits / after : null };
		};
		const drawSeq = (w) => {
			seqEl.replaceChildren();
			if (!last) { const p = document.createElement('p'); p.className = 'fig-sub'; p.textContent = 'Press “Flip one sequence” to start.'; seqEl.appendChild(p); return; }
			const svg = d3.select(seqEl).append('svg').attr('width', w).attr('height', 54).attr('viewBox', `0 0 ${w} 54`);
			const show = last.seq.slice(0, Math.min(n, 40));
			const step = Math.min(34, (w - 10) / show.length);
			show.forEach((v, i) => {
				const cx = 18 + i * step;
				const follows = i > 0 && show[i - 1] === 1;
				svg.append('circle').attr('cx', cx).attr('cy', 22).attr('r', Math.min(13, step / 2 - 2)).attr('fill', v ? 'var(--signal)' : 'var(--surface)').attr('stroke', v ? 'var(--signal)' : 'var(--ink-3)').attr('stroke-width', 1.5);
				if (step > 18) svg.append('text').attr('x', cx).attr('y', 26).attr('text-anchor', 'middle').attr('class', 'lbl-strong').style('font-size', '11px').style('fill', v ? '#fff' : 'var(--ink-2)').text(v ? 'H' : 'T');
				if (follows && i < n) svg.append('rect').attr('x', cx - step / 2 + 2).attr('y', 40).attr('width', step - 4).attr('height', 3).attr('rx', 1.5).attr('fill', 'var(--cool)');
			});
			svg.append('text').attr('class', 'lbl-mono').attr('x', 10).attr('y', 52).text(n > 40 ? 'first 40 of ' + n + ' flips' : '');
		};
		const draw = (w) => {
			const h = 200, m = { t: 14, r: 16, b: 30, l: 40 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Running average of the per-sequence proportion of heads after heads');
			const valid = history.filter((v) => v != null);
			const running = []; let s = 0;
			valid.forEach((v, i) => { s += v; running.push(s / (i + 1)); });
			const N = Math.max(10, running.length);
			const x = d3.scaleLinear().domain([1, N]).range([m.l, w - m.r]);
			const y = d3.scaleLinear().domain([0.25, 0.65]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, [0.3, 0.4, 0.5, 0.6], (d) => fmt.pct(d, 0));
			svg.selectAll('line.half').data([0.5]).join('line').attr('class', 'half').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(0.5)).attr('y2', y(0.5)).attr('stroke', 'var(--cool)').attr('stroke-width', 1.5);
			svg.selectAll('text.halfl').data([0]).join('text').attr('class', 'halfl lbl-mono lbl-halo').attr('x', w - m.r).attr('y', y(0.5) - 6).attr('text-anchor', 'end').text('what you expect: 50%');
			const ex = exact(n);
			svg.selectAll('line.ex').data(ex != null ? [ex] : []).join('line').attr('class', 'ex').attr('x1', m.l).attr('x2', w - m.r).attr('y1', (d) => y(d)).attr('y2', (d) => y(d)).attr('stroke', 'var(--signal)').attr('stroke-width', 1.5);
			svg.selectAll('text.exl').data(ex != null ? [ex] : []).join('text').attr('class', 'exl lbl-mono lbl-halo').attr('x', w - m.r).attr('y', (d) => y(d) + 14).attr('text-anchor', 'end').text((d) => 'what this way of counting gives: ' + fmt.pct(d, 1));
			axisX(svg, x, h - m.b, x.ticks(4).filter((t) => t >= 1 && Number.isInteger(t)), (d) => fmt.int(d));
			svg.selectAll('text.xu').data([0]).join('text').attr('class', 'xu lbl-mono').attr('x', m.l).attr('y', h - 2).text('sequences flipped');
			svg.selectAll('path.signal-line').data([0]).join('path').attr('class', 'signal-line').attr('d', running.length ? d3.line().x((d, i) => x(i + 1)).y((d) => y(d))(running) : null);
		};
		const describe = () => {
			const valid = history.filter((v) => v != null);
			const avg = valid.length ? d3.mean(valid) : null;
			const ex = exact(n);
			let txt = '';
			if (last) txt += last.p == null ? 'This sequence had no heads before the last flip, so it is skipped. ' : `In this sequence, <b>${fmt.pct(last.p, 0)}</b> of the flips after a heads were heads. `;
			if (valid.length) txt += `Averaged over ${fmt.int(valid.length)} sequences: <span class="hl">${fmt.pct(avg, 1)}</span>${ex != null ? `, heading toward ${fmt.pct(ex, 1)}` : ''}. `;
			txt += n <= 10
				? 'The coin has no memory, yet short sequences make heads look streak-averse. A shooter with no hot hand would look cold after makes, so a study that finds “no difference” is actually hiding a hot hand.'
				: 'With long sequences the bias shrinks toward zero, which is why it matters most for short streaks within a game.';
			readout.innerHTML = txt;
		};
		// "Why 40.5%?": every four-flip sequence, its share of heads after heads, and the average of the
		// fourteen that count. Shown only while four flips are selected.
		const fill16 = () => {
			const holder = $('.tv', all16);
			const grid = document.createElement('div');
			grid.className = 'seq16';
			let sum = 0, cnt = 0;
			for (let k = 15; k >= 0; k--) {
				const seq = [3, 2, 1, 0].map((b) => (k >> b) & 1);
				let after = 0, hits = 0;
				for (let i = 0; i < 3; i++) if (seq[i]) { after++; if (seq[i + 1]) hits++; }
				const cell = document.createElement('div');
				cell.className = 'seq16-cell' + (after ? '' : ' skipped');
				const flips = document.createElement('span');
				flips.className = 'seq16-flips';
				seq.forEach((v) => { const b = document.createElement('b'); b.className = v ? 'h' : 't'; b.textContent = v ? 'H' : 'T'; flips.appendChild(b); });
				const val = document.createElement('span');
				val.className = 'seq16-val';
				val.textContent = after ? fmt.pct(hits / after, 0) : 'skipped';
				cell.append(flips, val);
				grid.appendChild(cell);
				if (after) { sum += hits / after; cnt++; }
			}
			const note = document.createElement('p');
			note.className = 'seq16-note';
			note.textContent = `Each sequence is equally likely. Two have no heads before the last flip and are skipped; the average of the other ${cnt} is ${fmt.pct(sum / cnt, 1)}, not 50%. Sequences full of heads hold many flips after a heads but count only once each, so the streaky ones are underweighted.`;
			holder.replaceChildren(grid, note);
		};
		fill16();
		const show16 = () => { all16.hidden = n !== 4; };
		const redrawSeq = responsive(seqEl, drawSeq);
		const redraw = responsive(el, draw);
		const update = () => { redrawSeq(); redraw(); describe(); };
		$('#coin-1', root).addEventListener('click', () => { last = flip(); history.push(last.p); update(); });
		$('#coin-100', root).addEventListener('click', () => { for (let i = 0; i < 1000; i++) { last = flip(); history.push(last.p); } update(); });
		$('#coin-reset', root).addEventListener('click', () => { history = []; last = null; update(); });
		bindSeg($('#coin-n', root), (v) => { n = +v; history = []; last = null; show16(); update(); });
		show16();
		// open in a realistic working state: a few hundred sequences already flipped
		for (let i = 0; i < 400; i++) { last = flip(); history.push(last.p); }
		update();
	});

	/* The hot hand in NBA games: raw gap, the gap pure chance produces, and the difference. */
	viz('hothand', () => {
		const root = $('#fig-hothand');
		const HH = readData('hothand');
		if (!root || !HH) return;
		const el = $('#hothand-chart', root), readout = $('#hh-readout', root);
		const tip = makeTip(el);
		const k1 = HH.pooled.k1, k3 = HH.pooled.k3, C = HH.curry, T20 = HH.top20;
		const pp = (v) => v * 100;
		const rows = [
			{ k: 'k1', t: 'After a make', s: `${fmt.pct(k1.p_make_after_make, 1)} after a make · ${fmt.pct(k1.p_make_after_miss, 1)} after a miss`, naive: k1.d_naive, nul: k1.d_null_mc, corr: k1.corrected, ci: k1.ci95, n: k1.pairs_after_make },
			{ k: 'k3', t: 'After three straight makes', s: `${fmt.pct(k3.p_make_after_make, 1)} after 3 makes · ${fmt.pct(k3.p_make_after_miss, 1)} after 3 misses`, naive: k3.d_naive, nul: k3.d_null_mc, corr: k3.corrected, ci: k3.ci95, n: k3.pairs_after_make },
			{ k: 'curry', t: 'Stephen Curry, after a make', s: `${fmt.pct(C.p_after_make, 1)} after a make · ${fmt.pct(C.p_after_miss, 1)} after a miss`, naive: C.d_naive, nul: C.d_null, corr: C.corrected, ci: C.ci95, n: C.fg3a }
		];
		$('#hh-cap', root).textContent = `${fmt.int(k1.shots)} three-point attempts in regular-season games, 1996–97 through 2025–26, each player's shots taken in game order. The chance baseline shuffles each player's makes and misses within each game 10,000 times, which keeps every game's shooting percentage but destroys any streakiness. Intervals are 95%. Play-by-play: the NBA's feed from 2019–20 on, Basketball-Reference before that.`;
		const draw = (w) => {
			const narrow = w < 600;
			const rowH = narrow ? 92 : 74;
			const svg = svgFor(el, w, 10);
			const labelW = Math.max(textWidth(svg, rows.map((r) => r.t), 'lbl-strong', '12.5px'), textWidth(svg, rows.map((r) => r.s), 'lbl-mono', '10.5px'));
			const m = { t: 12, r: 70, b: 36, l: narrow ? 16 : Math.min(w * 0.46, Math.ceil(labelW) + 30) };
			const h = m.t + m.b + rows.length * rowH;
			svg.attr('viewBox', `0 0 ${w} ${h}`).attr('height', h);
			svg.attr('aria-label', 'Hot-hand gaps in NBA three-point shooting: raw, chance-only and corrected, after one make, after three makes, and for Stephen Curry');
			const x = d3.scaleLinear().domain([-4.5, 2.5]).range([m.l, w - m.r]);
			const ticks = [-4, -3, -2, -1, 0, 1, 2];
			svg.selectAll('line.vg').data(ticks).join('line').attr('class', 'vg').attr('x1', (d) => x(d)).attr('x2', (d) => x(d))
				.attr('y1', m.t).attr('y2', h - m.b).attr('stroke', (d) => (d === 0 ? 'var(--ink-3)' : 'var(--grid)'));
			axisX(svg, x, h - m.b, ticks, (d) => (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d));
			svg.selectAll('text.xu').data([0]).join('text').attr('class', 'xu lbl-mono').attr('x', w - m.r).attr('y', h - 2).attr('text-anchor', 'end').text('percentage points');
			const g = svg.selectAll('g.hr').data(rows, (r) => r.k).join((e) => {
				const gg = e.append('g').attr('class', 'hr');
				gg.append('text').attr('class', 't'); gg.append('text').attr('class', 's');
				gg.append('line').attr('class', 'link'); gg.append('circle').attr('class', 'nul'); gg.append('circle').attr('class', 'naive');
				gg.append('line').attr('class', 'ci'); gg.append('circle').attr('class', 'corr'); gg.append('text').attr('class', 'cv');
				gg.append('rect').attr('class', 'hit');
				return gg;
			}).attr('transform', (r, i) => `translate(0,${m.t + i * rowH})`);
			const y1 = narrow ? 52 : 26, y2 = y1 + 18;
			g.select('text.t').attr('class', 't lbl-strong').attr('x', narrow ? m.l : m.l - 16).attr('y', narrow ? 14 : y1 - 2).attr('text-anchor', narrow ? 'start' : 'end').text((r) => r.t);
			g.select('text.s').attr('class', 's lbl-mono').attr('x', narrow ? m.l : m.l - 16).attr('y', narrow ? 30 : y1 + 14).attr('text-anchor', narrow ? 'start' : 'end').text((r) => r.s);
			g.select('line.link').attr('x1', (r) => x(pp(r.nul))).attr('x2', (r) => x(pp(r.naive))).attr('y1', y1).attr('y2', y1).attr('stroke', 'var(--noise)').attr('stroke-width', 1.5);
			g.select('circle.nul').attr('cx', (r) => x(pp(r.nul))).attr('cy', y1).attr('r', 5).attr('fill', 'var(--surface)').attr('stroke', 'var(--noise)').attr('stroke-width', 2);
			g.select('circle.naive').attr('cx', (r) => x(pp(r.naive))).attr('cy', y1).attr('r', 5).attr('fill', 'var(--noise)');
			g.select('line.ci').attr('x1', (r) => x(pp(r.ci[0]))).attr('x2', (r) => x(pp(r.ci[1]))).attr('y1', y2).attr('y2', y2).attr('stroke', 'var(--signal)').attr('stroke-width', 3).attr('stroke-linecap', 'round').attr('opacity', 0.55);
			g.select('circle.corr').attr('cx', (r) => x(pp(r.corr))).attr('cy', y2).attr('r', 6).attr('fill', 'var(--signal)').attr('stroke', 'var(--surface)').attr('stroke-width', 2);
			g.select('text.cv').attr('class', 'cv lbl-strong lbl-halo').attr('x', (r) => x(pp(r.ci[1])) + 8).attr('y', y2).attr('dy', '0.33em')
				.text((r) => `${fmt.signed(pp(r.corr), 1)} pts`);
			g.select('rect.hit').attr('x', 0).attr('y', 0).attr('width', w).attr('height', rowH).attr('fill', 'transparent')
				.on('pointermove', (ev, r) => {
					const [px, py] = d3.pointer(ev, el);
					tip.show([{ cls: 'k', text: r.t }, { cls: 'v', text: `Hot hand, corrected: ${fmt.signed(pp(r.corr), 2)} pts` },
						{ text: `Raw gap ${fmt.signed(pp(r.naive), 2)}; chance alone ${fmt.signed(pp(r.nul), 2)}` },
						{ text: `95% interval ${fmt.signed(pp(r.ci[0]), 2)} to ${fmt.signed(pp(r.ci[1]), 2)}` }], px, py);
				}).on('pointerleave', () => tip.hide());
		};
		responsive(el, draw);
		readout.innerHTML = `After a single make, shooters make threes ${fmt.num(Math.abs(pp(k1.d_naive)), 1)} points less often than after a miss; chance alone accounts for ${fmt.num(Math.abs(pp(k1.d_null_mc)), 1)} of that, leaving a slight cold hand of ${fmt.signed(pp(k1.corrected), 1)}. ` +
			`After three straight makes, chance should push the gap to ${fmt.signed(pp(k3.d_null_mc), 1)}, yet shooters came in at ${fmt.signed(pp(k3.d_naive), 1)}: a warm hand of <span class="hl">${fmt.signed(pp(k3.corrected), 1)} points</span>, ${fmt.num(k3.z_vs_null, 1)} standard errors from zero. ` +
			`Curry runs the other way: a cold hand of ${fmt.signed(pp(C.corrected), 1)} after a make, consistent with a shooter who takes harder shots when he feels hot. Among the 20 highest-volume shooters, ${T20.corrected_positive} show a warm hand after a make, and only ${T20.ci_excludes_zero} are clearly different from zero either way.`;
	});

	/* ── viz-12-judgment.js ── */
	/* Act V: Şengün, the 2021 class, a lineup builder, offense against defense. */
	viz('sengun', () => {
		const root = $('#fig-sengun');
		const D = readData('sengun');
		if (!root || !D) return;
		const el = $('#sengun-chart', root), readout = $('#sengun-readout', root);
		const tip = makeTip(el);
		const epoch = new Date(D.epoch + 'T12:00:00');
		const dateOf = (d) => new Date(epoch.getTime() + d * 86400000);
		const rows = D.rows.map((r) => ({ t: dateOf(r[0]), dpm: r[1], o: r[2], dd: r[3], age: r[4], played: r[5], phase: r[6] }));
		const episode = new Date(D.episode + 'T12:00:00');
		const H = D.headline;
		const zero = rows.find((r) => r.played && r.dpm >= 0);
		const endRow = rows.filter((r) => r.t < new Date('2026-07-01T12:00:00')).at(-1);
		$('#sengun-sub', root).textContent = `Pregame DPM before every game, from the debut through ${fmt.date(rows[rows.length - 1].t)}. Dots are games played.`;
		$('#sengun-cap', root).textContent = "DPM values are retrospective: today's model replayed through history, not ratings published at the time. DARKO's projected peak value, which I cited on the episode, is a separate long-range model and is not shown.";
		const draw = (w) => {
			const h = w < 520 ? 260 : 300, m = { t: 22, r: 18, b: 30, l: 38 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', "Alperen Şengün's DPM from 2021 to 2026");
			const x = d3.scaleTime().domain(d3.extent(rows, (r) => r.t)).range([m.l, w - m.r]);
			const [lo, hi] = d3.extent(rows, (r) => r.dpm);
			const y = d3.scaleLinear().domain([Math.min(-3.5, Math.floor(lo) - 0.5), Math.max(3.5, Math.ceil(hi) + 0.5)]).range([h - m.b, m.t]);
			gridY(svg, y, m, w, d3.range(Math.ceil(y.domain()[0]), Math.floor(y.domain()[1]) + 1), (d) => (d > 0 ? '+' : '') + d);
			zeroLine(svg, y, m, w);
			axisX(svg, x, h - m.b, [2022, 2023, 2024, 2025, 2026].map((yy) => new Date(yy + '-01-01T12:00:00')), (d) => d.getFullYear());
			svg.selectAll('line.ep').data([0]).join('line').attr('class', 'ep').attr('x1', x(episode)).attr('x2', x(episode)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', 'var(--cool)').attr('stroke-width', 1.5);
			svg.selectAll('text.epl').data([0]).join('text').attr('class', 'epl lbl-mono lbl-halo').attr('x', x(episode) + 6).attr('y', m.t + 10).text('the episode');
			const line = d3.line().x((r) => x(r.t)).y((r) => y(r.dpm)).curve(d3.curveMonotoneX);
			svg.selectAll('path.signal-line').data([0]).join('path').attr('class', 'signal-line').attr('d', line(rows));
			svg.selectAll('circle.g').data(rows.filter((r) => r.played)).join('circle').attr('class', 'g').attr('cx', (r) => x(r.t)).attr('cy', (r) => y(r.dpm)).attr('r', 1.9).attr('fill', 'var(--signal)').attr('opacity', 0.6);
			const epRow = rows.reduce((a, b) => (Math.abs(b.t - episode) < Math.abs(a.t - episode) ? b : a));
			const marks = [
				{ r: epRow, t: `${fmt.signed(H.sengun_jan2022.dpm, 2)} · ${fmt.ord(H.sengun_jan2022.rank)} of ${H.sengun_jan2022.of} in the class`, a: 'start', dx: 8, dy: -12 },
				zero && { r: zero, t: `first above zero: ${fmt.month(zero.t)}`, a: 'start', dx: 8, dy: 20 },
				endRow && { r: endRow, t: `end of 2025–26: ${fmt.signed(H.sengun_outcome.dpm, 2)} · ${fmt.ord(H.sengun_outcome.rank)}`, a: 'end', dx: -8, dy: 22 }
			].filter(Boolean);
			svg.selectAll('g.mk').data(marks).join((e) => { const g = e.append('g').attr('class', 'mk'); g.append('circle'); g.append('text'); return g; }).each(function (mk) {
				const g = d3.select(this);
				g.select('circle').attr('cx', x(mk.r.t)).attr('cy', y(mk.r.dpm)).attr('r', 5.5).attr('fill', 'var(--ink)').attr('stroke', 'var(--surface)').attr('stroke-width', 2);
				g.select('text').attr('class', 'lbl-strong lbl-halo').attr('x', x(mk.r.t) + mk.dx).attr('y', y(mk.r.dpm) + mk.dy).attr('text-anchor', mk.a).text(mk.t);
			});
			hitRect(svg, m, w, h).on('pointermove', (ev) => {
				const [px, py] = d3.pointer(ev, svg.node());
				const dt = x.invert(px);
				const r = rows.reduce((a, b) => (Math.abs(b.t - dt) < Math.abs(a.t - dt) ? b : a));
				tip.show([{ cls: 'k', text: fmt.date(r.t) + ` · age ${fmt.num(r.age, 1)}` }, { cls: 'v', text: 'DPM ' + fmt.signed(r.dpm, 2) }, { text: `offense ${fmt.signed(r.o, 1)}, defense ${fmt.signed(r.dd, 1)}` }], px, py);
			}).on('pointerleave', () => tip.hide());
		};
		responsive(el, draw);
		const peak = rows.filter((r) => r.t < episode).reduce((a, b) => (b.dpm > a.dpm ? b : a));
		const toZero = zero ? rows.filter((r) => r.played && r.t < zero.t).length : null;
		const now = rows[rows.length - 1];
		readout.innerHTML = `Replayed with today's model, the rookie season looks much cooler than the version I described on the show. Şengün started at ${fmt.signed(rows[0].dpm, 1)} and never got above <b>${fmt.signed(peak.dpm, 1)}</b> before the episode; that day the rating was ${fmt.signed(H.sengun_jan2022.dpm, 2)}, ${fmt.ord(H.sengun_jan2022.rank)} of ${H.sengun_jan2022.of} in the class.` +
			(zero ? ` It took ${toZero} games, until ${fmt.month(zero.t)}, to reach zero.` : '') +
			` By the end of 2025–26 it was <span class="hl">${fmt.signed(H.sengun_outcome.dpm, 2)}</span>, ${fmt.ordWord(H.sengun_outcome.rank)} in the class, and in ${fmt.month(now.t)} it stands at ${fmt.signed(now.dpm, 1)}.`;
	});

	viz('class', () => {
		const root = $('#fig-class');
		const D = readData('sengun');
		if (!root || !D) return;
		const el = $('#class-chart', root), readout = $('#class-readout', root);
		const tip = makeTip(el);
		const C = D.class.filter((c) => c.jan && c.outcome != null);
		$('#class-cap', root).textContent = "DPM values are retrospective: today's model replayed through history. January 2022 is each player's last pregame rating on or before the episode date; the end point is the last 2025–26 rating, or the last available for players out of the league. All 30 first-round picks plus seven second-rounders and undrafted players.";
		const named = new Set(['Alperen Şengün', 'Cade Cunningham', 'Evan Mobley', 'Scottie Barnes', 'Jalen Suggs', 'Herbert Jones', 'Chris Duarte', 'Quentin Grimes', 'Usman Garuba', 'Austin Reaves', 'Jalen Johnson', 'Jalen Green', 'Franz Wagner']);
		// Rookie age on the January side for the three players the age argument turns on.
		const AGED = new Set(['Alperen Şengün', 'Cade Cunningham', 'Chris Duarte']);
		const short = (n, narrow) => (narrow ? n.split(' ').slice(-1)[0].replace('III', '') : n);
		const leftText = (c, narrow) => `${short(c.name, narrow)}${AGED.has(c.name) ? (narrow ? ` (${fmt.num(c.jan.age, 1)})` : ` (age ${fmt.num(c.jan.age, 1)})`) : ''} ${fmt.signed(c.jan.dpm, 1)}`;
		let hover = null;
		const draw = (w) => {
			const narrow = w < 600;
			const svg = svgFor(el, w, 10);
			const side = (txts) => Math.ceil(textWidth(svg, txts, 'lbl', '11px')) + 14;
			const shown = C.filter((c) => named.has(c.name));
			const h = narrow ? 420 : 460, m = {
				t: 30, b: 16,
				l: Math.min(w * 0.36, Math.max(narrow ? 96 : 150, side(shown.map((c) => leftText(c, narrow))))),
				r: Math.min(w * 0.3, Math.max(narrow ? 96 : 150, side(shown.map((c) => `${short(c.name, narrow)} ${fmt.signed(c.outcome, 1)}`))))
			};
			svg.attr('viewBox', `0 0 ${w} ${h}`).attr('height', h);
			svg.attr('aria-label', 'Slope chart of 2021 draft class DPM: January 2022 against 2025-26');
			const vals = C.flatMap((c) => [c.jan.dpm, c.outcome]);
			const y = d3.scaleLinear().domain([Math.min(-3.6, d3.min(vals) - 0.3), Math.max(4.2, d3.max(vals) + 0.3)]).range([h - m.b, m.t]);
			const xl = m.l, xr = w - m.r;
			svg.selectAll('text.hd').data([{ x: xl, t: 'January 2022', a: 'middle' }, { x: xr, t: 'End of 2025–26', a: 'middle' }]).join('text').attr('class', 'hd lbl-mono').attr('x', (d) => d.x).attr('y', 14).attr('text-anchor', (d) => d.a).text((d) => d.t);
			[xl, xr].forEach((xx, i) => svg.selectAll('line.ax' + i).data([0]).join('line').attr('class', 'ax' + i).attr('x1', xx).attr('x2', xx).attr('y1', m.t - 6).attr('y2', h - m.b).attr('stroke', 'var(--rule)'));
			const zeroY = y(0);
			svg.selectAll('line.z').data([0]).join('line').attr('class', 'z').attr('x1', xl).attr('x2', xr).attr('y1', zeroY).attr('y2', zeroY).attr('stroke', 'var(--grid)');
			svg.selectAll('text.zl').data([0]).join('text').attr('class', 'zl lbl-mono lbl-halo').attr('x', (xl + xr) / 2).attr('y', zeroY - 5).attr('text-anchor', 'middle').text('average NBA player = 0');
			const isSen = (c) => c.name === 'Alperen Şengün';
			const order = C.slice().sort((a, b) => (isSen(a) || a.name === hover) - (isSen(b) || b.name === hover));
			svg.selectAll('line.sl').data(order, (c) => c.name).join('line').attr('class', 'sl')
				.attr('x1', xl).attr('x2', xr).attr('y1', (c) => y(c.jan.dpm)).attr('y2', (c) => y(c.outcome))
				.attr('stroke', (c) => (isSen(c) ? 'var(--signal)' : c.name === hover ? 'var(--cool)' : named.has(c.name) ? 'var(--ink-3)' : 'var(--noise-soft)'))
				.attr('stroke-width', (c) => (isSen(c) || c.name === hover ? 3 : named.has(c.name) ? 1.6 : 1.1))
				.raise();
			svg.selectAll('line.sl').filter((c) => isSen(c) || c.name === hover).raise();
			// dots
			const ends = order.flatMap((c) => [{ c, x: xl, v: c.jan.dpm }, { c, x: xr, v: c.outcome }]);
			svg.selectAll('circle.e').data(ends).join('circle').attr('class', 'e').attr('cx', (d) => d.x).attr('cy', (d) => y(d.v)).attr('r', (d) => (isSen(d.c) || d.c.name === hover ? 4.5 : 2.6))
				.attr('fill', (d) => (isSen(d.c) ? 'var(--signal)' : d.c.name === hover ? 'var(--cool)' : 'var(--ink-3)'));
			// labels with simple collision avoidance
			const place = (items, side) => {
				const sorted = items.slice().sort((a, b) => a.y - b.y);
				for (let i = 1; i < sorted.length; i++) if (sorted[i].y - sorted[i - 1].y < 12) sorted[i].y = sorted[i - 1].y + 12;
				return sorted.map((s) => ({ ...s, side }));
			};
			const show = (c) => named.has(c.name) || c.name === hover;
			const lefts = place(C.filter(show).map((c) => ({ c, y: y(c.jan.dpm) })), 'l');
			const rights = place(C.filter(show).map((c) => ({ c, y: y(c.outcome) })), 'r');
			const labels = lefts.concat(rights);
			svg.selectAll('text.lb').data(labels, (d) => d.side + d.c.name).join('text').attr('class', (d) => 'lb ' + (isSen(d.c) || d.c.name === hover ? 'lbl-strong' : 'lbl'))
				.attr('x', (d) => (d.side === 'l' ? xl - 8 : xr + 8)).attr('y', (d) => d.y).attr('dy', '0.33em').attr('text-anchor', (d) => (d.side === 'l' ? 'end' : 'start'))
				.style('font-size', '11px')
				.text((d) => (d.side === 'l' ? leftText(d.c, narrow) : `${short(d.c.name, narrow)} ${fmt.signed(d.c.outcome, 1)}`));
			// hover targets: fat invisible lines
			svg.selectAll('line.hitl').data(C, (c) => c.name).join('line').attr('class', 'hitl').attr('x1', xl).attr('x2', xr).attr('y1', (c) => y(c.jan.dpm)).attr('y2', (c) => y(c.outcome))
				.attr('stroke', 'transparent').attr('stroke-width', 9)
				.on('pointerenter', (ev, c) => {
					hover = c.name; draw(w); clampTexts(el);
					const [px, py] = d3.pointer(ev, el);
					tip.show([{ cls: 'k', text: `${c.name}${c.pick ? ' · pick ' + c.pick : ' · undrafted'} · age ${fmt.num(c.jan.age, 1)} as a rookie` }, { cls: 'v', text: `${fmt.signed(c.jan.dpm, 2)} → ${fmt.signed(c.outcome, 2)}` }, { text: `class rank ${c.rj} → ${c.ro}` }], px, py);
				})
				.on('pointerleave', () => { hover = null; tip.hide(); draw(w); clampTexts(el); });
		};
		responsive(el, draw);
		const K = D.headline.correlations;
		const who = (n) => C.find((c) => c.name === n);
		const fw = who('Franz Wagner'), cade = who('Cade Cunningham'), sen = who('Alperen Şengün'), duarte = who('Chris Duarte');
		const jan = K.spearman_jan2022_dpm_vs_outcome_dpm, pick = K.spearman_pick_vs_outcome_dpm;
		readout.innerHTML = `As a forecast of how the class would turn out, January DPM ${jan > pick ? 'did better than' : 'did no better than'} draft position: a rank correlation of <span class="hl">${fmt.num(jan, 2)}</span> with ratings at the end of 2025–26, against ${fmt.num(pick, 2)} for where players were picked. Franz Wagner was already ${fmt.ordWord(fw.rj)} in January and finished ${fmt.ordWord(fw.ro)}. The misses run both ways, and age explains much of the pattern: Cade Cunningham, ${Math.floor(cade.jan.age)} as a rookie, climbed from ${fmt.ordWord(cade.rj)} to ${fmt.ordWord(cade.ro)}, and Şengün, ${Math.floor(sen.jan.age)}, from ${fmt.ordWord(sen.rj)} to ${fmt.ordWord(sen.ro)}, while Chris Duarte, already ${Math.floor(duarte.jan.age)}, went from ${fmt.ordWord(duarte.rj)} to out of the league. DPM measures how good a player is now. Projecting how a 19- or 20-year-old will develop is a different problem, which is why DARKO's peak projections lean on age, and why I wanted the Turkish league numbers.`;
		tableView($('details.table-view', root), ['Player', 'Pick', 'Jan 2022 DPM', 'Rank', 'Today', 'Rank'],
			C.slice().sort((a, b) => a.ro - b.ro).map((c) => [c.name, c.pick || 'undrafted', fmt.signed(c.jan.dpm, 2), c.rj, fmt.signed(c.outcome, 2), c.ro]));
	});

	viz('lineup', () => {
		const root = $('#fig-lineup');
		if (!root) return;
		const holder = $('#lineup-sliders', root), el = $('#lineup-chart', root), readout = $('#lineup-readout', root);
		const W = [1.5, 1.3, 1.0, 1.0, 1.0];
		// The last three are illustrative archetypes, not real lineups.
		const presets = {
			star: [10, 0, 0, 0, 0], even: [2, 2, 2, 2, 2], duo: [6, 4, 0, 0, 0],
			helio: [7.5, 0.5, 0, -0.5, -1], big3: [5, 4, 3, -1.5, -2], deep: [2.5, 2, 2, 1.5, 1]
		};
		let vals = presets.star.slice();
		const inputs = vals.map((v, i) => {
			const wrap = document.createElement('div'); wrap.className = 'control';
			const lab = document.createElement('label'); lab.setAttribute('for', 'lu-' + i);
			lab.textContent = 'Player ' + (i + 1) + ' ';
			const out = document.createElement('output'); lab.appendChild(out);
			const inp = document.createElement('input'); inp.type = 'range'; inp.id = 'lu-' + i; inp.min = -4; inp.max = 10; inp.step = 0.5; inp.value = v;
			wrap.append(lab, inp); holder.appendChild(wrap);
			bindRange(inp, (nv) => { vals[i] = nv; $$('#lineup-presets button').forEach((b) => b.setAttribute('aria-pressed', 'false')); update(); });
			return { inp, out };
		});
		const weighted = (arr) => arr.slice().sort((a, b) => b - a).reduce((s, v, i) => s + v * W[i], 0);
		const hhi = (arr) => { const pos = arr.map((v) => v + 2); const tot = d3.sum(pos); return tot > 0 ? d3.sum(pos, (p) => (p / tot) ** 2) * 10000 : 0; };
		const draw = (w) => {
			const sorted = vals.slice().sort((a, b) => b - a);
			const h = 220, m = { t: 14, r: 14, b: 40, l: 30 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'The five players sorted by value, with the weight each gets in the rank-weighted lineup value');
			const x = d3.scaleBand().domain(d3.range(5)).range([m.l, w - m.r]).paddingInner(0.3);
			const y = d3.scaleLinear().domain([-4, 20]).range([h - m.b, m.t]); // headroom above the +15 a 1.5× star can reach
			gridY(svg, y, m, w, [0, 5, 10, 15, 20], (d) => (d > 0 ? '+' : '') + d);
			zeroLine(svg, y, m, w);
			const bw = Math.min(26, x.bandwidth());
			svg.selectAll('rect.raw').data(sorted).join('rect').attr('class', 'raw').attr('x', (d, i) => x(i) + x.bandwidth() / 2 - bw).attr('width', bw - 2)
				.attr('y', (d) => y(Math.max(0, d))).attr('height', (d) => Math.abs(y(d) - y(0))).attr('rx', 2).attr('fill', 'var(--noise-soft)');
			svg.selectAll('rect.wt').data(sorted).join('rect').attr('class', 'wt').attr('x', (d, i) => x(i) + x.bandwidth() / 2 + 1).attr('width', bw - 2)
				.attr('y', (d, i) => y(Math.max(0, d * W[i]))).attr('height', (d, i) => Math.abs(y(d * W[i]) - y(0))).attr('rx', 2).attr('fill', 'var(--signal)');
			svg.selectAll('text.wl').data(sorted).join('text').attr('class', 'wl lbl-mono').attr('x', (d, i) => x(i) + x.bandwidth() / 2).attr('y', h - m.b + 16).attr('text-anchor', 'middle').text((d, i) => ['best', '2nd', '3rd', '4th', '5th'][i] + ' ×' + W[i]);
			svg.selectAll('text.wl2').data([0]).join('text').attr('class', 'wl2 lbl-mono').attr('x', m.l).attr('y', h - 4).text('grey: value as is · orange: rank-weighted');
		};
		const redraw = responsive(el, draw);
		function update() {
			inputs.forEach((o, i) => { o.inp.value = vals[i]; paintRange(o.inp); o.out.textContent = fmt.signed(vals[i], 1); });
			const sum = d3.sum(vals), wsum = weighted(vals), h = hhi(vals);
			const star = weighted(presets.star), even = weighted(presets.even);
			readout.innerHTML = `Plain sum: <b>${fmt.signed(sum, 1)}</b>. Rank-weighted: <span class="hl">${fmt.signed(wsum, 1)}</span>. Concentration (HHI): ${fmt.int(h)} ${h > 2500 ? '(highly concentrated)' : h > 1500 ? '(moderately concentrated)' : '(unconcentrated)'}. With the same +10 total, one star and four average players score ${fmt.signed(star, 1)}, five +2s only ${fmt.signed(even, 1)}.`;
			redraw();
		}
		bindSeg($('#lineup-presets', root), (k) => { vals = presets[k].slice(); update(); });
		update();
	});

	viz('od', () => {
		const root = $('#fig-od');
		const D = readData('od');
		if (!root || !D) return;
		const el = $('#od-chart', root), readout = $('#od-readout', root), pick = $('#od-pick', root);
		const tip = makeTip(el);
		const names = ['Ja Morant', 'Kawhi Leonard', 'Russell Westbrook', 'Jakob Poeltl', 'Isaiah Hartenstein'];
		let sel = 'Ja Morant';
		segButtons(pick, names.map((n) => ({ k: n, label: n.split(' ').slice(-1)[0] })), sel);
		const epoch = new Date(D.epoch + 'T12:00:00');
		const dateOf = (d) => new Date(epoch.getTime() + d * 86400000);
		const episode = new Date('2022-01-26T12:00:00');
		$('#od-cap', root).textContent = "DPM values are retrospective: today's model replayed through history, so they differ from the numbers quoted on the episode (I cited Morant at about +4 on offense and −2 on defense). Weekly values.";
		const draw = (w) => {
			const P = D.players.find((p) => p.name === sel);
			const pts = P.weekly.d.map((d, i) => ({ t: dateOf(d), o: P.weekly.odpm[i], dd: P.weekly.ddpm[i] }));
			const h = w < 520 ? 240 : 270, m = { t: 16, r: 100, b: 30, l: 36 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', `${sel}: offensive and defensive DPM over time`);
			const x = d3.scaleTime().domain(d3.extent(pts, (p) => p.t)).range([m.l, w - m.r]);
			const ext = d3.extent(pts.flatMap((p) => [p.o, p.dd]));
			const y = d3.scaleLinear().domain([Math.min(-3, ext[0]), Math.max(4, ext[1])]).range([h - m.b, m.t]).nice();
			gridY(svg, y, m, w, y.ticks(6), (d) => (d > 0 ? '+' : '') + d);
			zeroLine(svg, y, m, w);
			const years = d3.timeYear.range(x.domain()[0], x.domain()[1]).filter((d, i, arr) => arr.length < 10 || d.getFullYear() % 2 === 0);
			axisX(svg, x, h - m.b, years, (d) => d.getFullYear());
			const inRange = episode >= x.domain()[0] && episode <= x.domain()[1];
			svg.selectAll('line.ep').data(inRange ? [0] : []).join('line').attr('class', 'ep').attr('x1', x(episode)).attr('x2', x(episode)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', 'var(--ink-3)').attr('stroke-width', 1);
			svg.selectAll('text.epl').data(inRange ? [0] : []).join('text').attr('class', 'epl lbl-mono lbl-halo').attr('x', x(episode) + 5).attr('y', m.t + 8).text('episode');
			const line = (k) => d3.line().x((p) => x(p.t)).y((p) => y(p[k])).curve(d3.curveMonotoneX);
			svg.selectAll('path.o').data([0]).join('path').attr('class', 'o').attr('d', line('o')(pts)).attr('fill', 'none').attr('stroke', 'var(--signal)').attr('stroke-width', 2.4);
			svg.selectAll('path.d').data([0]).join('path').attr('class', 'd').attr('d', line('dd')(pts)).attr('fill', 'none').attr('stroke', 'var(--cool)').attr('stroke-width', 2.4);
			const last = pts[pts.length - 1];
			svg.selectAll('text.ol').data([{ k: 'o', t: 'offense', v: last.o }, { k: 'dd', t: 'defense', v: last.dd }]).join('text').attr('class', 'ol lbl-strong lbl-halo')
				.attr('x', w - m.r + 6).attr('y', (d) => y(d.v) + (Math.abs(last.o - last.dd) < 0.8 ? (d.k === 'o' ? -6 : 8) : 0)).attr('dy', '0.33em').text((d) => `${d.t} ${fmt.signed(d.v, 1)}`);
			hitRect(svg, m, w, h).on('pointermove', (ev) => {
				const [px, py] = d3.pointer(ev, svg.node());
				const dt = x.invert(px);
				const p = pts.reduce((a, b) => (Math.abs(b.t - dt) < Math.abs(a.t - dt) ? b : a));
				tip.show([{ cls: 'k', text: fmt.date(p.t) }, { cls: 'v', text: `offense ${fmt.signed(p.o, 1)} · defense ${fmt.signed(p.dd, 1)}` }], px, py);
			}).on('pointerleave', () => tip.hide());
		};
		const describe = () => {
			const P = D.players.find((p) => p.name === sel);
			const pts = P.weekly.d.map((d, i) => ({ t: dateOf(d), o: P.weekly.odpm[i], dd: P.weekly.ddpm[i] }));
			const atEp = pts.reduce((a, b) => (Math.abs(b.t - episode) < Math.abs(a.t - episode) ? b : a));
			const bestD = pts.reduce((a, b) => (b.dd > a.dd ? b : a));
			const bestO = pts.reduce((a, b) => (b.o > a.o ? b : a));
			const notes = {
				'Ja Morant': 'A primary ball handler whose offense carries a defensive rating below zero.',
				'Kawhi Leonard': 'Defense peaked before he became a lead scorer; offense rose as the defense settled lower.',
				'Russell Westbrook': 'The player who broke BPM’s assist-and-rebound interaction.',
				'Jakob Poeltl': 'One of the hands-up centers I said DARKO grades suspiciously high.',
				'Isaiah Hartenstein': 'The other center I named as a DARKO favorite.'
			};
			readout.innerHTML = `${notes[sel]} On the day of the episode: offense ${fmt.signed(atEp.o, 1)}, defense ${fmt.signed(atEp.dd, 1)}. Peak defense ${fmt.signed(bestD.dd, 1)} (${bestD.t.getFullYear()}); peak offense ${fmt.signed(bestO.o, 1)} (${bestO.t.getFullYear()}).`;
		};
		const redraw = responsive(el, draw);
		bindSeg(pick, (k) => { sel = k; redraw(); describe(); });
		describe();
	});

	/* ── viz-13-college.js ── */
	/* College vs NBA: how far apart the teams are. */
	viz('college', () => {
		const root = $('#fig-college');
		const D = readData('college');
		if (!root || !D) return;
		const el = $('#college-chart', root);
		const tip = makeTip(el);
		$('#college-title', root).textContent = 'College teams are three times as far apart as NBA teams';
		$('#college-sub', root).textContent = `Each dot is a team's net rating in 2021–22, in points per 100 possessions. College ratings are adjusted for opponents.`;
		$('#college-cap', root).textContent = `NBA: 30 teams, net rating per 100 possessions (spread ±${fmt.num(D.sd.nba, 1)}). College: ${D.ncaa.length} Division I teams, Sports-Reference adjusted net rating (spread ±${fmt.num(D.sd.ncaa, 1)}). Spreads are standard deviations.`;
		// deterministic beeswarm: place dots in order of value, nudging vertically to avoid overlap
		function swarm(vals, x, r, maxRows) {
			const placed = [];
			const out = vals.slice().sort((a, b) => a.net - b.net).map((d) => {
				const cx = x(d.net);
				let k = 0, cy = 0;
				for (k = 0; k < maxRows * 2; k++) {
					cy = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (r * 2 + 0.6);
					if (!placed.some((p) => Math.abs(p.cx - cx) < r * 2 && Math.abs(p.cy - cy) < r * 2)) break;
				}
				const p = { d, cx, cy };
				placed.push(p);
				return p;
			});
			return out;
		}
		const draw = (w) => {
			const narrow = w < 560;
			const r = narrow ? 2.4 : 3.1;
			const h = narrow ? 300 : 330, m = { t: 26, r: 14, b: 30, l: 14 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Net ratings of 30 NBA teams and 358 college teams in 2021-22 on one axis');
			const x = d3.scaleLinear().domain([-40, 40]).range([m.l, w - m.r]);
			axisX(svg, x, h - m.b, [-40, -20, 0, 20, 40], (d) => (d > 0 ? '+' : '') + d);
			svg.selectAll('line.z').data([0]).join('line').attr('class', 'z').attr('x1', x(0)).attr('x2', x(0)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', 'var(--rule)');
			const nbaY = m.t + 40, ncaaY = nbaY + (h - m.b - nbaY) / 2 + 18;
			const nba = swarm(D.nba, x, r + 0.8, 6), ncaa = swarm(D.ncaa, x, r, 40);
			svg.selectAll('text.lab').data([{ y: nbaY - 30, t: 'NBA · 30 teams' }, { y: ncaaY - 72, t: 'College · ' + D.ncaa.length + ' teams' }]).join('text').attr('class', 'lab lbl-strong').attr('x', m.l).attr('y', (d) => d.y).text((d) => d.t);
			svg.selectAll('circle.nba').data(nba).join('circle').attr('class', 'nba').attr('cx', (p) => p.cx).attr('cy', (p) => nbaY + p.cy).attr('r', r + 0.8)
				.attr('fill', 'var(--signal)').attr('stroke', 'var(--surface)').attr('stroke-width', 1)
				.on('pointerenter', (ev, p) => { const [px, py] = d3.pointer(ev, el); tip.show([{ cls: 'k', text: p.d.team }, { cls: 'v', text: fmt.signed(p.d.net, 1) + ' per 100' }], px, py); })
				.on('pointerleave', () => tip.hide());
			svg.selectAll('circle.ncaa').data(ncaa).join('circle').attr('class', 'ncaa').attr('cx', (p) => p.cx).attr('cy', (p) => ncaaY + Math.max(-70, Math.min(70, p.cy))).attr('r', r)
				.attr('fill', 'var(--cool)').attr('opacity', 0.8)
				.on('pointerenter', (ev, p) => { const [px, py] = d3.pointer(ev, el); tip.show([{ cls: 'k', text: `${p.d.team} (${p.d.conf})` }, { cls: 'v', text: fmt.signed(p.d.net, 1) + ' per 100' }], px, py); })
				.on('pointerleave', () => tip.hide());
			// spread brackets
			const br = [{ y: nbaY + 26, sd: D.sd.nba }, { y: ncaaY + 78, sd: D.sd.ncaa }];
			svg.selectAll('g.br').data(br).join((e) => { const g = e.append('g').attr('class', 'br'); g.append('line'); g.append('text'); return g; }).each(function (b) {
				const g = d3.select(this);
				g.select('line').attr('x1', x(-b.sd)).attr('x2', x(b.sd)).attr('y1', b.y).attr('y2', b.y).attr('stroke', 'var(--ink-2)').attr('stroke-width', 2);
				g.select('text').attr('class', 'lbl-mono').attr('x', x(b.sd) + 6).attr('y', b.y).attr('dy', '0.33em').text('±' + fmt.num(b.sd, 1) + ' (1 SD)');
			});
		};
		responsive(el, draw);
	});

	/* ── viz-14-efron.js ── */
	/* Efron & Morris (1975): 18 batting averages, shrunk toward the group mean, against the rest of the season. */
	viz('efron', () => {
		const root = $('#fig-efron');
		const D = readData('efron');
		if (!root || !D) return;
		const el = $('#efron-chart', root), readout = $('#efron-readout', root);
		const tip = makeTip(el);
		const named = new Set(['Roberto Clemente', 'Thurman Munson', 'Max Alvis']);
		let hover = null;
		const draw = (w) => {
			const h = 330, m = { t: 52, r: 18, b: 26, l: 18 };
			const svg = svgFor(el, w, h);
			svg.attr('aria-label', 'Batting averages of 18 players after 45 at-bats, the shrunken estimates, and their rest-of-season averages');
			const x = d3.scaleLinear().domain([0.14, 0.41]).range([m.l + 6, w - m.r - 6]);
			const rows = [
				{ k: 'raw', y: m.t + 14, label: 'First 45 at-bats' },
				{ k: 'js', y: m.t + (h - m.t - m.b) / 2, label: 'Shrunk toward the group average' },
				{ k: 'rest', y: h - m.b - 14, label: 'Rest of 1970' }
			];
			svg.selectAll('g.row').data(rows).join((e) => { const g = e.append('g').attr('class', 'row'); g.append('line'); g.append('text'); return g; }).each(function (r) {
				const g = d3.select(this);
				g.select('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', r.y).attr('y2', r.y).attr('stroke', 'var(--rule)');
				g.select('text').attr('class', 'lbl-mono').attr('x', m.l).attr('y', r.y - 9).text(r.label);
			});
			svg.selectAll('line.mean').data([0]).join('line').attr('class', 'mean').attr('x1', x(D.mean)).attr('x2', x(D.mean)).attr('y1', m.t + 4).attr('y2', h - m.b).attr('stroke', 'var(--ink-3)').attr('stroke-width', 1).attr('opacity', 0.5);
			svg.selectAll('text.meanl').data([0]).join('text').attr('class', 'meanl lbl-mono lbl-halo').attr('x', x(D.mean) + 4).attr('y', h - 4).text('group average .265');
			const order = D.rows.slice().sort((a, b) => (named.has(a.name) || a.name === hover) - (named.has(b.name) || b.name === hover));
			const color = (p) => (p.name === hover ? 'var(--cool)' : named.has(p.name) ? 'var(--signal)' : 'var(--noise-soft)');
			svg.selectAll('path.pl').data(order, (p) => p.name).join('path').attr('class', 'pl')
				.attr('d', (p) => `M${x(p.raw)},${rows[0].y} L${x(p.js)},${rows[1].y} L${x(p.rest)},${rows[2].y}`)
				.attr('fill', 'none').attr('stroke', color).attr('stroke-width', (p) => (named.has(p.name) || p.name === hover ? 2.2 : 1.2));
			const dots = order.flatMap((p) => rows.map((r) => ({ p, r })));
			svg.selectAll('circle.d').data(dots).join('circle').attr('class', 'd').attr('cx', (d) => x(d.p[d.r.k])).attr('cy', (d) => d.r.y).attr('r', (d) => (named.has(d.p.name) || d.p.name === hover ? 4.5 : 3))
				.attr('fill', (d) => color(d.p)).attr('stroke', 'var(--surface)').attr('stroke-width', 1.5);
			const labels = D.rows.filter((p) => named.has(p.name) || p.name === hover).sort((a, b) => a.raw - b.raw);
			let lastX = -1e9, level = 0;
			labels.forEach((p) => { const px = x(p.raw); level = px - lastX < 84 ? (level + 1) % 2 : 0; p._lvl = level; lastX = px; });
			svg.selectAll('text.nl').data(labels, (p) => p.name).join('text').attr('class', 'nl lbl-strong lbl-halo')
				.attr('x', (p) => x(p.raw)).attr('y', (p) => rows[0].y - 24 - p._lvl * 14).attr('text-anchor', (p) => (x(p.raw) > w - 90 ? 'end' : x(p.raw) < 60 ? 'start' : 'middle'))
				.style('font-size', '11px').text((p) => p.name.split(' ').slice(-1)[0] + ' ' + p.raw.toFixed(3).slice(1));
			svg.selectAll('path.hit').data(D.rows, (p) => p.name).join('path').attr('class', 'hit')
				.attr('d', (p) => `M${x(p.raw)},${rows[0].y} L${x(p.js)},${rows[1].y} L${x(p.rest)},${rows[2].y}`)
				.attr('fill', 'none').attr('stroke', 'transparent').attr('stroke-width', 10)
				.on('pointerenter', (ev, p) => {
					hover = p.name; draw(w); clampTexts(el);
					const [px, py] = d3.pointer(ev, el);
					tip.show([{ cls: 'k', text: `${p.name} (${p.team})` }, { cls: 'v', text: `${p.h} for 45: ${p.raw.toFixed(3).slice(1)}` }, { text: `shrunk to ${p.js.toFixed(3).slice(1)}; hit ${p.rest.toFixed(3).slice(1)} after` }], px, py);
				})
				.on('pointerleave', () => { hover = null; tip.hide(); draw(w); clampTexts(el); });
		};
		responsive(el, draw);
		const better = D.rows.filter((p) => Math.abs(p.js - p.rest) < Math.abs(p.raw - p.rest)).length;
		const C = D.rows.find((p) => p.name === 'Roberto Clemente');
		readout.innerHTML = `Roberto Clemente started 18 for 45, a .400 average. Shrinking cut that to .${Math.round(C.js * 1000)}; he hit .${Math.round(C.rest * 1000)} the rest of the way. Across all 18 players, the shrunken estimate was closer for <span class="hl">${better} of 18</span>, and the total squared error fell from ${D.sse_raw.toFixed(3).slice(1)} to ${D.sse_js.toFixed(3).slice(1)}. Shrinking reflects how little 45 at-bats reveal about which hot starts are real.`;
	});
}

export function mountHowDarkoForgets(root, data) {
	ROOT = root;
	DATA = data ?? {};
	DISPOSERS = [];
	VIZ.length = 0;
	REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	registerFigures();
	boot();
	const disposers = DISPOSERS;
	return () => {
		for (const fn of disposers.splice(0)) {
			try {
				fn();
			} catch (e) {
				console.error('figure cleanup failed', e);
			}
		}
	};
}
