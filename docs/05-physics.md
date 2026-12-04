# Vehicle Physics, Aerodynamics, and Validation

The 3D F1 simulation runs a deterministic **120 Hz fixed-timestep** (`FIXED_DT = 1/120 s`) vehicle model across `ui/src/features/home/racing/dynamics.ts`, `vehicle.ts`, and `traffic.ts`. All equations are lightweight enough to fit inside < 0.1 ms per fixed step while reproducing the defining physical trade-offs of a modern ground-effect Formula 1 car.

## 1. Longitudinal Power, Drag, and Braking Envelope (`dynamics.ts`)

Per-kilogram longitudinal forces model traction-limited launch, power-limited mid/high-speed pull, quadratic aerodynamic drag, and downforce-assisted carbon braking:

- **Drive acceleration**: `a_drive(v, c) = min(TRACTION * c, POWER / max(v, 10))` with `POWER = 780 W/kg`, `TRACTION = 12.5 m/s^2`, where `c` is the available friction-circle longitudinal share.
- **Aerodynamic drag**: `a_drag(v) = DRAG_K * v^2` with `DRAG_K = 0.00092 m^-1`, yielding analytical straight-line terminal equilibrium `v_eq = (780 / 0.00092)^(1/3) = 94.65 m/s` (**340.7 km/h**).
- **Slipstream (tow) and dirty air (wake)**: Following within 35 m reduces drag up to 38% (`tow()`); following within 22 m cuts downforce up to 12% (`wake()`).
- **Downforce-assisted braking**: `a_brake(v, c) = (BRAKE_BASE + BRAKE_AERO * v^2) * c` with `BRAKE_BASE = 21 m/s^2` and `BRAKE_AERO = 0.0019 m^-1`, scaled by carbon brake thermal efficiency (`brakeEfficiency()`).

## 2. Pacejka Magic Formula, Load Sensitivity, and Weight Transfer (`vehicle.ts`)

Following Hans B. Pacejka (*Tire and Vehicle Dynamics*, 3rd ed., 2012) and W. F. & D. L. Milliken (*Race Car Vehicle Dynamics*, SAE, 1995):

- **Magic Formula lateral slip curve**:
  `y(x) = sin(C * atan(B * x - E * (B * x - atan(B * x))))`
  with compound-specific stiffness `B`, shape `C`, and curvature `E` across 5 compounds (`soft`, `medium`, `hard`, `inter`, `wet`). Odd-symmetric around zero, rises steeply at small slip angles, peaks, and drops cleanly past the limit.
- **Tire vertical load sensitivity**:
  `mu_scale(Fz) = clamp(1 - 0.11 * ((Fz - Fz_ref) / Fz_ref), 0.78, 1.12)`
  Higher vertical load increases total force but lowers friction coefficient `mu`, making anti-roll bar (`arbFront`) and brake-bias (`brakeBias`) balance directly meaningful.
- **Four-wheel normal loads (`v.loadN[0..3]`)**:
  Combines static weight distribution (46% front / 54% rear), speed-squared Venturi + wing downforce (pitch-sensitive aero balance `0.38..0.50`), longitudinal transfer `m * a_long * h_cg / (2 * L)`, and ARB-split lateral load transfer `m * a_lat * h_cg / trackWidth`.

## 3. Ground-Effect Ride Height, Plank Bottoming, and Titanium Sparks (`vehicle.ts`, `effects.ts`)

- **Venturi floor suction (`groundEffectAero`)**: Downforce efficiency peaks near optimal rear clearance (`0.022 m`) and loses suction when ride height rises or stalls below `PLANK_CLEARANCE = 0.014 m`.
- **Dynamic ride height (`rideHeightF`, `rideHeightR`)**: Driven by 4-corner spring-damper compression (`K_front = 185,000 N/m`, `K_rear = 172,000 N/m`, asymmetric bump/rebound damping), chassis pitch, and track bump input.
- **Titanium skid-block sparks**: Spark intensity (`v.sparks`) is physically gated by `plankBottoming * speedNorm * loadNorm` (requiring speed > 38 m/s and floor compression below clearance), high-speed kerb strikes, and barrier/car `impactEnergy`, damped by surface water. `effects.ts` simulates up to 520 instanced GPU velocity-stretched streaks with inherited car velocity, gravity (`11.4 m/s^2`), quadratic drag, asphalt bounce with restitution, mixed fine shavings and longer-lived molten embers, blackbody white-to-orange cooling ramp, and time-of-day luminance gain.

## 4. Two-Layer Tyre Thermals, Carbon Brakes, Wet Grip, and Subsystems

- **Two-layer tyre model**: Fast rubber surface temperature (`tyreSurfaceTemp`) spikes rapidly on slides/kerbs and conducts heat into the slower carcass core (`tyreTemp`); effective grip blends `0.65 * core + 0.35 * surface` through a Gaussian thermal window (`thermalGrip`) and non-linear wear cliff (`wearGrip`).
- **Carbon-carbon brakes**: Heat proportional to `brake * speed * axleBias`, cool by convective airflow + wetness, peak in efficiency around 500 to 800 C, lose bite when cold (< 250 C) or fading (> 920 C), and visibly incandesce (`brakeGlowFor`) above 480 C.
- **Wet weather and aquaplaning**: Effective water film (`effectiveWetness`) accounts for the drying groove along the racing line (`lineDryness`). Standing water triggers `aquaplaningPenalty()` above compound-dependent speed thresholds (44 m/s slicks, 68 m/s inters, 82 m/s full wets).
- **ERS, DRS, Fuel, Assists, and Pit Stops**: 4 MJ-style ERS deploy/harvest battery, FIA dry-only zone-gated DRS flap, fuel mass burn (~1.75 kg/lap), toggleable ABS/TC/racing line/manual shift, and full pit-stop state machine (`requested` -> `entering` -> `stopped` -> `exiting`) fitting fresh tyres and repairing aero damage.

## 5. Automated Physics Validation (`ui/tests/racing-sim.test.ts`)

Every test below runs in `npm test --prefix ui` (all 482 tests passing):

- **Deterministic 120 Hz reproducibility**: Identical seeds and fixed-step inputs produce bit-identical `s, d, v, travelled, ers, fuelKg`.
- **F1 performance envelope**: Verified 0 to 100 km/h inside `[2.0, 3.1] s`, 0 to 200 km/h inside `[4.2, 6.2] s`, straight-line terminal speed inside `[330, 355] km/h` (340.7 km/h), 270 km/h lateral capability inside `[3.8, 5.2] g`, and 300 to 80 km/h braking distance inside `[80, 145] m` (and `[75, 185] m` in coupled `stepRace` with carbon discs heating > 420 C).
- **Pacejka & balance invariants**: Odd symmetry, post-peak slip falloff, load sensitivity monotonicity, brake-bias front/rear lockup shift, ARB lateral load transfer shift, and surface-vs-core thermal lag.
- **Ground effect & wet physics**: Lower ride height boosts suction, clearance below `PLANK_CLEARANCE` triggers bottoming sparks at high speed (zero at slow speed), full wets beat inters in heavy rain, and inters vastly outperform slicks under wet aquaplaning.
