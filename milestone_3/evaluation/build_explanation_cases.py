"""Milestone 3, Member 2: build the explanation cases (podium and non-podium predictions, explained).

    python -m milestone_3.evaluation.build_explanation_cases    (from the repo folder, Neo4j running)

Output: milestone_3/evaluation/explanation_cases.csv, one row per case.

Each case goes through predict_with_facts (the hand-off the app uses), so every number in the file is what the app
would show: the saved Milestone 1 model's probability and class, the live SHAP and LIME explanation, and graph facts
from races strictly before the race. The actual result is added only to judge the prediction (TP, TN, FP, FN).

The cases were picked to cover every kind of outcome, mostly from the 2022-2024 test seasons the model never saw:
    TP  predicted podium, got one        TN  predicted no podium, got none
    FP  predicted podium, got none       FN  predicted no podium, got one
The comment column is written by hand: it says what the explanation shows and, for a wrong prediction, why the
pre-race features could not see it coming.
"""

import csv
from pathlib import Path

from milestone_3.graph import retriever
from milestone_3.prediction.predictor import predict_with_facts

OUTPUT = Path(__file__).resolve().parent / "explanation_cases.csv"

# (case id, driver_id, year, circuit_id, comment)
CASES = [
    ("E1", 1, 2008, 9,
     "Correct podium. Starting 4th is the biggest push, helped by 3 podiums in his last 5 races. "
     "The graph facts agree: a podium at Silverstone the year before and a strong McLaren."),
    ("E2", 847, 2019, 9,
     "Correct non-podium. Starting 19th in a Williams dominates; the team had no podium in its last 5 races "
     "and it was his first race at Silverstone, so nothing pulls the score up."),
    ("E3", 830, 2024, 1,
     "Wrong: predicted podium (pole position, top form, leading the championship), but he retired with a "
     "brake failure. A mechanical failure during the race is not in any pre-race feature, so the model cannot "
     "see it. The explanation is still right about why the score was high."),
    ("E4", 842, 2024, 18,
     "Wrong: predicted no podium, but he finished 3rd. The score is low mainly from the era (the year feature) "
     "and 13th on the grid, with no recent podiums for him or Alpine. The model has no weather or incident "
     "information; this was a wet race decided by events after the start."),
    ("E5", 830, 2024, 18,
     "Wrong: predicted no podium, but he won from 17th. His championship lead is the biggest push, but the grid "
     "and, oddly, his team's points pull it down. That negative sign comes from the two points features moving "
     "together (correlated), so one weight read alone can mislead. Same wet race as E4."),
    ("E6", 847, 2022, 4,
     "Borderline correct podium: the score is just above the 0.625 threshold. Starting 4th helps, the era "
     "pulls it down, and with 1 podium in his last 5 races and 2 for Mercedes (2 of its 10 entries) it stays close. "
     "He finished 3rd."),
    ("E7", 1, 2022, 70,
     "Borderline miss: experience and 8th on the grid push it up, the era pulls it down, and the score lands "
     "just below the threshold; he finished 3rd. A close call: a slightly better grid slot would have flipped "
     "the class, so the probability says more than the yes/no."),
]


def outcome(predicted, actual):
    if predicted:
        return "TP" if actual else "FP"
    return "FN" if actual else "TN"


def top_shap(items, n=3):
    return "; ".join(f"{i['feature']}={i['value'] if i['value'] is not None else 'missing'} ({i['contribution']:+.2f})"
                     for i in items[:n])


def top_lime(items, n=3):
    return "; ".join(f"{i['rule']} ({i['weight']:+.2f})" for i in items[:n])


def main():
    rows = []
    for case_id, driver_id, year, circuit_id, comment in CASES:
        answer = predict_with_facts(driver_id, year, circuit_id)
        if not answer["found"]:
            print(f"{case_id}: no race found for driver {driver_id}, {year}, circuit {circuit_id}")
            continue
        race = answer["races"][0]
        driver = race["facts"]["driver_career_before"]["rows"]
        rows.append({
            "case_id": case_id,
            "driver": driver[0]["Driver"] if driver else driver_id,
            "race": f"{race['race']} {race['year']}",
            "constructor": race["constructor"],
            "probability": round(race["probability"], 3),
            "threshold": round(race["threshold"], 3),
            "predicted": "podium" if race["podium"] else "no podium",
            "actual_finish": race["actual_finish"],
            "actual": "podium" if race["actual_podium"] else "no podium",
            "outcome": outcome(race["podium"], race["actual_podium"]),
            "top_shap": top_shap(race["shap"]),
            "top_lime": top_lime(race["lime"]),
            "summary": race["summary"],
            "pre_race_facts": race["facts_text"],
            "comment": comment,
        })
        print(f"{case_id} {rows[-1]['driver']}, {rows[-1]['race']}: {rows[-1]['probability']} "
              f"-> {rows[-1]['predicted']}, actual {rows[-1]['actual']} ({rows[-1]['outcome']})")

    with OUTPUT.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    kinds = sorted({r["outcome"] for r in rows})
    print(f"\nWrote {len(rows)} cases to {OUTPUT.name} (outcomes: {', '.join(kinds)})")


if __name__ == "__main__":
    try:
        main()
    finally:
        retriever.close()