"""Milestone 3, Member 2: score one driver in one race with the saved Milestone 1 model.

    from milestone_3.prediction.predictor import predict, predict_for
    result = predict(features)                                   # features: the 16 numbers
    result = predict_for(driver_id=1, year=2008, circuit_id=9)   # looks the features up first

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