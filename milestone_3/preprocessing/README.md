# Input preprocessing: intent classification and entity extraction

Milestone 3, section 1 (Member 1). This stage turns one chat message into an intent and the parameters of that
intent's Cypher template, or into a question back to the user. It needs no running Neo4j: names are matched against
the Milestone 2 CSV files, the same files `Create_kg.py` loads, so every id it returns is the id of a node in the
graph.

The intents are the Cypher templates. The ten in-scope labels are exactly the keys of `TEMPLATES` in
`milestone_3/graph/queries.py`, and `params` uses the parameter names those templates use. A unit test fails if the
two drift apart.

## The hand-off

```python
from milestone_3.graph.queries import TEMPLATES
from milestone_3.graph.retriever import run_template
from milestone_3.preprocessing import understand

cache = None                                   # keep one per chat session, e.g. in st.session_state
turn = understand("How many wins does Hamilton have at Silverstone?", cache)
cache = turn["cache"]                          # always store it back, whatever the status

turn["status"]         # "ok"
turn["intent"]         # "driver_at_circuit"
turn["params"]         # {"driver_id": 1, "circuit_id": 9}

if turn["status"] == "ok" and turn["intent"] in TEMPLATES:
    answer = run_template(turn["intent"], turn["params"])
```

`understand` is the one call the application needs. The two steps are also available on their own:

```python
from milestone_3.preprocessing import classify, extract

classify(message, cache)            # -> IntentResult(intent, status, confidence, method, reason, followup, ...)
extract(message, intent, cache)     # -> Extraction(entities, params, status, clarification, ...)
```

### What to do with `status`

| `status` | Meaning | What the application does |
|---|---|---|
| `ok` | intent and parameters are ready | `run_template(intent, params)`; for `podium_prediction`, open the prediction view |
| `clarify` | an entity is missing or a name is ambiguous | show `reply` in the thread and wait; the answer goes through `understand` like any message |
| `no_data` | the race or season is not in the graph | show `reply`; run nothing; do not ask the language model |
| `out_of_scope` | no template can answer this | show `reply` (the refusal); no retrieval trace; the cache is unchanged |
| `rephrase` | the intent could not be decided | show `reply`; the cache is unchanged |

`intent == "podium_prediction"` with `status == "ok"` means: switch to the prediction view and pre-fill it from
`entities["drivers"]`, `entities["races"]` and `entities["features"]`.

### The fields

| Field | Content |
|---|---|
| `intent` | a key of `TEMPLATES`, or `podium_prediction`, or `out_of_scope` |
| `params` | exactly the parameters of that template, by the template's names: `driver_id`, `driver_a`, `driver_b`, `constructor_id`, `circuit_id`, `year`. Ints only; `None` for one that could not be resolved (then `status` is not `ok`). For `podium_prediction` all six are returned |
| `confidence`, `method`, `reason` | how the intent was decided (`gate`, `rules` or `embedding`), with one line for the trace |
| `followup` | `True` when the message named no intent of its own and continues the cached question |
| `entities` | `drivers`, `constructors`, `circuits` (lists of records with id and name), `grand_prix`, `races` (resolved: `raceId`, `name`, `year`, `round`, `date`, `circuitId`), `seasons`, `year_range`, and `features` for a prediction |
| `from_cache` | the slots reused from the cache (`drivers`, `constructors`, `venue`, `time`): show this so a follow-up is traceable |
| `assumed` | every assumption made, in words ("Verstapen" read as Verstappen; the British Grand Prix taken as Silverstone) |
| `ignored` | what the user named that the template has no parameter for ("the years 1950 to 2019: the driver_at_circuit template covers every season"). Show it, or pass it to the language model, so the answer is not read as filtered |
| `ambiguous`, `missing` | what `reply` is asking about |
| `cache` | the session cache for the next call |

`params` holds ids and years only. Each id comes from the gazetteer and each year from a number pattern, so the
user's text never reaches a query.

### The session cache

`turn["cache"]` is a plain JSON-ready dict: `intent`, `entities`, plus `pending` (the clarifying question still open)
and `options` (the last choice offered). Display `cache["entities"]` in the interface. The rules it follows:

