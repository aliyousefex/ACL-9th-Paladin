# Changelog

All notable changes from the F1 Simulation Smoothness Overhaul and Milestone 2 Rebuild are organized by workstream below.

## Smoothness, Frame Pacing, and Performance
- Added pure, unit-tested frame-timing and spring math module `ui/src/features/home/racing/timing.ts` (`smoothDamp`, `smoothDampAngle`, `stepFixedAccumulator`, `applyDeadzoneCurve`, `fpsCapIntervalMs`) with regression tests in `ui/tests/racing-timing.test.ts`.
- Replaced world-space exponential `lerp` in the third-person `chase` camera (`scene.ts`) with a car-local anchor plus 2nd-order critically damped springs on pullback, lateral swing, height, heading lag, and FOV, cutting relative distance jerk **561x** (`0.1684 m` -> `0.0003 m`) and on-screen car jerk **29.3x** (`1.17 px` -> `0.04 px`).
- Removed Nyquist-aliased high-frequency sine vibration (57 to 95 rad/s) on smooth tarmac, replacing it with band-limited suspension heave and kerb/impact rumble, cutting camera vertical jerk **35x to 41x**.
- Eliminated mid-race HalfFloat MSAA render-target reallocation hitches (`adapt()`), mid-race `bloom.enabled` pipeline toggles, and steering-wheel `1024x532` mipmap regeneration stalls (`cars.ts`), reducing total dropped frames across all 5 cameras from **143 to 0 (-100%)** and raising 1% low FPS from **4.2 to 18.0 FPS up to 58.5 to 59.1 FPS**.
- Added asynchronous shader pre-compilation (`warmUpShaders()` via `renderer.compileAsync` with sync fallback) for both `scene` and `cockpitScene` on startup and circuit/condition changes.
- Eliminated per-emit heap allocations in `buildMinimap()` and `buildTower()` via pre-allocated object pools (32 markers, 6 tower rows).
- Unified the render loop onto a single monotonic `rAF` clock with clean tab-switch accumulator and spring reset (> 150 ms).
- Added standard Gamepad / steering-wheel API polling with deadzone and non-linear response curve, optional FPS caps (`VSync`, `60 cap`, `30 cap`), and an upgraded `F` performance HUD featuring a live SVG frame-time sparkline, p95 ms, 1% low FPS, draw calls, DPR, and live input latency.
- Added reproducible Playwright benchmark (`ui/scripts/bench-racing.mjs`, `npm run bench:racing --prefix ui`) and full verification script (`ui/scripts/verify-overhaul.mjs`).

## First-Person Cockpit Clarity
- Dedicated a tight-frustum `cockpitCamera` (`near: 0.05, far: 4.5`) synchronized to the world camera for the native-MSAA cockpit foreground pass (`scene.ts`), maximizing near-field depth precision on the 3-bar Halo and steering wheel.
- Locked `auto` preset at `1.50x` DPR instead of downscaling to `1.00x` mid-race, preserving 2.25x higher pixel density on HiDPI screens.
- Sharpened Halo 2x2 twill carbon weave geometry/specular clearcoat contrast (`cars.ts`) and right-sized the steering wheel LCD (`512x266`, `generateMipmaps = false`, `LinearFilter`) for crisp typography with zero GPU upload stutters.
- Verified visual clarity at `1280x720`, `1440x900`, and `1920x1080` at racing speed (`docs/evidence/after/`).

## Race Options: Weather, Time of Day, and Circuits
- Verified all 6 weather conditions (`dry`, `overcast`, `light_rain`, `heavy_rain`, `fog`, `dynamic`), 3 times of day (`day`, `golden_hour`, `night`), and 5 tyre compounds (`soft`, `medium`, `hard`, `inter`, `wet`).
- Expanded persistent `localStorage` preferences (`circuitCatalog.ts`) to remember circuit, weather, time of day, compound, quality preset, FPS cap, minimap mode/size, and perf HUD toggle across sessions.
- Verified all 27 circuits (original `paladin` + 26 open-data circuits from `bacinger/f1-circuits` MIT and OpenF1, including Suzuka figure-8 overpass lift) and documented the 3 outline-only exclusions in `docs/04-circuits.md`.
- Added automatic minimap track-outline synchronization whenever `circuitId` changes (`RacingHero.tsx`).

## Minimap (FIFA-Style Bottom-Left Radar)
- Verified cached offscreen circuit bitmap + pre-allocated SVG markers (`Minimap.tsx`) with DRS zones, sector ticks, pit bypass, start/finish line, player heading arrow, nearby/lapping/pit rings, `Track` vs `Radar` toggle (`M`), and `Compact` vs `Large` size toggle.
- Relocated the toggleable `F` performance HUD beside the top-left timing tower so it never overlaps the steering wheel LCD or bottom-left minimap.

## GPU Titanium Skid-Block Sparks
- Verified `InstancedBufferGeometry` velocity-stretched spark streaks (`effects.ts`) driven by real floor ride-height bottoming, kerb strikes, and contact impulses with inherited car velocity, quadratic drag, asphalt bounce, blackbody cooling ramp, time-of-day luminance gain, and warm asphalt bounce lighting.

## Vehicle Physics and Validation
- Audited Pacejka Magic Formula, load sensitivity, 4-wheel weight transfer with ARB/brake-bias balance, ground-effect Venturi ride height, two-layer tyre thermals, carbon brake fade, aquaplaning, ERS, DRS, and pit-stop state machine (`docs/05-physics.md`).
- Expanded `ui/tests/racing-sim.test.ts` with deterministic 120 Hz reproducibility checks and quantitative F1 performance envelope tests (0 to 100 km/h, 0 to 200 km/h, 340.7 km/h straight-line terminal speed, 270 km/h lateral G, and 300 to 80 km/h braking distance + carbon disc heating).

## Milestone 2 Knowledge Graph Page (`/ms2`)
- Verified direct `/ms2` path navigation and full browser reload alongside `#/ms2` hash routing (`ui/e2e/ms2.spec.ts` Test 9, 9/9 Playwright tests passing including `axe-core` WCAG 2.2 AA, responsive 360 to 1920 px, keyboard-only navigation, portrait/logo fallback stability, and tween frame pacing).
- Documented complete architecture, performance evidence, circuits, physics, licenses, limitations, and 3-minute panel demo script under `docs/00-audit.md` to `docs/08-demo.md`.
