# How DARKO Forgets

<header class="hero">
<div class="hero-grid">
<div>
<div class="eyebrow"><span aria-hidden="true" class="dot"></span><a href="/research">Research</a><span>A visual companion to <em>Sports on Paper</em>, episode 8</span></div>
<h1>How DARKO Forgets</h1>
<p class="dek">DARKO, my NBA projection system, is underneath everything a machine for deciding how much the past should count. Two hours on a podcast explaining it turned into a field guide to learning from noisy data.</p>
<div class="byline-row">
<img alt="The DARKO logo: a robot-headed figure in a blue DARKO jersey, giving a thumbs-up" class="logo-badge" height="443" src="/darko-about-logo.png" width="560"/>
<p class="byline">From my conversation with host Canzhi Ye, released January 26, 2022 · 2 hr 21 min · Listen on <a href="https://open.spotify.com/episode/2S4dqtsdntTNwxdlYuA7pr">Spotify</a> or <a href="https://podcasts.apple.com/us/podcast/8-kostya-medvedovsky-darko-and-assorted-nba-analytics/id1469516033?i=1000549030577">Apple Podcasts</a></p>
</div>
</div>
<figure class="fig" id="fig-hero" style="margin:0">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Every dot is a game</div>
<p class="fig-title">Stephen Curry's threes, one game at a time</p>
<p class="fig-sub">Each dot is one night's shooting percentage, sized by attempts. The darker a dot, the more it still counts toward the orange line, a running belief about how well the player really shoots. Drag the memory to change how fast old games fade, or move “today” back in time. The faint dashed line is a 14-day memory chasing the same games.</p>
</div>
<div class="controls hero-controls">
<div aria-label="Choose a shooter" class="seg" id="hero-pick" role="group">
<button aria-pressed="true" data-v="curry" type="button">Curry · 3P%</button>
<button aria-pressed="false" data-v="eason" type="button">Tari Eason · hot start</button>
<button aria-pressed="false" data-v="naw" type="button">Alexander-Walker · leap</button>
<button aria-pressed="false" data-v="sga" type="button">SGA · free throws</button>
</div>
<div class="control">
<label for="hero-hl">Memory (half-life) <output id="hero-hl-out">265 days</output></label>
<input id="hero-hl" max="100" min="0" step="1" type="range" value="62"/>
</div>
<div class="control">
<label for="hero-day">Today <output id="hero-day-out"></output></label>
<input class="cool" id="hero-day" max="1000" min="0" step="1" type="range" value="1000"/>
</div>
</div>
<div class="chart" id="hero-chart"></div>
<div aria-live="polite" class="readout" id="hero-readout"></div>
<div aria-hidden="true" class="legend">
<span><i class="key-dot c-noise"></i>One game (bigger = more attempts)</span>
<span><i class="key-line c-signal"></i>Belief going into each game</span>
<span class="ghost-key"><i class="key-dash c-noise"></i>A 14-day memory, for contrast</span>
<span><i class="key-thin c-ink"></i>League average</span>
<span><i class="key-line c-cool"></i>“Today”</span>
</div>
</div>
<figcaption>The line is an exponentially weighted shooting percentage, shrunk toward the league average by a prior worth about 160 three-point attempts or 18 free throws (the amounts that forecast best in our tests). Its memory starts at DARKO's published half-life for the stat and runs on DARKO's clock, which caps how many days a single gap between games can count. DARKO's real estimate also blends in a Kalman filter, other stats and a tree model, so this line is a simplified version of one of its inputs. Game logs: NBA box scores, 2019–20 through December 8, 2026.</figcaption>
</figure>
</div>
</header>

<article class="prose">

<p class="lead">Every forecaster wakes up to the same small crisis. Something happened last night, and it was surprising. A great shooter went 1 for 9 from three. A backup center grabbed 19 rebounds. The question is how much of last night to believe.</p>

DARKO's answer is precise. Believe some of it, in a proportion fitted from decades of games, and use a different proportion for every skill. Whether a player starts is forgotten in about two days. Free-throw shooting is remembered for more than a season. A player's corner three-point percentage takes about four years to fade to half its weight.

On January 26, 2022, I joined Canzhi Ye on the *Sports on Paper* podcast for two hours and twenty-one minutes deep in the details of DARKO, which I built in the hours left over from my job as a lawyer. We covered rocket tracking, a rule change that fooled the models, garbage time, survivorship bias, the betting market, the hot hand, a Turkish rookie the model loved early, and whether a coach can be measured at all.

What follows is a guided tour of that conversation, slightly rearranged and extended with data, history and a few experiments you can run yourself. Underneath the topics runs one question, and it is the central question of learning from noisy data: how fast should you forget?

It has been almost five years since we recorded, so I also kept score. Wherever a story kept going, a box marked <span class="later-tag">2022 → 2026</span> says what happened next.

<nav aria-label="Contents" class="toc">
<p class="toc-meta">About 40 minutes to read · <span class="badge">Try it</span> marks a section with an experiment you can run</p>
<div class="toc-act">
<p class="toc-act-h"><span>I</span>The machine</p>
<a href="#s-origins"><span class="n">01</span><span>A projection system for the middle of the season</span></a>
<a href="#s-decay"><span class="n">02</span><span>Weight every game<span class="badge">Try it</span></span></a>
<a href="#s-kalman"><span class="n">03</span><span>Tracking a rocket<span class="badge">Try it</span></span></a>
<a href="#s-velocity"><span class="n">04</span><span>Speed and acceleration</span></a>
<a href="#s-features"><span class="n">05</span><span>Three hundred and forty features</span></a>
</div>
<div class="toc-act">
<p class="toc-act-h"><span>II</span>A moving world</p>
<a href="#s-league"><span class="n">06</span><span>Relative to the league</span></a>
<a href="#s-refs"><span class="n">07</span><span>The season the whistles changed</span></a>
<a href="#s-time"><span class="n">08</span><span>Time, not seasons</span></a>
</div>
<div class="toc-act">
<p class="toc-act-h"><span>III</span>What counts as evidence</p>
<a href="#s-defense"><span class="n">09</span><span>The invisible half of the floor<span class="badge">Try it</span></span></a>
<a href="#s-garbage"><span class="n">10</span><span>Downweight it, don't toss it<span class="badge">Try it</span></span></a>
<a href="#s-plumbing"><span class="n">11</span><span>Plumbing</span></a>
<a href="#s-survivors"><span class="n">12</span><span>The survivors</span></a>
</div>
<div class="toc-act">
<p class="toc-act-h"><span>IV</span>Keeping score</p>
<a href="#s-dfs"><span class="n">13</span><span>The edge isn't the projection<span class="badge">Try it</span></span></a>
<a href="#s-market"><span class="n">14</span><span>Ask the market</span></a>
<a href="#s-thin"><span class="n">15</span><span>Where data runs thin<span class="badge">Try it</span></span></a>
<a href="#s-playoffs"><span class="n">16</span><span>Spring is different, a little</span></a>
<a href="#s-hothand"><span class="n">17</span><span>The hot hand<span class="badge">Try it</span></span></a>
</div>
<div class="toc-act">
<p class="toc-act-h"><span>V</span>Judgment</p>
<a href="#s-sengun"><span class="n">18</span><span>The Şengün test</span></a>
<a href="#s-team"><span class="n">19</span><span>Building a team<span class="badge">Try it</span></span></a>
<a href="#s-coda"><span class="n">20</span><span>What the episode is about</span></a>
</div>
</nav>

<p class="quick-start"><b>Two minutes?</b> Try three experiments: <a href="#fig-kalman">give a player a 60-game injury</a>, <a href="#fig-dfs">run a season of daily fantasy with no skill</a> and <a href="#fig-coins">flip coins until the hot-hand paradox shows up</a>.</p>

</article>

<div class="act" id="act-1">
<div aria-hidden="true" class="act-num">I</div>
<h2 class="act-title">The machine</h2>
<p class="act-sub">How a box score becomes a belief</p>
</div>

<section class="sec prose has-notes" id="s-origins" data-t="46" data-t2="305" data-short="A daily system">

<header class="sec-head">
<div class="stamp"><span class="num">01</span><span class="ts">0:46 – 5:05</span></div>
<h2>A projection system for the middle of the season</h2>
</header>

I came to basketball numbers from baseball, through a long-running and intensely competitive fantasy baseball league. Its founder, Dan Rosenheck, now the data editor at *The Economist*, built intricate projection systems and taught me the problem DARKO would eventually be built around: how to weight what happens during a season.

Around 2005 or 2006, baseball lost its pull. Fantasy strategy had collapsed into cramming a roster with as much WAR as possible. One player simply dominated another; there were no trade-offs left to think about. Then the Celtics traded for Kevin Garnett, and I, a bandwagon fan of the worst kind, followed them into basketball and its young analytics scene.

Baseball's best-known projection systems, such as ZiPS and Steamer, forecast the next season from the previous three or four, giving each year a fixed weight. They are good at it. Their in-season updates, as I see it, are bolted on. Arbitrary weights make the projections lurch between overreacting and underreacting to recent games, with little connection to the careful method used in the winter.

<aside class="note"><b>The name.</b> DARKO stands for Daily Adjusted and Regressed Kalman Optimized projections. In 2022 it lived in a Shiny app built by Andrew Patton.</aside>

DARKO starts from the other end. Every morning it re-estimates every player in the league from everything they have done up to the night before. It produces box-score projections for the next game and DPM, short for Daily Plus Minus: the points per 100 possessions a player adds over an average one. Its big idea was handling the in-season weighting properly: deciding how much recency should count.

</section>

<section class="sec prose has-notes" id="s-decay" data-t="305" data-t2="490" data-short="Weight every game">

<header class="sec-head">
<div class="stamp"><span class="num">02</span><span class="ts">5:05 – 8:10</span></div>
<h2>Weight every game</h2>
</header>

<aside class="note photo-note wide-photo"><img alt="Aerial photograph: a U.S. Navy destroyer steaming away from four white rings of foam where its depth charges exploded" decoding="async" height="880" loading="lazy" src="/research-figures/how-darko-forgets/navy-1943.jpg" width="1148"/><b>Born tracking submarines.</b> Exponential smoothing began with Robert G. Brown, a U.S. Navy analyst who in 1944 built it into a fire-control device that tracked enemy submarines. After the war he used it to forecast demand for spare parts; Charles Holt and Peter Winters extended it to trends and seasons in 1957 and 1960.<span class="credit">A Navy destroyer's depth charges off Attu, May 1943. U.S. Navy photo 80-G-65977</span></aside>

The idea came from Tom Tango, the baseball analyst who writes as Tangotiger. Keep every game a player has ever played, but multiply each game's weight by some number β for every day since it happened. Last night's game counts fully. A game from 30 days ago counts β<sup>30</sup>. Then search for the β that predicts best.

I think of the system as elegant, and the elegance is practical. One rule handles the offseason and the middle of the season at once. There's no separate logic for November and March, for a hot streak or a long layoff. (In practice DARKO also caps how many days a single gap between games can count, stat by stat, so a quiet summer doesn't wipe out a shooter's history.)

