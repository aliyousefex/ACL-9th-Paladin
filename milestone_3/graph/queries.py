#Template 1
DRIVER_CAREER_SUMMARY = """
MATCH (d:Driver {driverId: $driver_id})
      <-[:BY_DRIVER]-(res:Result)
      -[:FOR_RACE]->(r:Race)
MATCH (res)-[:FOR_CONSTRUCTOR]->(c:Constructor)
WITH d, res, r, c
ORDER BY r.year
RETURN
    d.forename + ' ' + d.surname AS Driver,
    count(DISTINCT r) AS Total_Races,
    count(DISTINCT CASE WHEN res.position = 1 THEN res.resultId END) AS Wins,
    count(DISTINCT CASE WHEN res.positionOrder <= 3 THEN res.resultId END) AS Podiums,
    sum(res.points) AS Total_Points,
    collect(DISTINCT c.constructor_name) AS Constructors,
    collect(DISTINCT r.year) AS Seasons
"""

#Template 2
DRIVER_RACE_HISTORY = """
MATCH (d:Driver {driverId: $driver_id})
      <-[:BY_DRIVER]-(res:Result)
      -[:FOR_RACE]->(r:Race)
      -[:AT_CIRCUIT]->(ci:Circuit)
WHERE r.year = $year
MATCH (res)-[:FOR_CONSTRUCTOR]->(c:Constructor)
MATCH (res)-[:HAS_STATUS]->(s:Status)
RETURN
    d.forename + ' ' + d.surname AS Driver,
    r.year AS Year,
    r.round AS Round,
    r.name AS Race,
    ci.circuit_name AS Circuit,
    c.constructor_name AS Constructor,
    res.grid AS Grid,
    res.positionOrder AS Finish,
    res.points AS Points,
    s.status AS Status
ORDER BY Round
LIMIT 30
"""

#Template 3
DRIVER_AT_CIRCUIT = """
MATCH (d:Driver {driverId: $driver_id})
      <-[:BY_DRIVER]-(res:Result)
      -[:FOR_RACE]->(r:Race)
      -[:AT_CIRCUIT]->(ci:Circuit {circuitId: $circuit_id})
RETURN
    d.forename + ' ' + d.surname AS Driver,
    ci.circuit_name AS Circuit,
    count(DISTINCT r) AS Races,
    count(DISTINCT CASE WHEN res.position = 1 THEN res.resultId END) AS Wins,
    count(DISTINCT CASE WHEN res.positionOrder <= 3 THEN res.resultId END) AS Podiums,
    sum(res.points) AS Total_Points,
    min(res.positionOrder) AS Best_Finish,
    toFloat(sum(res.positionOrder)) / count(res) AS Avg_Finish,
    min(r.year) AS First_Year,
    max(r.year) AS Last_Year
"""
#Template 4
TEAMMATE_HEAD_TO_HEAD = """
MATCH (a:Driver {driverId: $driver_a})<-[:BY_DRIVER]-(ra:Result)-[:FOR_RACE]->(r:Race)
      <-[:FOR_RACE]-(rb:Result)-[:BY_DRIVER]->(b:Driver {driverId: $driver_b}),
      (ra)-[:FOR_CONSTRUCTOR]->(c:Constructor)<-[:FOR_CONSTRUCTOR]-(rb)
WITH a, b, c, r, min(ra.positionOrder) AS a_finish, min(rb.positionOrder) AS b_finish
RETURN
    a.forename + ' ' + a.surname AS Driver_A,
    b.forename + ' ' + b.surname AS Driver_B,
    c.constructor_name AS Constructor,
    count(r) AS Shared_Races,
    sum(CASE WHEN a_finish < b_finish THEN 1 ELSE 0 END) AS A_Ahead,
    sum(CASE WHEN b_finish < a_finish THEN 1 ELSE 0 END) AS B_Ahead,
    min(r.year) AS First_Year,
    max(r.year) AS Last_Year
ORDER BY Shared_Races DESC
LIMIT 10
"""

