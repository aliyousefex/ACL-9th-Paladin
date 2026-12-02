"""The hand-off: ``classify``, ``extract`` and ``understand``.

    classify(message, cache=None)             -> IntentResult   which of the twelve intents the message is
    extract(message, intent=None, cache=None) -> Extraction     the entities, as the templates' parameters
    understand(message, cache=None)           -> dict           both, plus the cache to keep for the next turn

``understand`` is what the application calls once per chat message. The other two are the same steps on their own.
When its status is "ok" the result goes straight into the retriever:

    turn = understand(message, cache)
    if turn["status"] == "ok" and turn["intent"] in TEMPLATES:
        answer = run_template(turn["intent"], turn["params"])       # milestone_3/graph/retriever.py

Every message goes through the same three stages:

    1. scan         find the names and years in the message                              (entities.py)
    2. classify     symbolic gate, then the deployed classifier                          (gate.py, rules.py, embedding.py)
    3. finalize     merge with the session cache, resolve races, find what is missing    (entities.py)
"""

from __future__ import annotations

from dataclasses import dataclass, field

from . import intents as I
from .embedding import classify_embedding
from .entities import Extraction, Scan, extract, finalize, scan
from .gate import Signals, read_signals, refit
from .rules import classify_rules, nothing_to_route

RULES, EMBEDDING = "rules", "embedding"
# The classifier the application uses. See milestone_3/reports/intent_evaluation.md for the comparison behind it.
DEPLOYED = EMBEDDING


@dataclass
class IntentResult:
    intent: str | None             # one of intents.INTENT_LABELS; None when the user must rephrase
    status: str                    # "ok" | "rephrase"
    confidence: float
    method: str                    # which classifier decided: gate | rules | embedding
    reason: str                    # one line for the retrieval trace
    followup: bool = False         # the message named no intent of its own: it continues the cached question
    scores: dict = field(default_factory=dict)   # embedding similarities per intent, when they were computed
    message: str | None = None     # what to tell the user for out_of_scope and rephrase

    def to_dict(self) -> dict:
        return dict(self.__dict__)


def _gate(signals: Signals, cached_intent: str | None) -> IntentResult | None:
    """The symbolic out-of-scope decision. None means the message goes on to a classifier."""
    if signals.is_reply and cached_intent:
        return IntentResult(cached_intent, "ok", 1.0, "gate", "answer to a clarifying question", followup=True)
    if signals.unsupported:
        return IntentResult(I.OUT_OF_SCOPE, "ok", 1.0, "gate", f"asks about {signals.unsupported}",
                            message=I.OUT_OF_SCOPE_MESSAGE)
    if signals.evidence == "none":
        if signals.followup_shape and cached_intent:
            intent, reason = refit(cached_intent, signals)
            return IntentResult(intent, "ok", 0.8, "gate", reason, followup=True)
        if signals.followup_shape:
            return IntentResult(None, "rephrase", 0.0, "gate", "only a year, with no earlier question to attach it to",
                                message=I.REPHRASE_MESSAGE)
        return IntentResult(I.OUT_OF_SCOPE, "ok", 1.0, "gate",
                            "names no driver, team, circuit or race and uses no Formula 1 vocabulary",
                            message=I.OUT_OF_SCOPE_MESSAGE)
    if nothing_to_route(signals):
        # About Formula 1, but there is no template it could go to and no entity to ask for. Before this rule such a
        # message was answered with "please rephrase", which no rewording could satisfy.
        return IntentResult(I.OUT_OF_SCOPE, "ok", 1.0, "gate",
                            "is about Formula 1 but names no driver, team, circuit, race or season and asks for "
                            "nothing a template returns", message=I.OUT_OF_SCOPE_MESSAGE)
    return None