<figure class="fig mid" id="fig-dial">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">The memory dial</div>
<p class="fig-title">One number decides how fast the past fades</p>
<p class="fig-sub">Each bar is one of a player's past games, weighted relative to last night's. Turn the dial and watch where half of the total weight sits.</p>
</div>
<div class="controls">
<div class="control">
<label for="dial-hl">Half-life <output id="dial-hl-out"></output></label>
<input id="dial-hl" max="100" min="0" step="1" type="range" value="50"/>
</div>
<div aria-label="Presets" class="seg" role="group">
<button aria-pressed="false" data-v="5.1" type="button">Minutes</button>
<button aria-pressed="true" data-v="66.5" type="button">Points</button>
<button aria-pressed="false" data-v="249.2" type="button">Free-throw %</button>
<button aria-pressed="false" data-v="1503.2" type="button">Corner 3 %</button>
</div>
</div>
<div class="chart" id="dial-chart"></div>
<div aria-live="polite" class="readout" id="dial-readout"></div>
</div>
<figcaption>Half-lives in games use DARKO's published in-season equivalents. β is the per-day multiplier from the published half-life in days: β = 0.5<sup>1/days</sup>.</figcaption>
</figure>

The useful way to think about β is its half-life: how long until a game counts half as much as last night's. A β of 0.99 per day is a half-life of about 69 days. A β of 0.999 stretches it to almost two years. And DARKO doesn't use one β. In 2022 it tracked about 85 box-score measures, from two-point shooting to assist rate to shot distance, and each got its own, chosen by a differential evolution optimizer to predict future games best.

<figure class="fig" id="fig-halflives">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">36 stats, 36 memories</div>
<p class="fig-title">DARKO forgets a player's role in days and their shooting touch over years</p>
<p class="fig-sub">Half-life of each stat in DARKO's current fit, on a log scale. Hover or tap a dot for the stat.</p>
</div>
<div aria-hidden="true" class="legend">
<span><i class="key-dot c-cool"></i>Role</span>
<span><i class="key-dot c-noise"></i>Volume and rate</span>
<span><i class="key-dot c-signal"></i>Shooting touch</span>
</div>
<div class="chart" id="halflives-chart"></div>
<details class="table-view"><summary>Table view</summary><div class="tv"></div></details>
</div>
<figcaption>Source: DARKO's published half-lives (darko.app About page), for a 31-year-old; DARKO adjusts the rate with age. Games are the in-season equivalent over the 2025–26 schedule.</figcaption>
</figure>

The fitted values span almost three orders of magnitude, and their order tells a story. Stats that describe a role, such as whether a player starts or how many minutes they get, are set by a coach and can change overnight, so DARKO forgets them within days. Volume stats, like how often a player shoots threes or how much of the offense runs through them, settle over a month or so. Shooting percentages sit at the other extreme. They change slowly, and each game shows them through a tiny keyhole, so the model holds on to years of evidence before it believes a change. Corner three-point percentage, built on few attempts and lots of luck, has a half-life of about four years.

### Testing the logic

The same logic can be tested with nothing but game logs. For every player-game from 2020–21 through 2025–26, we forecast each player's next game from their earlier games using memories of different lengths, and measured how far off each forecast was.

<figure class="fig" id="fig-experiment">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">An experiment</div>
<p class="fig-title">Forget too fast and you chase noise; too slowly and you miss change</p>
<p class="fig-sub" id="exp-sub">Each line shows how much of the best achievable forecast improvement a memory of that length captures. The peak is the right memory. Blue dots mark DARKO's published half-life.</p>
</div>
<div aria-label="Choose a stat" class="seg" id="exp-pick" role="group" style="margin-bottom:.6rem"></div>
<div class="split r2">
<div class="chart" id="experiment-chart"></div>
<div>
<p class="fig-sub" style="margin-bottom:.4rem"><b>How predictable is the next game?</b> How much the best memory cuts next-game error, compared with guessing the league average. Click a bar to see that stat's curve.</p>
<div class="chart" id="experiment-bars"></div>
</div>
</div>
<div aria-live="polite" class="readout" id="exp-readout"></div>
</div>
<figcaption id="exp-cap">Method: for 153,680 player-games from 2020–21 through 2025–26, each player's next-game rate was forecast from an exponentially weighted average of earlier games, shrunk toward the league average with a prior tuned for each memory length. The clock is DARKO's own: calendar days, with each stat's cap on how much a single gap can count. Errors are squared and weighted by minutes or attempts. NBA box scores; every game since 1996–97 counts as history.</figcaption>
</figure>

<p id="exp-text">Every curve rises and then falls. Too short a memory chases noise; too long a memory misses real change. And the peaks line up with DARKO. Ranked from shortest to longest, the best memories in this simple test match DARKO's published half-lives almost exactly (a rank correlation of 0.97), and DARKO's own numbers land at or next to the top of every curve. Minutes want a memory of about a week; steals and three-point percentage want most of a year or more.</p>

The second panel explains why the shooting memories are so long. Memory helps most where the next game is predictable at all, as with minutes and shot volume. For three-point percentage, even the best possible memory improves on a league-average guess by less than 1 percent. A single night of three-point shooting is almost pure noise, so a forecaster has to collect a lot of nights before it learns anything. By Darryl Blackport's estimate, three-point percentage needs [about 750 attempts](/research/stabilization-rates-and-the-padding-approach), two seasons for a busy shooter, before it is roughly 70 percent skill and 30 percent luck. The curves are also flat near their peaks. For free throws, anything from about 200 days to nearly two years works nearly as well, which is a reminder that the exact number matters less than its order of magnitude.

</section>

<section class="sec prose has-notes" id="s-kalman" data-t="490" data-t2="670" data-short="Tracking a rocket">

<header class="sec-head">
<div class="stamp"><span class="num">03</span><span class="ts">8:10 – 11:05</span></div>
<h2>Tracking a rocket</h2>
</header>

Exponential decay is half of DARKO's memory. The other half is a modified Kalman filter, run in parallel over the same inputs.

Canzhi had never used one, so I reached for the textbook example. You are tracking a rocket by radar. Every radar return is noisy, because a cloud is in the way or the instrument is only good to within a few miles. Between returns, the rocket keeps moving. The filter balances those two facts. It carries an estimate along with a measure of its own uncertainty, and it moves the estimate part of the way toward each new measurement. That fraction, the Kalman gain, is large when the filter is unsure of itself or the measurement is precise, and small when the filter is confident or the measurement is noisy.

<aside class="note" id="note-kalman"><b>From the moon to the box score.</b> Rudolf Kálmán published the method in 1960. That fall he presented it at NASA's Ames Research Center, where Stanley Schmidt's team, working on navigation for a flight around the moon, turned it into the extended Kalman filter. Through MIT's Instrumentation Laboratory it went into Apollo's guidance computer, and versions of it still track aircraft today.</aside>

<figure class="fig photo-plate" id="fig-apollo">
<div class="plate three">
<div class="plate-item">
<img alt="Color portrait of Rudolf Kálmán in his late seventies, white-haired, in a pinstriped suit and checked tie, against a blue patterned backdrop" decoding="async" height="800" loading="lazy" src="/research-figures/how-darko-forgets/kalman-2007.jpg" style="object-position: 62% 38%" width="1200"/>
<p class="figcap"><b>Rudolf Kálmán, December 2007,</b> as an emeritus professor at ETH Zürich. The following year the filter won him the National Academy of Engineering's Charles Stark Draper Prize.</p>
</div>
<div class="plate-item">
<img alt="Black-and-white photograph: a man stands at an IBM printer while a woman sits at the IBM 704's control console in a room full of cabinets" decoding="async" height="963" loading="lazy" src="/research-figures/how-darko-forgets/ames-ibm704-1958.jpg" width="1200"/>
<p class="figcap"><b>Ames Research Center, October 1958.</b> William A. Mersman and Marcelline Chartz at the lab's IBM 704. Schmidt's team worked out its navigation filter on Ames's 704.</p>
</div>
<div class="plate-item">
<img alt="Color photograph: astronaut Jim Lovell, eye pressed to the spacecraft's navigation optics, with a keypad display unit above" decoding="async" height="829" loading="lazy" src="/research-figures/how-darko-forgets/apollo8-lovell-1968.jpg" width="1200"/>
<p class="figcap"><b>Apollo 8, December 1968.</b> Jim Lovell at the command module's guidance and navigation station, eye to the optics, with the computer's display and keyboard at upper right.</p>
</div>
</div>
<figcaption>Photos: Kálmán, <a href="https://commons.wikimedia.org/wiki/File:ETH-BIB-Kalman,_Rudolf_E._(1930-2016)-HK_04-01925.jpg">ETH-Bibliothek Zürich, Bildarchiv / photographer unknown / HK_04-01925</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>, resized and cropped (this version is shared under the same license); Ames and Apollo 8, NASA.</figcaption>
</figure>

Swap the rocket for a player's true shooting ability, or rebounding, or anything else. Talent moves: players improve, age and get hurt. Each game is a noisy reading of it.

<figure class="fig" id="fig-kalman">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Try it</div>
<p class="fig-title">A Kalman filter tracking a player whose true talent drifts</p>
<p class="fig-sub">The blue line is the player's true talent, which no one gets to see. Grey dots are single games. The orange line and band are the filter's belief and its uncertainty.</p>
</div>
<div class="controls">
<div class="control">
<label for="kf-q">How fast talent changes <output id="kf-q-out"></output></label>
<input class="cool" id="kf-q" max="100" min="0" step="1" type="range" value="35"/>
</div>
<div class="control">
<label for="kf-r">How noisy one game is <output id="kf-r-out"></output></label>
<input id="kf-r" max="100" min="0" step="1" type="range" value="55"/>
</div>
<div class="btn-row">
<button class="hdf-btn" id="kf-new" type="button">New player</button>
<button aria-pressed="false" class="hdf-btn" id="kf-gap" type="button">Add a 60-game injury</button>
</div>
</div>
<div class="chart" id="kalman-chart"></div>
<div aria-live="polite" class="readout" id="kalman-readout"></div>
<div aria-hidden="true" class="legend">
<span><i class="key-line c-cool"></i>True talent (hidden)</span>
<span><i class="key-dot c-noise"></i>One game</span>
<span><i class="key-line c-signal"></i>Filter's estimate</span>
<span><i class="key-band c-signal"></i>Its uncertainty (±1 SD)</span>
</div>
</div>
<figcaption>A local-level Kalman filter: talent follows a random walk with per-game step σ<sub>talent</sub>, and each game adds independent noise σ<sub>game</sub>. The half-life shown is the steady state's equivalent exponential decay.</figcaption>
</figure>

Move the sliders and a pattern appears. After a few dozen games the gain stops changing, and a filter with a constant gain is exactly exponential decay. Its half-life is set by a single ratio: how much talent moves from one game to the next against how noisy one game is. So the two halves of DARKO's memory are close relatives. I knew that feeding both to the model would create collinearity, and fed both anyway, expecting the later feature-selection step to sort out the overlap.

The filter also explains a piece of sports-statistics folklore. Analysts talk about a stat's stabilization point, the sample size at which it is half skill and half noise. In Kalman terms, that is simply the point where the gain falls to one half: from then on, each new game moves the belief less than halfway toward that game's result.

The modification matters in basketball. A textbook filter treats every measurement as equally informative. A game with one three-point attempt says far less than a game with twelve, so DARKO's version accepts a sample weight for every game. One more property of the filter will matter later. While no measurements arrive, uncertainty keeps growing. A player who sits out for months comes back with a wide band of doubt, so the first games back move the estimate a lot. Try the injury button, and remember it when we get to Kevin Durant.

</section>

<section class="sec prose has-notes" id="s-velocity" data-t="1013" data-t2="1279" data-short="Speed and acceleration">

<header class="sec-head">
<div class="stamp"><span class="num">04</span><span class="ts">16:53 – 21:19</span></div>
<h2>Speed and acceleration</h2>
</header>

