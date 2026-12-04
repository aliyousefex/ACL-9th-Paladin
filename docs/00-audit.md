# Project Audit and Frame Timing Analysis

This audit was produced by reading the repository source, configuration, tests, and data exports before making any changes. It separates facts verified directly in code and files from assumptions that require live browser measurement in Phase 2.

## 1. Repository and Site Architecture

- **Frontend stack**: React `19.1.0`, TypeScript `5.8.3`, Vite `6.3.5`, Tailwind CSS `4.1.8`, Three.js `0.187.0` (`ui/package.json`).
- **Testing stack**: Node native test runner (`node --test "tests/*.test.ts"`), Playwright `1.65.0` (configured with `channel: "chrome"`), and `axe-core` `4.14.1`.
- **Routing (`ui/src/lib/router.ts`, `ui/src/App.tsx`)**: Client-side router supporting both path URLs (`/ms2`, `/circuits`, `/methodology`, `/archive`, `/replay`, `/race/:id`) and legacy hash URLs (`#/ms2`). Direct visits to `/ms2` work in Vite dev/preview via SPA fallback; static deployment hosts require a rewrite rule to `index.html`.
- **Separation of concerns**:
  - The 3D F1 simulation game lives strictly under `ui/src/features/home/racing/` and is mounted on the homepage `/` via `RacingHero.tsx`.
  - The Milestone 2 knowledge-graph page lives strictly under `ui/src/features/ms2/` and is mounted at `/ms2` (and `#/ms2`) via `Ms2Page.tsx`.
  - Shared design tokens live in `ui/src/index.css`; repository guard tests in `ui/tests/palette.test.ts` and `ui/tests/typography.test.ts` enforce palette hygiene and minimum 12 px readable text across `ui/src/`.

## 2. 3D F1 Simulation Game: Verified Module Map

All 17 modules in `ui/src/features/home/racing/`:

| File | Responsibility |
| --- | --- |
| `RacingHero.tsx` | React shell, keyboard/touch input capture, HUD/telemetry DOM refs, race setup panel, replay bar, performance HUD toggle (`F`), `localStorage` preference wiring. |
| `scene.ts` | Three.js `WebGLRenderer`, dual-scene setup (`scene` + `cockpitScene`), 120 Hz fixed-step accumulator, 5 camera modes (`cockpit`, `tcam`, `chase`, `tv`, `heli`), adaptive DPR, replay playback, telemetry/tower/minimap emit loop. |
| `track.ts` | Closed centripetal Catmull-Rom spline builder (2 m arc-length table), default fictional `paladin` track, and loader for 26 real-world circuits in `ui/public/data/circuits/*.json` including Suzuka overpass lift. |
| `circuitCatalog.ts` | Catalog of 27 driveable circuits (1 original + 26 open-data layouts) and 3 documented exclusions (`sepang`, `magny_cours`, `marina_bay-2022`), plus persistent `localStorage` prefs (`paladin:racing-prefs:v1`). |
| `traffic.ts` | Longitudinal/lateral race integration, 20-car race simulation, slipstream/wake, AI opponent lane/braking logic, pit speed limiter, collision impulse. |
| `vehicle.ts` | Pacejka Magic Formula (`pacejka`), load sensitivity, 4-wheel weight transfer (with ARB split), ground-effect ride height (`groundEffectAero`), plank bottoming, two-layer tyre thermals, carbon brake glow/fade, ERS, DRS, fuel, pit stop FSM, dynamic weather/wetness/aquaplaning. |
| `cars.ts` | Procedural F1 car meshes (`body`, `carbon`, `halo`, `drsFlap`, `wheels`), procedural 2x2 twill carbon weave (`weaveTexture`), steering wheel + driver gloves (`buildCockpitRig`). |
| `world.ts` | Procedural circuit mesh, Poly Haven CC0 sky/asphalt/grass/gravel/concrete textures, custom wet-puddle and drying-line GLSL shader injection, grandstands, pit lane, floodlights, marshal flags. |
| `effects.ts` | Instanced GPU titanium spark streaks (`InstancedBufferGeometry`), underfloor bounce light/glow, tyre lockup/wheelspin/spray puffs, asphalt skid marks, camera-box rain streaks. |
| `post.ts` | Three.js `EffectComposer` with `RenderPass`, `UnrealBloomPass`, and `OutputPass` (HalfFloat + MSAA 4x render target). |
| `Minimap.tsx` & `minimapMath.ts` | Bottom-left FIFA-style minimap/radar: cached offscreen track bitmap + pre-allocated SVG car markers updated imperatively. |
| `audio.ts` | Web Audio procedural F1 V6 hybrid engine, turbo spool, gear shift cut, kerb rumble, tyre scrub, wind, rain. |
| `dynamics.ts` | Pure telemetry helpers (speed, gear, RPM, G-load, steering). |
| `replayBuffer.ts` | Fixed-capacity circular replay buffer (`REPLAY_CAPACITY = 600` frames at 30 Hz = 20 s). |
| `textures.ts` & `callouts.ts` | Procedural road markings, kerbs, hills, ad boards, corner callouts. |

