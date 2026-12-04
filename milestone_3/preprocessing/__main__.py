"""Try the preprocessing stage from a terminal.

    python -m milestone_3.preprocessing                      # a chat: the session cache carries over between lines
    python -m milestone_3.preprocessing "Who won the 2019 German Grand Prix?"
    python -m milestone_3.preprocessing --rules              # rule-based classifier only, no embedding model
    python -m milestone_3.preprocessing --catalogue          # the intent table, as Markdown
"""

from __future__ import annotations

import json
import sys

from . import intents as I
from .classify import DEPLOYED, RULES, understand


def catalogue() -> str:
    lines = ["| Intent | What it answers | Needs | Template parameters | Example |", "|---|---|---|---|---|"]
    for intent in I.INTENTS:
        lines.append(f"| `{intent.label}` | {intent.description} | {', '.join(intent.needs) or 'nothing'} | "
                     f"{', '.join(intent.params) or '-'} | {intent.examples[0]} |")
    return "\n".join(lines)


def show(turn: dict) -> None:
    entities = turn["entities"]
    summary = {
        "status": turn["status"], "intent": turn["intent"], "params": turn["params"],
        "decided_by": f"{turn['method']} ({turn['reason']})", "followup": turn["followup"],
        "drivers": [d["name"] for d in entities.get("drivers", [])],
        "constructors": [c["name"] for c in entities.get("constructors", [])],
        "circuits": [c["name"] for c in entities.get("circuits", [])],
        "races": [f"{r['year']} {r['name']}" for r in entities.get("races", [])],
        "seasons": entities.get("seasons"), "year_range": entities.get("year_range"),
        "features": entities.get("features"), "from_cache": turn["from_cache"], "assumed": turn["assumed"],
        "ignored": turn["ignored"], "reply": turn["reply"],
    }
    print(json.dumps({key: value for key, value in summary.items() if value not in (None, [], {})}, indent=2,
                     ensure_ascii=False))


def main(argv: list[str]) -> None:
    if "--catalogue" in argv:
        print(catalogue())
        return
    method = RULES if "--rules" in argv else DEPLOYED
    messages = [arg for arg in argv if not arg.startswith("--")]
    cache = None
    if messages:
        for message in messages:
            turn = understand(message, cache, method)
            cache = turn["cache"]
            show(turn)
        return
    print("Ask a question (empty line to stop).")
    while True:
        try:
            message = input("> ").strip()
        except EOFError:
            break
        if not message:
            break
        turn = understand(message, cache, method)
        cache = turn["cache"]
        show(turn)


if __name__ == "__main__":
    main(sys.argv[1:])