| Message after "How many points did Hamilton score in 2019?" | Result |
|---|---|
| "And in 2020?" | driver kept, season replaced |
| "What about Norris?" | season kept, driver replaced |
| "2021?" | driver kept, season replaced |
| "How many points did he score in 2019?" | new question; the driver it requires is taken from the cache |
| "What is the capital of Egypt?" | refused; the cache is not touched |
| "How many podiums did Leclerc get in 2022?" | new question; nothing is inherited that it does not require |

A follow-up (a message of names and years only) keeps the cached intent and every cached slot, and replaces only the
slots it names. A message that names its own intent starts clean, and the cache fills only a slot that template
requires and the message left out, or one it points at ("he", "that team", "there", "that season").

One consequence of an intent being one template: when a follow-up names something the cached template has no
parameter for, the question is carried to the template that has it, and `reason` says so.

| First message | Follow-up | Intent of the follow-up |
|---|---|---|
| "How many races has Alonso won?" (`driver_career_summary`) | "And in 2012?" | `driver_race_history` |
| "Who has won the most at Monaco?" (`circuit_winners`) | "And in 2021?" | `race_result` |
| "Who won the championship in 2010?" (`season_standings`) | "What about Webber?" | `driver_race_history` |
| "How many points did Hamilton score in 2019?" (`driver_race_history`) | "And Ferrari?" | `constructor_season` |

The table is `refit` in `gate.py`.

## The twelve intents

| Intent | Template returns | Needs | Example |
|---|---|---|---|
| `driver_career_summary` | career races, wins, podiums, points, teams, seasons | driver | How many races has Alonso won in his career? |
| `driver_race_history` | one season race by race: circuit, team, grid, finish, points, status | driver, season | How many points did Verstappen score in 2021? |
| `driver_at_circuit` | record at one circuit over all years | driver, circuit | How many wins does Hamilton have at Silverstone? |
| `teammate_head_to_head` | shared races as teammates and who finished ahead | two drivers | Who finished ahead more often, Norris or Ricciardo at McLaren? |
| `circuit_winners` | the ten drivers with most wins at a circuit | circuit | Which driver has the most wins at Spa? |
| `race_result` | top ten of one race | circuit or Grand Prix, season | Who won the 2019 German Grand Prix? |
| `constructor_season` | one team's season, driver by driver | team, season | How many points did Ferrari score in 2019? |
| `driver_pitstops` | one driver's stops in one season, race by race (2011 on) | driver, season | How many pit stops did Hamilton make in 2019? |
| `season_standings` | top ten drivers of a season by points | season | Who won the drivers' championship in 2008? |
| `driver_dnf_reasons` | why a driver failed to finish, over a career | driver | Why did Alonso retire from races most often? |
| `podium_prediction` | (opens the prediction view) | nothing | Predict Norris at the 2024 Miami Grand Prix |
| `out_of_scope` | (the refusal) | | What is the weather forecast for the race weekend? |

The definitions, with 12 or more example phrasings each, live in `intents.py`;
`python -m milestone_3.preprocessing --catalogue` prints this table.

How a question finds its template. Wording picks the family (pit-stop words, retirement words, comparison words,
prediction words). The entities named pick the template inside it:

| The message names | Template |
|---|---|
| one driver | `driver_career_summary` (`driver_dnf_reasons` with retirement wording) |
| one driver and one season | `driver_race_history` (`driver_pitstops` with pit-stop wording) |
| one driver and a circuit, no single season | `driver_at_circuit` |
| two drivers, or comparison wording | `teammate_head_to_head` |
| a team (and a season) | `constructor_season` |
| a circuit or Grand Prix and a season | `race_result` |
| a circuit, no season | `circuit_winners` |
| a season only | `season_standings` |

A season template takes exactly one season. "Ferrari between 2000 and 2004" is answered with "I can look at one
season at a time. Which season between 2000 and 2004 do you mean?".

**Refused as out of scope:**

- anything outside Formula 1;
- Formula 1 topics the graph holds no data for: weather, tyres, lap times and fastest laps, overtakes, sprint
  results, safety cars, flags and penalties, money and contracts, team staff, engines and car technology, private
  life, opinions, forecasts other than the podium model;
- Formula 1 topics the graph holds but no template answers: qualifying sessions and pole positions, the starting
  grid of a whole race, a driver's personal details (birth, nationality, number), facts about a circuit (where it
  is, how many races it has held), the calendar and entry list of a season, the teams' championship and team
  changes, a team's reliability, a team's record at one circuit, the pit stops of a whole race;
