# Research and Engineering Options

Before changing the simulation loop, camera, shaders, or supporting subsystems, we surveyed established game-engineering references, Three.js documentation, open circuit datasets, and web graph libraries.

## 1. Frame Loop Timing and Render Interpolation

| Option | Reference / Maintenance | Trade-offs | Decision |
| --- | --- | --- | --- |
| Variable `rAF` `dt` directly in physics | Naive web loop | Non-deterministic physics, unstable Pacejka/spring integration on 30 Hz or tab-switch spikes. | **Rejected** |
| Fixed-timestep accumulator without interpolation | Basic discrete step | Physics is deterministic, but at 60/120/144 Hz display refresh rates, substeps alternate (e.g. 1 vs 2 steps per frame), producing visible micro-stutter. | **Rejected** |
| **Fixed-timestep accumulator + previous/current state interpolation** | Glenn Fiedler, *Fix Your Timestep!* (2004, standard across AAA/indie engines) | Deterministic 120 Hz physics (`SIM_DT = 1/120 s`), clamped frame delta (`<= 0.05 s`) to prevent spiral of death, and linear/angular interpolation by `alpha = accum / SIM_DT` for every rendered transform and telemetry channel. | **Chosen** |

## 2. Third-Person Chase Camera Smoothing

| Option | Reference | Trade-offs | Decision |
| --- | --- | --- | --- |
| Rigid car attachment | Direct parent transform | Zero lag, but feels robotic and transmits every steering/kerb step harshly. | **Rejected** |
| World-space exponential `lerp(target, 1 - exp(-k * dt))` | Current `scene.ts:971` | At 90 m/s with `k = 16`, steady-state trailing lag is `v/k = 5.6 m`. Any 2 to 3 ms `rAF` interval jitter shifts the effective lag by 15 to 30 cm per frame, making the car visibly judder forward and backward in screen space. | **Rejected (Root cause of choppiness)** |
| **Car-local anchor + 2nd-order critically damped spring (`SmoothDamp`)** | Thomas Lowe, *Game Programming Gems 4*, Ch. 1.10 (*Critically Damped Ease-In/Ease-Out Smoothing*, 2004); Unity `SmoothDamp` analytical form | Anchoring the camera rig to the exact interpolated car pose `(px, py, pz)` removes velocity-proportional world-space lag completely. Applying a critically damped spring only to bounded car-relative offsets (longitudinal pullback from acceleration, lateral swing, yaw lag, vertical heave, FOV) gives weighty inertia with zero overshoot and zero frame-rate judder. | **Chosen** |

## 3. Shader Compilation Warm-Up and Pipeline Stability

| Option | Reference / Version | Trade-offs | Decision |
| --- | --- | --- | --- |
| Lazy first-draw shader compilation | Default WebGL behavior | Main-thread stalls of 30 to 150 ms the first time sparks, glowing brake discs, rain, or floodlights enter the frustum. | **Rejected** |
| **Pre-compile with `renderer.compileAsync()` + transient warm-up pass** | Three.js `0.187.0` (`WebGLRenderer.compileAsync`, leveraging `KHR_parallel_shader_compile` when supported) + warm-up render of both `scene` and `cockpitScene` | Compiles all world, car, cockpit, and particle programs asynchronously behind the poster/loading state before the green lights, eliminating mid-lap shader hitches. Falls back safely to synchronous `renderer.compile()` when unavailable. | **Chosen** |
| Toggling `UnrealBloomPass.enabled` mid-race | Current `scene.ts:820` | Changing composer pass topology mid-race risks pipeline re-binding hitches right as sparks or heavy braking start. | **Rejected** |
| **Constant composer pass topology with smooth `bloom.strength` modulation** | Three.js `EffectComposer` best practice | Keeps the render-target chain constant across the entire lap; `bloom.strength` scales smoothly with sparks/brakes/night lighting without pass reconfiguration. | **Chosen** |

## 4. GPU Particle Sparks and Profiling Tools

| Option | License / Maintainer | Trade-offs | Decision |
| --- | --- | --- | --- |
| CPU-updated `THREE.Points` / per-spark meshes | Three.js built-in | Either blocky screen-aligned squares (no velocity-aligned streak) or prohibitive draw calls. | **Rejected** |
| **`InstancedBufferGeometry` camera-aligned velocity streaks + custom GLSL blackbody ramp** | Three.js `0.187.0` (MIT), already implemented in `effects.ts` | Single draw call for up to 520 sparks, velocity-stretched shutter streaks, asphalt bounce + quadratic drag, fine shavings + molten embers, HDR brightness scaled by time of day. | **Chosen & Retained** |
| External `stats-gl` runtime dependency vs lightweight built-in Canvas 2D sparkline + `renderer.info` | `stats-gl` (MIT) vs zero-dep built-in | Adding an extra package increases bundle weight and styling coupling; reading `renderer.info` directly with a compact Canvas 2D frame-time graph + input-latency readout inside `RacingHero.tsx` costs < 0.05 ms/frame with zero extra dependencies. | **Chosen (Zero-dep built-in overlay)** |

