"""Milestone 3, Member 2: score one driver in one race with the saved Milestone 1 model.

    from milestone_3.prediction.predictor import predict, predict_for
    result = predict(features)                                   # features: the 16 numbers
    result = predict_for(driver_id=1, year=2008, circuit_id=9)   # looks the features up first
    answer = predict_with_facts(driver_id=1, year=2008, circuit_id=9)   # + SHAP/LIME + pre-race graph facts

Nothing is trained here. The model, its preprocessing and its threshold are loaded from
models/podium_model.joblib, the file save_model.py wrote.

predict returns:
    probability   the model's podium score, 0 to 1 (a ranking signal, not a calibrated chance)
    podium        True when probability >= threshold
    threshold     the Milestone 1 threshold (best F1 on 2020-2021)
    shap_values   {feature: contribution in log-odds}, biggest effect first
    base_value    the log-odds of an average training row (where the contributions start)
    missing       features that were empty and filled by the training median
    warning       a sentence when some features were missing, else None

SHAP for a logistic regression is exact: the model is a straight line in log-odds, so each feature's
contribution is its weight times (its scaled value - the average scaled value of the background rows).
base_value + sum of the contributions = the log-odds of the probability (checked below).

predict_with_facts is the one hand-off for a prediction question: it explains the prediction live
(explainability.py: SHAP + LIME + a plain-English summary) and adds graph facts from races strictly
before the scored race (graph/prerace.py). Both are imported inside the function, so predict() and
predict_for() keep working without Neo4j, and explainability.py (which imports this file) does not
create a circular import.
"""

import functools
import math
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

MODEL_PATH = Path(__file__).resolve().parent / "models" / "podium_model.joblib"


@functools.lru_cache(maxsize=1)
def load_bundle():
    """Load the saved model file once and keep it in memory."""
    return joblib.load(MODEL_PATH)


def _shap(bundle, row):
    """Exact SHAP values of a logistic regression, in log-odds, against the saved background rows."""
    preprocess = bundle["model"].named_steps["preprocess"]       # median imputer + scaler
    weights = bundle["model"].named_steps["model"].coef_[0]
    intercept = bundle["model"].named_steps["model"].intercept_[0]
    x = preprocess.transform(row)[0]                              # this row, imputed and scaled
    average = preprocess.transform(bundle["background"]).mean(axis=0)
    contributions = weights * (x - average)
    base_value = float(intercept + weights @ average)
    values = dict(zip(bundle["features"], contributions.astype(float)))
    ordered = dict(sorted(values.items(), key=lambda item: abs(item[1]), reverse=True))
    return ordered, base_value


def predict(features):
    """Score one pre-race feature row (a dict of the 16 features; a missing one may be None)."""
    bundle = load_bundle()
    names = bundle["features"]
    row = pd.DataFrame([{name: features.get(name) for name in names}], columns=names).astype(float)
    probability = float(bundle["model"].predict_proba(row)[0, 1])
    shap_values, base_value = _shap(bundle, row)
    missing = [name for name in names if pd.isna(row.at[0, name])]
    return {
        "probability": probability,
        "podium": probability >= bundle["threshold"],
        "threshold": bundle["threshold"],
        "shap_values": shap_values,
        "base_value": base_value,
        "missing": missing,
        "warning": (f"{len(missing)} of {len(names)} features were missing and filled by the training median."
                    if missing else None),
    }


def predict_for(driver_id, year, circuit_id):
    """Look up the pre-race features (features.py), then score each race found (usually one).

    An empty list means the driver has no race at that circuit that year in the data.
    """
    from milestone_3.prediction.features import features_for
    results = []
    for race in features_for(driver_id, year, circuit_id):
        results.append({**race, **predict(race["features"])})
    return results


NOT_FOUND = ("The knowledge graph has no race for this driver at this circuit in that season, "
             "so there is nothing to predict. Say so, and do not guess.")


