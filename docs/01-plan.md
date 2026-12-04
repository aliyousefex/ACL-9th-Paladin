# Execution Plan: F1 Game Smoothness and Milestone 2 Overhaul

This plan turns the audit findings in `docs/00-audit.md` into a prioritized, dependency-ordered execution schedule. Smoothness is the top priority; every feature must fit inside the measured frame-time and motion-pacing budget.

## Phase 0: Audit and Plan (Complete)
- **Deliverables**: `docs/00-audit.md`, `docs/01-plan.md`.
- **Definition of done**: Complete file-by-file trace of the frame loop, verified root causes, and clear workstream criteria.

## Phase 1: Research and Option Comparison
- **Scope**: Evaluate timing/interpolation models, chase-camera spring smoothing, WebGL shader warm-up, GPU particle rendering, F1 vehicle dynamics models, open circuit data sources, and graph visualization libraries.
- **Deliverables**: `docs/02-research.md` with comparison tables, licenses, trade-offs, and cited links.
- **Definition of done**: Every technical choice has a documented rationale and license check before code changes begin.

## Phase 2: Reproducible Benchmark Harness and Silk-Smooth Gameplay (Highest Priority)
- **Step 2.1 (Instrumentation & Harness)**:
  - Add a zero-overhead, opt-in benchmark telemetry hook (`window.__PALADIN_BENCH__`) in `scene.ts` / `RacingHero.tsx` recording per-frame timing, simulation substeps, interpolation `alpha`, world/screen car coordinates, camera position, input timestamps, draw calls, triangles, geometries, textures, and DPR.
  - Create reproducible Playwright benchmark script `ui/scripts/bench-racing.mjs` (npm script `bench:racing`) driving a scripted lap across all 5 camera modes (`cockpit`, `tcam`, `chase`, `tv`, `heli`), computing median/mean/p95/p99 frame times, 1% low FPS, dropped frames (> 25 ms), long tasks, frame pacing std-dev, motion displacement variance and jerk, and input-to-render latency.
  - Run baseline benchmark BEFORE fixes -> save `docs/evidence/bench-before.json` and baseline screenshots in `docs/evidence/before/` (all 5 cameras + high-speed cockpit close-up).
- **Step 2.2 (Root-Cause Smoothness Fixes with Ablations)**:
  1. **Zero-judder car-local critically damped spring chase camera + band-limited suspension motion**: Replace world-space `chaseSmooth.lerp(...)` with exact interpolated car anchor + 2nd-order critically damped spring (`smoothDamp`) on car-relative offset, lateral swing, yaw lag, and FOV. Remove Nyquist-aliased 57 to 95 rad/s sine vibration on smooth tarmac; replace with smooth low-frequency suspension heave/pitch/roll and kerb rumble. Unify monotonic `rAF` clock and interpolate all visual channels (`pa`, `drsOpen`, `kerb`, `boost`).
  2. **Zero-hitch shader warm-up & pipeline stability**: Add `renderer.compileAsync(scene, camera)` + `cockpitScene` warm-up behind loading state with transient meshes (sparks, brake glow, rain, opponents) briefly primed; keep bloom pass topology constant (scale `bloom.strength` smoothly instead of toggling `bloom.enabled` mid-race); eliminate mid-race HalfFloat RT reallocation hitches; pool all `buildMinimap()` and `buildTower()` objects to zero per-emit GC churn.
  3. **Input responsiveness & Gamepad API**: Poll keyboard, touch, and connected Gamepad/steering wheels right before the fixed step with configurable dead zones and response curves; measure live input-to-render latency.
  4. **Smoothness controls & live perf overlay**: Add optional FPS cap (`Uncapped`, `60`, `30`), persist quality/FPS-cap/minimap settings, upgrade the `F` performance HUD with a real-time Canvas 2D frame-time sparkline graph, FPS, avg/p95 ms, 1% low, draw calls, and input latency.
  5. **Tab-switch, resize, and long-frame resilience**: Clamp `dt <= 0.05 s`, reset accumulator and camera spring velocity cleanly on visibility restore.
- **Step 2.3 (Verification & Ablation Report)**:
  - Run after-fixes benchmark -> `docs/evidence/bench-after.json` (plus intermediate ablation snapshots).
  - Add unit tests in `ui/tests/racing-timing.test.ts` for fixed-timestep determinism, interpolation bounds, and critically damped spring monotonicity/zero-overshoot.
  - Write `docs/03-performance.md` with full before/after tables across all 5 cameras and ablation impact.

