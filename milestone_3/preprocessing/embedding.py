"""Neural intent classification by embedding similarity.

The example phrasings of every intent (``intents.py``) are embedded once. A message is embedded the same way and
given to the intent whose nearest example has the highest cosine similarity. Two thresholds stop it guessing:

    MIN_SCORE   the best similarity must reach this, otherwise the message is unlike anything the assistant knows
    MARGIN      the best intent must beat the second-best by this, otherwise the message sits between two intents

When either fails the user is asked to rephrase.

Names and years are replaced by placeholders before embedding ("How many wins did [DRIVER] have at [CIRCUIT]
[YEARS]?"), for the examples and for the message alike. Without that, a question about Hamilton is pulled towards
every example that mentions Hamilton whatever it asks.

Out of scope is never decided by similarity alone. The out-of-scope examples are embedded like the others, so a
message can come out nearest to them, but that verdict only stands when the symbolic check in ``gate.py`` agrees
(the message shows no clear sign of being about Formula 1). If the two disagree the user is asked to rephrase.
"""

from __future__ import annotations

import os
import re
from functools import lru_cache

import numpy as np

from . import intents as I
from .entities import MASKS, Scan, scan
from .gate import Signals, refit

_HE = re.compile(r"\b(he|she|him)\b", re.I)
_HIS = re.compile(r"\b(his|her)\b", re.I)
_THERE = re.compile(r"\b(at |in )?(there|that (race|circuit|track|grand prix|gp|event))\b", re.I)

# Everything below was chosen with milestone_3/evaluation/tune_embedding.py on development data only (the
# development set and the example phrasings scored leave-one-out). The labelled set was not used.
#
# Model: all-mpnet-base-v2 had the best development accuracy of the three compared (214/214, against 212/214 for
# all-MiniLM-L6-v2 and 211/214 for bge-small-en-v1.5 with the same masking; leave-one-out over the examples they
# are level at 157, 156 and 157 of 164). It costs about 70 ms per message on a CPU and is a 440 MB download. Set
# F1_EMBEDDING_MODEL to use a smaller one, for example sentence-transformers/all-MiniLM-L6-v2 (20 ms, 90 MB); the
# thresholds below were not tuned for it.
DEFAULT_MODEL = os.environ.get("F1_EMBEDDING_MODEL", "sentence-transformers/all-mpnet-base-v2")
# How names and years are replaced before embedding; "none" embeds the raw message (201/214 on development data
# against 214/214 with the tags, and 135/164 against 157/164 leave-one-out).
MASK = "tag"
# The lowest similarity any in-scope development question or example had to its own intent was 0.57 (5th
# percentile 0.70), so 0.55 rejects none of them, while 23 of the 121 out-of-scope ones fall below it.
MIN_SCORE = 0.55
# Leave-one-out over the example phrasings, a margin of 0.01 turned 7 answers into a request to rephrase: 4 wrong
# answers and 3 right ones, and it changed nothing on the development set. 0.02 caught the same 4 wrong answers but
# gave up 6 right ones and one development question.
MARGIN = 0.01


class EmbeddingIndex:
    """The embedded example phrasings of every intent, for one model and one masking style."""

    def __init__(self, model_name: str = DEFAULT_MODEL, mask: str = MASK):
        from sentence_transformers import SentenceTransformer   # imported here: loading torch takes seconds

        self.model_name, self.mask = model_name, mask
        self.model = SentenceTransformer(model_name)
        self.labels: list[str] = []
        self.examples: list[str] = []
        for intent in I.INTENTS:
            for example in intent.examples:
                self.labels.append(intent.label)
                self.examples.append(self.prepare(scan(example)))
        self.matrix = self._encode(self.examples)

    def prepare(self, scanned: Scan) -> str:
        if self.mask == "none":
            return scanned.message
        text = scanned.masked(self.mask)
        driver = MASKS[self.mask]["driver"]
        if driver not in text:
            # "How many points did he score?" asks the same thing as "... did [DRIVER] score?".
            text = _HIS.sub(driver + "'s", _HE.sub(driver, text))
        circuit = MASKS[self.mask]["circuit"]
        if "venue" in scanned.anaphora and circuit not in text and MASKS[self.mask]["grand_prix"] not in text:
            text = _THERE.sub("at " + circuit, text, count=1)       # "the most wins there" -> "... at [CIRCUIT]"
        return text

    def _encode(self, texts: list[str]) -> np.ndarray:
        return np.asarray(self.model.encode(texts, normalize_embeddings=True, show_progress_bar=False))

    def scores(self, scanned: Scan, skip: int | None = None) -> dict[str, float]:
        """Best cosine similarity per intent. ``skip`` leaves one example out (used when tuning on the examples)."""
        similarities = self.matrix @ self._encode([self.prepare(scanned)])[0]
        best: dict[str, float] = {}
        for position, (label, value) in enumerate(zip(self.labels, similarities)):
            if position != skip and value > best.get(label, -1.0):
                best[label] = float(value)
        return best