## 3. Exact Frame Pipeline (Input to Pixels)

```
Browser Event / rAF(now)
  |
  +--> RacingHero.tsx: onKeyDown/onKeyUp/onPointerDown
  |      writes mutable `input` object { throttle, brake, steer, boost, manual }
  |      (NOTE: no Gamepad API polling; no input timestamp captured for latency measurement)
  |
  +--> scene.ts: frame(now)
         1. Clock delta: dt = clamp((now - last) / 1000, 0, 0.05)
            [BUG: play() sets last = performance.now(), whereas rAF passes DOMHighResTimeStamp]
         2. Adaptive DPR window (every 45 frames on "auto" preset):
            if avg > 24 ms or < 14 ms -> calls applyDprResize() MID-RACE
            [HITCH: reallocates EffectComposer HalfFloat MSAA RenderTarget on main thread]
         3. Fixed simulation accumulator (SIM_DT = 1/120 s, max 6 substeps):
            capturePrevPose(prevPose, race) -> stepRace(race, SIM_DT, input)
            alpha = simAccum / SIM_DT
         4. Pose interpolation:
            lerp(prevPose, race) for player (s, d, v, yaw, steer, pitch, roll, wheels, susp)
            and opponents (s, d, v, yaw, wheels, susp)
            [GAP: pa, boost, drsOpen, kerb, impactEnergy read raw without interpolation]
         5. World & Car transforms:
            - playerCar.group placed at interpolated (px, py, pz)
            - High-frequency sine shake added: Math.sin(t * 57), Math.sin(t * 91), Math.sin(t * 95)
              [BUG: aliases at 60 Hz Nyquist, creating visible frame-to-frame micro-judder]
         6. Camera update:
            - cockpit / tcam: attached to playerCar with Math.sin(t * 78) / Math.cos(t * 93) vibration
            - chase: chaseSmooth.lerp(chaseTarget, 1 - exp(-16 * dt)) in WORLD SPACE
              [CRITICAL BUG: first-order world-space lerp lags by v/k (~5.6 m at 90 m/s);
               any 2 to 3 ms rAF jitter visibly snaps the car forward/backward in screen space]
         7. Effects update:
            effects.update(race, camWorld, dt, ...) [uses raw rAF dt, emits sparks/puffs/rain]
         8. Render passes:
            - [BUG line 820]: toggles post.bloom.enabled mid-race when sparks > 0.08 or brakeGlow > 0.35
            - [BUG]: zero shader warm-up (renderer.compileAsync never called); first-use compile stalls
            - World pass: composer.render() (or renderer.render(scene, camera) on low)
            - Cockpit pass (in cockpit mode): clearDepth() -> renderer.render(cockpitScene, camera)
              [GAP: reuses wide world frustum near=0.11..far=1150 and inherits auto-DPR downscaling]
         9. HUD / Minimap / Tower emit (every 90 ms):
            - [GC CHURN]: buildMinimap() allocates ~20 marker objects and buildTower() allocates 6 objects + arrays
            - RacingHero updates textContent/transforms imperatively (good: zero React re-renders)
```

## 4. Verified Root Causes of Lag, Choppy Motion, and Blur

### 4.1 Smoothness and Frame Pacing Root Causes (Verified in Code)
1. **World-space first-order `lerp` chase camera lag (`scene.ts:971-991`)**: Filtering a world-space target moving at 80 to 95 m/s with `1 - exp(-16 * dt)` introduces ~5.6 m of trailing lag. Because `dt` fluctuates slightly every `rAF` tick, the exponential decay factor fluctuates against a 5.6 m offset, producing 15 to 30 cm of erratic forward/backward car judder relative to the camera. This directly explains why third-person view feels like it moves frame by frame.
2. **Nyquist-aliased high-frequency sine vibration (`scene.ts:901-914, 951-953`)**: Frequencies of 57, 78, 91, 93, and 95 rad/s run continuously on smooth asphalt. At 60 Hz (`dt = 16.7 ms`), 95 rad/s advances ~91 degrees per frame, aliasing into jagged, discontinuous vertical/pitch judder on both the car and the cockpit camera.
3. **Mid-race GPU pipeline stalls (`scene.ts:820, 1434-1440`, missing shader warm-up)**:
   - Toggling `post.bloom.enabled` dynamically during braking or sparking changes the `EffectComposer` pass chain mid-race.
   - Calling `applyDprResize()` mid-race on `auto` preset reallocates the HalfFloat MSAA render targets synchronously on the main thread.
   - Never pre-compiling shaders (`renderer.compileAsync` / warm-up render) causes main-thread compilation hitches the first time sparks, glowing brake discs, rain, or floodlights enter the frustum.
