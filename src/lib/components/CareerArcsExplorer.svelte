<script>
    import StatTile from './StatTile.svelte';
    import { withResizeObserver } from '$lib/utils/chartResizeObserver.js';
    import {
        formatArcInt,
        formatArcPercent,
        formatArcSigned,
        survivorSelectionNotice
    } from '$lib/utils/careerArcs.js';

    let { player = null, metadata = null, loading = false } = $props();

    let side = $state('total');
    let bandMode = $state('both');
    let horizonLimit = $state(15);
    let selectedIdx = $state(0);

    let fanHostEl = $state(null);
    let fanWidth = $state(960);

    const FAN_HEIGHT = 270;
    const MINI_WIDTH = 260;
    const MINI_HEIGHT = 136;

    const SIDE_CONFIG = {
        total: {
            label: 'Total',
            displayKey: 'total_display',
            rawKey: 'total',
            p10: 'total_p10',
            p25: 'total_p25',
            p75: 'total_p75',
            p90: 'total_p90',
            deltaKey: 'same_careers_delta_total',
            color: 'var(--accent)'
        },
        o: {
            label: 'Offense',
            displayKey: 'o_display',
            rawKey: 'o',
            p10: 'o_p10',
            p25: 'o_p25',
            p75: 'o_p75',
            p90: 'o_p90',
            deltaKey: 'same_careers_delta_o',
            color: 'var(--offense)'
        },
        d: {
            label: 'Defense',
            displayKey: 'd_display',
            rawKey: 'd',
            p10: 'd_p10',
            p25: 'd_p25',
            p75: 'd_p75',
            p90: 'd_p90',
            deltaKey: 'same_careers_delta_d',
            color: 'var(--defense)'
        }
    };

    const meta = $derived(player?.meta ?? null);
    const allYears = $derived(player?.years ?? []);
    const visibleYears = $derived(allYears.slice(0, Math.min(horizonLimit, allYears.length)));
    const sideCfg = $derived(SIDE_CONFIG[side] ?? SIDE_CONFIG.total);
    const activeIdx = $derived(Math.min(selectedIdx, Math.max(0, visibleYears.length - 1)));
    const activeYear = $derived(visibleYears[activeIdx] ?? null);
    const y1Year = $derived(allYears[0] ?? null);

    // Reset cursor to Year +1 when switching players on client navigation.
    let lastPlayerKey = $state(null);
    $effect(() => {
        const key = meta?.player_key ?? null;
        if (key && key !== lastPlayerKey) {
            lastPlayerKey = key;
            selectedIdx = 0;
        }
    });

    $effect(() => {
        if (!fanHostEl) return;
        const syncWidth = () => {
            const w = Math.round(fanHostEl?.clientWidth ?? 0);
            if (w >= 260) fanWidth = w;
        };
        syncWidth();
        return withResizeObserver({ element: fanHostEl, onResize: syncWidth });
    });

    const fanGeometry = $derived.by(() => {
        const yrs = visibleYears;
        const cfg = sideCfg;
        const W = fanWidth;
        const H = FAN_HEIGHT;
        const pad = { l: 42, r: 16, t: 16, b: 28 };
        const pw = Math.max(120, W - pad.l - pad.r);
        const ph = H - pad.t - pad.b;

        const vals = [0];
        for (const y of yrs) {
            if (y[cfg.displayKey] != null) vals.push(y[cfg.displayKey]);
            if (y[cfg.rawKey] != null) vals.push(y[cfg.rawKey]);
            if (bandMode !== '50') {
                if (y[cfg.p10] != null) vals.push(y[cfg.p10]);
                if (y[cfg.p90] != null) vals.push(y[cfg.p90]);
            }
            if (y[cfg.p25] != null) vals.push(y[cfg.p25]);
            if (y[cfg.p75] != null) vals.push(y[cfg.p75]);
        }
        let yMin = Math.floor(Math.min(...vals) - 0.8);
        let yMax = Math.ceil(Math.max(...vals) + 0.8);
        if (yMax - yMin < 4) {
            yMin -= 1;
            yMax += 1;
        }

        const xOf = (i) => pad.l + (yrs.length <= 1 ? pw / 2 : (i / (yrs.length - 1)) * pw);
        const yOf = (v) => pad.t + ((yMax - v) / (yMax - yMin)) * ph;

        const step = yMax - yMin > 14 ? 4 : yMax - yMin > 7 ? 2 : 1;
        const ticks = [];
        for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) {
            ticks.push({ value: v, y: yOf(v), isZero: v === 0 });
        }

        const buildBand = (loKey, hiKey) => {
            const segments = [];
            let current = [];
            for (let i = 0; i < yrs.length; i += 1) {
                const lo = yrs[i][loKey];
                const hi = yrs[i][hiKey];
                if (lo != null && hi != null) {
                    current.push([xOf(i), yOf(hi), yOf(lo)]);
                } else if (current.length >= 2) {
                    segments.push(current);
                    current = [];
                } else {
                    current = [];
                }
            }
            if (current.length >= 2) segments.push(current);
            return segments.map((pts) => {
                const top = pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
                const bot = pts
                    .slice()
                    .reverse()
                    .map((p) => `${p[0].toFixed(1)},${p[2].toFixed(1)}`)
                    .join(' ');
                return `${top} ${bot}`;
            });
        };

        const buildLine = (key) => {
            const pts = [];
            for (let i = 0; i < yrs.length; i += 1) {
                if (yrs[i][key] != null) pts.push(`${xOf(i).toFixed(1)},${yOf(yrs[i][key]).toFixed(1)}`);
            }
            return pts.length >= 2 ? pts.join(' ') : '';
        };

        const extStart = yrs.findIndex((y) => y.age_extrapolation);
        const colW = yrs.length > 1 ? pw / (yrs.length - 1) : pw;
        const extX = extStart >= 0 ? Math.max(pad.l, xOf(extStart) - colW * 0.4) : null;
        const labelEvery = yrs.length <= 10 ? 2 : yrs.length <= 15 ? 3 : 5;

        return {
            W,
            H,
            pad,
            pw,
            ph,
            colW,
            ticks,
            band80: bandMode === 'both' || bandMode === '80' ? buildBand(cfg.p10, cfg.p90) : [],
            band50: bandMode === 'both' || bandMode === '50' ? buildBand(cfg.p25, cfg.p75) : [],
            rawPoints: buildLine(cfg.rawKey),
            displayPoints: buildLine(cfg.displayKey),
            extX,
            xLabels: yrs
                .map((y, i) => ({
                    i,
                    x: xOf(i),
                    label: y.seasonLabel ? y.seasonLabel.slice(2) : `+${y.h}`,
                    show: i === 0 || i === yrs.length - 1 || i % labelEvery === 0
                }))
                .filter((item) => item.show),
            hitZones: yrs.map((y, i) => ({
                i,
                x: Math.max(pad.l, xOf(i) - colW / 2),
                w: Math.min(colW, W - pad.r - Math.max(pad.l, xOf(i) - colW / 2)),
                cx: xOf(i),
                cy: y[cfg.displayKey] != null ? yOf(y[cfg.displayKey]) : null,
                season: y.seasonLabel
            })),
            cursorX: yrs.length ? xOf(activeIdx) : pad.l,
            cursorY:
                activeYear && activeYear[cfg.displayKey] != null
                    ? yOf(activeYear[cfg.displayKey])
                    : null
        };
    });

    const playChart = $derived.by(() => {
        const yrs = visibleYears;
        if (!yrs.length) return { bars: [], line: '' };
        const maxMin = Math.max(2400, ...yrs.map((y) => y.minutes ?? 0));
        const bw = 224 / yrs.length;
        const bars = yrs.map((y, i) => {
            const h = ((y.minutes ?? 0) / maxMin) * 94;
            return {
                i,
                x: 18 + i * bw + 1,
                y: 108 - h,
                w: Math.max(3, bw - 2.5),
                h: Math.max(1, h)
            };
        });
        const line = yrs
            .map((y, i) => `${(18 + i * bw + bw / 2).toFixed(1)},${(108 - (y.p_play ?? 0) * 94).toFixed(1)}`)
            .join(' ');
        return { bars, line };
    });

    const valueChart = $derived.by(() => {
        const yrs = visibleYears;
        if (!yrs.length) return { zeroY: 60, bars: [] };
        const vals = yrs.map((y) => y.expected_value ?? 0);
        const vMax = Math.max(10, ...vals);
        const vMin = Math.min(0, ...vals);
        const span = Math.max(10, vMax - vMin);
        const topY = 14;
        const botY = 108;
        const plotH = botY - topY;
        const zeroY = topY + (vMax / span) * plotH;
        const bw = 224 / yrs.length;
        const bars = yrs.map((y, i) => {
            const v = y.expected_value ?? 0;
            const h = Math.max(1.5, (Math.abs(v) / span) * plotH);
            return {
                i,
                x: 18 + i * bw + 1,
                y: v >= 0 ? zeroY - h : zeroY,
                w: Math.max(3, bw - 2.5),
                h,
                positive: v >= 0
            };
        });
        return { zeroY, bars };
    });

    const survivalBars = $derived.by(() => {
        const surv = meta?.survival ?? [];
        const sw = 224 / Math.max(1, surv.length);
        return surv.map((p, i) => {
            const prob = Number.isFinite(Number(p)) ? Number(p) : 0;
            const h = Math.max(1, prob * 94);
            return {
                k: i + 1,
                prob,
                x: 18 + i * sw + 1,
                y: 108 - h,
                w: Math.max(4, sw - 2.5),
                h
            };
        });
    });

    const notice = $derived(survivorSelectionNotice(activeYear, y1Year, side, meta?.draws ?? null));

    const currentNpiSummary = $derived.by(() => {
        if (!meta) return '';
        if (meta.o_now == null || meta.d_now == null) {
            return meta.draft_year && meta.draft_slot
                ? `${meta.draft_year} Draft #${meta.draft_slot} · No prior NBA NPI-RAPM yet`
                : 'No prior NBA NPI-RAPM entering projection';
        }
        const totalNow = meta.o_now + meta.d_now;
        return `Entering NPI-RAPM: O ${formatArcSigned(meta.o_now)} / D ${formatArcSigned(meta.d_now)} (Total ${formatArcSigned(totalNow)})`;
    });

    function onFanKeydown(event) {
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            selectedIdx = Math.max(0, activeIdx - 1);
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            selectedIdx = Math.min(visibleYears.length - 1, activeIdx + 1);
        }
    }