@lru_cache(maxsize=4)
def get_index(model_name: str = DEFAULT_MODEL, mask: str = MASK) -> EmbeddingIndex:
    return EmbeddingIndex(model_name, mask)


def decide(scores: dict[str, float], signals: Signals, min_score: float = MIN_SCORE,
           margin: float = MARGIN) -> tuple[str | None, float, str]:
    """Turn similarity scores into (intent or None, confidence, reason). None means: ask the user to rephrase.

    Only the intents that are possible for the entities in the message are ranked (``Signals.plausible``)."""
    ranked = sorted(((label, value) for label, value in scores.items() if signals.plausible(label)),
                    key=lambda item: -item[1])
    ranked.append(("none", -1.0))        # so there is always a second place to compare with
    (best, best_score), (second, second_score) = ranked[0], ranked[1]

    if best == I.OUT_OF_SCOPE:
        # With an earlier turn to lean on, a short question ("Who won?") is more likely a follow-up than off-topic.
        if signals.evidence != "strong" and not signals.has_cache:
            return I.OUT_OF_SCOPE, best_score, (f"nearest examples are out of scope ({best_score:.2f}) and the message "
                                                f"shows no clear sign of being about Formula 1")
        # Similarity says out of scope but the message names a driver, team or race: similarity alone may not
        # refuse it. Fall back to the best in-scope intent if that one is convincing on its own.
        in_scope = [(label, value) for label, value in ranked if label != I.OUT_OF_SCOPE]
        (best, best_score), (second, second_score) = in_scope[0], in_scope[1]
        if best_score < min_score or best_score - second_score < margin:
            return None, best_score, (f"nearest examples are out of scope, but the message is about Formula 1 and no "
                                      f"in-scope intent is convincing ({best} {best_score:.2f}, {second} {second_score:.2f})")
        return best, best_score, f"nearest in-scope intent {best} ({best_score:.2f}); out-of-scope similarity overruled"

    if best_score < min_score:
        return None, best_score, f"best similarity {best_score:.2f} ({best}) is below the minimum {min_score:.2f}"
    if second != I.OUT_OF_SCOPE and best_score - second_score < margin:
        return None, best_score, (f"{best} ({best_score:.2f}) and {second} ({second_score:.2f}) are closer than the "
                                  f"margin {margin:.2f}")
    return best, best_score, f"nearest intent {best} ({best_score:.2f}), next {second} ({second_score:.2f})"


def classify_embedding(scanned: Scan, signals: Signals, cached_intent: str | None = None,
                       index: EmbeddingIndex | None = None, min_score: float = MIN_SCORE,
                       margin: float = MARGIN) -> tuple[str | None, float, str, bool, dict[str, float]]:
    """Return (intent or None, confidence, reason, whether the cached intent was kept, the similarity scores)."""
    if signals.followup_shape and cached_intent is not None:
        intent, reason = refit(cached_intent, signals)
        return intent, 0.8, reason, True, {}
    scores = (index or get_index()).scores(scanned)
    intent, confidence, reason = decide(scores, signals, min_score, margin)
    return intent, confidence, reason, False, scores
