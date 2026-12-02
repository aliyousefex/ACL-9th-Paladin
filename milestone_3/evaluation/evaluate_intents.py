"""Evaluate the two intent classifiers on the labelled set and write the report.

    python -m milestone_3.evaluation.evaluate_intents            # the labelled set, and the report
    python -m milestone_3.evaluation.evaluate_intents --set dev  # the development set, nothing written

For each approach it prints the accuracy and the confusion matrix, and (for the labelled set) writes
``milestone_3/reports/intent_evaluation.md``, one CSV and one PNG confusion matrix per approach, and
``intent_predictions.csv`` with every prediction and the reason for it.

The reported result is the first run on the labelled set, kept in ``reports/intent_predictions_first_run.csv`` and
never regenerated. The confusion matrices are drawn from it. A change made after the first run is reported as a
before/after improvement: the first run against what the classifiers give now.

Every question is classified on its own, with an empty session cache. "rephrase" is the classifier declining to
answer ("ask the user to rephrase instead of guessing"); it is its own column and always counts as an error here,
because every labelled question has a right answer.

Approaches
    rules       symbolic gate, then the rule-based decision list
    embedding   symbolic gate, then embedding similarity with a minimum score and a margin
"""

from __future__ import annotations

import argparse
import csv
import time
from pathlib import Path

from milestone_3.preprocessing import intents as I
from milestone_3.preprocessing.classify import DEPLOYED, EMBEDDING, RULES, classify_scan
from milestone_3.preprocessing.embedding import get_index
from milestone_3.preprocessing.entities import scan

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data"
REPORTS = HERE.parent / "reports"
REPHRASE = "rephrase"
LABELS = list(I.INTENT_LABELS)
COLUMNS = LABELS + [REPHRASE]
TITLES = {RULES: "Rule-based", EMBEDDING: "Embedding similarity"}
METHODS = (RULES, EMBEDDING)
FIRST_RUN = REPORTS / "intent_predictions_first_run.csv"     # the predictions of the first run, never regenerated
INDEPENDENT = "independent"      # ``source`` of the labelled questions that the author of the classifiers did not write


def load(name: str) -> list[tuple[str, str]]:
    with open(DATA / name, encoding="utf-8", newline="") as handle:
        rows = [(row["text"], row["intent"]) for row in csv.DictReader(handle)]
    unknown = {gold for _, gold in rows} - set(LABELS)
    if unknown:
        raise ValueError(f"{name} has labels that are not intents: {sorted(unknown)}")
    return rows


def sources(name: str) -> list[str]:
    with open(DATA / name, encoding="utf-8", newline="") as handle:
        return [row.get("source") or "" for row in csv.DictReader(handle)]


def run(items: list[tuple[str, str]], method: str) -> tuple[list[dict], float]:
    predictions, started = [], time.perf_counter()
    for text, gold in items:
        result = classify_scan(scan(text), None, method)
        predictions.append({"text": text, "gold": gold, "predicted": result.intent or REPHRASE,
                            "decided_by": result.method, "reason": result.reason})
    return predictions, (time.perf_counter() - started) / len(items) * 1000


def confusion(predictions: list[dict]) -> dict[str, dict[str, int]]:
    matrix = {gold: {column: 0 for column in COLUMNS} for gold in LABELS}
    for row in predictions:
        matrix[row["gold"]][row["predicted"]] += 1
    return matrix


def accuracy(predictions: list[dict]) -> float:
    return sum(row["gold"] == row["predicted"] for row in predictions) / len(predictions)


def per_intent(matrix: dict[str, dict[str, int]]) -> list[dict]:
    rows = []
    for label in LABELS:
        correct = matrix[label][label]
        support = sum(matrix[label].values())
        predicted = sum(matrix[gold][label] for gold in LABELS)
        precision = correct / predicted if predicted else 0.0
        recall = correct / support if support else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        rows.append({"intent": label, "n": support, "precision": precision, "recall": recall, "f1": f1})
    return rows


