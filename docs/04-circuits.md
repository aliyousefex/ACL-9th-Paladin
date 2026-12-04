# Circuits Catalog, Data Provenance, and Weather Matrix

Every circuit layout in the 3D F1 simulation is either the original fictional `paladin` circuit or compiled directly from verified open-data JSON exports under `ui/public/data/circuits/*.json`. No real-world circuit layout was invented or hand-traced.

## 1. Included Circuits (27 Total: 1 Original + 26 Open-Data Layouts)

All 26 real-world JSON layouts are verified by automated unit test (`ui/tests/racing-sim.test.ts`) to compile into finite closed centripetal Catmull-Rom 3D splines (2 m arc-length table), corner catalogs, DRS zones, sector splits, pit windows, and minimap outlines. Five representative circuits (`monza`, `spa`, `suzuka`, `monaco`, `silverstone`) were also live-switched and driven in Chrome (`docs/evidence/verify-overhaul.json`).

| ID | Circuit Name | Country | Length (m) | Turns | Default TOD | Data Source & License |
| --- | --- | --- | --- | --- | --- | --- |
| `paladin` | Paladin Circuit | Original | 4,712 | 13 | Day | Original fictional procedural layout (project code) |
| `monza` | Monza | Italy | 5,793 | 11 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `spa` | Spa-Francorchamps | Belgium | 7,004 | 19 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `silverstone` | Silverstone | United Kingdom | 5,891 | 18 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `monaco` | Monaco | Monaco | 3,337 | 19 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `suzuka` | Suzuka (figure-8 lift) | Japan | 5,807 | 18 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT); overpass lifted > 6.5 m |
| `interlagos` | Interlagos | Brazil | 4,309 | 15 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `red_bull_ring` | Red Bull Ring | Austria | 4,318 | 10 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `bahrain` | Bahrain Sakhir | Bahrain | 5,412 | 15 | Night | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `jeddah` | Jeddah Corniche | Saudi Arabia | 6,174 | 27 | Night | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `albert_park` | Albert Park | Australia | 5,278 | 14 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `imola` | Imola | Italy | 4,909 | 19 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `miami` | Miami | United States | 5,412 | 19 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `catalunya` | Barcelona-Catalunya | Spain | 4,657 | 14 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `baku` | Baku City | Azerbaijan | 6,003 | 20 | Golden hr | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `villeneuve` | Gilles Villeneuve | Canada | 4,361 | 14 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `hungaroring` | Hungaroring | Hungary | 4,381 | 14 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `zandvoort` | Zandvoort | Netherlands | 4,259 | 14 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `marina_bay` | Marina Bay | Singapore | 4,940 | 19 | Night | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `americas` | COTA Austin | United States | 5,513 | 20 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `rodriguez` | Hermanos Rodriguez | Mexico | 4,304 | 17 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `yas_marina` | Yas Marina | UAE | 5,281 | 16 | Golden hr | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `losail` | Lusail | Qatar | 5,419 | 16 | Night | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `vegas` | Las Vegas Strip | United States | 6,201 | 17 | Night | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `shanghai` | Shanghai | China | 5,451 | 16 | Day | OpenF1 telemetry + `bacinger/f1-circuits` (MIT) |
| `istanbul` | Istanbul Park | Turkey | 5,338 | 14 | Day | Timing centerline + `bacinger/f1-circuits` (MIT); sectors/DRS fallback |
| `ricard` | Paul Ricard | France | 5,842 | 15 | Day | Timing centerline + `bacinger/f1-circuits` (MIT); sectors/DRS fallback |

## 2. Documented Exclusions (`EXCLUDED_CIRCUITS`)

Three circuit entries present in the broader historical site data are deliberately excluded from the 3D simulator rather than fabricated:

1. **`sepang` (Sepang)**: Exported as outline-only GeoJSON with zero resampled centerline points or `metersPerUnit` scale.
2. **`magny_cours` (Magny-Cours)**: Exported as outline-only GeoJSON with zero resampled centerline points or `metersPerUnit` scale.
3. **`marina_bay-2022` (Marina Bay 2022 layout)**: 2022 23-turn timing map is unavailable; the verified modern 2023/2024 19-turn layout (`marina_bay`) is included instead.

## 3. Decoupled Weather and Time-of-Day Options

Players can freely combine any weather condition, time of day, tyre compound, circuit, quality preset, FPS cap, and minimap layout in the Race Setup drawer; all preferences persist automatically in `localStorage` under `paladin:racing-prefs:v1` (`ui/src/features/home/racing/circuitCatalog.ts`).

- **Weather conditions (`WeatherCondition`)**: `dry`, `overcast`, `light_rain`, `heavy_rain`, `fog`, `dynamic` (smoothly evolves dry -> shower -> heavy rain -> drying racing line).
- **Times of day (`TimeOfDay`)**: `day`, `golden_hour`, `night` (overhead pooled stadium floodlight + emissive trackside towers + heightened spark and carbon-brake glow visibility).
- **Physical coupling**: Surface wetness darkens asphalt and increases specular puddle reflection in the custom `world.ts` GLSL fragment shader, disables DRS above 0.25 wetness per FIA rules, penalizes slicks through `aquaplaningPenalty()` above 44 m/s, rewards `inter` and `wet` compounds, scales AI cornering pace, and builds a faster drying racing line on the cleared groove as rain subsides.
