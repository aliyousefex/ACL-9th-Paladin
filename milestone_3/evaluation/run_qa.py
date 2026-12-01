"""Milestone 3, Member 2: run the QA test set through the pipeline and report errors by stage.

    python -m milestone_3.evaluation.run_qa        (from the repo folder, Neo4j running)

Input:  milestone_3/evaluation/qa_test_set.csv   (44 questions, written by hand)
Output: milestone_3/evaluation/qa_test_set.csv   (gold_answer filled in where it was empty)
        milestone_3/evaluation/qa_results.csv    (one row per question: what happened, and the stage that failed)

Gold answers are template results, as the brief asks: for every question whose expected status is "ok", the gold
answer is what the template returns for the EXPECTED intent and parameters (or, for a prediction, what the saved
model returns). It is computed once, the first time this script runs with Neo4j up, and written into the CSV, so it
is frozen from then on. Questions that should not reach the graph (clarify, out of scope, no data) have a gold answer
written by hand that describes the right behaviour.

Each question then goes through the real pipeline, in order, and the first stage that goes wrong is recorded:

    intent    Member 1 picked the wrong intent or status (for example "rephrase" instead of a refusal)
    entity    the intent is right but a parameter is wrong or missing (a wrong driver, a wrong season)
    query     the parameters are right but the graph answer differs from the gold (or the query failed)
    pass      everything matched

Questions in the same "group" are one conversation, sent in order with Member 1's session cache, so follow-ups and
answers to clarifying questions are tested the way the app runs them. The LLM stages (LLM misread, hallucination)
need Member 3's answers and are checked by hand in error_analysis.md.
"""

import csv
import json
from pathlib import Path

from milestone_3.graph.queries import TEMPLATES
from milestone_3.graph.retriever import close, run_template
from milestone_3.prediction.predictor import predict_for
from milestone_3.preprocessing import understand

HERE = Path(__file__).resolve().parent
TEST_SET = HERE / "qa_test_set.csv"
RESULTS = HERE / "qa_results.csv"
EMPTY = "EMPTY: the graph has no rows for this; the answer must say so and not guess"


# ---------- Turning an answer into a short, comparable gold string ----------

def _top(rows, name, value, n=3):
    return "; ".join(f"{row[name]} ({row[value]:g})" for row in rows[:n])


def summarize(intent, rows):
    """A short text with the facts a correct answer must contain (same rules for gold and for the live run)."""
    if not rows:
        return EMPTY
    first = rows[0]
    if intent == "driver_career_summary":
        return (f"{first['Driver']}: {first['Total_Races']} races, {first['Wins']} wins, "
                f"{first['Podiums']} podiums, {first['Total_Points']:g} points")
    if intent == "driver_race_history":
        wins = sum(1 for row in rows if row["Finish"] == 1)
        return f"{first['Driver']} {first['Year']}: {len(rows)} races, {wins} wins, {sum(r['Points'] for r in rows):g} points"
    if intent == "driver_at_circuit":
        return (f"{first['Driver']} at {first['Circuit']}: {first['Races']} races, {first['Wins']} wins, "
                f"{first['Podiums']} podiums, best finish {first['Best_Finish']}")
    if intent == "teammate_head_to_head":
        return "; ".join(f"{r['Constructor']}: {r['Shared_Races']} shared races, {r['Driver_A']} ahead {r['A_Ahead']}, "
                         f"{r['Driver_B']} ahead {r['B_Ahead']}" for r in rows)
    if intent == "circuit_winners":
        return f"{first['Circuit']}: " + _top(rows, "Driver", "Wins")
    if intent == "race_result":
        races = {}
        for row in rows:
            races.setdefault(row["Race"], []).append(row["Driver"])
        return "; ".join(f"{race}: " + ", ".join(f"{place} {name}" for place, name in enumerate(d[:3], 1))
                         for race, d in races.items())
    if intent == "constructor_season":
        return f"{first['Constructor']} {first['Year']}: " + _top(rows, "Driver", "Points", n=10)
    if intent == "driver_pitstops":
        return f"{first['Driver']}: {len(rows)} races with stops, {sum(r['Stops'] for r in rows)} stops"
    if intent == "season_standings":
        return f"{first['Year']}: " + _top(rows, "Driver", "Points")
    if intent == "driver_dnf_reasons":
        return f"{first['Driver']}: " + _top(rows, "Reason", "Times")
    return json.dumps(rows[:3], default=str)


