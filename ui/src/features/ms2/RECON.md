# Milestone 2 Page Recon (Phase 0)

## 1. File Map

- Routing and shell:
  - `ui/src/App.tsx`: lazy-loads `Ms2Page` on section `"ms2"`.
  - `ui/src/lib/router.ts`: resolves `#/ms2` and direct `/ms2` paths via `resolveRoute()`.
  - `ui/src/components/Shell.tsx`: floating top bar (`.site-bar__inner`), phone dock, More menu (`ms2` sits under Research).
  - `ui/src/components/BackToTop.tsx`: `.to-top` fixed button at bottom-right (`index.css` line 2427).
  - `ui/src/index.css` and `ui/src/fonts.css`: self-hosted `Barlow` (400, 500, 600, 700) and `Barlow Condensed` (500, 600, 700) in `ui/public/fonts/`. `--font-mono` is currently set to `"Barlow Condensed", sans-serif` (cause of P7).
- Current MS2 page files:
  - `ui/src/features/ms2/Ms2Page.tsx` (1,110 lines): header, 4 stat tiles, preset/search explorer, schema SVG, 5 query tabs, scope/ingestion section.
  - `ui/src/features/ms2/Ms2GraphCanvas.tsx` (503 lines): 2D canvas renderer with manual pan/zoom and simple force loop.
  - `ui/src/features/ms2/ms2Graph.ts` (648 lines): preset/ego subgraph builder, search, force layout.
- Data files and exporter:
  - `scripts/export_graph_data.py`: builds `ui/public/data/graph/graph.json` (365 KB) and `ui/public/data/graph/milestone2.json` (19 KB) from `milestone_2/*.csv`, `milestone_2/queries.txt`, and `milestone_2/product_queries.cypher`.
  - `ui/src/lib/graph.ts`: `GraphFile`, `GraphIndex`, `indexGraph`, `linksBetween`, `shortestChain`, `driverSeasons`, `teammatesOf`, `circuitNetwork`.
  - `ui/src/lib/knowledgeGraph.ts`: `Milestone2File`, schema diagram layout (`DIAGRAM`, `POSITIONS`, `edgeBetween`), `highlightCypher`.
- Tests:
  - `ui/tests/ms2.test.ts` (8 tests), `ui/tests/graph.test.ts`, `ui/tests/knowledgeGraph.test.ts`, `ui/tests/typography.test.ts`, `ui/tests/accessibility.test.ts`, `ui/tests/hygiene.test.ts`.
- Before screenshots captured in `artifacts/ms2-before/`:
  - `ms2-390-top.png`, `ms2-390-full.png`, `ms2-846-top.png`, `ms2-846-full.png`, `ms2-1440-top.png`, `ms2-1440-full.png`.
  - Baseline snapshots of unaffected pages: `other-season.png`, `other-race.png`, `other-analysis.png`, `other-lab.png`.

## 2. Verified Data Shapes

- `milestone2.json` (`paladin.milestone2.v1`):
  - `counts`: `51,113` nodes, `163,510` relationships.
  - `schema` (9 labels): `Driver` 861, `Constructor` 212, `Circuit` 77, `Season` 75, `Status` 139, `Race` 1,125, `Result` 26,759, `Qualifying` 10,494, `PitStop` 11,371.
  - `relationships` (11 patterns across 6 types): `AT_CIRCUIT`, `IN_SEASON`, `FOR_RACE`, `BY_DRIVER`, `FOR_CONSTRUCTOR`, `HAS_STATUS`.
  - `questions` (5 blocks): exact `queries.txt` Cypher, brief columns, verified `rows`, `sharedDrives` on Q4 (6 entries), `moves` on Q5 (6 entries).
  - Currently lacks a real `Result` worked example object for Section 5.6; will add `workedExample` (`resultId: 25047`, Carlos Sainz, 2021 Monaco Grand Prix, Ferrari, Finished, P2, 18 pts) in Phase 1.