def matrix_markdown(matrix: dict[str, dict[str, int]]) -> str:
    short = {label: str(position + 1) for position, label in enumerate(LABELS)} | {REPHRASE: "ask"}
    lines = ["| gold \\ predicted | " + " | ".join(short[c] for c in COLUMNS) + " |",
             "|---|" + "---:|" * len(COLUMNS)]
    for position, gold in enumerate(LABELS):
        cells = [f"**{matrix[gold][c]}**" if c == gold else (str(matrix[gold][c]) if matrix[gold][c] else "·")
                 for c in COLUMNS]
        lines.append(f"| {position + 1} {gold} | " + " | ".join(cells) + " |")
    return "\n".join(lines)


def matrix_text(matrix: dict[str, dict[str, int]]) -> str:
    width = max(len(label) for label in LABELS)
    header = " " * (width + 3) + " ".join(f"{position + 1:>3}" for position in range(len(LABELS))) + " ask"
    lines = [header]
    for position, gold in enumerate(LABELS):
        cells = " ".join(f"{matrix[gold][c] or '.':>3}" for c in COLUMNS)
        lines.append(f"{position + 1:>2} {gold:<{width}} {cells}")
    return "\n".join(lines)


def save_csv(matrix: dict[str, dict[str, int]], path: Path) -> None:
    with open(path, "w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["gold \\ predicted"] + COLUMNS)
        for gold in LABELS:
            writer.writerow([gold] + [matrix[gold][c] for c in COLUMNS])


def save_plot(matrix: dict[str, dict[str, int]], title: str, subtitle: str, path: Path) -> None:
    """A confusion matrix as a heatmap: one hue, light to dark, every non-zero cell labelled with its count."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.colors import LinearSegmentedColormap

    ink, muted, grid, surface = "#191919", "#666666", "#e7e7e7", "#ffffff"
    ramp = LinearSegmentedColormap.from_list("blue", ["#cce3fd", "#84b9f3", "#338ced", "#1b64be", "#0e3d7e"])
    values = [[matrix[gold][c] for c in COLUMNS] for gold in LABELS]
    top = max(max(row) for row in values)

    fig, ax = plt.subplots(figsize=(10.8, 8.2), dpi=160)
    fig.patch.set_facecolor(surface)
    ax.set_facecolor(surface)
    for y, row in enumerate(values):
        for x, value in enumerate(row):
            if value == 0:
                continue
            ax.add_patch(plt.Rectangle((x - 0.47, y - 0.47), 0.94, 0.94, color=ramp(value / top), linewidth=0))
            ax.text(x, y, str(value), ha="center", va="center", fontsize=10,
                    color=surface if value / top > 0.45 else ink, fontweight="bold" if x == y else "normal")
    ax.set_xlim(-0.5, len(COLUMNS) - 0.5)
    ax.set_ylim(len(LABELS) - 0.5, -0.5)
    ax.set_xticks(range(len(COLUMNS)))
    ax.set_xticklabels([c.replace("_", " ") if c != REPHRASE else "asked to rephrase" for c in COLUMNS], rotation=40,
                       ha="right", fontsize=9, color=muted)
    ax.set_yticks(range(len(LABELS)))
    ax.set_yticklabels([label.replace("_", " ") for label in LABELS], fontsize=9, color=muted)
    ax.set_xticks([x - 0.5 for x in range(len(COLUMNS) + 1)], minor=True)
    ax.set_yticks([y - 0.5 for y in range(len(LABELS) + 1)], minor=True)
    ax.grid(which="minor", color=grid, linewidth=0.8)
    ax.tick_params(which="both", length=0)
    ax.axvline(len(LABELS) - 0.5, color="#c2c2c2", linewidth=1.2)     # the abstention column stands apart
    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.set_xlabel("Predicted intent", fontsize=10, color=muted, labelpad=8)
    ax.set_ylabel("Labelled intent", fontsize=10, color=muted, labelpad=8)
    fig.suptitle(title, x=0.02, y=0.985, ha="left", fontsize=13, color=ink, fontweight="bold")
    fig.text(0.02, 0.945, subtitle, ha="left", fontsize=10, color=muted)
    fig.tight_layout(rect=(0, 0, 1, 0.93))
    fig.savefig(path, facecolor=surface)
    plt.close(fig)


def _score(predictions: list[dict]) -> str:
    if not predictions:
        return "n/a"
    correct = sum(row["gold"] == row["predicted"] for row in predictions)
    return f"{correct}/{len(predictions)} ({correct / len(predictions):.1%})"


def _count(predictions: list[dict]) -> int:
    return sum(row["gold"] == row["predicted"] for row in predictions)


def detail(predictions: list[dict], heading: str, image: str | None) -> list[str]:
    matrix = confusion(predictions)
    lines = ["", heading, "", f"Accuracy {_score(predictions)}. Rows are the labelled intent, columns the predicted "
             f"one in the same order (1 to {len(LABELS)}), then *ask* (asked to rephrase).", "", matrix_markdown(matrix)]
    if image:
        lines += ["", f"![Confusion matrix]({image})"]
    lines += ["", "| Intent | n | Precision | Recall | F1 |", "|---|---:|---:|---:|---:|"]
    lines += [f"| {row['intent']} | {row['n']} | {row['precision']:.2f} | {row['recall']:.2f} | {row['f1']:.2f} |"
              for row in per_intent(matrix)]
    errors = [row for row in predictions if row["gold"] != row["predicted"]]
    if errors:
        lines += ["", "Errors:", "", "| Question | Labelled | Predicted | Why |", "|---|---|---|---|"]
        lines += [f"| {row['text']} | {row['gold']} | {row['predicted']} | {row['reason']} |" for row in errors]
    return lines


def load_first_run(items: list[tuple[str, str]]) -> dict[str, list[dict]]:
    """The first run on the labelled set, as it was recorded. It is the reported result; later runs are compared to it."""
    runs: dict[str, list[dict]] = {method: [] for method in METHODS}
    with open(FIRST_RUN, encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            runs[row["approach"]].append(row)
    for method, rows in runs.items():
        if [(row["text"], row["gold"]) for row in rows] != items:
            raise ValueError(f"{FIRST_RUN.name} does not cover the labelled set as it is now ({method})")
    return runs


def improvement(first: dict[str, list[dict]], results: dict) -> list[str]:
    """What was changed after the first run, with the score before and after."""
    current = {method: predictions for method, (predictions, _) in results.items()}
    changed = [(method, before, after) for method in first for before, after in zip(first[method], current[method])
               if before["predicted"] != after["predicted"]]
    lines = [
        "",
        "## Improvement after the first run",
        "",
        "**The problem.** A question that is about Formula 1 but names no driver, team, circuit, race or season, and "
        "asks for nothing a template returns, was answered with \"please rephrase\". No rewording can make such a "
        "question answerable. Member 2's end-to-end test found it (`evaluation/error_analysis.md`, question 36: "
        "\"How fast is a Formula 1 car?\").",
        "",
        "**The fix.** The gate now refuses such a message as out of scope (`nothing_to_route` in "
        "`preprocessing/rules.py`). It is a symbolic rule shared by both approaches, so the embedding classifier "
        "still never refuses by similarity alone. A question that only lacks an entity (\"Who won the "
        "championship?\") is still asked about, not refused.",
        "",
        "| Approach | First run | After the fix |",
        "|---|---:|---:|",
    ]
    lines += [f"| {TITLES[method]} | {_score(first[method])} | {_score(current[method])} |" for method in first]
    if changed:
        lines += ["", "Labelled questions whose answer changed:", "",
                  "| Approach | Question | Labelled | First run | After the fix |", "|---|---|---|---|---|"]
        lines += [f"| {TITLES[method]} | {before['text']} | {before['gold']} | {before['predicted']} | "
                  f"{after['predicted']} |" for method, before, after in changed]
    else:
        lines += ["", "No labelled question changed its answer: the labelled set holds no question of this kind. The "
                  "fix shows in the end-to-end test (`python -m milestone_3.evaluation.run_qa`), which went from 43 "
                  "to 44 of 44 questions passed: question 36 is now refused."]
    lines += ["", "Nothing else was changed after the first run, and the other first-run errors are left in."]
    return lines


def report(items, origin, first, results) -> str:
    counts = {label: sum(gold == label for _, gold in items) for label in LABELS}
    rules, embedding = first[RULES], first[EMBEDDING]
    independent = [position for position, value in enumerate(origin) if value == INDEPENDENT]
    own = [position for position, value in enumerate(origin) if value != INDEPENDENT]
    lines = [
        "# Intent classification: rule-based against embedding similarity",
        "",
        "Generated by `python -m milestone_3.evaluation.evaluate_intents`. Do not edit by hand.",
        "",
        "## Label set",
        "",
        f"{len(LABELS)} intents: one per Cypher template in `milestone_3/graph/queries.py` "
        f"({len(I.TEMPLATE_INTENTS)}), plus `podium_prediction` and `out_of_scope`.",
        "",
        "| # | Intent | What it answers | Needs |",
        "|---:|---|---|---|",
    ]
    lines += [f"| {position + 1} | `{intent.label}` | {intent.description} | {', '.join(intent.needs) or 'nothing'} |"
              for position, intent in enumerate(I.INTENTS)]
    lines += [
        "",
        "## Labelled set",
        "",
        f"`data/intent_labelled_set.csv`: {len(items)} questions, {min(counts.values())} to {max(counts.values())} "
        "per intent, out-of-scope questions included. None of them is one of the example phrasings in "
        "`preprocessing/intents.py` or a question of `data/intent_dev_set.csv`, which are what the two classifiers "
        "were built from.",
        "",
        f"- {len(own)} were written by the author, before the rules existed.",
        f"- {len(independent)} were written by a separate language-model session that was given only the label "
        "definitions (`data/intent_label_definitions.md`): not the rules, the example phrasings or the code. A "
        "second such session labelled them again, and the two gave every question the same label.",
        "",
        "The results and confusion matrices below are the first run on this set, recorded in "
        "`reports/intent_predictions_first_run.csv`. What was changed afterwards is reported separately, with both "
        "numbers, under *Improvement after the first run*. Every question is classified alone, with an empty session cache. *Asked to rephrase* is the "
        "classifier declining to guess; it is counted as an error because every question here has a right answer.",
        "",
        "## Results",
        "",
        "| Approach | Accuracy | Asked to rephrase | Time per question |",
        "|---|---:|---:|---:|",
    ]
    for method, predictions in first.items():
        latency = results[method][1]
        deployed = " **(deployed)**" if method == DEPLOYED else ""
        asked = sum(row["predicted"] == REPHRASE for row in predictions)
        lines.append(f"| {TITLES[method]}{deployed} | {_score(predictions)} | {asked} | {latency:.0f} ms |")

    gained = sum(e["gold"] == e["predicted"] and r["gold"] != r["predicted"] for e, r in zip(embedding, rules))
    lost = sum(e["gold"] != e["predicted"] and r["gold"] == r["predicted"] for e, r in zip(embedding, rules))
    lines += [
        "",
        "## Which one is deployed",
        "",
        f"**{TITLES[DEPLOYED]}** (`classify.DEPLOYED = \"{DEPLOYED}\"`).",
        "",
        f"- **Accuracy.** Embedding similarity is right on {_count(embedding)} of the {len(items)} questions and "
        f"the rules on {_count(rules)}. It gets {gained} questions right that the rules get wrong, and {lost} wrong "
        "that the rules get right.",
    ]
    if independent and own:
        lines.append(
            f"- **Where the difference is.** On the author's own {len(own)} questions the rules score "
            f"{_count([rules[p] for p in own])} and embedding similarity {_count([embedding[p] for p in own])}. On "
            f"the {len(independent)} independently written ones the rules score "
            f"{_count([rules[p] for p in independent])} and embedding similarity "
            f"{_count([embedding[p] for p in independent])}. The rules match wording their patterns list; worded "
            "another way (\"On which laps did Romain Grosjean come in for service during the 2012 season?\") the "
            "question falls through to a default chosen from the entities alone. The embedding classifier compares "
            "meaning, so it follows the rewording.")
    lines += [
        f"- **Cost.** The rules take about {results[RULES][1]:.0f} ms a question and need no model. Embedding "
        f"similarity takes about {results[EMBEDDING][1]:.0f} ms and a 440 MB model downloaded once. Both are "
        "small next to the language-model call that follows in the pipeline.",
        "- **Not guessing.** Below the minimum score, or within the margin of the second-best intent, the "
        "embedding classifier asks the user to rephrase. It never marks a message out of scope by similarity "
        "alone: that decision is the symbolic gate's, which both approaches share.",
        "",
        "If the embedding model cannot be loaded, the application answers with the rules instead of failing.",
    ]
    lines += improvement(first, results)
    lines += ["", "## Confusion matrices (first run)"]
    for method, predictions in first.items():
        lines += detail(predictions, f"### {TITLES[method]}", f"confusion_{method}.png")
    return "\n".join(lines) + "\n"


def show(title: str, predictions: list[dict], latency: float) -> None:
    print(f"\n=== {title}: accuracy {accuracy(predictions):.3f} ({_count(predictions)}/{len(predictions)}), "
          f"{latency:.0f} ms per question")
    print(matrix_text(confusion(predictions)))
    for row in predictions:
        if row["gold"] != row["predicted"]:
            print(f"   x {row['gold']} -> {row['predicted']}: {row['text']}  [{row['reason']}]")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--set", choices=["labelled", "dev"], default="labelled")
    args = parser.parse_args()
    name = f"intent_{args.set}_set.csv"
    items = load(name)

    # Load the gazetteer and the embedding model before anything is timed.
    get_index().scores(scan("How many points did Verstappen collect at Silverstone in 2021?"))
    results = {method: run(items, method) for method in METHODS}
    for method, (predictions, latency) in results.items():
        show(f"{TITLES[method]} ({args.set} set)", predictions, latency)
    if args.set != "labelled":
        return

    REPORTS.mkdir(exist_ok=True)
    if not FIRST_RUN.exists():       # this run is the first one: record it
        with open(FIRST_RUN, "w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(["approach", "text", "gold", "predicted", "correct", "decided_by", "reason"])
            for method, (predictions, _) in results.items():
                for row in predictions:
                    writer.writerow([method, row["text"], row["gold"], row["predicted"],
                                     int(row["gold"] == row["predicted"]), row["decided_by"], row["reason"]])
    first = load_first_run(items)
    for method, predictions in first.items():
        matrix = confusion(predictions)
        save_csv(matrix, REPORTS / f"confusion_{method}.csv")
        save_plot(matrix, f"{TITLES[method]}: confusion matrix",
                  f"{len(predictions)} labelled questions, {_count(predictions)} correct "
                  f"({accuracy(predictions):.1%})", REPORTS / f"confusion_{method}.png")
    with open(REPORTS / "intent_predictions.csv", "w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["approach", "text", "gold", "predicted", "correct", "decided_by", "reason"])
        for method, (predictions, _) in results.items():
            for row in predictions:
                writer.writerow([method, row["text"], row["gold"], row["predicted"],
                                 int(row["gold"] == row["predicted"]), row["decided_by"], row["reason"]])
    text = report(items, sources(name), first, results)
    (REPORTS / "intent_evaluation.md").write_text(text, encoding="utf-8", newline="\n")
    print(f"\nwrote {REPORTS / 'intent_evaluation.md'}")


if __name__ == "__main__":
    main()