def answer_for(intent, params):
    """Run what the app would run for this intent and these parameters; return (summary, error message)."""
    if intent == "podium_prediction":
        results = predict_for(params["driver_id"], params["year"], params["circuit_id"])
        if not results:
            return EMPTY, None
        return "; ".join(f"{r['race']} {r['year']}: probability {r['probability']:.3f}, "
                         f"{'podium' if r['podium'] else 'no podium'}" for r in results), None
    answer = run_template(intent, params)
    if answer["error"]:
        return None, answer["message"]
    return summarize(intent, answer["rows"]), None


# ---------- The run ----------

def same_params(expected, actual):
    """Only the parameters the test names are compared (a prediction also returns unused ones)."""
    return all(actual.get(key) == value for key, value in expected.items())


def main():
    with TEST_SET.open(encoding="utf-8") as handle:
        items = list(csv.DictReader(handle))

    # Step 1: freeze the gold answers that are still empty (template results for the expected intent and params).
    filled = 0
    for item in items:
        if item["gold_answer"] or item["expected_status"] != "ok":
            continue
        gold, problem = answer_for(item["expected_intent"], json.loads(item["expected_params"]))
        if problem:
            print(f"{item['id']}: could not build the gold answer ({problem}); is Neo4j running?")
            continue
        item["gold_answer"] = gold
        filled += 1
    if filled:
        with TEST_SET.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(items[0]))
            writer.writeheader()
            writer.writerows(items)
        print(f"Filled {filled} gold answers in {TEST_SET.name}")

    # Step 2: send every question through the pipeline, one conversation per group.
    caches, results = {}, []
    for item in items:
        turn = understand(item["question"], caches.get(item["group"]))
        caches[item["group"]] = turn["cache"]
        expected = json.loads(item["expected_params"]) if item["expected_params"] else {}
        got, stage = "", "pass"

        if turn["status"] != item["expected_status"] or (turn["intent"] or "") != item["expected_intent"]:
            stage = "intent"
        elif expected and not same_params(expected, turn["params"]):
            stage = "entity"
        elif turn["status"] == "ok":
            got, problem = answer_for(turn["intent"], turn["params"])
            if problem:
                got, stage = problem, "query"
            elif got != item["gold_answer"]:
                stage = "query"
        else:
            got = turn.get("reply") or ""

        results.append({
            "id": item["id"], "category": item["category"], "question": item["question"],
            "expected_status": item["expected_status"], "status": turn["status"],
            "expected_intent": item["expected_intent"], "intent": turn["intent"] or "",
            "expected_params": item["expected_params"],
            "params": json.dumps({k: v for k, v in turn["params"].items() if v is not None}),
            "gold_answer": item["gold_answer"], "answer": got, "stage": stage,
        })

    with RESULTS.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(results[0]))
        writer.writeheader()
        writer.writerows(results)

    # Step 3: the summary for error_analysis.md.
    passed = sum(1 for r in results if r["stage"] == "pass")
    print(f"\n{passed} of {len(results)} questions passed. Results in {RESULTS.name}")
    for stage in ("intent", "entity", "query"):
        failed = [r for r in results if r["stage"] == stage]
        print(f"  {stage:<7} errors: {len(failed)}")
        for r in failed:
            print(f"    {r['id']} {r['question']}")
            print(f"       expected {r['expected_status']}/{r['expected_intent']} {r['expected_params']}")
            print(f"       got      {r['status']}/{r['intent']} {r['params']}  {r['answer'][:90]}")
    by_category = {}
    for r in results:
        total, ok = by_category.get(r["category"], (0, 0))
        by_category[r["category"]] = (total + 1, ok + (r["stage"] == "pass"))
    print("\n  by category: " + ", ".join(f"{c} {ok}/{t}" for c, (t, ok) in by_category.items()))


if __name__ == "__main__":
    try:
        main()
    finally:
        close()