A listener, Zach Feldman, asked how DARKO handles stats that change together. Canzhi had the canonical case in mind: Brandon Ingram.

Free-throw shooting and three-point shooting draw on the same touch, and each predicts the other. When Ingram's three-point shooting jumped, a model that only looked at decayed averages should have been skeptical, because three-point percentage is noisy and jumps are usually luck. But his free-throw percentage was climbing fast at the same time. Alongside each stat's level, DARKO tracks its first and second derivatives, the speed and acceleration of a skill. When related skills accelerate together, the model can believe a breakout sooner than either stat would justify on its own.

<figure class="fig mid" id="fig-ingram">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">The canonical case</div>
<p class="fig-title">Brandon Ingram's free throws and threes rose together</p>
<p class="fig-sub">Season shooting percentages. The 2019–20 jump in both is the kind of joint movement DARKO's derivative features are built to notice.</p>
</div>
<div class="chart" id="ingram-chart"></div>
<details class="table-view"><summary>Table view</summary><div class="tv"></div></details>
</div>
<figcaption id="ingram-cap">Source: Basketball-Reference season totals.</figcaption>
</figure>

I check whether features like these earn their place in two ways. SHAP values attribute a tree model's predictions to its inputs. Boruta, a selection method, keeps a feature only if it beats randomly shuffled copies of the features.

</section>

<section class="sec prose has-notes" id="s-features" data-t="670" data-t2="1013" data-short="340 features, one tree">

<header class="sec-head">
<div class="stamp"><span class="num">05</span><span class="ts">11:10 – 16:53 · 59:35 – 1:02:14 · 1:06:08</span></div>
<h2>Three hundred and forty features, one tree</h2>
</header>

Multiply it out. Each of the 85 stats yields four features: a decayed average, a Kalman estimate, and the first and second derivatives. That's 340, plus biographical inputs like height and weight, describing where every player stands in every skill on every day. At its core, I'd describe DARKO as an elaborate feature-generation engine.

<figure class="fig" id="fig-engine">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">The engine, circa 2022</div>
<p class="fig-title">From box scores to a projection in five stages</p>
</div>
<div class="chart" id="engine-chart"></div>
<div aria-hidden="true" class="legend" style="margin-top:.6rem">
<span><i class="key-dot c-signal"></i>Decayed average</span>
<span><i class="key-dot c-cool"></i>Kalman estimate</span>
<span><i class="key-dot c-aqua"></i>Speed (1st derivative)</span>
<span><i class="key-dot c-noise"></i>Acceleration (2nd derivative)</span>
</div>
</div>
<figcaption>Counts as described on the episode. DPM's model keeps far more features than the single-stat models.</figcaption>
</figure>

The features feed LightGBM, a gradient-boosted tree library. I came to it a little after XGBoost had made boosted trees the default tool for tabular data. Before the trees comes a selection step. For a single box-score stat, about 20 of the candidates survive. DPM is far hungrier and keeps 100 to 120.

<div class="exchange">
<div class="voice canzhi"><div class="who"><i></i>Canzhi</div><p>Why select features at all? Gradient-boosted trees are supposed to ignore useless inputs on their own.</p></div>
<div class="voice kostya"><div class="who"><i></i>Me</div><p>Mostly speed. Pruning hasn't bought much accuracy, but 30 features fit dramatically faster than 340, and that makes tuning practical. Lower variance and easier interpretation are real benefits, but secondary ones.</p></div>
<div class="landed"><b>Where it landed</b>Speed is reason enough. Canzhi, no fan of over-engineering, agreed.</div>
</div>

The design pays off in reuse. Because every feature already summarizes a player's history, a new question is just a new target. In 2022 I was pointing the same feature store at survival in the league, at DPM several years out, even at future salary, each a few lines of code. Most time-series models force a fresh decision about lag windows (the last 10 days, or 30, or 50?) every time they are built. DARKO's decayed features make that decision once.

The design also extends. A listener, Luke Connelly, asked whether it could handle very sparse stats, such as left-block post-ups. It could. Darryl Blackport's pbpstats tracks about 350 box-score measures and DARKO used 85; adding another mostly means choosing its denominator, the sample weight that says how much evidence a game holds. If a stat turns out to be pure noise, its filter regresses everyone to the league average, the feature carries no information, and selection drops it.

### The machine room

None of this ran in a data center. In 2022, producing DARKO meant running 15 or 16 Jupyter notebooks in sequence every morning on a prebuilt gaming PC, neon lights and all, though I'm no gamer. I had a demanding day job as a lawyer, had learned to code at 32 or 33, and GitHub Copilot had ended my long war with syntax. Canzhi's verdict: DARKO was over-engineered and under-engineered at the same time.

<figure class="fig mid" id="fig-pc">
<div aria-label="Illustration: a glowing gaming PC running a chain of sixteen notebooks each morning" class="chart" id="pc-illo"></div>
</figure>

I agreed that somebody should rewrite it. But offered a choice between six months of rewriting and new problems, new problems won every time.

</section>

<div class="act" id="act-2">
<div aria-hidden="true" class="act-num">II</div>
<h2 class="act-title">A moving world</h2>
<p class="act-sub">When the thing you're measuring changes underneath you</p>
</div>

<section class="sec prose has-notes" id="s-league" data-t="1290" data-t2="1845" data-short="Relative to the league">

<header class="sec-head">
<div class="stamp"><span class="num">06</span><span class="ts">21:30 – 30:45</span></div>
<h2>Relative to the league</h2>
</header>

Before DARKO judges any player, it subtracts the league. Each stat is modeled as a player's distance from the league average on that date, and the average is added back at the end. That makes the league average a forecasting problem of its own. If free-throw shooting across the league is low after ten games, is that real, or noise?

Modeling the league turned up what I call seasonality. Teams start the season sloppy, with fewer assists, more turnovers and a faster pace. As the season goes on, assists rise, turnovers fall and shooting improves. And every year there was a strange dip in February that took me a while to place. It was the All-Star break. For two or three games after a week off, assist rates fall and turnovers rise, as if the season had restarted.

<figure class="fig" id="fig-season">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Seasonality</div>
<p class="fig-title" id="season-title">The league gets sharper as the season goes on</p>
<p class="fig-sub" id="season-sub">League-wide rates by week of the season, relative to each season's own average, so that eras and rule changes cancel out.</p>
</div>
<div aria-label="Choose a stat" class="seg" id="season-pick" role="group"></div>
<div class="chart" id="season-chart"></div>
<div aria-live="polite" class="readout" id="season-readout"></div>
</div>
<figcaption id="season-cap"></figcaption>
</figure>

<figure class="fig mid" id="fig-asb">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">The All-Star reset</div>
<p class="fig-title" id="asb-title">What happens in the games right after the break</p>
<p class="fig-sub" id="asb-sub">Team games before and after the All-Star break, relative to the surrounding stretch.</p>
</div>
<div aria-label="Choose a stat" class="seg" id="asb-pick" role="group"></div>
<div class="chart" id="asb-chart"></div>
<div aria-live="polite" class="readout" id="asb-readout"></div>
</div>
<figcaption id="asb-cap"></figcaption>
</figure>

Twenty-five normal seasons back the opening-weeks pattern without exception: every one of them starts sloppier than it ends. The post-break reset is real but smaller, and a little different from how I described it on the show. For the first few games back, teams play faster and score less efficiently. Assists and turnovers barely move.

Canzhi pointed out that this was a fan's intuition, rust and sloppiness, borne out by data, and suggested that with fine-grained tracking data on player speed and workload you might be able to explain the pattern instead of just modeling it. I agreed. The better your data, the less you need proxies.

The calendar turned out to be a fragile proxy. DARKO used Facebook's Prophet, a time-series package, to model league trends, and Prophet keys on dates. Then COVID moved the season. Opening night came at Christmas, games were played in August, and a bubble near Orlando had no crowds and, in effect, no home teams. I rewrote the module to rely less on the calendar and more on quantities that describe what has actually happened, such as how many possessions a team has played so far. Eventually I expected to replace Prophet with another gradient-boosted model, once one could reproduce its patterns.

<figure class="fig mid" id="fig-hca">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">The pandemic broke a constant</div>
<p class="fig-title" id="hca-title">Home-court advantage, season by season</p>
<p class="fig-sub" id="hca-sub">Average home margin in regular-season games.</p>
</div>
<div class="chart" id="hca-chart"></div>
<details class="table-view"><summary>Table view</summary><div class="tv"></div></details>
</div>
<figcaption id="hca-cap"></figcaption>
</figure>

The pandemic also broke a constant that every model had leaned on. From 1997–98 through 2018–19, home teams won about 60 percent of their games, by about three points. The edge was already shrinking before the shutdown, and in 2020–21 games played in empty arenas it vanished: home teams won half the time, with an average margin of essentially zero. Games with even a few thousand fans looked closer to normal, and in the 2020 bubble playoffs home teams went 40–43. Five seasons later the advantage has come back only partway, to about two points. A model whose sense of normal came from the 2000s would have been wrong for years.

</section>

<section class="sec prose has-notes" id="s-refs" data-t="1845" data-t2="2267" data-short="The whistles changed">

<header class="sec-head">
<div class="stamp"><span class="num">07</span><span class="ts">30:45 – 37:47</span></div>
<h2>The season the whistles changed</h2>
</header>

Before the 2021–22 season, the NBA told referees to stop rewarding what it called non-basketball moves: the lunges into defenders, leg kicks and rip-throughs that shooters had learned to use to draw fouls.

I was skeptical that you could simply tell referees to call a better game. It worked, at least for a while, and DARKO went wrong in a way it almost never does. It over-predicted fouls and free throws in game after game: by my count on the show, 12 or 13 in a row.

<figure class="fig" id="fig-ftrule">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">The rule change</div>
<p class="fig-title" id="ft-title">Free throws fell off a cliff in October 2021</p>
<p class="fig-sub" id="ft-sub">League free-throw attempts per 100 field-goal attempts, by month.</p>
</div>
<div class="chart" id="ftrule-chart"></div>
<div class="split" style="margin-top:1rem">
<div>
<p class="fig-sub" style="margin-bottom:.5rem"><b>The players who lived at the line.</b> Free-throw attempts per 36 minutes, by season.</p>
<div aria-hidden="true" class="legend">
<span><i class="key-dot c-noise"></i>2020–21</span>
<span><i class="key-dot c-signal"></i>First month of 2021–22</span>
<span><i class="key-dot c-cool"></i>Rest of 2021–22</span>
</div>
<div class="chart" id="ftplayers-chart"></div>
</div>
<div class="readout" id="ftrule-readout" style="align-self:center"></div>
</div>
</div>
<figcaption id="ft-cap"></figcaption>
</figure>

Every model misses. This miss was different because of its direction. A well-calibrated model's errors look like coin flips: too high, too low, too low, too high. If each miss were a fair coin, 13 straight misses on the high side would come up about once in 8,000 tries. The run was the model's own alarm that the world had changed. DARKO's sense of normal variation came from 24 years of NBA data, and nothing in those years looked like this. The simple forecaster below, rebuilt from box scores, tells the same story: it guessed too high on each of the season's first 10 nights, and later 14 in a row.

<figure class="fig" id="fig-runs">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Noise or a new world?</div>
<p class="fig-title" id="runs-title">Opening-week forecast misses, season by season</p>
<p class="fig-sub" id="runs-sub">A simple forecaster predicts each night's league free-throw rate from everything before it. Orange bars are nights it guessed too high; blue, too low.</p>
</div>
<div class="chart" id="runs-chart"></div>
<div aria-live="polite" class="readout" id="runs-readout"></div>
</div>
<figcaption id="runs-cap"></figcaption>
</figure>

