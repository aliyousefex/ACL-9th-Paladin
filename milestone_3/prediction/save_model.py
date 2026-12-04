"""Milestone 3, Member 2: train the Milestone 1 model ONCE and save it to a file.

    python -m milestone_3.prediction.save_model        (from the repo folder)

The app never trains. It only loads the file this script writes:

    milestone_3/prediction/models/podium_model.joblib

Everything here reuses the Milestone 1 code in src/f1podium/pipeline.py, so the saved model is the
same one Milestone 1 selected and evaluated:

    * the same 16 pre-race features (FEATURES), built by build_modeling_table with its leakage rules;
    * the same model: logistic regression inside a Pipeline with a median imputer and a StandardScaler,
      so the preprocessing is saved inside the model;
    * the same split: trained on 1950-2019, threshold chosen on 2020-2021 (best F1), test 2022-2024
      never used for any choice;
    * the same threshold rule (_best_threshold).

The file also keeps a small sample of training rows, which SHAP and LIME need as background data.
"""

import sys
from datetime import date
from pathlib import Path

import joblib
import sklearn

ROOT = Path(__file__).resolve().parents[2]          # the repo folder
sys.path.insert(0, str(ROOT / "src"))                # Milestone 1 uses a src/ layout

from f1podium.pipeline import (                     # noqa: E402  (needs the path line above)
    FEATURES,
    SPLIT_YEARS,
    _best_threshold,
    _metrics,
    build_modeling_table,
    load_raw_tables,
    model_definitions,
    split_by_time,
)

DATA_DIR = ROOT / "data" / "raw"
MODEL_PATH = Path(__file__).resolve().parent / "models" / "podium_model.joblib"
SELECTED_MODEL = "Logistic regression"   # the model Milestone 1 selected
BACKGROUND_ROWS = 500                    # training rows kept for SHAP and LIME
RANDOM_STATE = 42                        # the same seed as Milestone 1


def train_and_save(data_dir=DATA_DIR, model_path=MODEL_PATH):
    # Step 1: read the CSV files (\N becomes missing).
    tables = load_raw_tables(data_dir)

    # Step 2: one pre-race feature row per driver per race, with the Milestone 1 leakage rules.
    frame, _ = build_modeling_table(tables)
    splits = split_by_time(frame)

    # Step 3: train on 1950-2019 only.
    model = model_definitions(RANDOM_STATE)[SELECTED_MODEL]
    model.fit(splits["train"][FEATURES], splits["train"]["podium"])

    # Step 4: choose the threshold on 2020-2021 only (best F1), exactly as Milestone 1.
    val_probability = model.predict_proba(splits["validation"][FEATURES])[:, 1]
    threshold = _best_threshold(splits["validation"]["podium"], val_probability)

    # Scores are stored for the record; the test seasons do not choose anything.
    scores = {}
    for name, part in splits.items():
        probability = model.predict_proba(part[FEATURES])[:, 1]
        scores[name] = _metrics(part["podium"], probability, threshold)

    # Step 5: save everything the app needs in one file.
    background = splits["train"][FEATURES].sample(BACKGROUND_ROWS, random_state=RANDOM_STATE)
    bundle = {
        "model": model,                      # imputer + scaler + logistic regression
        "threshold": threshold,
        "features": list(FEATURES),          # the column order the model expects
        "model_name": SELECTED_MODEL,
        "split_years": SPLIT_YEARS,
        "scores": scores,
        "background": background.reset_index(drop=True),
        "sklearn_version": sklearn.__version__,
        "trained_on": date.today().isoformat(),
    }
    model_path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(bundle, model_path)
    return bundle


if __name__ == "__main__":
    saved = train_and_save()
    print(f"Saved {saved['model_name']} to {MODEL_PATH}")
    print(f"Features ({len(saved['features'])}): {', '.join(saved['features'])}")
    print(f"Threshold (best F1 on 2020-2021): {saved['threshold']:.3f}")
    for split, score in saved["scores"].items():
        print(f"  {split:<10} PR-AUC {score['PR-AUC']:.3f}  ROC-AUC {score['ROC-AUC']:.3f}  F1 {score['F1']:.3f}")