## Phase 3: First-Person Cockpit Clarity
- **Scope**: Visually inspect baseline `cockpit-speed.png`, identify exact softening causes on the 3-bar Halo and steering wheel, and fix them cleanly.
- **Fixes**: Dedicated tight-frustum `cockpitCamera` (`near: 0.05, far: 4.5`) for maximum near-field depth precision; full native DPR (`min(devicePixelRatio, 2)`) crisp MSAA rendering for the foreground cockpit pass; refined Halo carbon edge readability and zero aliased micro-shake blur.
- **Verification**: Capture before/after cockpit screenshots at `1280x720`, `1440x900`, and `1920x1080` at > 280 km/h in `docs/evidence/`.

## Phase 4: Race Options (Weather, Time of Day, Circuits)
- **Scope**: Verify all 6 weather modes, 3 times of day, persistent `localStorage` options, and all 27 circuits (1 original + 26 open-data tracks).
- **Verification**: Automated check confirming all 27 circuits load cleanly with valid splines, minimaps, and zero NaNs, plus live browser verification of circuit switching, weather/TOD lighting, and wet grip.
- **Deliverables**: `docs/04-circuits.md` documenting every included circuit, exact source/license, and the 3 honest exclusions.

## Phase 5: Game Realism and Features Inside the Smoothness Budget
- **Minimap**: Verify zero-allocation marker updates, fixed vs radar toggle, compact vs large size, DRS/sector/pit/lapping/nearby clarity, and bottom-left non-overlapping layout.
- **GPU Titanium Sparks**: Verify ride-height/plank-bottoming/kerb/impact emission, inherited velocity + drag + bounce + cooling ramp, time-of-day brightness scaling, and slow-mo replay clarity.
- **Vehicle Physics**: Audit `vehicle.ts` and `traffic.ts`, add quantitative validation tests (top speed ~330 to 355 km/h, 300 to 80 km/h braking distance, dry vs wet cornering/braking, deterministic stepping, energy/momentum sanity), and write cited `docs/05-physics.md`.

## Phase 6: Milestone 2 (`/ms2`) Verification and Polish
- **Scope**: Verify direct navigation and page refresh on `/ms2` (and `#/ms2`) in dev and preview builds; fix the warmup-frame flake in `ui/e2e/ms2.spec.ts` Test 8 so 8/8 Playwright tests pass deterministically; verify all numbers trace to `ui/public/data/ms2/*.json`.

## Phase 7: End-to-End Verification and Documentation Deliverables
- **Stress & Regression Testing**: 4x CPU throttling check, tab switch, viewport resize, multi-circuit switch memory stability, all site routes (`/`, `/ms2`, `/circuits`, `/methodology`, `/archive`, `/replay`).
- **Deliverables**:
  - Updated `README.md` (install, run, benchmark, deploy including SPA rewrite rules)
  - `CHANGELOG.md` (categorized by smoothness/perf, cockpit fix, weather/TOD/circuits, minimap, sparks, physics, MS2 page)
  - `docs/06-licenses.md`, `docs/07-limitations.md`, `docs/08-demo.md` (3-minute QuantumBlack panel script with 1-paragraph measured-impact summary at top)
  - Repo-wide zero em/en dash verification, green unit tests, green production build, green Playwright suites, and clean local git commits (no push to remote).

## Risk Log

| Risk | Mitigation |
| --- | --- |
| Headless Chrome software/GPU variance skewing frame-time benchmarks | Use `channel: "chrome"` with hardware-accelerated WebGL where available, fixed viewport (`1440x900`), deterministic scripted drive, and measure both frame timing AND mathematical motion smoothness (displacement variance and jerk) which are invariant to machine speed. |
| Palette or typography guard tests failing after HUD additions | Keep all racing UI text >= 12 px, avoid banned raw neutral hex literals in `.tsx`/`.css`, and run `npm test --prefix ui` after every UI edit. |
| Mid-race DPR or quality changes causing shader/RT hitches | Only reallocate render targets on explicit user preset change or debounced window resize, never on automatic per-frame heuristics mid-lap. |
| Accidentally introducing em/en dashes in prose or docs | Run automated `check_dashes.mjs` across all modified/created files before committing. |