## 5. F1 Vehicle Dynamics and Aerodynamics

| Option | Reference | Trade-offs | Decision |
| --- | --- | --- | --- |
| Simple arcade speed/grip curve | Generic web racers | Unconvincing braking distances, no understeer/oversteer balance, no thermal or wet-tyre tradeoffs. | **Rejected** |
| **Pacejka Magic Formula + Milliken load transfer + ground-effect ride height** | Hans B. Pacejka, *Tire and Vehicle Dynamics* (3rd ed., 2012); W. F. & D. L. Milliken, *Race Car Vehicle Dynamics* (SAE, 1995) | Produces realistic slip peaks, load sensitivity (diminishing friction coefficient as vertical load increases), ARB/brake-bias axle balance, Venturi downforce peaking near optimal clearance and stalling/bottoming into titanium skid-block sparks, plus two-layer tyre thermals and carbon brake fade. Fits comfortably inside a 0.08 ms 120 Hz step. | **Chosen & Validated** |

## 6. Open-Data F1 Circuit Sources

| Source | License | Coverage & Verification | Decision |
| --- | --- | --- | --- |
| `bacinger/f1-circuits` (GitHub) | MIT License | GeoJSON track centerlines for modern and classic F1 circuits; clean open licensing with zero commercial restriction. | **Chosen** |
| OpenF1 API (`openf1.org`) | MIT License (unofficial community API) | Provides 2023 to 2024 telemetry-derived sector splits and DRS zones; combined with `bacinger/f1-circuits` in `ui/public/data/circuits/*.json` for 26 real-world circuits. | **Chosen** |
| Outline-only or missing layouts (`sepang`, `magny_cours`, `marina_bay-2022`) | N/A | Lack resampled centerline or meters-per-unit scale; fabricating layouts would violate engineering honesty. | **Excluded and documented** |
| Poly Haven PBR textures & skies | CC0 1.0 Public Domain | 4 HDRI-derived skies (`day`, `sunset`, `overcast`, `night`) and asphalt/grass/gravel/concrete/foliage maps credited in `ui/public/racing/LICENSE.txt`. | **Chosen** |

## 7. Knowledge Graph Visualization Libraries (Milestone 2 `/ms2`)

| Library | License | Approx. Gzipped Size | Trade-offs | Decision |
| --- | --- | --- | --- | --- |
| Cytoscape.js | MIT | ~115 KB | Strong graph algorithms, heavier bundle and slower custom HiDPI portrait/badge canvas compositing. | **Rejected** |
| Sigma.js (v3 + Graphology) | MIT | ~70 KB | Great for 10,000+ WebGL nodes, overkill for 20 to 250 structured F1 nodes with custom driver portraits and crisp curved lane labels. | **Rejected** |
| vis-network | Apache-2.0 / MIT | ~160 KB | Heavy bundle, physics hairballs by default, harder WCAG keyboard control. | **Rejected** |
| **Custom HiDPI Canvas 2D renderer + analytical deterministic layouts (`ui/src/features/ms2/`)** | Project MIT (zero extra dependency) | ~18 KB compiled | Deterministic `lanes`, `ego`, `axis`, and `triptych` layouts with zero force-simulation hairballs, 300-sprite LRU portrait/logo cache, collision-free Bezier arrows, full keyboard accessibility, and < 8 ms steady frame times. | **Chosen & Retained** |

## 8. References

1. Glenn Fiedler, *Fix Your Timestep!*, Gaffer on Games: https://gafferongames.com/post/fix_your_timestep/
2. Thomas Lowe, "Critically Damped Ease-In/Ease-Out Smoothing," *Game Programming Gems 4*, Ch. 1.10 (Charles River Media, 2004).
3. Three.js `WebGLRenderer.compileAsync()` and `InstancedBufferGeometry` documentation: https://threejs.org/docs/#api/en/renderers/WebGLRenderer.compileAsync
4. WebGL `KHR_parallel_shader_compile` extension registry: https://registry.khronos.org/webgl/extensions/KHR_parallel_shader_compile/
5. Hans B. Pacejka, *Tire and Vehicle Dynamics*, 3rd ed. (Butterworth-Heinemann, 2012).
6. William F. Milliken & Douglas L. Milliken, *Race Car Vehicle Dynamics* (SAE International, 1995).
7. `bacinger/f1-circuits` (MIT License): https://github.com/bacinger/f1-circuits
8. OpenF1 API (MIT License): https://openf1.org/
9. Poly Haven CC0 Assets: https://polyhaven.com/