4. **Mixed clocks and uninterpolated visual channels (`scene.ts:1487, 1722, 892-898, 961`)**: `play()` seeds `last = performance.now()` instead of the `rAF` clock, `shakePhase` integrates raw `dt`, and `pa`, `drsOpen`, `kerb`, and `boost` are read uninterpolated.
5. **Per-emit heap allocations (`scene.ts:1170-1294`)**: `buildMinimap()` and `buildTower()` allocate ~26 temporary objects and arrays every 90 ms (11 Hz), creating steady minor-GC pauses during driving.
6. **Missing smoothness controls and input tooling**: No FPS cap selector, no live frame-time graph or input-latency readout in the `F` overlay, and no Gamepad/wheel API support.

### 4.2 Cockpit Clarity Root Causes (Verified in Code, to Confirm Visually in Phase 3)
1. **Sub-native DPR scaling on `auto` preset (`scene.ts:305, 501`)**: `DPR_CAP.auto = 1.35` downscales the WebGL canvas on 1.5x and 2.0x HiDPI displays, causing browser bilinear upscaling to soften the thin dark Halo bars and steering wheel text.
2. **Aliased cockpit shake (`scene.ts:951-953`)**: The 78 and 93 rad/s vibration shifts the 3-bar Halo and steering wheel erratically every frame at high speed.
3. **Shared wide camera frustum (`scene.ts:515, 833`)**: `cockpitScene` renders using the main world camera (`near: 0.11, far: 1150`) instead of a tight-frustum cockpit camera (`near: 0.05, far: 4.5`) for maximum near-field depth precision.
4. **Visual confirmation needed (Assumption to verify in Phase 2/3)**: Whether any part of the front 3-bar Halo structure, front wishbones, or steering wheel softens due to bloom bleed, MSAA absence, or carbon contrast at `1280x720` and `1920x1080` at > 280 km/h.

### 4.3 Race Options, Circuits, Minimap, Sparks, and Physics (Verified State)
- **Weather & Time of Day**: 6 weather modes (`dry`, `overcast`, `light_rain`, `heavy_rain`, `fog`, `dynamic`) and 3 times of day (`day`, `golden_hour`, `night`) are already implemented across `world.ts`, `vehicle.ts`, `effects.ts`, and `RacingHero.tsx`, persisted in `localStorage`. Needs end-to-end visual + physical verification and ensuring minimap/FPS-cap prefs persist too.
- **Circuits**: 27 circuits (original `paladin` + 26 open-data circuits from `bacinger/f1-circuits` MIT + OpenF1 telemetry) exist in `ui/public/data/circuits/` and pass `ui/tests/racing-sim.test.ts`, with 3 honest exclusions documented in `EXCLUDED_CIRCUITS`. Needs live browser load verification and full documentation in `docs/04-circuits.md`.
- **Minimap**: Bottom-left FIFA-style minimap (`Minimap.tsx`) already pre-renders the track onto an offscreen canvas and updates pre-allocated SVG markers. Needs pooled marker updates from `scene.ts` and visual verification in fixed and radar modes.
- **Sparks**: GPU instanced sparks (`effects.ts`) already model inherited velocity, gravity, quadratic drag, asphalt bounce, blackbody cooling, and ride-height/plank bottoming triggers. Needs shader warm-up verification, slow-mo replay visual check, and removal of the mid-race `bloom.enabled` toggle.
- **Physics**: `vehicle.ts` + `traffic.ts` already implement Pacejka slip, load sensitivity, ground-effect ride height, two-layer tyre thermals, carbon brake glow/fade, ERS, DRS, fuel, and pit stops. Needs quantitative physics validation tests (top speed ~330 to 355 km/h, 300 to 80 km/h braking distance, deterministic reproducibility, energy/momentum sanity) and full cited equation docs in `docs/05-physics.md`.

## 5. Milestone 2 (`/ms2`) Verified State

- **Data pipeline**: `scripts/export_graph_data.py` exports Neo4j/CSV graph data into `ui/public/data/ms2/graph.json`, `queries.json`, `meta.json`, and `predictions.json` (137 drivers, 212 constructors including `Eagle` id 88, 100 shared-race threshold in Q3, 2014 to 2021 window in Q5, worked Monaco `:Result` example `resultId=25047`).
- **Frontend (`ui/src/features/ms2/`)**: Rebuilt with deterministic analytical graph layouts (`lanes`, `ego`, `axis`, `triptych`), portrait and team-logo sprite renderer (`assets.ts`, `sprites.ts`, 300-sprite LRU cache, safe fallbacks), stop-aligned `SeasonScrubber.tsx`, 96 px `EntityDetail.tsx`, tokenized Cypher + 5 linked charts (`QuerySection.tsx`, `QueryCharts.tsx`), `SchemaDiagram.tsx`, and self-hosted JetBrains Mono (`ui/public/fonts/`).
- **Verified checks**: 476/476 unit tests pass; production build passes; 7/8 Playwright tests in `ui/e2e/ms2.spec.ts` pass (Test 8 had a single 50 ms vs 40 ms p95 jitter right on the click frame of `2019` under headless Chrome; needs clean warmup-frame handling and explicit verification of direct `/ms2` visit and page reload).