<div class="exchange">
<div class="voice canzhi"><div class="who"><i></i>Canzhi</div><p>A model with no human in the loop will always lag a change like this. A person who watched a few games would have seen it.</p></div>
<div class="voice kostya"><div class="who"><i></i>Me</div><p>Watching tells you something is different. It doesn't tell you how much. Treat the new games as the whole truth and you overreact: referees relax, players adapt, and by January James Harden's free-throw rate had already swung back a long way. Throw out the model whenever something looks different and you end up somewhere bad too.</p></div>
<div class="landed"><b>Where it landed</b>A model should sometimes be fast and sometimes slow, and the hard part is knowing which. A rule-change flag doesn't solve it, because a point of emphasis has no clear end. Do referees stop caring by Christmas? Nobody can say.</div>
</div>

The data bears out the caution. By the end of 2021–22, the league's free-throw rate had climbed back almost exactly to where it had been the season before. A model that had fully believed October would have been wrong by spring.

The fix I made wasn't aimed at free throws. It gave the league-trend model more decayed features, trailing and lagged, as outside regressors, so it could see several stats moving at once instead of each one alone. Rerun on the start of that season, the model over-predicted 10 of the first 13 games instead of nearly all of them. That meant accepting an error of about one standard deviation instead of three.

</section>

<section class="sec prose has-notes" id="s-time" data-t="2270" data-t2="2557" data-short="Time, not seasons">

<header class="sec-head">
<div class="stamp"><span class="num">08</span><span class="ts">37:50 – 42:37</span></div>
<h2>Time, not seasons</h2>
</header>

A listener asked about aging. For a daily model, aging is nearly a rounding error, since each morning DARKO ages every player by one day. It matters over an offseason, and it is built into the decay and Kalman machinery itself rather than added as an input to the trees: a curve with an intercept, a linear term and a squared term that nudges each feature by age.

Other events get the same treatment. When a player changes teams, or a team changes coaches, DARKO pulls that player's features partway back toward the league average, by amounts it solves for, and becomes less sure of what it knows, which effectively raises its learning rate. The pull is strongest for stats that describe a role, like starting and usage, which a new team resets. Skills like shooting travel with the player. All told, the simple rule of weighting by β<sup>days</sup> hides 30 or 40 fitted parameters.

<figure class="fig mid" id="fig-boundary">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">What a summer is made of</div>
<p class="fig-title">DARKO has no "new season" switch. It models what a new season contains.</p>
</div>
<div class="chart" id="boundary-chart"></div>
</div>
</figure>

What DARKO doesn't have is a flag for a new season. I tried one and found little value. About 150 days of decay, plus the team-change and coach-change adjustments, already captured nearly everything a new season means. Canzhi agreed: a season is an arbitrary cutoff, and what matters is that time passed and circumstances changed. Measure those directly and the boundary takes care of itself.

</section>

<div class="act" id="act-3">
<div aria-hidden="true" class="act-num">III</div>
<h2 class="act-title">What counts as evidence</h2>
<p class="act-sub">Defense, garbage time, the preseason, and the players who never seem to age</p>
</div>

<section class="sec prose has-notes" id="s-defense" data-t="2560" data-t2="3138" data-short="Defense and RAPM">

<header class="sec-head">
<div class="stamp"><span class="num">09</span><span class="ts">42:40 – 52:18</span></div>
<h2>The invisible half of the floor</h2>
</header>

A friend of Canzhi's wanted to know how good DARKO is on defense, the half of basketball the box score barely sees. A traditional box score records steals, blocks, defensive rebounds and fouls. DARKO's data, drawn from pbpstats, goes further, and one of its odder inputs turned out to be revealing: goaltending violations.

Blocks are partly a stand-in for rim protection. A player who piles up goaltends may be hunting blocks rather than protecting the rim, and the model learned to discount that player's blocks. Hassan Whiteside graded poorly for this reason, and Andre Drummond took a hit too.

Still, the box score isn't what drives DARKO's defensive ratings. On/off data is: how a team does with a player on the floor versus off it. I compared DPM to Jacob Goldstein's earlier xPIPM, which showed that a blend of box-score stats and on/off data can approximate long-run RAPM well.

DPM makes that blend explicit. It combines a box-score estimate with an on/off estimate, and shifts weight toward on/off as a player's possessions pile up. The handoff happens sooner on defense, because the box score knows less about it.

<figure class="fig mid" id="fig-blend">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">How DPM blends its evidence</div>
<p class="fig-title">The box score speaks first; on/off data takes over</p>
<p class="fig-sub">On/off's share of a player's rating is possessions ÷ (possessions + prior). The prior is 10,000 possessions on offense and 6,000 on defense.</p>
</div>
<div class="controls">
<div class="control">
<label for="blend-p">Career possessions <output id="blend-p-out"></output></label>
<input id="blend-p" max="100" min="0" step="1" type="range" value="30"/>
</div>
</div>
<div class="chart" id="blend-chart"></div>
<div aria-live="polite" class="readout" id="blend-readout"></div>
</div>
<figcaption>Blend constants from DARKO's current fit, as published on darko.app. A starter plays about 5,000 possessions a season.</figcaption>
</figure>

### The argument about RAPM

That brought the conversation to the foundation of public impact metrics, and to the longest disagreement of the episode.

RAPM, regularized adjusted plus-minus, works like this. Break every game into stretches in which the same ten players are on the floor. Record how each stretch went. Then find the set of player values that best explains all of those stretches at once. Done as ordinary regression, called APM, the answer is unstable, because teammates share the floor so much that their effects are tangled together. Ridge regression stabilizes it by pulling every player's value toward zero unless the data insists otherwise.

<div class="aside-card">
<h4>Twenty years of plus-minus</h4>
<dl class="then-now">
<dt>2004</dt><dd>Dan Rosenbaum publishes adjusted plus-minus, and blends it with a box-score regression, the first statistical plus-minus. He also downweights garbage time.</dd>
<dt>2010</dt><dd>Joseph Sill adds ridge regression, and shows that unregularized one-season APM predicts games worse than home-court advantage alone.</dd>
<dt>2014</dt><dd>ESPN's Real Plus-Minus, built by Jeremias Engelmann, shrinks toward a box-score prior instead of zero. Daniel Myers's BPM fits the box score to long-run RAPM.</dd>
<dt>2019–21</dt><dd>RAPTOR, LEBRON, EPM and DRIP, each some mix of box score, tracking data and a regularized on/off model. DARKO's DPM belongs to the same family.</dd>
</dl>
</div>

<figure class="fig" id="fig-rapm">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Try it</div>
<p class="fig-title">Two teammates, one scoreboard: why plus-minus needs a prior</p>
<p class="fig-sub">A star (true value +4) and a role player (true value −1) share most of their minutes. Each dot is one simulated season's estimate. Change how often they play apart and what the estimates shrink toward.</p>
</div>
<div class="controls">
<div class="control">
<label for="rapm-apart">Minutes they play apart <output id="rapm-apart-out"></output></label>
<input id="rapm-apart" max="100" min="0" step="1" type="range" value="12"/>
</div>
<div class="control">
<label for="rapm-lam">Ridge penalty (λ) <output id="rapm-lam-out"></output></label>
<input id="rapm-lam" max="100" min="0" step="1" type="range" value="45"/>
</div>
<div aria-label="Shrink toward" class="seg" id="rapm-prior" role="group">
<button aria-pressed="true" data-v="zero" type="button">Shrink to zero</button>
<button aria-pressed="false" data-v="box" type="button">Shrink to a box-score prior</button>
</div>
</div>
<div class="chart" id="rapm-chart"></div>
<div aria-live="polite" class="readout" id="rapm-readout"></div>
<div aria-hidden="true" class="legend">
<span><i class="key-dot c-signal"></i>Star's estimate</span>
<span><i class="key-dot c-cool"></i>Role player's estimate</span>
<span><i class="key-line c-ink"></i>True values</span>
</div>
</div>
<figcaption>Simulation: 80 seasons of 3,000 possessions each; the two players' plus-minus is the only thing measured. The box-score prior is centered on +2.5 for the star and −0.5 for the role player, close to the truth but not equal to it.</figcaption>
</figure>

<div class="exchange">
<div class="voice canzhi"><div class="who"><i></i>Canzhi</div><p>It bothers me that every box-score metric is still fit to RAPM, a method more than a decade old with known flaws. Ridge pulls every player toward zero, and everyone knows that's the wrong prior.</p><p>If a person told the model to pull five stars toward +2 instead, it would surely do better. A human trivially improves RAPM.</p></div>
<div class="voice kostya"><div class="who"><i></i>Me</div><p>Always ridge regress. With enough games and varied enough rotations, the penalty would shrink on its own and RAPM would land on APM anyway, so a well-fit RAPM should beat APM.</p><p>But the point about priors is right. You could fit the box-score model to a prior-informed RAPM instead, one that pulls LeBron toward +5 because his box score says so.</p></div>
<div class="landed"><b>Where it landed</b>Then we made it recursive. Use the box-score model as RAPM's prior, refit the box-score model to that better RAPM, and repeat, each round adding less but still adding something. As far as I knew then, nobody had published such a thing, and it looked like too much of a pain to build.</div>
</div>

I also had a cautionary tale about getting too clever. An early version of DARKO's plus-minus, built before good RAPM data was available, was fit to daily plus-minus adjusted for opponents but not for teammates. With 20 years and 800,000 rows of box scores, the noise should have washed out. It didn't. The result was so entangled with team quality that the top nine players all came from one team. The lesson I took was not to reinvent the wheel.

</section>

<section class="sec prose has-notes" id="s-garbage" data-t="3155" data-t2="3420" data-short="Garbage time, preseason">

<header class="sec-head">
<div class="stamp"><span class="num">10</span><span class="ts">52:35 – 55:40 · 1:35:00 – 1:41:30</span></div>
<h2>Downweight it, don't toss it</h2>
</header>

Canzhi wondered whether garbage time, the minutes after a game has been decided, pollutes the numbers. I think the worry is oversold. There isn't that much of it, it largely cancels out, and it holds real information. Ken Pomeroy's college ratings make the case. Cap every margin of victory at 20 points and the ratings predict worse. Cap at 30 and they're still worse than not capping at all. Winning by 50 says more than winning by 30, just progressively less.

<blockquote class="pull">“Downweight it but don't toss it.”<cite>From the episode, on garbage time</cite></blockquote>

One elegant way to downweight is to raise each margin to a power k between 0 and 1, so a 30-point win counts for less than 30 without being ignored. The same trick works on a player's on/off numbers. The time-decayed RAPM DARKO used at the time went further and layered in a win-probability model, which weighs possessions by how much the game was still in doubt.

<figure class="fig" id="fig-garbage">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Shrinking the blowouts</div>
<p class="fig-title">How a power below 1 tames big margins without ignoring them</p>
<p class="fig-sub">Each margin is replaced by margin<sup>k</sup>, rescaled so a 10-point game still counts as 10.</p>
</div>
<div class="controls">
<div class="control">
<label for="gt-k">Exponent k <output id="gt-k-out"></output></label>
<input id="gt-k" max="100" min="30" step="1" type="range" value="80"/>
</div>
</div>
<div class="split r2">
<div class="chart" id="gt-curve"></div>
<div class="chart" id="gt-bars"></div>
</div>
<div aria-live="polite" class="readout" id="gt-readout"></div>
</div>
</figure>