#Template 5
CIRCUIT_WINNERS = """
MATCH (ci:Circuit {circuitId: $circuit_id})<-[:AT_CIRCUIT]-(r:Race)
      <-[:FOR_RACE]-(res:Result)-[:BY_DRIVER]->(d:Driver)
WHERE res.position = 1
RETURN
    ci.circuit_name AS Circuit,
    d.forename + ' ' + d.surname AS Driver,
    count(DISTINCT r) AS Wins,
    min(r.year) AS First_Win,
    max(r.year) AS Last_Win
ORDER BY Wins DESC, Driver ASC
LIMIT 10
"""
#Template 6
RACE_RESULT = """
MATCH (ci:Circuit {circuitId: $circuit_id})<-[:AT_CIRCUIT]-(r:Race {year: $year})
      <-[:FOR_RACE]-(res:Result)-[:BY_DRIVER]->(d:Driver)
MATCH (res)-[:FOR_CONSTRUCTOR]->(c:Constructor)
MATCH (res)-[:HAS_STATUS]->(s:Status)
WHERE res.positionOrder <= 10
RETURN
    r.name AS Race,
    r.round AS Round,
    res.positionOrder AS Finish,
    d.forename + ' ' + d.surname AS Driver,
    c.constructor_name AS Constructor,
    res.grid AS Grid,
    res.points AS Points,
    s.status AS Status
ORDER BY Round, Finish
LIMIT 30
"""
#Template 7
CONSTRUCTOR_SEASON = """
MATCH (c:Constructor {constructorId: $constructor_id})<-[:FOR_CONSTRUCTOR]-(res:Result)
      -[:FOR_RACE]->(r:Race {year: $year})
MATCH (res)-[:BY_DRIVER]->(d:Driver)
RETURN
    c.constructor_name AS Constructor,
    r.year AS Year,
    d.forename + ' ' + d.surname AS Driver,
    count(DISTINCT r) AS Races,
    count(DISTINCT CASE WHEN res.position = 1 THEN res.resultId END) AS Wins,
    count(DISTINCT CASE WHEN res.positionOrder <= 3 THEN res.resultId END) AS Podiums,
    sum(res.points) AS Points,
    min(res.positionOrder) AS Best_Finish
ORDER BY Points DESC, Driver ASC
LIMIT 10
"""

#Template 8
DRIVER_PITSTOPS = """
MATCH (d:Driver {driverId: $driver_id})<-[:BY_DRIVER]-(p:PitStop)
      -[:FOR_RACE]->(r:Race {year: $year})
WITH d, r, p
ORDER BY p.stop
RETURN
    d.forename + ' ' + d.surname AS Driver,
    r.round AS Round,
    r.name AS Race,
    count(p) AS Stops,
    collect(p.lap) AS Pit_Laps,
    min(p.milliseconds) / 1000.0 AS Fastest_Stop_Sec
ORDER BY Round
LIMIT 30
"""

#Template 9
SEASON_STANDINGS = """
MATCH (d:Driver)<-[:BY_DRIVER]-(res:Result)-[:FOR_RACE]->(r:Race {year: $year})
RETURN
    r.year AS Year,
    d.forename + ' ' + d.surname AS Driver,
    sum(res.points) AS Points,
    count(DISTINCT CASE WHEN res.position = 1 THEN res.resultId END) AS Wins,
    count(DISTINCT CASE WHEN res.positionOrder <= 3 THEN res.resultId END) AS Podiums,
    count(DISTINCT r) AS Races
ORDER BY Points DESC, Wins DESC, Driver ASC
LIMIT 10
"""

#Template 10
DRIVER_DNF_REASONS = """
MATCH (d:Driver {driverId: $driver_id})<-[:BY_DRIVER]-(res:Result)-[:HAS_STATUS]->(s:Status)
WHERE s.status <> 'Finished' AND NOT s.status STARTS WITH '+'
RETURN
    d.forename + ' ' + d.surname AS Driver,
    s.status AS Reason,
    count(res) AS Times
ORDER BY Times DESC, Reason ASC
LIMIT 10
"""


# Intent name -> (Cypher template, the parameters it needs).
# run_template in retriever.py looks the intent up here. Member 1's intent names must match these keys.
TEMPLATES = {
    "driver_career_summary": (DRIVER_CAREER_SUMMARY, ["driver_id"]),
    "driver_race_history":   (DRIVER_RACE_HISTORY,   ["driver_id", "year"]),
    "driver_at_circuit":     (DRIVER_AT_CIRCUIT,     ["driver_id", "circuit_id"]),
    "teammate_head_to_head": (TEAMMATE_HEAD_TO_HEAD, ["driver_a", "driver_b"]),
    "circuit_winners":       (CIRCUIT_WINNERS,       ["circuit_id"]),
    "race_result":           (RACE_RESULT,           ["year", "circuit_id"]),
    "constructor_season":    (CONSTRUCTOR_SEASON,    ["constructor_id", "year"]),
    "driver_pitstops":       (DRIVER_PITSTOPS,       ["driver_id", "year"]),
    "season_standings":      (SEASON_STANDINGS,      ["year"]),
    "driver_dnf_reasons":    (DRIVER_DNF_REASONS,    ["driver_id"]),
}