- a Formula 1 question that names no driver, team, circuit, race or season and asks for nothing a template returns
  ("How fast is a Formula 1 car?"). A question that only lacks an entity ("Who won the championship?") is asked
  about instead.

If Member 2 adds a template for one of the last group, three edits bring it in scope: an `Intent` in `intents.py`,
the topic's line in `_no_template` in `gate.py`, and a rule in `rules.py`.

## How it works

Every message goes through three steps (`classify.py`).

1. **Scan** (`entities.py`, `gazetteer.py`). Years and year ranges are read first ("between 2014 and 2021",
   "2014-2021", "since 2018", "before 2020", "the 1980s"). Names are then matched longest first against the
   gazetteer: full names and surnames, driver codes in capitals ("VER"), nicknames ("Checo"), team names, compact
   spellings and sponsor names ("redbull", "mercedes amg"), circuit names, cities and countries ("Monte Carlo",
   "COTA"), and Grand Prix names. A long unknown word one or two letters from a well-known name is corrected
   ("Verstapen") and reported in `assumed`.
2. **Classify** (`gate.py`, `rules.py`, `embedding.py`). A symbolic gate first: a message about a topic no template
   covers, or one showing no sign of being about Formula 1, is out of scope; a message of names and years only is a
   follow-up. Everything else goes to the deployed classifier.
3. **Finalize** (`entities.py`). The entities are merged with the cache, races are resolved, and whatever the
   template requires but is missing or ambiguous becomes `reply`.

### Names that could be several things

Nothing is guessed silently. A name with several owners is narrowed only by what the message itself says:

| Message | Result | Why |
|---|---|---|
| "Schumacher wins" | asks: Michael, Ralf or Mick? | three drivers, nothing to choose by |
| "Schumacher in 2021" | Mick Schumacher | the only one racing that year |
| "Schumacher at Ferrari in 2004" | Michael Schumacher | the only one at that team |
| "Lewis Hamilton vs Rosberg" | Lewis Hamilton, Nico Rosberg | the Rosberg who was Hamilton's teammate |
| "Hamilton wins at Silverstone" | asks: Lewis or Duncan? | two different drivers, however few races Duncan has (5 against 356) |
| "Hamilton points in 2019" | Lewis Hamilton | the only Hamilton racing that year |
| "Stewart points in 1998" / "in 1971" | the Stewart team / Jackie Stewart | whichever was racing that year |
| "Lewis Hamilton at the British Grand Prix" | Silverstone, reported in `assumed` | it held 58 of the British Grands Prix |
| "winners of the European Grand Prix" | asks which of its six circuits | no circuit held most of them |
| "Who won at Silverstone in 2020?" | both races that year | the race template returns every race at that circuit that year |

**A surname that several drivers share is always asked about**, even when one of them is far better known. The
course staff confirmed this for "Hamilton". 45 surnames in the data are shared, and every pair was checked to be two
different people (no two drivers share a full name, or a surname and a birth date). The only thing that settles
such a name without a question is the message itself: a year, a team or a teammate that leaves one driver possible.

One case is still decided without asking, the "British Grand Prix" row: a Grand Prix named without a year stands
for the circuit that held it when that circuit held at least 10 of them and every other circuit at most 25% as
many. The same rule applies to a team name shared by two teams. The thresholds are `DOMINANCE` in `entities.py`,
and each such choice is reported in `assumed`.

Surnames and team names that are also everyday words would otherwise match all the time: the data has drivers
called Driver, May, Speed, Pace and Said, and teams called March, Life and BAR. `gazetteer.py` lists them. Some
never match alone ("May"), the rest only when written with a capital in mid-sentence or next to a word that goes
with a name ("did Hill win", "Hunt vs Lauda"). The full name always works.

### The two classifiers

- **Rule-based** (`rules.py`): an ordered list of keyword and paraphrase patterns plus the entities named, the
  first rule that holds wins. The patterns see the message with its names and years removed, so "Red Bull Ring"
  cannot trigger a team rule.
- **Embedding similarity** (`embedding.py`): the 164 example phrasings in `intents.py` are embedded once with
  `all-mpnet-base-v2`; a message goes to the intent of its nearest example by cosine similarity. It asks the user
  to rephrase when the best score is below 0.55 or within 0.01 of the second-best intent. Names and years are
  replaced by placeholders before embedding, and only intents possible for the entities present are ranked. It
  never marks a message out of scope by similarity alone: that verdict needs the gate to agree.
