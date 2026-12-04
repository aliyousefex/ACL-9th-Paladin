# Licenses, Attributions, and Asset Provenance

All code dependencies, textures, skies, circuit centerlines, fonts, and datasets used in Paladin F1 are open-source or openly licensed. No trademarked F1 team liveries, sponsor decals, ripped models, or paid packs are used in the 3D game.

## 1. Software Dependencies (`ui/package.json`)

| Package | Version | License | Purpose |
| --- | --- | --- | --- |
| `react` / `react-dom` | `^19.1.0` | MIT | UI framework |
| `three` | `^0.187.0` | MIT | WebGL 3D F1 renderer, post-processing, instanced shaders |
| `tailwindcss` / `@tailwindcss/vite` | `^4.1.8` | MIT | Utility styling |
| `vite` / `@vitejs/plugin-react` | `^6.3.5` / `^4.5.2` | MIT | Dev server and production bundler |
| `typescript` | `^5.8.3` | Apache-2.0 | Static type checking |
| `@playwright/test` | `^1.65.0` | Apache-2.0 | End-to-end QA and performance benchmark harness |
| `axe-core` | `^4.14.1` | MPL-2.0 | Automated WCAG 2.2 AA accessibility auditing |

## 2. 3D F1 Game Visual Assets (`ui/public/racing/LICENSE.txt`)

- **Poly Haven HDRIs, PBR Textures, and Foliage Renders (CC0 1.0 Public Domain)**:
  - Skies: `sky.jpg` (`kloofendal_48d_partly_cloudy_puresky`), `sky-sunset.jpg` (`belfast_sunset_puresky`), `sky-overcast.jpg` (`kloofendal_overcast_puresky`), `sky-night.jpg` (`qwantani_night_puresky`).
  - Surface PBR maps: `asphalt-*` (`asphalt_track`), `grass-*` (`aerial_grass_rock`), `gravel-*` (`gravel_ground_01`), `concrete-*` (`precast_concrete_wall`).
  - Tree & bush billboards: `tree-fir-a/b.webp`, `tree-broad-a/b.webp`, `bush-a/b.webp` rendered from CC0 Poly Haven glTF scans.
- **Procedural 3D Models, Liveries, and Audio**: All F1 car meshes, Halo, steering wheel, gloves, grandstands, gantries, kerbs, sparks, minimap, and Web Audio V6 engine synthesis are generated procedurally in TypeScript (`ui/src/features/home/racing/`). All 6 car liveries (`scarlet`, `navy`, `papaya`, `silver`, `green`, `paladin`) are original invented color schemes carrying zero real team trademarks.

## 3. Circuit Layouts and Telemetry Data

- **`bacinger/f1-circuits`** (MIT License, https://github.com/bacinger/f1-circuits): GeoJSON circuit centerlines used to build the 26 real-world circuits in `ui/public/data/circuits/*.json`.
- **OpenF1 API** (MIT License, unofficial community API, https://openf1.org/): Telemetry-derived sector boundaries and DRS zones for 2023 to 2024 layouts.

## 4. Milestone 2 Knowledge Graph Data, Portraits, Logos, and Fonts

- **Formula 1 World Championship Dataset (1950 to 2024)**: Ergast / Kaggle F1 CSV tables (`archive/*.csv`), loaded via `milestone_2/Create_kg.py` and exported statically by `scripts/export_graph_data.py` into `ui/public/data/graph/graph.json` and `milestone2.json`.
- **Driver Portraits & Constructor Logos**: 72 freely licensed (CC BY, CC BY-SA, CC0, Public Domain, OGL) Wikimedia Commons driver portraits (28 from 2022 to 2024 plus 44 historical 2014 to 2021 and Q4 Monaco drivers fetched via `scripts/fetch_ms2_portraits.py` using Wikipedia `pilicense=free`) stored with exact author, licence, and source URLs in `ui/src/data/portraits.json`, plus CC0 Simple Icons and Wikimedia Commons Public Domain constructor logos in `ui/src/data/team-logos.json` and `ui/src/features/ms2/historical-team-logos.json` (`renault.svg` CC0). Every credit is displayed in the `/ms2` Provenance section. Drivers or constructors without a verified free/PD file fall back cleanly to deterministic monograms and 3-letter team badges.
- **Self-hosted Font**: JetBrains Mono (`ui/public/fonts/JetBrainsMono-*.woff2`), SIL Open Font License (OFL) 1.1.
