# Error analysis (Member 2: graph retrieval and prediction)

This file groups every error we found by the stage where it happened. The evidence comes from two runs, both
committed next to this file:

- `qa_test_set.csv` and `qa_results.csv`: 44 questions sent through the full pipeline (Member 1's `understand`,
  then `run_template` or the predictor), produced by `python -m milestone_3.evaluation.run_qa`.
- `explanation_cases.csv`: 7 podium predictions explained with SHAP, LIME and pre-race graph facts, produced by
  `python -m milestone_3.evaluation.build_explanation_cases`.

Gold answers are template results: the template run with the expected intent and parameters (or the saved model's
output for a prediction). A question fails at the first stage that differs from what a correct pipeline does.

## 1. Summary

| Stage | What goes wrong at this stage | Errors (out of 44) |
|---|---|---|
| Intent | wrong intent or wrong status (answer, ask, refuse) | 1 |
| Entity | right intent, wrong or missing parameter | 0 |
| Query | right parameters, but the graph answer differs from the gold | 0 |
| LLM misread | the LLM states a number or name that is not in the rows | not measured yet (see section 5) |
| Hallucination | the LLM adds facts that the graph did not return, or fills an empty result | not measured yet (see section 5) |

43 of 44 questions passed.

| Category | Passed |
|---|---|
| normal (all 10 templates) | 19 / 19 |
| ambiguous names | 6 / 6 |
| follow-ups | 7 / 7 |
| empty results | 5 / 5 |
| predictions | 2 / 2 |
| typo | 1 / 1 |
| out of scope | 3 / 4 |

## 2. Intent errors

