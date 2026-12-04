# Milestone 2 Graph Rebuild: Phase 0 Recon

## 1. File map (graph, data, assets, helpers)

### Existing graph and Milestone 2 UI files
- `ui/src/features/ms2/Ms2Page.tsx`: page layout, sticky section index, opening viewport, search, layer toggles, and provenance section.
- `ui/src/features/ms2/Ms2GraphCanvas.tsx`: HiDPI Canvas 2D renderer, toolbar (`+`, minus, `Fit`, `View as table`), hover card, keyboard stepping, and table view.
- `ui/src/features/ms2/engine.ts`: clustered deterministic layout, `fitLayoutToBox`, `placeLabels`, and directional keyboard lookup.
- `ui/src/features/ms2/scenes.ts`: scene builders (`buildSeasonScene`, `buildQueryScene` for Q1 to Q5, `buildEgoScene`, `filterScene`).
- `ui/src/features/ms2/SeasonScrubber.tsx`: 2014 to 2021 (default) and 1950 to 2024 range slider, tick row, and Play/Pause button.
- `ui/src/features/ms2/EntityDetail.tsx`: selected-entity detail panel and default spotlight list.
- `ui/src/features/ms2/QuerySection.tsx` and `ui/src/features/ms2/QueryCharts.tsx`: five query tabs, Cypher blocks, charts, and sticky query graph canvas.
- `ui/src/features/ms2/data.ts`: typed Milestone 2 data selectors over `milestone2.json` and `graph.json`.
- `ui/src/features/ms2/ms2.css`: page-scoped typography, semantic tokens, and opaque nav / gutter BackToTop overrides.

### Existing image assets and helpers to reuse
- `ui/src/data/portraits.json`: 28 driver portraits keyed by `driverRef` (all 28 match `ui/src/data/drivers.json` 1-to-1). Each entry provides `file` (`*.webp`, 480 px wide, heights 564 to 840 px), `small` (`*-320.webp`, 320 px wide), `width`, `height`, `author`, `licence`, `licenceUrl`, and `source` (Wikimedia Commons). Files live under `ui/public/portraits/` (56 WebP files total: 28 full + 28 small).
- `ui/src/components/Portrait.tsx`: defines per-driver face crop focus points (`vettel: 50% 30%`, `max_verstappen: 50% 22%`, `hamilton: 50% 24%`, `alonso: 50% 16%`, default `50% 20%`).
- `ui/src/data/team-logos.json`: 10 constructor logos keyed by `constructorRef` (all 10 match `ui/src/data/drivers.json`). Eight are SVG (`mercedes.svg` 24x24, `ferrari.svg` 17x24, `red_bull.svg` 42x24, `mclaren.svg` 161x24, `aston_martin.svg` 105x24, `alfa.svg` 24x24, `alpine.svg` 482x442, `haas.svg` 546x181) and two are WebP (`williams.webp` 1163x408, `sauber.webp` 420x369) under `ui/public/teams/`. Each entry includes `source`, `author`, and `licence` (Simple Icons CC0 1.0 or Wikimedia Commons public domain / CC0).
- `ui/src/components/TeamBadge.tsx`: renders all bundled logos as monochrome marks (`brightness(0) invert(1)` on dark surfaces) and falls back to `teamCode(ref)`.
- `ui/src/lib/teamMark.ts` and `ui/src/lib/teams.ts`: `TEAM_CODES`, `teamCode(ref)`, `LOGOS`, `teamLogo(ref)`, and `PRINCIPALS`.
- `ui/src/lib/data.ts`: `DRIVERS`, `CONSTRUCTORS`, `portraitFor(ref)`, `teamColour(constructorId, year)`, and `onColour(hex)`. Note: `drivers.json` holds `id -> ref` and team colors for 2022 to 2024 teams (12 constructors, 28 drivers). `graph.json` stores compact tuples without `ref`, so joining `driverId` / `constructorId` to `DRIVERS` / `CONSTRUCTORS` recovers `ref` for all 28 portraits and 10 logos without modifying the export; for historical teams (2014 to 2021) not in `drivers.json`, fallback codes and muted team accents can be derived deterministically from `constructor_name`.

---

## 2. Asset coverage report (Section 5.1)

All counts verified directly against `ui/public/data/graph/graph.json`, `milestone_2/drivers.csv`, `milestone_2/constructors.csv`, `ui/src/data/portraits.json`, and `ui/src/data/team-logos.json`.

### Summary table

