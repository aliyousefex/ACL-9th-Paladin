# QuantumBlack Hackathon Panel Demo Script (3 Minutes)

## Measured Impact Summary (Read First)

We diagnosed and fixed the root causes of lag, frame-to-frame third-person choppiness, and cockpit blur in the Paladin 3D F1 simulation without rebuilding from scratch, proving the results with a reproducible Playwright benchmark across all five camera modes (`docs/evidence/bench-before.json` vs `docs/evidence/bench-after.json`). Across all five cameras at `1440x900` (`deviceScaleFactor: 2`), total dropped frames fell from **143 to 0 (-100%)**, 1% low frame rates jumped from **4.2 to 18.0 FPS up to 58.5 to 59.1 FPS**, frame-interval standard deviation dropped **62x to 237x** down to **0.10 to 0.13 ms**, and third-person chase car-to-camera distance jerk dropped **561x** (`0.1684 m` to `0.0003 m`) while raising active resolution from `1.00x` to a locked `1.50x` DPR and cutting cold load time **2.76x** (`14.2 s` to `5.1 s`). Simultaneously, the dedicated `/ms2` Milestone 2 Formula 1 Knowledge Graph page passes **9/9 Playwright E2E and WCAG 2.2 AA accessibility tests** and **482/482 unit tests** with zero console errors and complete provenance from the 51,113-node / 163,510-relationship Neo4j export.

---

## Live Demo Runbook (3:00 Total)

### 0:00 to 0:45 | Silk-Smooth Gameplay & Root-Cause Proof (`/`)
1. Open the homepage (`http://localhost:4173/`) and press **`F`** to show the live performance HUD (FPS, avg/p95 ms, 1% low, draw calls, DPR, input latency, and real-time frame-time sparkline).
2. Click **"Take the wheel"** (or press `Enter`) and drive into Turn 1 in **Cockpit** view, pointing out:
   - The flat green sparkline locked at **60 FPS / 16.7 ms** with `1.50x` DPR.
   - The **razor-sharp 3-bar Halo carbon weave and steering wheel LCD** (powered by our dedicated tight-frustum `cockpitCamera` at `near: 0.05..4.5`, native MSAA pass, and zero mipmap rebuild stalls).
3. Press **`C`** twice to switch into **Chase (3rd person)** view and take a fast sweeping corner:
   - Show that the car glides smoothly with natural heading/lateral inertia and zero rubber-banding.
   - Call out the measured proof: replacing world-space `lerp` with a car-local 2nd-order critically damped spring (`smoothDamp`) cut relative distance jerk **561x** (`0.1684 m` -> `0.0003 m`) and eliminated all 143 dropped frames across all 5 cameras.

### 0:45 to 1:45 | Realism Inside the Smoothness Budget
1. Press **`M`** to toggle the bottom-left **FIFA-style Minimap** between **Track** (full cached circuit outline with DRS zones, sectors, pit bypass) and **Radar** (heading-up player-centered proximity radar), noting zero-allocation pooled marker updates.
2. Open **Race Setup** (slider icon on right):
   - Switch **Circuit** to **Suzuka** (27 total driveable circuits: Paladin + 26 open-data layouts from `bacinger/f1-circuits` MIT + OpenF1, with Suzuka's automatic figure-8 overpass lift and synced minimap).
   - Switch **Weather** to **Heavy rain** and **Time of Day** to **Night**: show overhead floodlights, rain streaks, wet tarmac reflections, roostertail spray, **GPU instanced titanium skid-block sparks** streaming from the rear floor with warm asphalt bounce light, and wet grip/aquaplaning on slicks vs Full Wet tyres.
   - Note that all preferences persist in `localStorage`, and optional **VSync / 60 cap / 30 cap** + Gamepad API controls are ready out of the box.

### 1:45 to 2:45 | Milestone 2 Knowledge Graph (`/ms2`)
1. Navigate directly to **`/ms2`** (and optionally hit browser **Reload** to prove direct path + refresh support).
2. Point out the clean architectural separation from the game and the verified header parity: **51,113 / 51,113 nodes**, **163,510 / 163,510 relationships**, **5 / 5 queries matching reference**.
3. Scrub the **Season Scrubber** from `2021` to `2019`: show smooth animated transitions of driver portraits and team logos across deterministic constructor lanes with red dashed constructor-change arrows.
4. Click a driver portrait (e.g., **Carlos Sainz**) to open the **96 px Entity Detail** panel and ego neighborhood, then scroll to **Five Questions** (`Q1` to `Q5`) to show fixed course-brief Cypher queries paired with synchronized charts and graph scenes.

### 2:45 to 3:00 | Reproducible Verification & Q&A Readiness
- Point judges to the single-command verification artifacts:
  - `npm test --prefix ui` (484/484 unit tests covering physics envelopes, Pacejka/ground effect, 120/144 Hz interpolation/springs, settings persistence, circuits, palette/typography, and MS2 parity).
  - `npm run bench:racing:check --prefix ui` (reproducible 5-camera Playwright benchmark and automated threshold regression gate writing JSON + screenshots to `docs/evidence/`).
  - `vercel.json` (production `/ms2` SPA rewrite rule) and `docs/00-audit.md` through `docs/07-limitations.md` for full engineering transparency.
