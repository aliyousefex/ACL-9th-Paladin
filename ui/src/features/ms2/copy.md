# Milestone 2 Page Copy Deck

All non-data-derived strings displayed on `#/ms2`, kept in one place for review.

## Page Navigation
- Graph & transitions
- Entities vs facts
- Five questions
- How it was built
- Provenance

## Opening (First Viewport)
- H1: Formula 1 knowledge graph
- Intro 1: {driver}'s primary constructor was {from} in {fromYear} and {to} in {toYear}. A flat driver table cannot keep both teams without overwriting history, so this graph holds each driver fixed and links every race result to its team, race, and status.
- Intro 2: Scrub seasons from {yearFirst} to {yearLast}, search all {drivers} drivers, {constructors} constructors, and {circuits} circuits, or inspect the five brief queries below.
- Build check rows:
  - Nodes built ({built} of {expected}, Match / Mismatch)
  - Relationships built ({built} of {expected}, Match / Mismatch)
  - Queries matching reference ({built} of {expected}, Match / Mismatch)

## Graph Controls & Scrubber
- Search placeholder: Search {drivers} drivers, {constructors} teams, {circuits} circuits
- Search empty: No match in the {yearFirst} to {yearLast} export.
- Return control: Back to 2020 to 2021
- View mode toggle: View as table / View as graph
- Canvas hint: Drag to pan, scroll to zoom, click to inspect, arrow keys to step
- Scrubber range toggle: All seasons ({first} to {last}) / Focus 2014 to 2021
- Playback toggle: Play / Pause
- Detail panel empty: Select a node on the graph, or pick an entry below, to inspect its properties and connections.
- Detail panel focus action: Focus 1-hop neighborhood

## Schema Section
- H2: The idea in one picture: entities vs facts
- Intro: Six entity labels hold stable records (Driver, Constructor, Circuit, Season, Status, Race). Three fact labels hold per-race events (Result, Qualifying, PitStop) so every stint, grid slot, and pit stop stays attached to its own race without overwriting history.
- Legend: Entity (solid filled rectangle, 6 labels) / Fact (outlined notched rectangle, 3 labels)
- Arrow direction note: Arrows run from the fact or race node to the entity it references.
- Worked example heading: One real Result node and its four outgoing links (from milestone2.json)

## Five Questions Section
- H2: Five questions, answered by the graph
- Intro: Each tab runs against the exact Cypher submitted in the brief and pairs the returned columns with the matching graph slice on the right. Hover any row or bar to light up its node, or click a node to mark its row.
- Tab labels: Q1: 2021 standings, Q2: Reliability, Q3: Hamilton vs Bottas, Q4: Monaco pre-2020, Q5: Team changes
- Copy action: Copy Cypher / Copied
- Q4 expand control: Show all 106 drivers / Show top 15

## Build Section
- H2: How the graph is built
- Paragraph 1: The loader in milestone_2/Create_kg.py declares nine uniqueness constraints (one key per node label) before reading any rows, then inserts nodes and relationships in 5,000-row batches with UNWIND $rows AS row MERGE so re-running the script updates matching keys instead of creating duplicates.
- Paragraph 2: Missing markers (\N) and empty qualifying times (q2, q3) are dropped so absent properties are omitted rather than stored as placeholder strings. Identifiers, positions, years, and laps are cast to integers; points, coordinates, and durations to floats; and birth and race dates to Neo4j date() values.
- H3: Tables omitted from the nine-CSV build (5 of 14 archive files)
- H3: Reproduce locally

## Provenance Section
- H2: Provenance and project links
- Intro: This page runs without a live database by reading static JSON exports; each SHA-256 hash below fingerprints the raw CSV and Cypher input files so you can check that the browser view matches the exact Milestone 2 files loaded into Neo4j.
- Links: Milestone 1: Podium prediction model / Method and data pipeline / Back to season overview