| Range | Drivers with portrait | Drivers missing portrait | Constructors with logo | Constructors missing logo |
|---|---|---|---|---|
| 2021 only | 17 / 21 (81%) | 4 | 9 / 10 (90%) | 1 |
| 2020 to 2021 (default transition) | 20 / 28 (71%) | 8 | 9 / 12 (75%) | 3 |
| 2014 to 2021 (default scrubber) | 20 / 51 (39%) | 31 | 10 / 19 (53%) | 9 |
| 1950 to 2024 (full archive) | 28 / 861 (3%) | 833 | 10 / 212 (5%) | 202 |

Note: in the full archive, 211 constructors have stints in `results.csv` and `constructorId=88` (Eagle) has 0 stints (212 constructors total in `graph.json` and `constructors.csv`).

### Missing driver portraits in 2014 to 2021 (31 IDs)

Missing in **2021** (4 drivers):
- `8` (`raikkonen`): Kimi Räikkönen (2014 to 2021)
- `9` (`kubica`): Robert Kubica (2019, 2021)
- `841` (`giovinazzi`): Antonio Giovinazzi (2017, 2019 to 2021)
- `853` (`mazepin`): Nikita Mazepin (2021)

Additional missing in **2020** (4 drivers):
- `154` (`grosjean`): Romain Grosjean (2014 to 2020)
- `826` (`kvyat`): Daniil Kvyat (2014 to 2017, 2019 to 2020)
- `850` (`pietro_fittipaldi`): Pietro Fittipaldi (2020)
- `851` (`aitken`): Jack Aitken (2020)

Additional missing in **2014 to 2019** (23 drivers):
- `3` (`rosberg`): Nico Rosberg (2014 to 2016)
- `13` (`massa`): Felipe Massa (2014 to 2017)
- `16` (`sutil`): Adrian Sutil (2014)
- `18` (`button`): Jenson Button (2014 to 2017)
- `155` (`kobayashi`): Kamui Kobayashi (2014)
- `813` (`maldonado`): Pastor Maldonado (2014 to 2015)
- `814` (`resta`): Paul di Resta (2017)
- `818` (`vergne`): Jean-Éric Vergne (2014)
- `820` (`chilton`): Max Chilton (2014)
- `821` (`gutierrez`): Esteban Gutiérrez (2014, 2016)
- `824` (`jules_bianchi`): Jules Bianchi (2014)
- `827` (`lotterer`): André Lotterer (2014)
- `828` (`ericsson`): Marcus Ericsson (2014 to 2018)
- `829` (`stevens`): Will Stevens (2014 to 2015)
- `831` (`nasr`): Felipe Nasr (2015 to 2016)
- `833` (`merhi`): Roberto Merhi (2015)
- `834` (`rossi`): Alexander Rossi (2015)
- `835` (`jolyon_palmer`): Jolyon Palmer (2016 to 2017)
- `836` (`wehrlein`): Pascal Wehrlein (2016 to 2017)
- `837` (`haryanto`): Rio Haryanto (2016)
- `838` (`vandoorne`): Stoffel Vandoorne (2016 to 2018)
- `843` (`brendon_hartley`): Brendon Hartley (2017 to 2018)
- `845` (`sirotkin`): Sergey Sirotkin (2018)

### Missing constructor logos in 2014 to 2021 (9 IDs)

Missing in **2021** (1 constructor):
- `213` (`alphatauri`): AlphaTauri (2020 to 2021; `team-logos.json` explicitly notes AlphaTauri has no free logo file)

Additional missing in **2020** (2 constructors):
- `4` (`renault`): Renault (2016 to 2020)
- `211` (`racing_point`): Racing Point (2019 to 2020)

Additional missing in **2014 to 2019** (6 constructors):
- `5` (`toro_rosso`): Toro Rosso (2014 to 2019)
- `10` (`force_india`): Force India (2014 to 2018)
- `206` (`marussia`): Marussia (2014)
- `207` (`caterham`): Caterham (2014)
- `208` (`lotus_f1`): Lotus F1 (2014 to 2015)
- `209` (`manor`): Manor Marussia (2015 to 2016)

---

## 3. Root cause of GR1 (and GR2 to GR9)

### GR1: Wrong first-paint fit (45% jumping to 92% on click)
Two interacting bugs in `Ms2GraphCanvas.tsx`:
1. `useEffect` at line 548 includes inline callback props (`onSelect`, `onFocusNode`, `onHoverNode`) in its dependency array. Because `Ms2Page.tsx` passes new arrow functions on every render, any interaction that re-renders `Ms2Page` tears down and re-runs the entire canvas setup effect, calling `doFit(wrap.getBoundingClientRect())` again and re-triggering the 380 ms position animation (which also causes GR5 drift after key presses).
2. On initial lazy mount under Vite dev server (`http://localhost:5173/#/ms2`), `wrap.getBoundingClientRect().width` can resolve before deferred CSS/grid layout settles, clamping to `Math.max(280, rect.width)` (280 px). Fitting a ~780-unit layout into 280 px hits the `minReadableScale` floor (`0.45` / `45%`), leaving most labels hidden until a subsequent click re-runs the effect at the settled ~783 px width (`92%`).
Fix in Phase 2: decouple callback refs from the canvas lifecycle effect, measure the true settled container box with a zero-width guard (skip painting/fitting while `width < 100`, fit once on first real box via `ResizeObserver` + synchronous check), and compute deterministic lane layouts sized directly to the measured container width so `data-fit-scale` is identical at 0 s, 2 s, and after any click.