def classify_scan(scanned: Scan, cached_intent: str | None = None, method: str = DEPLOYED) -> IntentResult:
    """Classify an already scanned message with one of the two approaches. Both go through the gate first."""
    signals = read_signals(scanned, has_cache=cached_intent is not None)
    if (gated := _gate(signals, cached_intent)) is not None:
        return gated

    if method == EMBEDDING:
        try:
            intent, confidence, reason, followup, scores = classify_embedding(scanned, signals, cached_intent)
            result = IntentResult(intent, "ok", confidence, EMBEDDING, reason, followup, scores)
        except (ImportError, OSError) as error:     # the model is not installed or cannot be downloaded
            intent, confidence, reason, followup = classify_rules(signals, cached_intent)
            note = f"{reason} (embedding model unavailable, rules used: {type(error).__name__})"
            result = IntentResult(intent, "ok", confidence, RULES, note, followup)
    elif method == RULES:
        intent, confidence, reason, followup = classify_rules(signals, cached_intent)
        result = IntentResult(intent, "ok", confidence, RULES, reason, followup)
    else:
        raise ValueError(f"unknown method {method!r}")

    if result.intent is None:
        result.status, result.message = "rephrase", I.REPHRASE_MESSAGE
    elif result.intent == I.OUT_OF_SCOPE:
        result.message = I.OUT_OF_SCOPE_MESSAGE
    return result


def classify(message: str, cache: dict | None = None, method: str = DEPLOYED) -> IntentResult:
    """Classify one message. ``cache`` is the session cache from the previous turn, or None for a first message."""
    cache = cache or {}
    return classify_scan(scan(message, cache), cache.get("intent"), method)


def understand(message: str, cache: dict | None = None, method: str = DEPLOYED) -> dict:
    """Run the whole preprocessing stage on one chat message.

    Returns a JSON-ready dict:

        status          ok            intent and params are ready: run the template (or open the prediction view)
                        clarify       ask the user ``reply`` (a missing or ambiguous entity) and wait
                        no_data       the graph has no such race or season: show ``reply``, run nothing
                        out_of_scope  show ``reply`` (the refusal), no retrieval trace
                        rephrase      show ``reply``, the intent could not be decided
        intent          a key of TEMPLATES in milestone_3/graph/queries.py, or podium_prediction / out_of_scope
        params          the template parameters, named as the templates name them
        confidence, method, reason, followup
        entities, from_cache, assumed, ignored, ambiguous, missing
        cache           the session cache to pass to the next call (unchanged after out_of_scope and rephrase)
    """
    cache = cache or {}
    scanned = scan(message, cache)
    result = classify_scan(scanned, cache.get("intent"), method)

    if result.status == "rephrase" or result.intent == I.OUT_OF_SCOPE:
        # An out-of-domain question does not clear the cache, and neither does one we could not read.
        return {"message": message, "status": "rephrase" if result.status == "rephrase" else "out_of_scope",
                "reply": result.message, "intent": result.intent, "confidence": result.confidence,
                "method": result.method, "reason": result.reason, "followup": False, "entities": {}, "params": {},
                "from_cache": [], "assumed": [], "ignored": [], "ambiguous": [], "missing": [], "cache": cache}

    extraction: Extraction = finalize(scanned, result.intent, cache, result.followup)
    status = {"ok": "ok", "ambiguous": "clarify", "missing": "clarify", "no_data": "no_data"}[extraction.status]
    new_cache = {
        "intent": result.intent,
        "entities": {key: value for key, value in extraction.entities.items() if key not in ("races", "features")},
        "pending": extraction.ambiguous,                               # the question the user has not answered yet
        "options": extraction.ambiguous or cache.get("options", []),   # the last choice offered: "And Ralf?"
    }
    return {"message": message, "status": status, "reply": extraction.clarification, "intent": result.intent,
            "confidence": result.confidence, "method": result.method, "reason": result.reason,
            "followup": result.followup, "entities": extraction.entities, "params": extraction.params,
            "from_cache": extraction.from_cache, "assumed": extraction.assumed, "ignored": extraction.ignored,
            "ambiguous": extraction.ambiguous, "missing": extraction.missing, "cache": new_cache}


__all__ = ["classify", "extract", "understand", "IntentResult", "DEPLOYED", "RULES", "EMBEDDING"]
