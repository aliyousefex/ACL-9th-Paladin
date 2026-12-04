"""Milestone 3, Member 2: explain one podium prediction live, with SHAP and LIME.

    from milestone_3.prediction.explainability import explain, explain_for
    result = explain(features)                                   # features: the 16 numbers
    result = explain_for(driver_id=1, year=2008, circuit_id=9)   # looks the features up first

Both methods run at the moment of the question, on the saved Milestone 1 model (nothing is trained):

    * SHAP, from the shap library (LinearExplainer). For a logistic regression it is exact: base value
      + all contributions = the model's log-odds. It must agree with predictor.py, which computes the
      same values by the formula; "shap_matches_predictor" checks that every time.
    * LIME, from the lime library. It fits a small local model around this one row, so it is a second,
      independent view. Its weights are on the probability scale, not log-odds, so the numbers differ
      from SHAP; what should agree is which features matter and in which direction.

explain returns the prediction (probability, podium, threshold) plus:
    shap          [{feature, value, contribution}], biggest effect first (log-odds)
    shap_base     where the SHAP contributions start (an average training row)
    lime          [{rule, weight}], biggest effect first (probability)
    summary       two or three plain-English sentences for the LLM to use
    shap_matches_predictor   True when the library and predictor.py agree
"""

import functools

import numpy as np
import pandas as pd

from milestone_3.prediction.predictor import load_bundle, predict

TOP = 5               # how many features to show
LIME_SAMPLES = 2000   # rows LIME samples around the prediction (more = steadier, slower)
LIME_SEED = 42        # fixed, so the same question gets the same LIME answer

# How each feature is said in a sentence.
NAMES = {
    "grid_position": "starting position",
    "pit_lane_start": "starting from the pit lane",
    "front_row": "starting on the front row",
    "field_size": "number of cars in the race",
    "qualifying_position": "qualifying position",
    "qualifying_time_seconds": "qualifying lap time",
    "qualifying_missing": "having no qualifying time",
    "driver_podium_rate_5": "the driver's podium rate in his last 5 races",
    "constructor_podium_rate_5": "the team's podium rate in its last 5 races",
    "driver_races_before": "the driver's experience (races before)",
    "driver_points_before": "the driver's championship points before the race",
    "driver_rank_before": "the driver's championship position before the race",
    "constructor_points_before": "the team's championship points before the race",
    "constructor_rank_before": "the team's championship position before the race",
    "driver_age": "the driver's age",
    "year": "the era (season)",
}


def _row(bundle, features):
    names = bundle["features"]
    return pd.DataFrame([{name: features.get(name) for name in names}], columns=names).astype(float)


@functools.lru_cache(maxsize=1)
def _shap_explainer():
    import shap
    bundle = load_bundle()
    preprocess = bundle["model"].named_steps["preprocess"]
    background = preprocess.transform(bundle["background"])
    masker = shap.maskers.Independent(background, max_samples=len(background))   # use all 500 rows
    return shap.LinearExplainer(bundle["model"].named_steps["model"], masker)


@functools.lru_cache(maxsize=1)
def _lime_explainer():
    from lime.lime_tabular import LimeTabularExplainer
    bundle = load_bundle()
    imputer = bundle["model"].named_steps["preprocess"].named_steps["imputer"]
    filled = imputer.transform(bundle["background"])      # LIME cannot sample around empty values
    return LimeTabularExplainer(filled, feature_names=bundle["features"], class_names=["no podium", "podium"],
                                mode="classification", discretize_continuous=True, random_state=LIME_SEED)


def _shap(bundle, row):
    preprocess = bundle["model"].named_steps["preprocess"]
    explainer = _shap_explainer()
    contributions = np.asarray(explainer.shap_values(preprocess.transform(row)))[0]
    base = float(np.ravel(explainer.expected_value)[0])
    items = [{"feature": name, "value": None if pd.isna(row.at[0, name]) else float(row.at[0, name]),
              "contribution": float(c)} for name, c in zip(bundle["features"], contributions)]
    items.sort(key=lambda item: abs(item["contribution"]), reverse=True)
    return items, base


def _lime(bundle, row):
    imputer = bundle["model"].named_steps["preprocess"].named_steps["imputer"]
    names = bundle["features"]

    def model_probability(values):                 # LIME passes plain arrays; the model wants named columns
        return bundle["model"].predict_proba(pd.DataFrame(values, columns=names))

    result = _lime_explainer().explain_instance(imputer.transform(row)[0], model_probability,
                                                num_features=TOP, num_samples=LIME_SAMPLES)
    return [{"rule": rule, "weight": float(weight)} for rule, weight in result.as_list()]


def _say(item):
    value = item["value"]
    shown = "missing" if value is None else (f"{value:g}" if float(value).is_integer() else f"{value:.2f}")
    direction = "raised" if item["contribution"] > 0 else "lowered"
    return f"{NAMES.get(item['feature'], item['feature'])} ({shown}) {direction} it"


def _summary(prediction, shap_items):
    verdict = "a podium" if prediction["podium"] else "no podium"
    pushes = [_say(item) for item in shap_items[:3]]
    text = (f"The model gives a podium score of {prediction['probability']:.2f} against a threshold of "
            f"{prediction['threshold']:.3f}, so it predicts {verdict}. "
            f"The biggest effects: {pushes[0]}; {pushes[1]}; {pushes[2]}.")
    if prediction["warning"]:
        text += " " + prediction["warning"]
    return text


def explain(features):
    """Predict one row and explain it live with SHAP and LIME."""
    bundle = load_bundle()
    row = _row(bundle, features)
    prediction = predict(features)                 # probability, class, formula SHAP values
    shap_items, shap_base = _shap(bundle, row)
    matches = all(abs(item["contribution"] - prediction["shap_values"][item["feature"]]) < 1e-6
                  for item in shap_items)
    return {
        "probability": prediction["probability"],
        "podium": prediction["podium"],
        "threshold": prediction["threshold"],
        "missing": prediction["missing"],
        "shap": shap_items[:TOP],
        "shap_base": shap_base,
        "lime": _lime(bundle, row),
        "summary": _summary(prediction, shap_items),
        "shap_matches_predictor": matches,
    }


def explain_for(driver_id, year, circuit_id):
    """Look up the pre-race features, then explain each race found (usually one; empty list = no data)."""
    from milestone_3.prediction.features import features_for
    return [{**race, **explain(race["features"])} for race in features_for(driver_id, year, circuit_id)]


# Quick check:  python -m milestone_3.prediction.explainability   (from the repo folder)
if __name__ == "__main__":
    checks = [
        (1, 2008, 9),     # Hamilton, 2008 British GP: predicted podium, won
        (847, 2019, 9),   # Russell, 2019 British GP in a Williams: predicted no podium
    ]
    for driver_id, year, circuit_id in checks:
        for r in explain_for(driver_id, year, circuit_id):
            print(f"\n{r['race']} {r['year']}, driver {driver_id} ({r['constructor']}), actual finish {r['actual_finish']}")
            print(f"  {r['summary']}")
            print(f"  SHAP library agrees with predictor.py: {r['shap_matches_predictor']}")
            print("  SHAP (log-odds):")
            for item in r["shap"]:
                print(f"    {item['feature']:<26} {item['contribution']:+.3f}")
            print("  LIME (probability):")
            for item in r["lime"]:
                print(f"    {item['rule']:<40} {item['weight']:+.3f}")