### GR2 to GR9 verified in `artifacts/graph-before/`
- **GR2**: Measured `canvas.top = 635 px` at 846 px width (and `199 px` at 1440 px, `490 px` height instead of `>= 70 svh`).
- **GR3**: Observed in `scene-2018-2019.png`: radial clustering places constructors in a loose ring, causing 7 red dashed lines to cross the middle of the canvas.
- **GR4**: Observed in `scene-2018-2019.png` and `ms2-1440-top.png`: previous-season constructors use identical amber squares as current constructors.
- **GR5**: Re-running layout per season shifts persisting teams around the ring, and inline callback churn retriggers the 380 ms tween.
- **GR6**: Observed in `scene-q1.png`: Verstappen and Hamilton draw 12-spoke gold rays (`wins >= 2`), while 1-win drivers get none, and node radius scales by points without a legend entry.
- **GR7**: Observed in `scene-2018-2019.png` and `ms2-846-full.png`: literal `[x]` button prefixes with red inset bottom border, and EntityDetail sits below the canvas at 846 px.
- **GR8**: Observed in `scene-2018-2019.png`: native `<input type="range">` spans 100% width with heavy red accent fill so the thumb does not align over the centers of the 8 grid-column tick buttons (`2014` to `2021`).
- **GR9**: All nodes are plain circles and squares with no driver portraits or constructor logos.

---

## 4. Before screenshots captured

Saved in `artifacts/graph-before/`:
- `ms2-390-top.png`, `ms2-390-full.png`
- `ms2-846-top.png`, `ms2-846-full.png`
- `ms2-1440-top.png`, `ms2-1440-full.png`
- `scene-2018-2019.png`, `scene-q1.png`, `scene-q3.png`
- `other-season.png`, `other-race.png`, `other-analysis.png`, `other-lab.png`

---

## 5. Planned implementation phases (awaiting user decision on missing 2014 to 2021 assets)

1. **Phase 1 (Sprite pipeline)**: build `sprites.ts` with `createImageBitmap`, offscreen circular portrait cropping (reusing `Portrait.tsx` face focus points), monochrome tinted logo plates, ghost sprites (55% opacity dashed outline), monogram/3-letter fallbacks, 300-sprite LRU cache, 150 ms cross-fade, 400 ms first-paint settle window, and LOD thresholds.
2. **Phase 2 (Layout and fit)**: replace radial clustering with deterministic analytical `lanes` (persistent slot ordering, 2-row wrap below 700 px, +25% scaling above 1100 px), `ego`, `axis`, and `triptych` layouts, one-time settled fit, and `data-fit-scale`, `data-scene`, `data-layout-hash` canvas attributes.
3. **Phase 3 (Nodes, ghosts, arrows, labels)**: portrait rings with contrast guard, drawn bent-arrow changed badges, ghost previous-team nodes in old lanes with non-crossing quadratic Bezier arrows, teammate brackets, and zero-hidden-label placement for `<= 24` drivers.
4. **Phase 4 (Tween and scrubber)**: custom stop-aligned scrubber (thumb centered within 1 px of tick centers, neutral light track), 450 ms ease-out tweening with Bezier path motion for changers and reduced-motion instant swap.
5. **Phase 5 (Query scenes)**: unified `Scene` contract driving Q1 (lanes + points numeral + wins count ring), Q2 (constructor reliability axis), Q3 (portrait/logo triptych), Q4 (circuit plate + top-12 portrait strip + Show all), Q5 (locked 2020 to 2021 lanes), and two-way row/node linking.
6. **Phase 6 (Panel, toggles, legend, first viewport)**: compact top bar / header so the graph opens at `>= 70 svh` on wide screens and in the first screen at 846 px, 96 px detail portraits/logos beside the canvas at `>= 1100 px`, drawn toggle switches, real-sprite dynamic legend, and asset attribution in provenance.
7. **Phase 7 and 8 (Hardening, verification, report)**: unit geometry/fallback/scrubber tests, Playwright e2e + axe-core + frame-time traces, after screenshots in `artifacts/graph-after/`, em/en dash sweep, and final report.