<figure class="fig" id="fig-blowout">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">How much garbage time is there?</div>
<p class="fig-title" id="blowout-title">One blowout, possession by possession</p>
<p class="fig-sub" id="blowout-sub"></p>
</div>
<div class="split r2">
<div class="chart" id="blowout-chart"></div>
<div class="chart" id="gtshare-chart"></div>
</div>
<div class="readout" id="blowout-readout"></div>
</div>
<figcaption id="blowout-cap"></figcaption>
</figure>

### The preseason is still basketball

The same instinct makes me a believer in the preseason, a stretch most fans ignore, though not inside DARKO, which uses no preseason games at all. This was a separate, team-level project. Basketball stabilizes quickly. By my estimate, it takes only about seven games for a team's net rating to say something real. So I pulled NBA.com's preseason game logs back to 2004, computed each team's preseason net rating and an opponent-adjusted version of it, and checked how well they predicted the regular season. My research at the time found them powerful predictors.

I credit Kevin Pelton with the idea, including a refinement: teams that won 60 games the year before tend to coast through the preseason, and their numbers deserve less weight. In 2021–22, my preseason model was running away with an informal win-projection contest on Twitter. It disliked the Blazers, whom other models liked, and it liked the Bulls. A player-level version, which could count Jayson Tatum's preseason minutes far more heavily than a training-camp invitee's, should do even better.

<figure class="fig mid" id="fig-preseason">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Exhibition games, real signal</div>
<p class="fig-title" id="pre-title">Preseason net rating against the regular season that followed</p>
<p class="fig-sub" id="pre-sub">Each dot is a team-season.</p>
</div>
<div class="chart" id="preseason-chart"></div>
<div class="readout" id="pre-readout"></div>
</div>
<figcaption id="pre-cap"></figcaption>
</figure>

The highlighted Bulls show the limits of a few exhibition games. They were 30–17 and second in the East on the day the episode aired, but Lonzo Ball had already played his last game of the season, on January 14. They went 16–19 the rest of the way and finished 46–36, with a net rating just below zero.

I suspect garbage time works the same way. A plus-minus model built only from blowout minutes would likely be remarkably informative. Canzhi, whose database labels every possession with a leverage index, offered to try it.

</section>

<section class="sec prose has-notes" id="s-plumbing" data-t="3346" data-t2="3734" data-short="Plumbing">

<header class="sec-head">
<div class="stamp"><span class="num">11</span><span class="ts">55:46 – 58:40 · 1:23:45 – 1:26:30 · 1:33:15</span></div>
<h2>Plumbing</h2>
</header>

Some of DARKO's design comes from fear. I deliberately built it on game-level box scores rather than play-by-play, using play-by-play only for training targets, because the play-by-play source could disappear. The best public source of parsed play-by-play is Darryl Blackport's pbpstats, and a site run by one person is fragile. Early in the 2021–22 season, Blackport said the NBA had grown boring and it was unclear how long the site would last. It was the nightmare scenario. The site survived, and my advice to listeners was to support the project's Patreon.

<figure class="fig mid" id="fig-pipes">
<div aria-label="Diagram: DARKO's data dependencies, from NBA.com through pbpstats to DARKO" class="chart" id="pipes-illo"></div>
</figure>

Canzhi's view was that a system built from scratch should derive everything, box scores included, from raw play-by-play under its own control. I agreed that the ideal was to parse NBA.com's play-by-play files directly with Blackport's open-source package and depend on no one else's site.

Scrapers are the other weak link. I had found a package that scraped historical betting lines, and then the betting site changed its API. So a feature only goes into DARKO if it exists for every game from some date forward, with no holes. DARKO's history in 2022 began in 1997–98. I skipped the first play-by-play season, 1996–97, because the data was too broken (games in which the players' minutes added up to about 200 instead of 240), a rare exception to my rule against discarding data. The history was also being pushed back into the 1980s, to answer the Jordan question, which meant imputing everything the old box scores never recorded.

<div class="aside-card later" id="plumbing-now">
<h4><span class="later-tag">2022 → 2026</span>What happened next</h4>
<p id="plumbing-now-text">darko.app now carries DPM for every season since 1996–97, and the Jordan question got a different kind of answer: a <a href="/wowy">with-or-without RAPM</a>, built the same way for every season back to 1956–57.</p>
</div>

</section>

<section class="sec prose has-notes" id="s-survivors" data-t="3740" data-t2="4243" data-short="The survivors">

<header class="sec-head">
<div class="stamp"><span class="num">12</span><span class="ts">1:02:20 – 1:10:43</span></div>
<h2>The survivors</h2>
</header>

My next project in 2022 was long-range projection: where will a player be in five or ten years? It ran straight into survivorship bias. Line players up by age and the averages flatter the old; in the example I gave, 37-year-olds can look better than 36-year-olds. Nobody improves at 37. The weaker players retired, and the sample filled up with LeBron James possessions.

<figure class="fig" id="fig-survivors">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Survivorship bias</div>
<p class="fig-title" id="surv-title">Average players by age, and you'll conclude that 37-year-olds are improving</p>
<p class="fig-sub" id="surv-sub">Two ways to look at the same careers.</p>
</div>
<div aria-label="View" class="seg" id="surv-pick" role="group">
<button aria-pressed="true" data-v="aging" type="button">Aging curves</button>
<button aria-pressed="false" data-v="survival" type="button">Who is still playing</button>
</div>
<div class="chart" id="surv-chart"></div>
<div aria-live="polite" class="readout" id="surv-readout"></div>
</div>
<figcaption id="surv-cap"></figcaption>
</figure>

The usual fixes are awkward. One is to keep playing retired players in the data on paper, with an assumed aging curve, which is circular when the aging curve is what you're trying to estimate. Dan Rosenheck, the friend from the fantasy league, suggested sidestepping the problem: model survival explicitly. Estimate the probability that a player is still in the league, and separately model how players age given that they are still playing.

The split has a freeing side effect. The aging model can be optimistic about a player at 35 or 36, because a separate model is responsible for saying how unlikely it is that the player is still around. My example was Alperen Şengün, who might project as a Hall of Fame talent at 35, conditional on still playing, something the survival model considered very unlikely.

### Distributions, not points

Long-range projections need honest uncertainty. For that, I had been using NGBoost, natural gradient boosting, which in my tests matched LightGBM's accuracy while predicting a whole distribution instead of a single number. It was slower and more annoying to use. I was also following XGBoostLSS, an extension of XGBoost to full distributions by the statistician Alexander März, which for about two years existed as a paper and a repository with no code in it, while people, me among them, asked about it in the issues. A few weeks before the episode, the code arrived. Canzhi teased that I could be found in every one of these repositories asking for sample-weight support. Guilty.

<aside class="note"><b>Contributor.</b> I added early stopping to NGBoost in 2021; the change was merged into the main project.</aside>

<div class="aside-card later" id="survivors-now">
<h4><span class="later-tag">2022 → 2026</span>What happened next</h4>
<p>The survival model became darko.app's <a href="/longevity">Longevity page</a>, which estimates how many seasons each active player has left and when they might retire.</p>
</div>

</section>

<div class="act" id="act-4">
<div aria-hidden="true" class="act-num">IV</div>
<h2 class="act-title">Keeping score</h2>
<p class="act-sub">Markets, thin data, the playoffs and the hot hand</p>
</div>

<section class="sec prose has-notes" id="s-dfs" data-t="4250" data-t2="4774" data-short="The edge isn't the projection">

<header class="sec-head">
<div class="stamp"><span class="num">13</span><span class="ts">1:10:50 – 1:19:34</span></div>
<h2>The edge isn't the projection</h2>
</header>

In DARKO's first season, I produced daily fantasy projections every day. DARKO projects minutes and every box-score stat for every player, which makes it a natural tool for DFS, and I fed its numbers into an optimizer that builds the best lineup under a salary cap, played those lineups hard and did well.

Then I studied the results and concluded they were noise; the winning streak was luck. Winning at DFS, it seemed, depends less on better projections than on the metagame: guessing which lineups everyone else will play and steering away from them without giving up too many points. Canzhi agreed. With so many projection sets in circulation, being 3 or 5 percent more accurate can't make up for misjudging ownership, and an optimizer that ignores variance misses the point anyway.

<figure class="fig" id="fig-dfs">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Try it</div>
<p class="fig-title">How often does a player with no edge look like a winner?</p>
<p class="fig-sub">Simulate a season of daily contests for 1,000 players. Every one of them has exactly zero skill. Each line is one player's running profit.</p>
</div>
<div class="controls">
<div class="control">
<label for="dfs-edge">True edge per contest <output id="dfs-edge-out"></output></label>
<input id="dfs-edge" max="100" min="0" step="1" type="range" value="0"/>
</div>
<div class="btn-row"><button class="hdf-btn primary" id="dfs-run" type="button">Run another season</button></div>
</div>
<div class="chart" id="dfs-chart"></div>
<div aria-live="polite" class="readout" id="dfs-readout"></div>
</div>
<figcaption>Each player enters one $100 contest a day for 150 days. Results are drawn from a skewed distribution typical of large-field contests (most entries lose a little, a few win big), with the site's rake built in. The highlighted line is the luckiest of the 1,000.</figcaption>
</figure>

The industry delivered the same message more bluntly. When daily fantasy sites approached me, they had no interest in box-score projections that beat their own. DARKO's About page describes a test against two DFS sites' projections: <q>With one exception, DARKO beat both sites in every stat tested.</q> The exception was minutes, and minutes were exactly what the sites wanted: an automated baseline that could replace the hours someone spent every day adjusting playing time by hand. In hindsight, it had been naive of me to think 2 percent better projections mattered. I also noticed that one of the most successful DFS players sells their projections, a hint that the sharpest players don't consider projections their edge.

Point spreads and game totals are different. They sit at the heart of what DARKO is trying to do, and I use them as a report card. DARKO's spreads ran at The Athletic during the 2021 playoffs, and in my backtests they did well. I rarely bet them, though. Beating spreads takes meticulous injury tracking, line shopping and being online at tip-off, which a lawyer with a family can't promise.

</section>

<section class="sec prose has-notes" id="s-market" data-t="4780" data-t2="5200" data-short="Ask the market">

<header class="sec-head">
<div class="stamp"><span class="num">14</span><span class="ts">1:19:40 – 1:26:40</span></div>
<h2>Ask the market</h2>
</header>

A listener asked when the betting market had exposed a flaw in DARKO. I had a clear example. For about 12 games in a row during the 2020–21 season, DARKO faded the Brooklyn Nets, because it was low on Kevin Durant.

Two things were happening. Plus-minus-style metrics tend to be lower on Durant than other stats are. And he was coming back from a torn Achilles tendon after a year and a half away. DARKO had no injury parameter, but it didn't need one to be skeptical. With exponential decay, all that time off had faded his history, and the estimate had regressed heavily toward average. In the abstract, I still thought that was right, since most players don't return from a year and a half away at full strength. Durant did, and the model took a long time to believe it. I overrode it when betting. DARKO said about +2; my own estimate was more like +5 or +6.

<figure class="fig" id="fig-durant">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">The comeback problem</div>
<p class="fig-title" id="durant-title">Kevin Durant's DPM, before and after the Achilles</p>
<p class="fig-sub" id="durant-sub"></p>
</div>
<div aria-hidden="true" class="legend">
<span><i class="key-line c-signal"></i>Today's DARKO, replayed</span>
<span><i class="key-dot c-signal"></i>A game played</span>
<span><i class="key-dash c-noise"></i>Illustration: calendar decay with no cap on the gap</span>
</div>
<div class="chart" id="durant-chart"></div>
<div class="readout" id="durant-readout"></div>
</div>
<figcaption id="durant-cap"></figcaption>
</figure>

