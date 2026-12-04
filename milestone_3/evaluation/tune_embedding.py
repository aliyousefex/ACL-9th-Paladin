"""Choose the embedding model, the masking style and the two thresholds of the embedding classifier.

    python -m milestone_3.evaluation.tune_embedding

Only development data is used: the development set (``data/intent_dev_set.csv``) and the example phrasings
themselves, scored leave-one-out (each example against all the others). The labelled set is never read here, so the
numbers reported by ``evaluate_intents.py`` are for settings that were fixed without seeing it.

It prints two things. First, for every model and masking style, how often the nearest intent is the right one with
no thresholds at all: that picks the model and the masking. Second, for the deployed model, the similarity ranges
and what each (minimum score, margin) pair does to the answers: how many stay correct, how many stay wrong, and how
many become a request to rephrase. A threshold is worth having when the answers it turns into questions are mostly
wrong ones.
"""

from __future__ import annotations

import argparse
import csv
from pathlib import Path

import numpy as np

from milestone_3.preprocessing import intents as I
from milestone_3.preprocessing.classify import _gate
from milestone_3.preprocessing.embedding import DEFAULT_MODEL, MARGIN, MASK, MIN_SCORE, EmbeddingIndex, decide
from milestone_3.preprocessing.entities import scan
from milestone_3.preprocessing.gate import read_signals

DATA = Path(__file__).resolve().parents[1] / "data"
MODELS = ["sentence-transformers/all-MiniLM-L6-v2", "BAAI/bge-small-en-v1.5", "sentence-transformers/all-mpnet-base-v2"]
MASKS = ["none", "tag", "word"]


def load(name: str) -> list[tuple[str, str]]:
    with open(DATA / name, encoding="utf-8", newline="") as handle:
        return [(row["text"], row["intent"]) for row in csv.DictReader(handle)]


def prepare(index: EmbeddingIndex, items: list[tuple[str, str]], leave_out: bool):
    """Scan and score every item once; the thresholds are then swept over the stored scores."""
    prepared = []
    for position, (text, gold) in enumerate(items):
        scanned = scan(text)
        signals = read_signals(scanned)
        gated = _gate(signals, None)
        scores = index.scores(scanned, skip=position if leave_out else None)
        prepared.append((gold, signals, gated.intent if gated else None, gated is not None, scores))
    return prepared


def outcome(prepared, min_score: float, margin: float) -> tuple[int, int, int]:
    """(correct, wrong, asked to rephrase) for one pair of thresholds."""
    correct = wrong = asked = 0
    for gold, signals, gated_intent, was_gated, scores in prepared:
        predicted = gated_intent if was_gated else decide(scores, signals, min_score, margin)[0]
        if predicted is None:
            asked += 1
        elif predicted == gold:
            correct += 1
        else:
            wrong += 1
    return correct, wrong, asked


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--models", nargs="*", default=MODELS)
    args = parser.parse_args()

    dev = load("intent_dev_set.csv")
    examples = [(example, intent.label) for intent in I.INTENTS for example in intent.examples]
    print(f"development set: {len(dev)} questions; example phrasings (leave-one-out, LOO): {len(examples)}\n")
    print("1. Model and masking, with no thresholds (accuracy of the nearest intent)\n")
    print(f"{'model':42s} {'mask':5s} | {'dev':>7s} {'LOO':>7s}")
    kept = {}
    for model in args.models:
        for mask in MASKS:
            index = EmbeddingIndex(model, mask)
            dev_prepared = prepare(index, dev, leave_out=False)
            loo_prepared = prepare(index, examples, leave_out=True)
            dev_correct = outcome(dev_prepared, 0.0, 0.0)[0]
            loo_correct = outcome(loo_prepared, 0.0, 0.0)[0]
            print(f"{model:42s} {mask:5s} | {dev_correct:>3d}/{len(dev)} {loo_correct:>3d}/{len(examples)}")
            if model == DEFAULT_MODEL and mask == MASK:
                kept = {"dev": dev_prepared, "loo": loo_prepared}
        print()
    if not kept:
        return

    print(f"2. Thresholds for {DEFAULT_MODEL} with mask '{MASK}'\n")
    own, foreign = [], []
    for name in ("dev", "loo"):
        for gold, _, _, _, scores in kept[name]:
            if gold == I.OUT_OF_SCOPE:
                foreign.append(max(value for label, value in scores.items() if label != I.OUT_OF_SCOPE))
            else:
                own.append(scores[gold])
    print(f"similarity of an in-scope question to its own intent:      min {min(own):.2f}, "
          f"5th percentile {np.percentile(own, 5):.2f}, median {np.median(own):.2f}")
    print(f"similarity of an out-of-scope question to its best intent: median {np.median(foreign):.2f}, "
          f"max {max(foreign):.2f}; {sum(value < MIN_SCORE for value in foreign)} of {len(foreign)} below "
          f"{MIN_SCORE:.2f}\n")
    print("(min score, margin): development correct/wrong/asked | leave-one-out correct/wrong/asked")
    for min_score in (0.0, 0.50, 0.55, 0.60, 0.65):
        for margin in (0.0, 0.01, 0.02, 0.03, 0.05):
            flag = "   <- deployed" if (min_score, margin) == (MIN_SCORE, MARGIN) else ""
            print(f"({min_score:.2f}, {margin:.2f}): {outcome(kept['dev'], min_score, margin)} | "
                  f"{outcome(kept['loo'], min_score, margin)}{flag}")


if __name__ == "__main__":
    main()
