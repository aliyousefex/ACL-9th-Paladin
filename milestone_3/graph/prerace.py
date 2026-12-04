"""Milestone 3, Member 2: graph facts known BEFORE a race, to support a podium prediction.

    from milestone_3.graph.prerace import pre_race_facts
    facts = pre_race_facts(driver_id=1, race_id=26)      # Hamilton, 2008 British Grand Prix

The rule (from the brief): a fact used to explain a prediction may only come from races strictly
before the race being scored. Every template here therefore finds the scored race first and keeps
only races with   r.date < target.date   ("<", never "<="), so the scored race and anything after it
are never counted. The race_id comes from features.py / predictor.py (the "race_id" key).

The templates follow the same rules as queries.py: $parameters only, named columns, each ends with
an aggregation or LIMIT, the Milestone 2 schema unchanged. OPTIONAL MATCH keeps a row even when
there is no earlier race (a first start at a circuit is a real fact: 0 starts, not "no data").
"""

from milestone_3.graph import retriever

# A. The driver at this circuit, before this race.  Params: driver_id, race_id
PRERACE_DRIVER_AT_CIRCUIT = """
MATCH (target:Race {raceId: $race_id})-[:AT_CIRCUIT]->(ci:Circuit)
MATCH (d:Driver {driverId: $driver_id})
OPTIONAL MATCH (d)<-[:BY_DRIVER]-(res:Result)-[:FOR_RACE]->(r:Race)-[:AT_CIRCUIT]->(ci)
WHERE r.date < target.date
RETURN
    d.forename + ' ' + d.surname AS Driver,
    target.name AS Race,
    target.year AS Year,
    ci.circuit_name AS Circuit,
    count(DISTINCT r) AS Starts_Before,
    count(DISTINCT CASE WHEN res.position = 1 THEN r END) AS Wins_Before,
    count(DISTINCT CASE WHEN res.positionOrder <= 3 THEN r END) AS Podiums_Before,
    min(res.positionOrder) AS Best_Finish_Before,
    max(r.year) AS Last_Year_Before
"""

# B. The driver's whole career, before this race.  Params: driver_id, race_id
PRERACE_DRIVER_CAREER = """
MATCH (target:Race {raceId: $race_id})
MATCH (d:Driver {driverId: $driver_id})
OPTIONAL MATCH (d)<-[:BY_DRIVER]-(res:Result)-[:FOR_RACE]->(r:Race)
WHERE r.date < target.date
RETURN
    d.forename + ' ' + d.surname AS Driver,
    count(DISTINCT r) AS Races_Before,
    count(DISTINCT CASE WHEN res.position = 1 THEN r END) AS Wins_Before,
    count(DISTINCT CASE WHEN res.positionOrder <= 3 THEN r END) AS Podiums_Before,
    sum(res.points) AS Points_Before
"""

# C. The driver's team in its last 5 races before this one (multi-hop).  Params: driver_id, race_id
#    The team is the one the driver entered this race with (known before the start).
PRERACE_TEAM_FORM = """
MATCH (target:Race {raceId: $race_id})<-[:FOR_RACE]-(entry:Result)-[:BY_DRIVER]->(:Driver {driverId: $driver_id}),
      (entry)-[:FOR_CONSTRUCTOR]->(c:Constructor)
WITH DISTINCT c, target
MATCH (c)<-[:FOR_CONSTRUCTOR]-(res:Result)-[:FOR_RACE]->(r:Race)
WHERE r.date < target.date
WITH c, r, count(CASE WHEN res.positionOrder <= 3 THEN 1 END) AS podiums
ORDER BY r.date DESC
LIMIT 5
RETURN
    c.constructor_name AS Constructor,
    count(r) AS Races_Counted,
    sum(podiums) AS Podium_Finishes,
    collect(r.name + ' ' + toString(r.year)) AS Races
"""

PRERACE_TEMPLATES = {
    "driver_at_circuit_before": PRERACE_DRIVER_AT_CIRCUIT,
    "driver_career_before": PRERACE_DRIVER_CAREER,
    "team_form_before": PRERACE_TEAM_FORM,
}


def pre_race_facts(driver_id, race_id):
    """Run the three pre-race templates. Returns {name: answer}, each answer shaped like run_template's."""
    params = {"driver_id": int(driver_id), "race_id": int(race_id)}
    facts = {}
    for name, cypher in PRERACE_TEMPLATES.items():
        try:
            driver = retriever.get_driver()
            with driver.session(database=retriever._database) as session:
                result = session.run(cypher, params)
                columns = list(result.keys())
                rows = [record.data() for record in result]
            facts[name] = retriever._answer(name, cypher=cypher, params=params, columns=columns, rows=rows,
                                            message=None if rows else retriever.EMPTY_MESSAGE)
        except Exception as problem:   # Neo4j stopped, wrong password, ...
            facts[name] = retriever._answer(name, cypher=cypher, params=params,
                                            message=f"Could not reach the knowledge graph: {problem}", error=True)
    return facts


# Quick check:  python -m milestone_3.graph.prerace   (from the repo folder, Neo4j running)
if __name__ == "__main__":
    checks = [
        (1, 26, "Hamilton, 2008 British GP"),     # expected: 1 start at Silverstone (3rd in 2007), 0 wins
        (847, 1019, "Russell, 2019 British GP"),  # expected: first start there, 9 races before
        (1, 36, "Hamilton, 2007 Australian GP"),  # his debut: everything 0
    ]
    try:
        for driver_id, race_id, label in checks:
            print(f"\n{label} (driver {driver_id}, race {race_id})")
            for name, answer in pre_race_facts(driver_id, race_id).items():
                print(f"  {name}: {answer['rows'] if not answer['error'] else answer['message']}")
    finally:
        retriever.close()