The fix I made echoes the Kalman filter's logic. When a player missed a lot of time, DARKO still regressed them toward the mean, but it raised their learning rate when they returned, so the first games back moved the estimate more. The change improved the model overall, not just for Durant. Today's DARKO, replayed in the chart above, goes further: it hardly discounts him for the time away at all, and the first game back starts about where my own estimate was. The dashed line shows the original problem in its purest form. Decay by the calendar alone, with no cap on how much a long gap can count, drags a +5.5 player to about +2 by the first game back, and it takes him more than a dozen games to climb back within a point.

Canzhi asked whether closing lines could become a feature, since the market's final number aggregates everything bettors know. I agreed they would be incredibly informative, especially about pace. The obstacle was plumbing again: incomplete historical spread data and scrapers that break.

</section>

<section class="sec prose has-notes" id="s-thin" data-t="5215" data-t2="6185" data-short="Where data runs thin">

<header class="sec-head">
<div class="stamp"><span class="num">15</span><span class="ts">1:26:55 – 1:33:00 · 1:41:30 – 1:43:05</span></div>
<h2>Where data runs thin</h2>
</header>

<h3 style="margin-top:0">College</h3>

I had a college scraper running. DARKO's framework transfers almost unchanged (basketball is basketball, and a three-pointer is a three-pointer), but college data was hard to keep updated daily, and most of the tools live in R, a language I had no appetite to learn.

The deeper problems are statistical. The NBA's 30 teams are close in quality, and over a season every schedule roughly evens out, so DARKO's opponent adjustments barely matter; they could be junk and the model would hardly notice. College has more than 350 Division I teams with enormous gaps between them, and a team can play its first ten games, or most of a season, against terrible defenses. In college, opponent adjustment is most of the problem. College careers are also short. The best players stay a year or two, which makes RAPM, DARKO's target, far noisier.

<figure class="fig mid" id="fig-college">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Why opponents matter more in college</div>
<p class="fig-title" id="college-title">How far apart the teams are</p>
<p class="fig-sub" id="college-sub">Each dot is a team's efficiency margin, in points per 100 possessions against an average opponent.</p>
</div>
<div class="chart" id="college-chart"></div>
</div>
<figcaption id="college-cap"></figcaption>
</figure>

Could NBA-trained weights work for college? It's not a dumb idea. Sports Reference's college BPM is trained on NBA data, and sorting by it produces a sensible list of the best players. Jake Flancer, who wrote one of the R packages for college data and had since joined the Rockets, had challenged me to build a public NBA draft model, which could in turn give NBA DARKO better priors for rookies. In 2022, DARKO started rookies from height, weight, age and draft position, and knew nothing about how they actually played.

### Coaches

Canzhi brought up one of my tweets: RAPM for coaches. The idea, which I credit to Jeremias Engelmann, treats the coach as a sixth player who never leaves the floor. Run the regression with 12 participants in every stretch instead of 10, and coaches get ratings, some better than others. Canzhi remembered the idea from the APBR forums, where most people had considered it junk.

<figure class="fig mid" id="fig-coach">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">The sixth man who never sits</div>
<p class="fig-title">Why a coach's plus-minus collapses to zero</p>
<p class="fig-sub">A coach is on the floor for every possession, so the only contrast available is across seasons and rosters. Raise the penalty to the level the data chooses for coaches and watch the ratings.</p>
</div>
<div class="controls">
<div class="control">
<label for="coach-lam">Coaches' ridge penalty <output id="coach-lam-out"></output></label>
<input id="coach-lam" max="100" min="0" step="1" type="range" value="20"/>
</div>
</div>
<div class="split r2">
<div class="chart" id="coach-illo"></div>
<div class="chart" id="coach-chart"></div>
</div>
<div aria-live="polite" class="readout" id="coach-readout"></div>
</div>
<figcaption>Illustrative simulation: 24 coaches, each with a true effect between −1 and +1, whose teams change slowly. Not real coach ratings.</figcaption>
</figure>

The published version deliberately used the same regularization strength as for players. Letting the coaches' penalty float to whatever fit the data best shrank every coach to essentially zero. The data can't separate a coach from the roster, which changes far more slowly than lineups do. Coach RAPM is a fun frivolity with no predictive power.

</section>

<section class="sec prose has-notes" id="s-playoffs" data-t="6190" data-t2="6383" data-short="The playoffs">

<header class="sec-head">
<div class="stamp"><span class="num">16</span><span class="ts">1:43:10 – 1:46:23</span></div>
<h2>Spring is different, a little</h2>
</header>

Before the 2021 playoffs, I had published playoff adjustments for DPM. Playoff samples are small and the game looks different, but my answer leaned on the same fact as the preseason: basketball stabilizes fast, and the best players reach the playoffs year after year, so the samples pile up.

I tried playoff-only RAPM and other approaches, and settled on residuals. For each player, compare playoff performance with what DPM projected from all of their data. Then check how well one year's residuals predict the next year's, and shrink them by that much. LeBron James came out about 1 to 1.5 points better in the playoffs, and the list was led by the players you would expect, including LeBron and Kawhi Leonard.

<figure class="fig" id="fig-playoffs">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">What changes in May</div>
<p class="fig-title" id="po-title">The playoffs slow down and shorten the bench</p>
<p class="fig-sub" id="po-sub">Regular season against playoffs, season by season.</p>
</div>
<div aria-label="Choose a measure" class="seg" id="po-pick" role="group"></div>
<div class="chart" id="playoffs-chart"></div>
<div aria-live="polite" class="readout" id="po-readout"></div>
</div>
<figcaption id="po-cap"></figcaption>
</figure>

The bottom of the list was full of Trail Blazers, and I can't say for sure what that means. Because the adjustment is a residual, it could reflect DPM overrating Portland's players in the regular season rather than those players shrinking in the spring. Either story fits a franchise that reached the playoffs often without making much noise.

</section>

<section class="sec prose has-notes" id="s-hothand" data-t="6385" data-t2="6928" data-short="The hot hand">

<header class="sec-head">
<div class="stamp"><span class="num">17</span><span class="ts">1:46:25 – 1:55:28</span></div>
<h2>The hot hand</h2>
</header>

A new projection system called DRIP had appeared that season at The Analyst, built by a Stats Perform team led by Nathan Walker, who, Canzhi noted, had since joined the Golden State Warriors. Its three-point projections were strikingly different from DARKO's: Denzel Valentine at 42 percent against DARKO's 35, Andrew Wiggins at 40 against 36, and Stephen Curry at times near 50. Walker had said that DRIP weights recent performance more heavily, and that recent shooting carries real predictive value for the next game.

<aside class="note"><b>Close cousins.</b> DRIP's launch write-up described it as similar in spirit to DARKO's DPM, built from the same kinds of parts (regression to the mean, Bayesian filters, boosted trees), and thanked me. DARKO's About page, in turn, thanks Walker for help with its design and math.</aside>

I checked. If DARKO were missing a short-term hot hand, its errors would show it: after a player went 7 for 10 from three, DARKO would systematically under-project the next game. The check found nothing but noise. And a caution applies to every null result: a study done wrong produces the same answer as a study done right that finds no effect.

<figure class="fig" id="fig-drip">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Who was right?</div>
<p class="fig-title" id="drip-title">The rest of the season, against the two projections</p>
<p class="fig-sub" id="drip-sub">Three-point percentage before the episode, the two systems' projections as quoted on it, and what each player shot afterward.</p>
</div>
<div class="chart" id="drip-chart"></div>
<div class="readout" id="drip-readout"></div>
</div>
<figcaption id="drip-cap"></figcaption>
</figure>

That led to the hot hand itself. For decades, the research said it was a fallacy. I had always doubted that, for a reason that has nothing to do with psychology: players play hurt. Health runs along a continuum, and a player who is shooting well may simply be a player who is healthy. Even if nothing mental ever got hot, recent success should predict future success, because it carries evidence about something real.

<figure class="fig mid" id="fig-midwit">
<div aria-label="Illustration: a bell curve with a simple belief on the left, a confident correction in the middle and the simple belief again on the right" class="chart" id="midwit-illo"></div>
</figure>

Canzhi brought up the midwit meme, a bell curve with a naive take on the left, a confident correction in the middle, and the naive take again on the right, now held for better reasons. He admitted he had been the one in the middle, arguing that shots are independent events. It's a favorite meme of mine, since I've played that midwit many times, especially during the baseball analytics wars, where overrating Adam Dunn was a lesson in humility.

The twist came from a paper by Joshua Miller and Adam Sanjurjo, linked in the episode's show notes. The classic hot-hand studies, they showed, contained a subtle bias in the way they counted. I had to write a simulator just to be convinced. You can run one here.

<figure class="fig" id="fig-coins">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Run the paradox</div>
<p class="fig-title">Flip a fair coin four times. After a heads, how often is the next flip heads?</p>
<p class="fig-sub">The obvious answer is half the time. Count it the way the classic studies counted it, one sequence at a time, and see what you get.</p>
</div>
<div class="controls">
<div class="btn-row">
<button class="hdf-btn primary" id="coin-1" type="button">Flip one sequence</button>
<button class="hdf-btn" id="coin-100" type="button">Flip 1,000 more</button>
<button class="hdf-btn" id="coin-reset" type="button">Reset</button>
</div>
<div aria-label="Flips per sequence" class="seg" id="coin-n" role="group">
<button aria-pressed="true" data-v="4" type="button">4 flips</button>
<button aria-pressed="false" data-v="10" type="button">10 flips</button>
<button aria-pressed="false" data-v="100" type="button">100 flips</button>
</div>
</div>
<div class="split r2">
<div>
<div aria-live="polite" class="chart" id="coin-seq"></div>
<div class="chart" id="coin-chart"></div>
</div>
<div class="readout" id="coin-readout" style="align-self:start"></div>
</div>
<details class="table-view coin-16" id="coin-16"><summary>Why 40.5%? See all 16 sequences</summary><div class="tv"></div></details>
</div>
<figcaption>For each sequence, take the share of flips that follow a heads and are themselves heads, then average those shares across sequences. Sequences with no heads before the last flip are skipped, as in the classic studies.</figcaption>
</figure>

<p id="hothand-real">Correct for the bias and the original evidence flips. In the classic 1985 study by Thomas Gilovich, Robert Vallone and Amos Tversky, Cornell players shooting in a controlled drill hit 49 percent after three makes and 45 percent after three misses, a gap the authors judged to be noise. But under that design, a shooter with no hot hand at all would be expected to show a gap of about minus 8 points. Measured against that baseline, the average shooter was about 13 points better after a streak, roughly the difference between a median NBA three-point shooter and the league's best. Data from the NBA Three-Point Contest show a similar effect.</p>

Real NBA games are murkier. Across 1.6 million three-point attempts since 1996–97, players made slightly fewer threes right after a make than right after a miss, and most of that gap is the counting bias. Correct for it and two things are left: a slight cold hand after a single make, probably because shooters take harder shots when they feel hot (a 2014 study using player tracking found exactly that, and a 1-to-2-point hot hand once shot difficulty was accounted for), and a small but real warm hand after three straight makes. It looks larger in older seasons, about +2 points before 2009 against +0.5 since 2019–20, though the older play-by-play has no second source to check it against.