def _facts_text(facts):
    """Turn the three pre-race answers into short sentences (nothing is added that is not in the rows)."""
    lines = []
    circuit = facts["driver_at_circuit_before"]
    if circuit["rows"]:
        row = circuit["rows"][0]
        if row["Starts_Before"] == 0:
            lines.append(f"Before this race, {row['Driver']} had never raced at {row['Circuit']}.")
        else:
            lines.append(f"Before this race, {row['Driver']} had {row['Starts_Before']} start(s) at {row['Circuit']}, "
                         f"with {row['Wins_Before']} win(s), {row['Podiums_Before']} podium(s) "
                         f"and a best finish of {row['Best_Finish_Before']} (last there in {row['Last_Year_Before']}).")
    career = facts["driver_career_before"]
    if career["rows"]:
        row = career["rows"][0]
        if row["Races_Before"] == 0:
            lines.append(f"This was {row['Driver']}'s first race in the data.")
        else:
            lines.append(f"His career before this race: {row['Races_Before']} races, {row['Wins_Before']} win(s), "
                         f"{row['Podiums_Before']} podium(s), {row['Points_Before']:g} race points.")
    team = facts["team_form_before"]
    if team["rows"]:
        row = team["rows"][0]
        lines.append(f"{row['Constructor']} had {row['Podium_Finishes']} podium finish(es) "
                     f"in its last {row['Races_Counted']} races before this one.")
    errors = [answer["message"] for answer in facts.values() if answer["error"]]
    if errors:
        lines.append(f"Some graph facts could not be read: {errors[0]}")
    return " ".join(lines)


def predict_with_facts(driver_id, year, circuit_id):
    """The one hand-off for a prediction question: prediction + live SHAP/LIME + pre-race graph facts.

    Returns:
        found      False when the driver has no race at that circuit that year (then races is empty)
        message    a sentence for the LLM when nothing was found, else None
        races      one item per race found (usually one; Silverstone 2020 had two), each with:
                   race, year, round, circuit, constructor, race_id, driver_id,
                   probability, podium, threshold, missing,     (the prediction)
                   shap, shap_base, lime, summary,              (the live explanation)
                   facts, facts_text,                           (graph facts strictly before the race)
                   actual_podium, actual_finish                 (for evaluation only: not part of the
                                                                 prediction, the app must not show them as such)
    """
    # Imported here, not at the top: see the note at the top of this file.
    from milestone_3.graph.prerace import pre_race_facts
    from milestone_3.prediction.explainability import explain_for

    races = []
    for race in explain_for(driver_id, year, circuit_id):                 # Step 1: features, prediction, SHAP, LIME
        facts = pre_race_facts(race["driver_id"], race["race_id"])        # Step 2: graph facts before this race
        race = {key: value for key, value in race.items() if key != "features"}
        races.append({**race, "facts": facts, "facts_text": _facts_text(facts)})   # Step 3: combine
    return {"found": bool(races), "message": None if races else NOT_FOUND, "races": races}


# Quick check:  python -m milestone_3.prediction.predictor   (from the repo folder)
if __name__ == "__main__":
    checks = [
        (1, 2008, 9),     # Hamilton, 2008 British GP (started 4th, won)
        (1, 2020, 9),     # Hamilton, Silverstone 2020: two races
        (830, 2010, 9),   # Verstappen 2010: no race, so no prediction
    ]
    for driver_id, year, circuit_id in checks:
        results = predict_for(driver_id, year, circuit_id)
        print(f"\ndriver {driver_id}, {year}, circuit {circuit_id}: {len(results)} race(s)")
        for r in results:
            log_odds = math.log(r["probability"] / (1 - r["probability"]))
            total = r["base_value"] + sum(r["shap_values"].values())
            print(f"  {r['race']} ({r['constructor']}): probability {r['probability']:.3f}, "
                  f"podium predicted {r['podium']} (threshold {r['threshold']:.3f}), "
                  f"actual finish {r['actual_finish']}")
            print(f"    SHAP check: base {r['base_value']:.3f} + contributions = {total:.4f}, "
                  f"log-odds of probability = {log_odds:.4f}")
            for name, value in list(r["shap_values"].items())[:5]:
                print(f"    {name:<26} {value:+.3f}")

    # The full hand-off (needs Neo4j running for the graph facts).
    from milestone_3.graph import retriever
    print("\n--- predict_with_facts ---")
    try:
        for driver_id, year, circuit_id in [(1, 2008, 9), (847, 2019, 9), (830, 2010, 9)]:
            answer = predict_with_facts(driver_id, year, circuit_id)
            print(f"\ndriver {driver_id}, {year}, circuit {circuit_id}: found={answer['found']}")
            if answer["message"]:
                print(f"  {answer['message']}")
            for r in answer["races"]:
                print(f"  {r['race']} {r['year']} ({r['constructor']})")
                print(f"  Prediction: {r['summary']}")
                print(f"  Graph facts: {r['facts_text']}")
                print(f"  (actual finish, for checking only: {r['actual_finish']})")
    finally:
        retriever.close()