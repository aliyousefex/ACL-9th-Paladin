"""Milestone 3, Member 2: the 16 pre-race features for one driver in one race.

    from milestone_3.prediction.features import features_for
    row = features_for(driver_id=1, year=2008, circuit_id=9)     # Hamilton, 2008 British GP

The features are not recomputed here by new code: they come from build_modeling_table in
src/f1podium/pipeline.py, the exact Milestone 1 function, so the Milestone 1 leakage rules hold:

    * form rates are shifted before rolling (a race never sees its own result);
    * standings are the ones from BEFORE the race (moved forward one round);
    * the teammate's result in the same race is never used;
    * shared drives are resolved and did-not-enter rows are removed first.

The table is built once (a few seconds) and kept in memory for the rest of the session.
"""

import functools
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]          # the repo folder
sys.path.insert(0, str(ROOT / "src"))                # Milestone 1 uses a src/ layout

from f1podium.pipeline import FEATURES, build_modeling_table, load_raw_tables   # noqa: E402

DATA_DIR = ROOT / "data" / "raw"


@functools.lru_cache(maxsize=1)
def modeling_table():
    """Every driver in every race 1950-2024, one row each, with the 16 features. Built once."""
    frame, _ = build_modeling_table(load_raw_tables(DATA_DIR))
    return frame


def _row_to_answer(row):
    return {
        # Who and where (for the app and the LLM to say what was scored).
        "race_id": int(row["raceId"]),
        "driver_id": int(row["driverId"]),
        "year": int(row["year"]),
        "round": int(row["round"]),
        "race": row["name"],
        "circuit": row["circuit_name"],
        "constructor": row["constructor_name"],
        # The model input: only these go to predict().
        "features": {name: (None if row[name] != row[name] else float(row[name])) for name in FEATURES},
        # What really happened. Known only AFTER the race, so it is never given to the model;
        # it is kept to check predictions and to pick podium / non-podium explanation cases.
        "actual_podium": int(row["podium"]),
        "actual_finish": int(row["positionOrder"]),
    }


def features_for(driver_id, year, circuit_id):
    """The pre-race features of a driver at a circuit in a year.

    Returns a list, because a few years had two races at one circuit (Silverstone 2020).
    An empty list means the driver has no race there that year in the data (the app must then say
    there is no data, not guess).
    """
    frame = modeling_table()
    rows = frame[(frame["driverId"] == int(driver_id)) & (frame["year"] == int(year))
                 & (frame["circuitId"] == int(circuit_id))].sort_values("round")
    return [_row_to_answer(row) for _, row in rows.iterrows()]


def features_for_race(race_id, driver_id):
    """The pre-race features of a driver in one race (by raceId), or None if they were not in it."""
    frame = modeling_table()
    rows = frame[(frame["raceId"] == int(race_id)) & (frame["driverId"] == int(driver_id))]
    return None if rows.empty else _row_to_answer(rows.iloc[0])


# Quick check:  python -m milestone_3.prediction.features   (from the repo folder)
if __name__ == "__main__":
    checks = [
        (1, 2008, 9),     # Hamilton, 2008 British GP: started 4th, won
        (1, 2020, 9),     # Hamilton, Silverstone 2020: two races (British GP and 70th Anniversary GP)
        (830, 2010, 9),   # Verstappen in 2010: not in F1 yet, so no rows
    ]
    for driver_id, year, circuit_id in checks:
        answers = features_for(driver_id, year, circuit_id)
        print(f"\ndriver {driver_id}, {year}, circuit {circuit_id}: {len(answers)} race(s)")
        for a in answers:
            print(f"  {a['race']} (round {a['round']}), {a['constructor']}: "
                  f"actual finish {a['actual_finish']}, podium {a['actual_podium']}")
            for name, value in a["features"].items():
                print(f"    {name:<26} {value}")