- **Deployed: embedding similarity** (`classify.DEPLOYED`). If the model cannot be loaded, the rules answer
  instead, so the application still works.

Results, from `milestone_3/reports/intent_evaluation.md`, on the labelled set
(`milestone_3/data/intent_labelled_set.csv`, 223 questions, 16 or more per intent):

| Approach | Accuracy | Time per question |
|---|---:|---:|
| Rule-based | 206/223 (92.4%) | a few ms |
| Embedding similarity (deployed) | 210/223 (94.2%) | 50 to 100 ms |

84 of the questions were written by the author before the rules existed; the two approaches tie on those, 82 each.
The other 139 were written by a separate language-model session that saw only the label definitions
(`milestone_3/data/intent_label_definitions.md`), and labelled again by a second one; on those the rules get 124
and embedding similarity 128. The rules miss questions worded outside their patterns; the embedding classifier
follows the rewording. These are first-run results, recorded in
`milestone_3/reports/intent_predictions_first_run.csv`. One fix was made afterwards, after Member 2's end-to-end
test found that "How fast is a Formula 1 car?" was answered with "please rephrase" instead of a refusal: the last
refusal rule listed above. It changed no labelled answer (206 and 210 before and after) and took the end-to-end
test from 43 to 44 of 44. The report has both confusion matrices, every error, and this before/after.

## Running it

```
pip install -r requirements.txt

python -m milestone_3.preprocessing                       # chat in the terminal, the cache carries over
python -m milestone_3.preprocessing "Who won the 2019 German Grand Prix?" "And in 2018?"
python -m milestone_3.preprocessing --rules               # no embedding model

python -m pytest tests/test_m3_preprocessing.py           # 90 tests, no model and no database needed
python -m milestone_3.evaluation.tune_embedding           # model, masking and thresholds, on development data
python -m milestone_3.evaluation.evaluate_intents         # accuracy and confusion matrices, writes the report
```

The first use of the embedding classifier downloads `all-mpnet-base-v2` (about 440 MB) from Hugging Face; after
that it runs offline. `F1_EMBEDDING_MODEL=sentence-transformers/all-MiniLM-L6-v2` selects a 90 MB model instead
(two fewer development questions right, and the thresholds were not tuned for it). In Streamlit, call
`milestone_3.preprocessing.embedding.get_index()` once at start-up so the first question does not wait for the load.

## Limits

- **The gate works from word lists.** A question about something the graph does not hold is refused only if its
  topic is on the list: "Was the track wet at the 2016 Brazilian Grand Prix?" names a real race and went to
  `race_result` in the evaluation. The retrieval and answer stages should not assume an in-scope intent means an
  answerable question.
- **A Formula 1 question with no name and no racing word is refused as off-topic** ("Who came out on top in
  2007?"), and an off-topic question that uses a results word with a year is not ("Who won Wimbledon in 2019?"
  went to `season_standings` in the evaluation).
- **Wording that neither the patterns nor the example phrasings cover is routed by its entities alone.** "How many
  times did Hamilton come in for fresh rubber in 2019?" gets the driver's season, not his pit stops.
- **What goes wrong is the scope decision, not the choice of template.** All 13 errors of the deployed classifier
  on the labelled set are of that kind: 4 in-scope questions refused (a prediction that mentions "Sunday's race",
  one that mentions qualifying, a team's "line-up", "Top scorers of the 1988 season?") and 9 of the 47 out-of-scope
  questions not refused (a practice session, a race date, a crowd figure, a team move). Every in-scope question
  that was not refused, 172 of 172, went to the right template.
- **A template cannot filter on what it has no parameter for.** A period on a career, circuit or head-to-head
  question is read, not applied, and listed in `ignored`.
- **Everyday-word surnames need a capital, the full name, or a neighbouring word that goes with a name.** In lower
  case "did hill win in 1996" finds Damon Hill because "did" precedes it; "the hill years at williams" finds only
  Williams.
- **First names are not names**, except the listed nicknames (Lewis, Max, Checo, Seb, Kimi, Lando) and an answer to
  a clarifying question ("Michael").
- **Relative time is not read:** "last season", "this year", "the last five races".
- **Feature values in a prediction message** are read by a fixed set of patterns (grid and qualifying position,
  pit-lane start, points, championship position, age, field size, qualifying time, previous starts). Anything
  phrased otherwise is left for the form.
- **English only.**