- `graph.json` (`paladin.graph.v1`):
  - `drivers`: 861 rows `[id, code, forename, surname, nationality, firstYear, lastYear, starts, wins, podiums, points]`.
  - `constructors`: currently 211 rows `[id, name, nationality]` (see A1 below).
  - `circuits`: 77 rows `[id, name, country]`.
  - `stints`: 3,553 rows `[driverId, constructorId, year, races, podiums, wins, points]` spanning `1950` to `2024`.
  - `teammates`: 5,344 rows `[driverA, driverB, constructorId, sharedRaces, aAhead, bAhead, firstYear, lastYear]`.
  - `podiums`: 2,164 rows `[circuitId, constructorId, driverId, podiums, wins, firstYear, lastYear]`.

## 3. Root Cause of A1 (211 vs 212 Constructors)

In `scripts/export_graph_data.py` lines 138 and 165:
`used_constructors = set(table["constructorId"].unique())` filters `constructors.csv` before writing `graph.json`.
`milestone_2/constructors.csv` contains 212 rows, and Neo4j loads all 212 `:Constructor` nodes. Row `constructorId=88` (`Eagle`, American) has zero rows in `results.csv` (its entries ran under `Eagle-Climax` id 176 and `Eagle-Weslake` id 177), so `used_constructors` dropped it, yielding 211 constructors in `graph.json` while `milestone2.json` reported 212.
Fix in Phase 1: export all 212 rows from `constructors.csv` (sorted by `constructorId`) in `scripts/export_graph_data.py` and regenerate `graph.json`.

## 4. Verification Against Section 1 Notes

- Every item in Section 1 matched the repository and live preview, with two clarifications:
  - `ui/src/index.css` defines `--font-mono: "Barlow Condensed", sans-serif` globally (we will keep `index.css` untouched for other pages and self-host a real monospace woff2 font scoped to `.ms2-page` via `ms2.css`).
  - `ui/tests/knowledgeGraph.test.ts` asserts that `milestone2.json` question strings (`title`, `question`, `note`) do not contain `/verif/i`, and `ui/tests/typography.test.ts` enforces minimum `12px` text size and zero `eyebrow` classes/patterns across all `.tsx` files.

## 5. Phased Plan

- Phase 1: Fix `scripts/export_graph_data.py` (all 212 constructors, Q2 heading for A3, `workedExample` for 5.6), regenerate exports, build `ui/src/features/ms2/data.ts` with pure tested selectors, fix A2 wording, add `ui/tests/ms2-golden.test.ts` and selector tests.
- Phase 2: Build deterministic canvas graph engine (`engine.ts`, `Ms2GraphCanvas.tsx`) with precomputed clustered layout, exact bounds+label fit, collision-tested label placement, distinct visual channels, focus/keyboard navigation, accessible table toggle, and dynamic legend (G1 to G7, G9).
- Phase 3: Build `Scene` contract, season scrubber (default 2014 to 2021, expandable to 1950 to 2024, Play/Pause, keyboard, 2020 to 2021 default showing all 6 Q5 constructor changes with both 2020 and 2021 teams and faded `changedFrom` trails).
- Phase 4: Build Cypher tokenizer (`cypher.ts`), query tabs, Copy with confirmation, and 5 custom SVG/data visualizations linked two-way with the sticky graph (P6 to P8).
- Phase 5: Rebuild schema diagram (`SchemaDiagram.tsx`) with solid entity rectangles vs notched outlined fact rectangles, hover edge flow animation (reduced-motion safe), and data-driven worked example row from `milestone2.json`.
- Phase 6: Assemble editorial page layout (`Ms2Page.tsx`, `ms2.css`, `copy.md`) with first-viewport graph, 3-row build check, sticky section index, opaque page-scoped site nav, safe back-to-top gutter placement, self-hosted monospace font, and concise build/provenance sections (P1 to P5, P9 to P12).
- Phase 7: Accessibility pass (axe-core via Playwright), reduced-motion check, responsive check at 360, 390, 846, 1280, 1440, 1920 px, 60 fps canvas check, console cleanliness, and U+2014/U+2013 sweep.
- Phase 8: Capture `artifacts/ms2-after/` (MS2 + Season/Race/Analysis/Lab comparisons), run full unit + Playwright suites, write concise final report.