<figure class="fig" id="fig-hothand">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">1.6 million threes</div>
<p class="fig-title" id="hh-title">In NBA games, the counting bias hides a small warm streak</p>
<p class="fig-sub" id="hh-sub">How much more often shooters make the next three after a make than after a miss, in percentage points.</p>
</div>
<div aria-hidden="true" class="legend">
<span><i class="key-dot c-noise"></i>Raw gap</span>
<span><i class="key-ring c-noise"></i>What pure chance produces</span>
<span><i class="key-dot c-signal"></i>Hot hand, corrected (with 95% interval)</span>
</div>
<div class="chart" id="hothand-chart"></div>
<div aria-live="polite" class="readout" id="hh-readout"></div>
</div>
<figcaption id="hh-cap"></figcaption>
</figure>

Game data can't settle the question, because shooters and defenses both react to streaks. It's exactly the kind of evidence that leaves a careful forecaster where I was on the show: a strong prior, a weak signal, and no reason to overreact.

Walker may still have found something real; failing to find an effect doesn't mean it isn't there. Settling it would take DRIP's game-by-game projections, which were never published.

Canzhi wondered whether DARKO was simply slow to catch role changes, such as Wiggins taking more catch-and-shoot threes. I didn't think so. DARKO already tracks catch-and-shoot shooting, which stabilizes faster than other kinds, so a shift in shot diet should show up quickly. Whatever DRIP had found looked more like a hot hand over a few games than a change in role.

</section>

<div class="act" id="act-5">
<div aria-hidden="true" class="act-num">V</div>
<h2 class="act-title">Judgment</h2>
<p class="act-sub">What the numbers can't decide for you</p>
</div>

<section class="sec prose has-notes" id="s-sengun" data-t="6940" data-t2="7250" data-short="The Şengün test">

<header class="sec-head">
<div class="stamp"><span class="num">18</span><span class="ts">1:55:40 – 2:00:50</span></div>
<h2>The Şengün test</h2>
</header>

On the show, I said that eight or nine games into the 2021–22 season, DARKO had ranked Alperen Şengün, a 19-year-old rookie the Rockets had acquired with the 16th pick, as the third- or fourth-best prospect in the 2021 draft class by projected peak value. I shared it in a Slack group of NBA analysts and took heat for it. The complaint was that the model was wildly overreacting to a handful of games.

<aside class="note photo-note portrait-photo"><img alt="Black-and-white profile portrait of Francis Galton as an old man, with white side-whiskers" decoding="async" height="776" loading="lazy" src="/research-figures/how-darko-forgets/galton-1890s.jpg" width="520"/><b>An old idea.</b> Francis Galton named the effect in 1886, after finding that the children of unusually tall parents were tall too, but on average less extreme. He called it regression toward mediocrity; statisticians now say regression to the mean.<span class="credit">Portrait by Eveleen Myers, 1890s. National Portrait Gallery, London</span></aside>

My defense was empirical. Look back at how players ranked after eight or nine games and you find real signal, along with misses. Anthony Edwards, for one, started terribly. Şengün had a great steal rate and a good assist rate in limited minutes. Those numbers had to be regressed, as everything does, but they were real NBA skills, and I was unapologetic. In my view, he was simply good.

If anything, the model knew too little. DARKO didn't use his Turkish league stats, and Kevin Pelton's translations of international numbers had, as I remember it, ranked him first in the class. He had been named MVP of the Turkish league at 18 and was one of the youngest players in the draft, an age at which a few months matter. A famous baseball study found that a player's age relative to the rest of the draft class was worth several rounds of draft position, with big implications for Mike Trout. By 25 or 26 the aging curve is nearly flat. At 18 or 19, players improve noticeably by the day.

<figure class="fig mid" id="fig-efron">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Small samples, 1975</div>
<p class="fig-title">Why even a great start gets regressed</p>
<p class="fig-sub">Bradley Efron and Carl Morris took 18 baseball players' averages after their first 45 at-bats of 1970 and shrank each one most of the way toward the group average. The shrunken numbers predicted the rest of the season about three and a half times better.</p>
</div>
<div class="chart" id="efron-chart"></div>
<div class="readout" id="efron-readout"></div>
</div>
<figcaption>Source: Efron and Morris, Journal of the American Statistical Association (1975), Tables 1 and 2; shrunken estimates use the constants from their 1977 Scientific American article. Hover a line for the player.</figcaption>
</figure>

The same arithmetic applies to a rookie's first nine games. A model that took them at face value would be wild; one that ignored them would be useless. DARKO's job is to land in between, and age changes where in between is right.

Two different numbers are easy to mix up here. The ranking I cited on the show came from DARKO's projection of peak value, which leans heavily on age. DPM, charted below, measures how good a player is right now, and by that measure the rookie Şengün was well below average: −3.2 on the day of the episode, 29th of 37 in his class. A 19-year-old's present and future are different questions.

<figure class="fig" id="fig-sengun">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Five years later</div>
<p class="fig-title" id="sengun-title">Alperen Şengün's DPM, from debut to today</p>
<p class="fig-sub" id="sengun-sub"></p>
</div>
<div class="chart" id="sengun-chart"></div>
<div class="readout" id="sengun-readout"></div>
</div>
<figcaption id="sengun-cap"></figcaption>
</figure>

<figure class="fig" id="fig-class">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Hits and misses</div>
<p class="fig-title" id="class-title">The 2021 draft class: DARKO's read on the day of the episode, and what became of it</p>
<p class="fig-sub" id="class-sub">Left: DPM after the rookies' first half-season. Right: DPM at the end of 2025–26 (or a player's last season). Hover a line to follow a player.</p>
</div>
<div class="chart" id="class-chart"></div>
<div class="readout" id="class-readout"></div>
<details class="table-view"><summary>Table view</summary><div class="tv"></div></details>
</div>
<figcaption id="class-cap"></figcaption>
</figure>

<div class="aside-card later">
<h4><span class="later-tag">2022 → 2026</span>What happened next</h4>
<p>Şengün became an All-Star in 2025, as a coaches' pick, and again in 2026 as an injury replacement. He was the second Turkish player ever chosen, after Mehmet Okur, and he led Turkey to the 2025 EuroBasket final. The argument has since turned around: by the summer of 2026, The Ringer counted him among the stars that impact metrics, DPM included, are skeptical of, even as DARKO's rating climbed from about zero at the end of 2022–23 to +3.4 two seasons later. It finished 2025–26 at +2.3.</p>
</div>

</section>

<section class="sec prose has-notes" id="s-team" data-t="7254" data-t2="8441" data-short="Building a team">

<header class="sec-head">
<div class="stamp"><span class="num">19</span><span class="ts">2:00:54 – 2:20:41</span></div>
<h2>Building a team</h2>
</header>

The last listener question was a fantasy draft against the other 29 general managers: one season, no contracts, title or bust. Whom do you take first, and how much do you trust DARKO?

First pick: Giannis Antetokounmpo, as DARKO said, with Nikola Jokić the only other credible case in my mind. No overthinking. In later rounds I wouldn't simply take the best remaining DARKO player, because DARKO has a soft spot for centers who mostly hold their hands up at the rim, players like Jakob Poeltl and Isaiah Hartenstein whose ratings looked suspiciously high. The model may be capturing impact rather than talent: players put in a position to succeed.

Would I lean on DARKO more than other public systems? Yes, and the reason is a quiet lesson about using models. Other systems may be just as good, but knowing DARKO's strengths and weaknesses means knowing where it is likely to fail. With an unfamiliar model, it would be easier to fall into a hole nobody knew was there.

### Is a lineup the sum of its players?

Fit and synergy are real. I once argued that Jae Crowder, briefly a top-10 RAPM player, compared favorably with Kyrie Irving in the 2017 trade that sent Crowder to Cleveland and Irving to Boston. And Canzhi and I had both tested one kind of synergy directly. Is a lineup with one +10 player and four average ones better than five +2 players, with the same total? We both found that inequality helps.

I let an optimizer fit weights by rank within a lineup. The best player counted about 1.5 times, the second about 1.3 times, the third about once. The results matched what I had hoped for, which is always a reason for suspicion. Canzhi had measured lineup inequality with a Gini coefficient. As an antitrust lawyer, I preferred the Herfindahl–Hirschman Index that regulators use to measure market concentration.

<figure class="fig" id="fig-lineup">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Try it</div>
<p class="fig-title">Build a lineup: does it matter how the talent is spread?</p>
<p class="fig-sub">Set five players' DPMs. The plain sum treats them equally. The rank-weighted value counts the best player 1.5×, the second 1.3×, and the rest about 1×, as in my fit.</p>
</div>
<div aria-label="Presets" class="seg" id="lineup-presets" role="group">
<button aria-pressed="true" data-v="star" type="button">One star, four average</button>
<button aria-pressed="false" data-v="even" type="button">Five +2s</button>
<button aria-pressed="false" data-v="duo" type="button">Two stars</button>
<span class="seg-note">Illustrative archetypes:</span>
<button aria-pressed="false" data-v="helio" type="button">Heliocentric star</button>
<button aria-pressed="false" data-v="big3" type="button">Big three, thin bench</button>
<button aria-pressed="false" data-v="deep" type="button">Deep, no star</button>
</div>
<div class="split r2">
<div class="controls" id="lineup-sliders" style="display:grid;gap:.4rem;margin:0"></div>
<div class="chart" id="lineup-chart"></div>
</div>
<div aria-live="polite" class="readout" id="lineup-readout"></div>
</div>
<figcaption>Weights after the third player are an assumption (1.0); I described only the top three. The HHI here is computed on each player's share of the lineup's total value above replacement (−2).</figcaption>
</figure>

Unusual lineups are another matter. RAPM predicts real stretches of play well because coaches build normal lineups. Ask what three centers would do together and there is no training data. I pointed to Krishna Narsu's work on player roles and the lineup tool at BBall Index as attempts to quantify it, without having seen the research behind them. Everyone agrees synergy is real; it's just a hassle to model, and for ordinary lineups the gain is probably a couple of percent.

Scarcity matters too. At Draymond Green's peak, I was tempted to take him first in a draft like this one, because nobody else could do what he did, while capable primary ball handlers are available later.

### Gaming the metric, and the cost of carrying the ball

Could a player game an all-in-one metric? My canonical example was Russell Westbrook and BPM, which included an interaction between assists and rebounds, since rebounds by guards and assists by big men are worth more than usual. The effect is real, learned from ten years of RAPM. But no player in that data looked like Westbrook, and out of sample the interaction produced an outlandish BPM around +14. I didn't think he was gaming anything; the metric had simply met something it had never seen.

The bias I worried about runs the other way. Primary ball-handling guards tend to grade around −2 on defense, a hole that's hard to climb out of. So DARKO was much lower on Ja Morant than his reputation: about +4 on offense and −2 on defense, a good player but not a star. Is that defense real, or the price of carrying the offense? Kawhi Leonard's defensive numbers fell after he became a primary option, which I suspected was no coincidence. It's hard to study, because roles change in response to talent, and single-game defensive measures are weak. But a team builder could exploit it. A roster full of ball handlers might not pay the full −2 for each of them.

<figure class="fig" id="fig-od">
<div class="panel">
<div class="fig-head">
<div class="fig-kicker">Five players from the episode</div>
<p class="fig-title" id="od-title">Ball handlers and hands-up centers: offense against defense</p>
<p class="fig-sub" id="od-sub">Offensive and defensive DPM over time for the three ball handlers and the two centers I said DARKO grades suspiciously high.</p>
</div>
<div aria-label="Choose a player" class="seg" id="od-pick" role="group"></div>
<div class="chart" id="od-chart"></div>
<div class="readout" id="od-readout"></div>
<div aria-hidden="true" class="legend"><span><i class="key-line c-signal"></i>Offense</span><span><i class="key-line c-cool"></i>Defense</span></div>
</div>
<figcaption id="od-cap"></figcaption>
</figure>

