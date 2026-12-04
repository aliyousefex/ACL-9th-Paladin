"""Milestone 3, Member 2: run a Cypher template against the knowledge graph.

    from milestone_3.graph.retriever import run_template
    answer = run_template("driver_at_circuit", {"driver_id": 1, "circuit_id": 9})

run_template always returns a dict with the same keys, so the app never has to guess:

    intent   the intent it was asked for
    cypher   the template that was run (shown in the app, as the brief asks)
    params   the parameter values that were sent with it
    columns  the column names, in order
    rows     a list of dicts, one per row
    empty    True when the graph returned no rows
    message  a sentence for the LLM/app when empty or on error, else None
    error    True when the question could not be run (unknown intent, missing entity, Neo4j down)

User values only ever travel as $parameters: the template text is never changed.

Connection settings, read by key (environment variables win over the file):
    NEO4J_URI, NEO4J_USERNAME, NEO4J_PASSWORD, NEO4J_DATABASE
    or milestone_2/config.txt with URI=, USERNAME=, PASSWORD=, DATABASE= lines.
milestone_2/config.txt must keep PASSWORD=your_password in git: put the real password only on your laptop and never commit it.
"""

import os
from pathlib import Path

from neo4j import GraphDatabase

from milestone_3.graph.queries import TEMPLATES

CONFIG_PATH = Path(__file__).resolve().parent.parent.parent / "milestone_2" / "config.txt"

EMPTY_MESSAGE = ("The knowledge graph has no data for this question. "
                 "Say so, and do not fill the gap from general knowledge.")

# Every entity our templates use is a number. Neo4j would not match the text "1" to the number 1,
# so it would quietly return nothing; we turn them into int first.
INT_ENTITIES = {"driver_id", "driver_a", "driver_b", "circuit_id", "constructor_id", "year"}

_driver = None     # one connection for the whole app, opened the first time it is needed
_database = None   # which database to use (None means the default one)


# ---------- 1. Connection ----------

def read_config(path):
    """KEY=VALUE lines, read by key (same rule as Milestone 2)."""
    config = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and "=" in line:
                key, value = line.split("=", 1)
                config[key.strip().upper()] = value.strip()
    for key in ("URI", "USERNAME", "PASSWORD", "DATABASE"):
        if os.environ.get(f"NEO4J_{key}"):
            config[key] = os.environ[f"NEO4J_{key}"]
    return config


def get_driver():
    global _driver, _database
    if _driver is None:
        config = read_config(CONFIG_PATH)
        _driver = GraphDatabase.driver(config["URI"], auth=(config["USERNAME"], config["PASSWORD"]))
        _database = config.get("DATABASE")
    return _driver


def close():
    """Close the connection (call once when the app stops)."""
    global _driver
    if _driver is not None:
        _driver.close()
        _driver = None


# ---------- 2. The hand-off function ----------

def _answer(intent, cypher=None, params=None, columns=None, rows=None, message=None, error=False):
    rows = rows or []
    return {
        "intent": intent,
        "cypher": cypher,
        "params": params or {},
        "columns": columns or [],
        "rows": rows,
        "empty": not rows,
        "message": message,
        "error": error,
    }


def run_template(intent, entities):
    """Run the template for this intent with these entities. Never raises: problems come back in the dict."""
    # Step 1: is the intent one we have a template for?
    if intent not in TEMPLATES:
        return _answer(intent, message=f"No template for the intent '{intent}'. "
                                       "The question is outside what the knowledge graph can answer.",
                       error=True)
    cypher, needed = TEMPLATES[intent]

    # Step 2: are all the needed entities there, and are they numbers?
    entities = entities or {}
    missing = [name for name in needed if entities.get(name) is None]
    if missing:
        return _answer(intent, cypher=cypher,
                       message=f"Missing information to answer this: {', '.join(missing)}.",
                       error=True)
    params = {}
    for name in needed:                      # only the parameters this template uses
        value = entities[name]
        if name in INT_ENTITIES:
            try:
                value = int(value)
            except (TypeError, ValueError):
                return _answer(intent, cypher=cypher,
                               message=f"'{entities[name]}' is not a valid value for {name}.",
                               error=True)
        params[name] = value

    # Step 3: run it. The values go as parameters, never pasted into the Cypher.
    try:
        driver = get_driver()
        with driver.session(database=_database) as session:
            result = session.run(cypher, params)
            columns = list(result.keys())
            rows = [record.data() for record in result]
    except Exception as problem:   # Neo4j stopped, wrong password, ...
        return _answer(intent, cypher=cypher, params=params,
                       message=f"Could not reach the knowledge graph: {problem}", error=True)

    # Step 4: an empty result is a real answer ("no data"), not an error.
    return _answer(intent, cypher=cypher, params=params, columns=columns, rows=rows,
                   message=None if rows else EMPTY_MESSAGE)


# ---------- 3. Quick check:  python -m milestone_3.graph.retriever  (from the repo folder) ----------

if __name__ == "__main__":
    checks = [
        ("driver_at_circuit", {"driver_id": 1, "circuit_id": 9}),      # Hamilton at Silverstone: 19 races, 9 wins
        ("driver_at_circuit", {"driver_id": "1", "circuit_id": "9"}),  # text ids work too
        ("teammate_head_to_head", {"driver_a": 1, "driver_b": 830}),   # never teammates: empty
        ("driver_pitstops", {"driver_id": 1}),                         # year missing: error
        ("weather_forecast", {}),                                      # unknown intent: error
    ]
    try:
        for intent, entities in checks:
            answer = run_template(intent, entities)
            print(f"\n{intent} {entities}")
            print(f"  empty={answer['empty']}  error={answer['error']}  params={answer['params']}")
            print(f"  rows={answer['rows'][:2]}")
            if answer["message"]:
                print(f"  message: {answer['message']}")
    finally:
        close()