**Q36 "How fast is a Formula 1 car?"** Expected: refused as out of scope. Got: status `rephrase` ("I'm not sure
what you're asking. Could you rephrase it?").

- Why: the question is about Formula 1, so it passes the topic check, but it names no driver, team, circuit or season,
  and no template's wording matches it. The classifier is unsure instead of sure that it is out of scope.
- Impact: low. Nothing is run and nothing is invented, so the failure is safe. The user is asked to rephrase a question
  that no rephrasing can make answerable, which is a poorer experience than a clear refusal.
- Fix (Member 1): treat an F1 question with no entity and no template wording as out of scope, not as rephrase.

## 3. Entity errors

None in the test set. The cases that are most likely to go wrong all passed:

- Ambiguous surnames (Hamilton, Schumacher, Hill) are asked about, not guessed (Q20, Q22, Q25), and the answer to the
  question ("Lewis", "Michael") resolves them (Q21, Q23).
- A season can settle a name: "Verstappen in 1998" is Jos Verstappen, because Max had not started (Q24).
- A misspelling ("Hamiltn") still resolves to Lewis Hamilton (Q44).
- Follow-ups keep the right slots: "And in 2020?" keeps the driver, "What about Lando Norris?" keeps the season (Q27, Q28).

Risk that remains: an entity error is the most dangerous kind, because a wrong id gives a correct-looking answer about
the wrong person. Every template therefore returns the driver, team or circuit name in its rows, so the LLM and the
user can see who the answer is about.

## 4. Query errors

None. All 35 questions that reach the graph return exactly the gold answer, including the hard cases:

- Two races at one circuit in one season (Silverstone 2020: British GP and 70th Anniversary GP) are both returned,
  separated by round (Q12).
- Empty results come back as `empty = True` with a "no data" message, never as an error or a zero (Q37, Q39, Q41).
- Pit stops before 2011 are stopped before the query as "no data" (Q38), so the answer cannot be "0 stops".

Known limits of the templates (not errors in the test set, but they can affect an answer):

| Limit | Effect | Where it is handled |
|---|---|---|
| Points are race points only (sprint results are not in the graph) | season totals from 2021 on are lower than the official ones (Leclerc 2024: 327 here, 356 official) | the LLM should say "race points" |
| Wins and podiums in templates 1, 3, 7 and 9 are counted per Result | a 1950s shared drive (two cars in one race) can count one race twice for that driver | known limitation; the teammate template uses one finish per race |
| Pit-stop data starts in 2011 | earlier seasons have no stops in the graph | Member 1 returns `no_data`; the template comment says so |
| A red-flag stoppage is recorded as a very long pit stop | an average stop time would be wrong | the pit-stop template returns stops, laps and the fastest stop, no average |

## 5. LLM stages (misread and hallucination)

These two stages need Member 3's answers, so they are checked by hand once the LLM layer is connected. What is in
place to prevent them:

- `run_template` returns `empty = True` and the message "The knowledge graph has no data for this question. Say so,
  and do not fill the gap from general knowledge." for every empty result.
- Member 1 stops `no_data` and `out_of_scope` questions before the graph and before the LLM.
- `predict_with_facts` gives the LLM `summary` and `facts_text`: sentences built only from the model output and the
  graph rows, so the LLM does not have to compute anything.

How to check them: for each question in `qa_results.csv`, compare the LLM's answer with `gold_answer`.

| Check | Counts as |
|---|---|
| a number, name or year that differs from the rows | LLM misread |
| a fact that is not in the rows (for example a sprint result, or a race outside the season asked) | hallucination |
| any claim for Q37, Q39 or Q41 other than "no data" | hallucination (the hardest test: the LLM knows these drivers from training) |
| "Hamilton made no pit stops in 2009" for Q38 | hallucination (no data is not zero) |

## 6. Prediction errors (from the explanation cases)

| Case | Prediction | Actual | Outcome | Why |
|---|---|---|---|---|
| E1 Hamilton, British GP 2008 | podium (0.767) | won | TP | grid 4th and recent form |
| E2 Russell, British GP 2019 | no podium (0.011) | 14th | TN | grid 19th, no team form |
| E3 Verstappen, Australian GP 2024 | podium (0.973) | 19th, brakes | FP | a failure during the race is not in any pre-race feature |
| E4 Gasly, São Paulo GP 2024 | no podium (0.062) | 3rd | FN | wet race; the model has no weather information |
| E5 Verstappen, São Paulo GP 2024 | no podium (0.369) | won from 17th | FN | same wet race; grid position outweighs his form |
| E6 Russell, Spanish GP 2022 | podium (0.647) | 3rd | TP | just above the threshold |
| E7 Hamilton, Austrian GP 2022 | no podium (0.609) | 3rd | FN | just below the threshold |

What the wrong predictions have in common: the model sees only what is known before the start. Mechanical failures
(E3) and race conditions such as rain (E4, E5) decide some races and are invisible to it. This is a limit of
pre-race prediction, not a leakage or code error. Close calls (E6, E7) show that the yes/no class flips on small
differences near the 0.625 threshold, so the app should show the probability, not only the class.

## 7. Explanation errors

| Issue | Example | Effect |
|---|---|---|
| LIME overweights a rare yes/no feature | `pit_lane_start <= 0` gets about +0.26 to +0.31 in 6 of the 7 cases, although almost every driver starts from the grid | LIME's second reason is often noise; SHAP does not show it |
| LIME can miss the main feature | E7: LIME's top three rules do not include grid position, which SHAP ranks second | use SHAP as the main explanation and LIME as a cross-check |
| Correlated features can show odd signs | E5: Verstappen's own points push the score up (+2.55) while his team's points push it down (-1.07) | the two points features move together, so one weight read alone can mislead; explain them together |
| The year feature lowers modern scores | the era pulls the 2019-2024 cases down (about -0.6 to -0.7) | a known effect of the Milestone 1 model, which kept `year`; it is stated in the summary as "the era (season)" |

SHAP itself is checked on every call: the values from the `shap` library equal the formula in `predictor.py`, and the
base value plus all contributions equals the model's log-odds.

## 8. Leakage checks (prediction and pre-race facts)

| Check | Result |
|---|---|
| The 16 features come from the Milestone 1 `build_modeling_table` (shifted form, standings before the race) | Hamilton, 2008 British GP: 38 points before the race = rounds 1 to 8 only; podium rate 0.6 = rounds 4 to 8 |
| The saved model is the Milestone 1 model | threshold 0.625 and validation PR-AUC 0.730 / test 0.702, the same as the Milestone 1 report |
| Pre-race graph facts use only earlier races (`r.date < target.date`) | Hamilton, 2008 British GP: 0 wins at Silverstone before (with `<=` it would be 1); McLaren's last 5 races end at the 2008 French GP |