Canzhi floated one last idea: position-specific DARKO ratings for possession-level predictions, so that a guard's defensive rating could carry a different weight than a center's. I liked it. DARKO already estimated each player's mix of positions (say, 23 percent point guard and 14 percent shooting guard), and as data gets more granular, models that respect that structure tend to win. Two and a half hours in, Canzhi joked that someone might act on these ideas if they made it to the end.

</section>

<section class="sec prose" id="s-coda" data-t="8441" data-t2="8493" data-short="What it's about">

<header class="sec-head">
<div class="stamp"><span class="num">20</span><span class="ts">Coda</span></div>
<h2>What the episode is really about</h2>
</header>

Strip away the specifics and the conversation keeps returning to a handful of ideas. They apply to anyone forecasting anything from noisy data: a player's shooting, a company's sales, a patient's recovery.

</section>

<div class="principles" role="list">
<div class="principle" role="listitem"><span class="n">1</span><h4>Forget at the right speed</h4><p>Every kind of evidence has its own half-life. Roles change overnight; shooting touch changes over years. One memory for everything is wrong for almost everything.</p><a class="back" href="#s-decay">Weight every game ↑</a></div>
<div class="principle" role="listitem"><span class="n">2</span><h4>Know what kind of noise you're in</h4><p>Random misses alternate. Thirteen misses on the same side mean the world changed. The direction of your errors carries information that their size doesn't.</p><a class="back" href="#s-refs">The whistles changed ↑</a></div>
<div class="principle" role="listitem"><span class="n">3</span><h4>Priors are memory</h4><p>Shrinking toward zero assumes nothing. Shrinking toward what you already know, from the box score or from history, assumes something useful, and can be refined in rounds.</p><a class="back" href="#s-defense">The argument about RAPM ↑</a></div>
<div class="principle" role="listitem"><span class="n">4</span><h4>Model the mechanism</h4><p>Possessions played, days elapsed and team changes beat dates, season flags and rule-change dummies, which break as soon as the calendar does.</p><a class="back" href="#s-time">Time, not seasons ↑</a></div>
<div class="principle" role="listitem"><span class="n">5</span><h4>Downweight; don't discard</h4><p>Garbage time and the preseason are still basketball. Data you dislike usually holds information; give it less weight instead of none.</p><a class="back" href="#s-garbage">Downweight it ↑</a></div>
<div class="principle" role="listitem"><span class="n">6</span><h4>Survivors lie</h4><p>The players who remain are not a random sample. Model who stays separately from how they change.</p><a class="back" href="#s-survivors">The survivors ↑</a></div>
<div class="principle" role="listitem"><span class="n">7</span><h4>Let something outside the model grade it</h4><p>Point spreads and betting lines catch blind spots that internal metrics can't, like a superstar back from a long injury.</p><a class="back" href="#s-market">Ask the market ↑</a></div>
<div class="principle" role="listitem"><span class="n">8</span><h4>Respect what you can't see</h4><p>A null result may be a bad study. A model you understand beats a slightly better one you don't, because you know where it fails.</p><a class="back" href="#s-hothand">The hot hand ↑</a></div>
</div>

<article class="prose">

<p style="margin-top:2.4rem">The deepest thread is the first one. DARKO uses no college stats, no international play and no preseason games, and in HoopsHype's survey of NBA team staff, DPM still ranked first among public all-in-one metrics. What sets it apart is care about time: how much each game should count, for each skill, for each player, on each morning. Everything else in the episode, from the free-throw crackdown to the Şengün call, is a variation on that one question.</p>

How fast should you forget? Faster than you think for some things, much slower for others, and never all at once.

</article>

<section class="sec prose" id="s-sources">

<header class="sec-head">
<div class="stamp"><span>Notes</span></div>
<h2>Sources and methods</h2>
</header>

<div class="sources">
<h3 style="margin-top:0">The conversation</h3>
<ul>
<li><em>Sports on Paper</em>, episode 8, “Kostya Medvedovsky, DARKO and assorted NBA analytics topics,” hosted by Canzhi Ye, released January 26, 2022 (2:21:33): <a href="https://open.spotify.com/episode/2S4dqtsdntTNwxdlYuA7pr">Spotify</a>, <a href="https://podcasts.apple.com/us/podcast/8-kostya-medvedovsky-darko-and-assorted-nba-analytics/id1469516033?i=1000549030577">Apple Podcasts</a>. Timestamps in this piece refer to that recording. Remarks from the episode are paraphrased, except for one marked quotation.</li>
<li>DARKO's published half-lives, DPM blend constants and model summary: the <a href="/about">darko.app About page</a>.</li>
</ul>
<h3>History and research</h3>
<ul>
<li>R. E. Kálmán, “A New Approach to Linear Filtering and Prediction Problems,” <em>Journal of Basic Engineering</em> 82 (1960): <a href="https://doi.org/10.1115/1.3662552">doi:10.1115/1.3662552</a>. L. A. McGee and S. F. Schmidt, <a href="https://ntrs.nasa.gov/citations/19860003843">“Discovery of the Kalman Filter as a Practical Tool for Aerospace and Industry,”</a> NASA TM-86847 (1985).</li>
<li>E. S. Gardner, <a href="https://ideas.repec.org/a/eee/intfor/v22y2006i4p637-666.html">“Exponential smoothing: The state of the art, Part II,”</a> <em>International Journal of Forecasting</em> (2006), on Robert G. Brown, Charles Holt and Peter Winters.</li>
<li>Tom Tango's <a href="https://www.tangotiger.net/marcel/">Marcel</a> projection system, the deliberately simple baseball baseline built on recency weights, regression to the mean and age.</li>
<li>B. Efron and C. Morris, “Data Analysis Using Stein's Estimator and Its Generalizations,” <em>Journal of the American Statistical Association</em> (1975), and <a href="https://www.scientificamerican.com/article/steins-paradox-in-statistics">“Stein's Paradox in Statistics,”</a> <em>Scientific American</em> (1977).</li>
<li>D. Rosenbaum, <a href="https://www.82games.com/comm30.htm">“Measuring How NBA Players Help Their Teams Win,”</a> 82games.com (2004). J. Sill, <a href="https://www.sloansportsconference.com/research-papers/improved-nba-adjusted-using-regularization-and-out-of-sample-testing">“Improved NBA Adjusted +/− Using Regularization and Out-of-Sample Testing,”</a> MIT Sloan Sports Analytics Conference (2010). ESPN, <a href="https://www.espn.com/nba/story/_/id/10740818/introducing-real-plus-minus">“Introducing Real Plus-Minus”</a> (2014). D. Myers, <a href="https://www.basketball-reference.com/about/bpm2.html">Box Plus/Minus 2.0</a> (2020).</li>
<li>T. Gilovich, R. Vallone and A. Tversky, “The hot hand in basketball: On the misperception of random sequences,” <em>Cognitive Psychology</em> 17 (1985). J. B. Miller and A. Sanjurjo, <a href="https://www.econometricsociety.org/doi/10.3982/ECTA14943">“Surprised by the Hot Hand Fallacy? A Truth in the Law of Small Numbers,”</a> <em>Econometrica</em> 86 (2018), the paper linked in the episode's show notes. A. Bocskocsky, J. Ezekowitz and C. Stein, <a href="https://www.sloansportsconference.com/research-papers/the-hot-hand-a-new-approach-to-an-old-fallacy">“The Hot Hand: A New Approach to an Old ‘Fallacy’,”</a> MIT Sloan Sports Analytics Conference (2014).</li>
<li>The Analyst, <a href="https://theanalyst.com/articles/nba-drip-daily-updated-rating-of-individual-performance/">“DRIP: Daily-Updated Rating of Individual Performance”</a> (2021).</li>
<li>Garbage time follows <a href="https://cleaningtheglass.com/stats/guide/garbage_time">Cleaning the Glass's definition</a>. College team ratings: <a href="https://www.sports-reference.com/cbb/seasons/men/2022-ratings.html">Sports-Reference, 2021–22</a>. Brandon Ingram's season shooting: <a href="https://www.basketball-reference.com/players/i/ingrabr01.html">Basketball-Reference</a>.</li>
<li>Şengün's All-Star selections: <a href="https://www.nba.com/news/2025-nba-all-star-game-reserves">NBA.com (2025)</a>, <a href="https://pr.nba.com/alperen-sengun-shai-gilgeous-alexander-2026-nba-all-star-game">NBA Communications (2026)</a>. Impact metrics and Şengün: <a href="https://www.theringer.com/2026/08/05/nba/analytics-paolo-banchero-alperen-sengun-brandon-ingram"><em>The Ringer</em> (August 2026)</a>.</li>
</ul>
<h3>Data and methods</h3>
<ul>
<li><b>DPM histories</b> (Şengün, the 2021 class, Durant, offense and defense, aging) are retrospective: today's DARKO replayed through every past game, using only information available before each game. They are not an archive of the ratings DARKO published at the time, so they can differ from numbers quoted on the episode.</li>
<li><b>League-level charts</b> (seasonality, the All-Star break, home court, garbage time, playoffs) use about 7 million NBA possessions from 1997–98 through 2025–26. Home-court figures use official final scores.</li>
<li><b>Player game logs</b> (the hero chart, the half-life experiment, league and player free-throw rates, DRIP's shooters, Brandon Ingram) come from NBA box scores, complete from 1996–97. The hero chart runs through December 8, 2026; the half-life experiment uses every earlier game since 1996–97 as history. The hot-hand analysis uses 1,602,807 three-point attempts from the play-by-play of 35,301 regular-season games, 1996–97 through 2025–26: the NBA's feed from 2019–20 on, with Basketball-Reference filling the 272 games of 2019–20 it lacks, and Basketball-Reference's play-by-play before that, keeping only games whose play-by-play matches the box score. The counting bias is measured by shuffling each player's shots within each game. Preseason games (2005–06 through 2025–26, without the July 2020 bubble scrimmages) come from NBA.com's preseason game logs and live box scores.</li>
<li><b>Portrait of Rudolf Kálmán</b> (December 2007): <a href="https://commons.wikimedia.org/wiki/File:ETH-BIB-Kalman,_Rudolf_E._(1930-2016)-HK_04-01925.jpg">ETH-Bibliothek Zürich, Bildarchiv / photographer unknown / HK_04-01925</a>, licensed <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>; resized and cropped here, and that adapted version is shared under the same license.</li>
<li><b>Other photographs</b>, all public domain, via Wikimedia Commons: a destroyer's depth charges off Attu, May 1943 (U.S. Navy, 80-G-65977, Naval History and Heritage Command); the IBM 704 at NASA Ames, October 1958 (NASA, ARC-1958-A-24321); Jim Lovell aboard Apollo 8, December 1968 (NASA, S69-35097); Francis Galton, 1890s (Eveleen Myers; National Portrait Gallery, London).</li>
<li><b>Simulations</b> (the Kalman filter, plus-minus, coaches, daily fantasy and coin flips) are illustrations with made-up parameters, labeled as such in each caption.</li>
</ul>
</div>

</section>

<footer class="colophon">
<p>A companion to my conversation with Canzhi Ye. Charts use the DARKO site's offense-orange and defense-blue; illustrations are original. Built with D3.</p>
</footer>