</script>

{#if !meta}
    <div class="arc-empty" data-shiny-surface="panel">
        <p>{loading ? 'Loading player career arc…' : 'Select a player to inspect their Career Arcs projection.'}</p>
    </div>
{:else}
    <section class="arc-explorer" class:is-loading={loading} data-shiny-surface="panel">
        <header class="arc-player-header">
            <div class="arc-player-identity">
                <p class="arc-kicker" data-shiny-role="editorial-kicker">
                    Forward Career Arcs · NPI-RAPM ({metadata?.modelVersion ?? 'Beta'})
                </p>
                <div class="arc-name-row">
                    <h2>{meta.player_name}</h2>
                    {#if meta.nba_id != null}
                        <a class="arc-profile-link" href="/player/{meta.nba_id}">Player profile &rarr;</a>
                    {:else}
                        <span class="arc-badge arc-badge--draft">
                            {meta.draft_year ?? 2026} Draft{meta.draft_slot ? ` #${meta.draft_slot}` : ''} · Unlinked
                        </span>
                    {/if}
                </div>
                <p class="arc-player-sub">
                    {#if meta.age_at_first_season != null}
                        {y1Year?.seasonLabel ?? 'Year 1'} age {meta.age_at_first_season.toFixed(1)} ·
                    {/if}
                    {currentNpiSummary} · {formatArcInt(meta.draws)} joint paths
                </p>
            </div>

            <div class="arc-controls" data-shiny-surface="controls">
                <div class="arc-seg" role="group" aria-label="Impact side">
                    {#each [['total', 'Total'], ['o', 'Offense'], ['d', 'Defense']] as [val, label] (val)}
                        <button
                            type="button"
                            class:active={side === val}
                            aria-pressed={side === val}
                            onclick={() => (side = val)}
                        >
                            {label}
                        </button>
                    {/each}
                </div>
                <div class="arc-seg" role="group" aria-label="Uncertainty bands">
                    {#each [['both', '50+80%'], ['50', '50%'], ['80', '80%']] as [val, label] (val)}
                        <button
                            type="button"
                            class:active={bandMode === val}
                            aria-pressed={bandMode === val}
                            onclick={() => (bandMode = val)}
                        >
                            {label}
                        </button>
                    {/each}
                </div>
                <div class="arc-seg" role="group" aria-label="Horizon years">
                    {#each [10, 15, 30] as yrs (yrs)}
                        <button
                            type="button"
                            class:active={horizonLimit === yrs}
                            aria-pressed={horizonLimit === yrs}
                            onclick={() => (horizonLimit = yrs)}
                        >
                            {yrs} yr
                        </button>
                    {/each}
                </div>
            </div>
        </header>

        <div class="arc-kpis">
            <StatTile
                label="Expected Seasons"
                value={meta.remaining_qual_seasons != null ? meta.remaining_qual_seasons.toFixed(2) : '—'}
                detail="Qualifying yrs (30-yr sim)"
            />
            <StatTile
                label="5+ Season Odds"
                value={formatArcPercent(meta.survival?.[4], 1)}
                detail="Non-consecutive qual."
            />
            <StatTile
                label="Expected Minutes"
                value={formatArcInt(meta.future_minutes)}
                detail="Unconditional future reg."
            />
            <StatTile
                label="Expected Value"
                value={formatArcSigned(meta.future_value, 0)}
                detail="Paired pts vs. league avg"
            />
        </div>

        <div class="arc-chart-card" data-shiny-surface="plot">
            <div class="arc-chart-head">
                <h3>Projected {sideCfg.label} NPI-RAPM (pts / 100 poss.)</h3>
                <div class="arc-legend">
                    <span><i class="leg-line" style="background:{sideCfg.color}"></i>Smooth display</span>
                    <span><i class="leg-dash"></i>Raw survivor mean</span>
                    <span><i class="leg-swatch" style="background:{sideCfg.color}"></i>50% / 80% bands</span>
                    <span><i class="leg-extrap"></i>Age 42+ extrap.</span>
                </div>
            </div>

            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <div
                class="arc-fan-host"
                bind:this={fanHostEl}
                tabindex="0"
                role="slider"
                aria-label="Inspect projected season"
                aria-valuemin={1}
                aria-valuemax={visibleYears.length}
                aria-valuenow={activeIdx + 1}
                aria-valuetext={activeYear ? `${activeYear.seasonLabel}, age ${activeYear.target_age?.toFixed(1)}` : ''}
                onkeydown={onFanKeydown}
            >
                <svg
                    class="arc-svg arc-svg--fan"
                    viewBox="0 0 {fanGeometry.W} {fanGeometry.H}"
                    aria-hidden="true"
                >
                    {#if fanGeometry.extX != null}
                        <rect
                            x={fanGeometry.extX}
                            y={fanGeometry.pad.t}
                            width={Math.max(0, fanGeometry.W - fanGeometry.pad.r - fanGeometry.extX)}
                            height={fanGeometry.ph}
                            class="arc-extrap-fill"
                        />
                        <line
                            x1={fanGeometry.extX}
                            y1={fanGeometry.pad.t}
                            x2={fanGeometry.extX}
                            y2={fanGeometry.pad.t + fanGeometry.ph}
                            class="arc-extrap-line"
                        />
                        <text
                            x={fanGeometry.W - fanGeometry.pad.r - fanGeometry.extX < 56
                                ? fanGeometry.W - fanGeometry.pad.r - 4
                                : fanGeometry.extX + 5}
                            y={fanGeometry.pad.t + 12}
                            text-anchor={fanGeometry.W - fanGeometry.pad.r - fanGeometry.extX < 56 ? 'end' : 'start'}
                            class="arc-extrap-label"
                        >
                            Age 42+
                        </text>
                    {/if}

                    {#each fanGeometry.ticks as tick (tick.value)}
                        <line
                            x1={fanGeometry.pad.l}
                            y1={tick.y}
                            x2={fanGeometry.W - fanGeometry.pad.r}
                            y2={tick.y}
                            class={tick.isZero ? 'arc-zero-line' : 'arc-grid-line'}
                        />
                        <text x={fanGeometry.pad.l - 7} y={tick.y + 3.5} text-anchor="end" class="arc-axis-text">
                            {tick.value > 0 ? `+${tick.value}` : tick.value}
                        </text>
                    {/each}

                    {#each fanGeometry.band80 as poly, idx (`b80-${idx}`)}
                        <polygon points={poly} fill={sideCfg.color} fill-opacity="0.14" />
                    {/each}
                    {#each fanGeometry.band50 as poly, idx (`b50-${idx}`)}
                        <polygon points={poly} fill={sideCfg.color} fill-opacity="0.26" />
                    {/each}

                    {#if fanGeometry.rawPoints}
                        <polyline points={fanGeometry.rawPoints} class="arc-raw-line" />
                    {/if}
                    {#if fanGeometry.displayPoints}
                        <polyline
                            points={fanGeometry.displayPoints}
                            fill="none"
                            stroke={sideCfg.color}
                            stroke-width="2.5"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                        />
                    {/if}

                    {#each fanGeometry.xLabels as xl (xl.i)}
                        <text x={xl.x} y={fanGeometry.H - 7} text-anchor="middle" class="arc-axis-text">
                            {xl.label}
                        </text>
                    {/each}

                    <line
                        x1={fanGeometry.cursorX}
                        y1={fanGeometry.pad.t}
                        x2={fanGeometry.cursorX}
                        y2={fanGeometry.pad.t + fanGeometry.ph}
                        class="arc-cursor-line"
                    />
                    {#if fanGeometry.cursorY != null}
                        <circle
                            cx={fanGeometry.cursorX}
                            cy={fanGeometry.cursorY}
                            r="5"
                            fill={sideCfg.color}
                            stroke="var(--bg-surface)"
                            stroke-width="2"
                        />
                    {/if}

                    {#each fanGeometry.hitZones as zone (zone.i)}
                        <!-- svelte-ignore a11y_click_events_have_key_events -->
                        <!-- svelte-ignore a11y_no_static_element_interactions -->
                        <rect
                            x={zone.x}
                            y={fanGeometry.pad.t}
                            width={Math.max(4, zone.w)}
                            height={fanGeometry.ph}
                            fill="transparent"
                            style="cursor: pointer"
                            onmouseenter={() => (selectedIdx = zone.i)}
                            onclick={() => (selectedIdx = zone.i)}
                        />
                    {/each}
                </svg>
            </div>
        </div>

        {#if activeYear}
            <div class="arc-inspector">
                <div class="arc-inspector-metrics">
                    <div class="arc-inspector-head">
                        <div class="arc-inspector-title">
                            <strong>{activeYear.seasonLabel}</strong>
                            <span>Year +{activeYear.h} · Age {activeYear.target_age?.toFixed(1) ?? '—'}</span>
                            {#if activeYear.age_extrapolation}
                                <span class="arc-badge arc-badge--warn">Age 42+ extrap.</span>
                            {/if}
                        </div>
                        <div class="arc-stepper">
                            <button
                                type="button"
                                disabled={activeIdx <= 0}
                                onclick={() => (selectedIdx = Math.max(0, activeIdx - 1))}
                                aria-label="Previous projected season"
                            >
                                &larr;
                            </button>
                            <button
                                type="button"
                                disabled={activeIdx >= visibleYears.length - 1}
                                onclick={() => (selectedIdx = Math.min(visibleYears.length - 1, activeIdx + 1))}
                                aria-label="Next projected season"
                            >
                                &rarr;
                            </button>
                        </div>
                    </div>

                    <dl class="arc-kv-grid">
                        <div>
                            <dt>Smooth Display</dt>
                            <dd class="mono">{formatArcSigned(activeYear[sideCfg.displayKey])}</dd>
                        </div>
                        <div>
                            <dt>Raw Mean</dt>
                            <dd class="mono">{formatArcSigned(activeYear[sideCfg.rawKey])}</dd>
                        </div>
                        <div>
                            <dt>Matched &Delta; vs. Y1</dt>
                            <dd
                                class="mono"
                                class:pos={activeYear.h > 1 && (activeYear[sideCfg.deltaKey] ?? 0) > 0}
                                class:neg={activeYear.h > 1 && (activeYear[sideCfg.deltaKey] ?? 0) < 0}
                            >
                                {activeYear.h === 1 ? 'Baseline' : formatArcSigned(activeYear[sideCfg.deltaKey])}
                            </dd>
                        </div>
                        <div>
                            <dt>50% Band (P25–75)</dt>
                            <dd class="mono">
                                {activeYear[sideCfg.p25] != null
                                    ? `${formatArcSigned(activeYear[sideCfg.p25])} to ${formatArcSigned(activeYear[sideCfg.p75])}`
                                    : '—'}
                            </dd>
                        </div>
                        <div>
                            <dt>80% Band (P10–90)</dt>
                            <dd class="mono">
                                {activeYear[sideCfg.p10] != null
                                    ? `${formatArcSigned(activeYear[sideCfg.p10])} to ${formatArcSigned(activeYear[sideCfg.p90])}`
                                    : '—'}
                            </dd>
                        </div>
                        <div>
                            <dt>Rated Draws</dt>
                            <dd class="mono">{formatArcInt(activeYear.rated_draws)} / {formatArcInt(meta.draws)}</dd>
                        </div>
                        <div>
                            <dt>Play / Qualify</dt>
                            <dd class="mono">
                                {formatArcPercent(activeYear.p_play, 1)} / {formatArcPercent(activeYear.p_qual, 1)}
                            </dd>
                        </div>
                        <div>
                            <dt>Exp. Minutes</dt>
                            <dd class="mono">{formatArcInt(activeYear.minutes)} min</dd>
                        </div>
                        <div>
                            <dt>Season Value</dt>
                            <dd
                                class="mono"
                                class:pos={(activeYear.expected_value ?? 0) > 0}
                                class:neg={(activeYear.expected_value ?? 0) < 0}
                            >
                                {formatArcSigned(activeYear.expected_value, 1)} pts
                            </dd>
                        </div>
                    </dl>
                </div>

                {#if notice}
                    <div class="arc-callout" class:arc-callout--warn={notice.kind !== 'neutral'}>
                        <strong>{notice.title}</strong>
                        <p>{notice.body}</p>
                    </div>
                {/if}
            </div>
        {/if}

        <div class="arc-odds-grid">
            <div class="arc-odds-card">
                <div class="arc-odds-head">
                    <strong>Chance Above Average — Year 1</strong>
                    <span>{y1Year?.seasonLabel ?? 'Year 1'} (rated)</span>
                </div>
                {#each [['Total', meta.p_positive_1y?.total, 'var(--accent)'], ['Offense', meta.p_positive_1y?.o, 'var(--offense)'], ['Defense', meta.p_positive_1y?.d, 'var(--defense)']] as [lbl, prob, col] (lbl)}
                    <div class="arc-bar-row">
                        <span>{lbl}</span>
                        <div class="arc-bar-track">
                            <div
                                class="arc-bar-fill"
                                style="width: {Math.round((prob ?? 0) * 100)}%; background: {col}"
                            ></div>
                        </div>
                        <span class="mono">{formatArcPercent(prob, 1)}</span>
                    </div>
                {/each}
            </div>

            <div class="arc-odds-card">
                <div class="arc-odds-head">
                    <strong>Chance Above Average — Years 1–3</strong>
                    <span>3-yr mean {formatArcSigned(meta.mean_1_3?.total)}</span>
                </div>
                {#each [['Total', meta.p_positive_1_3?.total, 'var(--accent)'], ['Offense', meta.p_positive_1_3?.o, 'var(--offense)'], ['Defense', meta.p_positive_1_3?.d, 'var(--defense)']] as [lbl, prob, col] (lbl)}
                    <div class="arc-bar-row">
                        <span>{lbl}</span>
                        <div class="arc-bar-track">
                            <div
                                class="arc-bar-fill"
                                style="width: {Math.round((prob ?? 0) * 100)}%; background: {col}"
                            ></div>
                        </div>
                        <span class="mono">{formatArcPercent(prob, 1)}</span>
                    </div>
                {/each}
            </div>
        </div>

        <div class="arc-trio">
            <div class="arc-mini-card" data-shiny-surface="plot">
                <h4>Play Odds &amp; Minutes</h4>
                <p class="arc-mini-sub">
                    {activeYear
                        ? `${activeYear.seasonLabel}: ${formatArcPercent(activeYear.p_play, 0)} play · ${formatArcInt(activeYear.minutes)} min`
                        : 'Regular-season play chance & minutes'}
                </p>
                <svg class="arc-svg" height={MINI_HEIGHT} viewBox="0 0 {MINI_WIDTH} {MINI_HEIGHT}" aria-hidden="true">
                    {#each playChart.bars as bar (bar.i)}
                        <rect
                            x={bar.x}
                            y={bar.y}
                            width={bar.w}
                            height={bar.h}
                            rx="1.5"
                            fill="var(--accent)"
                            fill-opacity={bar.i === activeIdx ? 0.92 : 0.3}
                        />
                    {/each}
                    {#if playChart.line}
                        <polyline points={playChart.line} fill="none" stroke="var(--offense)" stroke-width="2" />
                    {/if}
                    <text x="18" y="127" class="arc-axis-text">{visibleYears[0]?.seasonLabel?.slice(2) ?? ''}</text>
                    <text x="242" y="127" text-anchor="end" class="arc-axis-text">
                        {visibleYears.at(-1)?.seasonLabel?.slice(2) ?? ''}
                    </text>
                </svg>
            </div>

            <div class="arc-mini-card" data-shiny-surface="plot">
                <h4>Expected Value / Season</h4>
                <p class="arc-mini-sub">
                    {activeYear
                        ? `${activeYear.seasonLabel}: ${formatArcSigned(activeYear.expected_value, 1)} pts above avg`
                        : 'Paired expected points above avg'}
                </p>
                <svg class="arc-svg" height={MINI_HEIGHT} viewBox="0 0 {MINI_WIDTH} {MINI_HEIGHT}" aria-hidden="true">
                    <line x1="18" y1={valueChart.zeroY} x2="242" y2={valueChart.zeroY} class="arc-grid-line" />
                    {#each valueChart.bars as bar (bar.i)}
                        <rect
                            x={bar.x}
                            y={bar.y}
                            width={bar.w}
                            height={bar.h}
                            rx="1.5"
                            fill={bar.positive ? 'var(--positive)' : 'var(--negative)'}
                            fill-opacity={bar.i === activeIdx ? 0.95 : 0.45}
                        />
                    {/each}
                    <text x="18" y="127" class="arc-axis-text">
                        30-yr sum: {formatArcSigned(meta.future_value, 0)} pts
                    </text>
                </svg>
            </div>

            <div class="arc-mini-card" data-shiny-surface="plot">
                <h4>Career Length S(1–15)</h4>
                <p class="arc-mini-sub">Odds of at least k qualifying future seasons (non-consecutive)</p>
                <svg class="arc-svg" height={MINI_HEIGHT} viewBox="0 0 {MINI_WIDTH} {MINI_HEIGHT}" aria-hidden="true">
                    {#each survivalBars as bar (bar.k)}
                        <rect
                            x={bar.x}
                            y={bar.y}
                            width={bar.w}
                            height={bar.h}
                            rx="1.5"
                            fill="var(--defense)"
                            fill-opacity={bar.k === 5 ? 0.95 : 0.45}
                        />
                    {/each}
                    <text x="18" y="127" class="arc-axis-text">1+</text>
                    <text x="90" y="127" text-anchor="middle" class="arc-axis-text arc-axis-strong">
                        5+ ({formatArcPercent(meta.survival?.[4], 0)})
                    </text>
                    <text x="242" y="127" text-anchor="end" class="arc-axis-text">15+</text>
                </svg>
            </div>
        </div>

        <details class="arc-guide">
            <summary>How to read Career Arcs ({metadata?.modelVersion ?? 'Beta'} · NPI-RAPM)</summary>
            <ul>
                <li>
                    <strong>Target metric is NPI-RAPM, not DARKO DPM:</strong> Offense and defense are possession-weighted
                    regular-season pregame NPI-RAPM (points per 100 possessions), jointly simulated with games, minutes,
                    qualification and career length across {formatArcInt(meta.draws)} paths starting in
                    {y1Year?.seasonLabel ?? 'the next full season'}.
                </li>
                <li>
                    <strong>Smooth display vs. raw survivor mean vs. matched change:</strong> Only the smooth offense and
                    defense lines have a single-peak shape constraint. Raw survivor means average only paths that are still
                    active in that season, so check <em>Matched &Delta; vs. Y1</em> to separate genuine improvement from
                    survivor selection.
                </li>
                <li>
                    <strong>Expected value:</strong> Average of <code>rated possessions &times; (O + D) / 100</code> computed
                    inside each simulated career (zero when unrated), relative to league average.
                </li>
                <li>
                    <strong>Beta notes:</strong> Age 42+ seasons are shaded as extrapolation where historical samples are thin.
                    Unlinked 2026 draftees appear here under provisional draft keys until NBA IDs are assigned.
                </li>
            </ul>
        </details>
    </section>
{/if}

<style>
    .arc-empty {
        background: var(--bg-surface);
        border: 1px solid var(--border);
        border-radius: var(--radius);
        padding: 32px 20px;
        text-align: center;
        color: var(--text-muted);
    }

    .arc-explorer {
        background: var(--bg-surface);
        border: 1px solid var(--border);
        border-radius: var(--radius);
        padding: 20px;
        display: flex;
        flex-direction: column;
        gap: 16px;
        min-width: 0;
        max-width: 100%;
        transition: opacity 120ms ease;
    }

    .arc-explorer.is-loading {
        opacity: 0.72;
    }

    .arc-player-header {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-end;
        gap: 12px 20px;
        padding-bottom: 14px;
        border-bottom: 1px solid var(--border);
    }

    .arc-kicker {
        margin: 0 0 4px;
        font-family: var(--font-mono);
        font-size: 11px;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--text-muted);
    }

    .arc-name-row {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 10px;
    }

    .arc-name-row h2 {
        margin: 0;
        font-family: var(--font-display);
        font-size: 24px;
        line-height: 1.15;
    }

    .arc-profile-link {
        font-size: 13px;
        font-weight: 500;
        color: var(--accent);
        text-decoration: none;
    }

    .arc-profile-link:hover {
        text-decoration: underline;
    }

    .arc-player-sub {
        margin: 5px 0 0;
        font-size: 13px;
        color: var(--text-secondary);
    }

    .arc-badge {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: 999px;
        font-family: var(--font-mono);
        font-size: 11px;
        font-weight: 500;
    }

    .arc-badge--draft {
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        color: var(--text-secondary);
    }

    .arc-badge--warn {
        background: rgba(245, 158, 11, 0.16);
        border: 1px solid rgba(245, 158, 11, 0.45);
        color: #f59e0b;
    }

    .arc-controls {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
    }

    .arc-seg {
        display: inline-flex;
        gap: 2px;
        padding: 3px;
        border-radius: var(--radius-sm);
        background: var(--bg-elevated);
        border: 1px solid var(--border);
    }

    .arc-seg button {
        border: 0;
        background: transparent;
        color: var(--text-muted);
        font-size: 12px;
        font-weight: 500;
        padding: 5px 9px;
        border-radius: 4px;
        cursor: pointer;
    }

    .arc-seg button:hover {
        color: var(--text);
    }

    .arc-seg button.active {
        background: var(--bg-surface);
        color: var(--text);
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
    }

    .arc-kpis {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 10px;
    }

    .arc-chart-card {
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        padding: 14px 16px;
        min-width: 0;
        max-width: 100%;
        overflow: hidden;
    }

    .arc-chart-head {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        margin-bottom: 8px;
    }

    .arc-chart-head h3 {
        margin: 0;
        font-size: 14px;
        font-weight: 600;
    }

    .arc-legend {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        font-size: 11px;
        color: var(--text-muted);
    }

    .arc-legend span {
        display: inline-flex;
        align-items: center;
        gap: 5px;
    }

    .leg-line {
        width: 14px;
        height: 2.5px;
        display: inline-block;
        border-radius: 2px;
    }

    .leg-dash {
        width: 14px;
        height: 0;
        border-top: 2px dashed var(--text-muted);
        display: inline-block;
    }

    .leg-swatch {
        width: 11px;
        height: 9px;
        border-radius: 2px;
        opacity: 0.32;
        display: inline-block;
    }

    .leg-extrap {
        width: 11px;
        height: 9px;
        border-radius: 2px;
        background: rgba(245, 158, 11, 0.22);
        border: 1px solid rgba(245, 158, 11, 0.6);
        display: inline-block;
    }

    .arc-fan-host {
        width: 100%;
        outline: none;
    }

    .arc-fan-host:focus-visible {
        box-shadow: 0 0 0 2px var(--accent);
        border-radius: 4px;
    }

    .arc-svg {
        width: 100%;
        max-width: 100%;
        height: auto;
        display: block;
        user-select: none;
    }

    .arc-svg--fan {
        max-height: 290px;
    }

    .arc-grid-line {
        stroke: var(--border);
        stroke-width: 1;
        stroke-opacity: 0.7;
    }

    .arc-zero-line {
        stroke: var(--text);
        stroke-width: 1.25;
        stroke-opacity: 0.35;
    }

    .arc-raw-line {
        fill: none;
        stroke: var(--text-muted);
        stroke-width: 1.5;
        stroke-dasharray: 4 3;
    }

    .arc-cursor-line {
        stroke: var(--text);
        stroke-width: 1;
        stroke-opacity: 0.35;
    }

    .arc-axis-text {
        fill: var(--text-muted);
        font-family: var(--font-mono);
        font-size: 10px;
    }

    .arc-axis-strong {
        fill: var(--text);
        font-weight: 500;
    }

    .arc-extrap-fill {
        fill: rgba(245, 158, 11, 0.14);
    }

    .arc-extrap-line {
        stroke: #f59e0b;
        stroke-width: 1;
        stroke-dasharray: 3 3;
    }

    .arc-extrap-label {
        fill: #f59e0b;
        font-family: var(--font-mono);
        font-size: 10px;
        font-weight: 500;
    }

    .arc-inspector {
        display: grid;
        grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
        gap: 12px;
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        padding: 14px 16px;
    }

    .arc-inspector-head {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        margin-bottom: 10px;
    }

    .arc-inspector-title {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        font-size: 13px;
    }

    .arc-inspector-title span {
        color: var(--text-secondary);
    }

    .arc-stepper {
        display: inline-flex;
        gap: 4px;
    }

    .arc-stepper button {
        border: 1px solid var(--border);
        background: var(--bg-surface);
        color: var(--text);
        border-radius: 4px;
        padding: 2px 8px;
        font-family: var(--font-mono);
        font-size: 12px;
        cursor: pointer;
    }

    .arc-stepper button:disabled {
        opacity: 0.4;
        cursor: not-allowed;
    }

    .arc-kv-grid {
        margin: 0;
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px 12px;
    }

    .arc-kv-grid dt {
        font-size: 11px;
        color: var(--text-muted);
    }

    .arc-kv-grid dd {
        margin: 2px 0 0;
        font-size: 13px;
        font-weight: var(--figure-weight-strong);
    }

    .arc-callout {
        background: var(--bg-surface);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        padding: 10px 12px;
        font-size: 12px;
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 4px;
    }

    .arc-callout--warn {
        border-color: rgba(245, 158, 11, 0.5);
        background: rgba(245, 158, 11, 0.08);
    }

    .arc-callout p {
        margin: 0;
        color: var(--text-secondary);
        line-height: 1.45;
    }

    .arc-odds-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
    }

    .arc-odds-card {
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        padding: 12px 14px;
    }

    .arc-odds-head {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 8px;
        margin-bottom: 9px;
        font-size: 12px;
    }

    .arc-odds-head span {
        color: var(--text-muted);
        font-size: 11px;
    }

    .arc-bar-row {
        display: grid;
        grid-template-columns: 58px minmax(0, 1fr) 48px;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        margin-bottom: 6px;
    }

    .arc-bar-row:last-child {
        margin-bottom: 0;
    }

    .arc-bar-row .mono {
        text-align: right;
    }

    .arc-bar-track {
        height: 8px;
        border-radius: 999px;
        background: var(--border);
        overflow: hidden;
    }

    .arc-bar-fill {
        height: 100%;
        border-radius: 999px;
    }

    .arc-trio {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 12px;
    }

    .arc-mini-card {
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        padding: 12px 14px;
    }

    .arc-mini-card h4 {
        margin: 0 0 2px;
        font-size: 13px;
        font-weight: 600;
    }

    .arc-mini-sub {
        margin: 0 0 8px;
        font-size: 11px;
        color: var(--text-muted);
    }

    .arc-guide {
        border-top: 1px solid var(--border);
        padding-top: 10px;
        font-size: 12.5px;
        color: var(--text-secondary);
    }

    .arc-guide summary {
        cursor: pointer;
        font-weight: 500;
        color: var(--text);
    }

    .arc-guide ul {
        margin: 8px 0 0;
        padding-left: 18px;
        display: flex;
        flex-direction: column;
        gap: 6px;
    }

    .mono {
        font-family: var(--font-mono);
        font-variant-numeric: tabular-nums;
    }

    .pos {
        color: var(--positive);
    }

    .neg {
        color: var(--negative);
    }

    @media (max-width: 900px) {
        .arc-kpis {
            grid-template-columns: repeat(2, minmax(0, 1fr));
        }

        .arc-inspector,
        .arc-odds-grid,
        .arc-trio {
            grid-template-columns: 1fr;
        }
    }

    @media (max-width: 560px) {
        .arc-explorer {
            padding: 14px;
        }

        .arc-kv-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
        }
    }
</style>
