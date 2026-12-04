"""Milestone 3, section 1: intent classification and entity extraction. No Neo4j and no embedding model needed.

Everything here runs the rule-based classifier, which needs only pandas. The embedding classifier is covered by
milestone_3/evaluation/evaluate_intents.py, which loads the model.
"""

from __future__ import annotations

import csv
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from milestone_3.graph.queries import TEMPLATES  # noqa: E402
from milestone_3.preprocessing import intents as I  # noqa: E402
from milestone_3.preprocessing.classify import RULES, classify, understand  # noqa: E402
from milestone_3.preprocessing.entities import PARAMETERS, extract, parse_features, parse_time  # noqa: E402
from milestone_3.preprocessing.gazetteer import get_gazetteer  # noqa: E402

DATA = ROOT / "milestone_3" / "data"


def names(extraction, slot):
    return [item["name"] for item in extraction.entities[slot]]


def talk(*messages):
    """Run a conversation through understand(), threading the cache; returns every turn."""
    cache, turns = None, []
    for message in messages:
        turn = understand(message, cache, method=RULES)
        cache = turn["cache"]
        turns.append(turn)
    return turns


def load(name):
    with open(DATA / name, encoding="utf-8", newline="") as handle:
        return [(row["text"], row["intent"]) for row in csv.DictReader(handle)]


# ---------------------------------------------------------------------------------------------------------------
# The intent catalogue, the Cypher templates and the labelled sets

def test_the_intents_are_the_cypher_templates_plus_prediction_and_out_of_scope():
    assert set(I.TEMPLATE_INTENTS) == set(TEMPLATES)
    assert set(I.INTENT_LABELS) == set(TEMPLATES) | {I.PODIUM_PREDICTION, I.OUT_OF_SCOPE}
    assert len(I.INTENT_LABELS) == len(set(I.INTENT_LABELS)) == 12


def test_each_intent_gives_exactly_the_parameters_its_template_takes():
    for label, (_, parameters) in TEMPLATES.items():
        assert I.BY_LABEL[label].params == tuple(parameters), label
        assert set(extract("Hamilton and Rosberg at Monza in 2016 for Mercedes", label).params) == set(parameters)
        assert set(parameters) <= set(PARAMETERS)


def test_a_formula_one_question_no_template_could_take_is_refused_not_rephrased():
    """Found by the end-to-end test: asking to rephrase "How fast is a Formula 1 car?" leads nowhere."""
    turn = understand("How fast is a Formula 1 car?", None, method=RULES)
    assert turn["status"] == "out_of_scope" and turn["method"] == "gate"
    # A question that only lacks an entity is still asked about.
    turn = understand("Who won the championship?", None, method=RULES)
    assert turn["status"] == "clarify" and turn["intent"] == I.SEASON_STANDINGS and turn["missing"] == ["season"]
    turn = understand("How many podiums did he get?", None, method=RULES)
    assert turn["status"] == "clarify" and turn["intent"] == I.DRIVER_CAREER_SUMMARY


def test_labelled_set_meets_the_brief():
    for name in ("intent_labelled_set.csv",):
        items = load(name)
        assert len(items) >= 50, name
        for label in I.INTENT_LABELS:
            assert sum(gold == label for _, gold in items) >= 4, (name, label)


def test_labelled_sets_do_not_repeat_the_example_phrasings():
    examples = {example.lower().strip() for intent in I.INTENTS for example in intent.examples}
    seen = set()
    for name in ("intent_labelled_set.csv", "intent_dev_set.csv"):
        texts = {text.lower().strip() for text, _ in load(name)}
        assert not texts & examples, name
        assert not texts & seen, f"{name} repeats a question from another set"
        seen |= texts


def test_rules_classify_their_own_example_phrasings():
    wrong = [(example, intent.label, classify(example, method=RULES).intent)
             for intent in I.INTENTS for example in intent.examples
             if classify(example, method=RULES).intent != intent.label]
    assert len(wrong) <= 8, wrong      # 160 examples; the rules were never fitted to them one by one


def test_rules_on_the_development_set():
    items = load("intent_dev_set.csv")
    correct = sum(classify(text, method=RULES).intent == gold for text, gold in items)
    assert correct / len(items) >= 0.95


# ---------------------------------------------------------------------------------------------------------------
# Entities: the examples of the brief

def test_ids_are_the_graph_ids():
    gaz = get_gazetteer()
    assert gaz.drivers[1]["name"] == "Lewis Hamilton"
    assert gaz.drivers[822]["name"] == "Valtteri Bottas"
    assert gaz.circuits[6]["name"] == "Circuit de Monaco"
    assert (gaz.min_year, gaz.max_year) == (1950, 2024)


def test_driver_and_circuit_and_a_period_the_template_cannot_use():
    turn = understand("How many wins did Lewis Hamilton have at Silverstone before 2020?", None, method=RULES)
    assert turn["status"] == "ok" and turn["intent"] == I.DRIVER_AT_CIRCUIT
    assert turn["params"] == {"driver_id": 1, "circuit_id": 9}
    assert turn["entities"]["year_range"] == [1950, 2019]
    assert turn["ignored"] and "1950 to 2019" in turn["ignored"][0], "the period cannot be applied: say so"


def test_a_surname_shared_with_a_little_known_driver_still_asks():
    """Lewis Hamilton has 356 race entries and Duncan Hamilton 5. They are different drivers, so the user is asked."""
    turn = understand("How many wins did Hamilton have at Silverstone before 2020?", None, method=RULES)
    assert turn["status"] == "clarify" and turn["intent"] == I.DRIVER_AT_CIRCUIT
    assert turn["params"] == {"driver_id": None, "circuit_id": 9}
    assert "Lewis Hamilton" in turn["reply"] and "Duncan Hamilton" in turn["reply"]
    turn = understand("Lewis", turn["cache"], method=RULES)
    assert turn["status"] == "ok" and turn["params"] == {"driver_id": 1, "circuit_id": 9}
    # Only one Hamilton raced in 2019, so the message itself settles it.
    turn = understand("How many points did Hamilton score in 2019?", None, method=RULES)
    assert turn["status"] == "ok" and turn["params"] == {"driver_id": 1, "year": 2019}


def test_race_by_grand_prix_name_and_year():
    e = extract("Who won the 2019 German Grand Prix?", I.RACE_RESULT)
    race = e.entities["races"][0]
    assert e.status == "ok" and (race["name"], race["year"]) == ("German Grand Prix", 2019)
    assert e.params == {"year": 2019, "circuit_id": race["circuitId"]}


def test_race_by_circuit_and_year():
    e = extract("Who won at Monza in 2021?", I.RACE_RESULT)
    assert [(r["name"], r["year"]) for r in e.entities["races"]] == [("Italian Grand Prix", 2021)]
    assert e.status == "ok" and e.params == {"year": 2021, "circuit_id": e.entities["circuits"][0]["circuitId"]}


def test_two_drivers_and_a_team():
    e = extract("Who finished ahead more often, Norris or Ricciardo at McLaren?", I.TEAMMATE_HEAD_TO_HEAD)
    assert names(e, "drivers") == ["Lando Norris", "Daniel Ricciardo"]
    assert names(e, "constructors") == ["McLaren"]
    assert e.status == "ok" and e.params == {"driver_a": 846, "driver_b": 817}


def test_a_year_range_is_read_but_a_season_template_asks_for_one_season():
    e = extract("How did Ferrari do between 2000 and 2004?", I.CONSTRUCTOR_SEASON)
    assert e.entities["year_range"] == [2000, 2004]
    assert e.status == "missing" and e.missing == ["season"] and "2000 and 2004" in e.clarification
    turns = talk("How did Ferrari do between 2000 and 2004?", "2002")
    assert turns[1]["status"] == "ok" and turns[1]["params"] == {"constructor_id": 6, "year": 2002}


@pytest.mark.parametrize("text, expected", [
    ("from 2016 to 2020", (2016, 2020)), ("2014-2021", (2014, 2021)), ("since 2018", (2018, 2024)),
    ("before 2020", (1950, 2019)), ("after 2015", (2016, 2024)), ("until 2012", (1950, 2012)),
    ("in the 1980s", (1980, 1989)),
])
def test_year_ranges(text, expected):
    assert parse_time(text, 1950, 2024).year_range == expected


def test_lap_times_and_point_totals_are_not_years():
    assert parse_time("a 1:20.500 lap", 1950, 2024).seasons == []
    assert parse_time("with 2000 points", 1950, 2024).seasons == []


# ---------------------------------------------------------------------------------------------------------------
# Aliases

@pytest.mark.parametrize("text, team", [
    ("redbull victories in 2011", "Red Bull"), ("mercedes amg points 2020", "Mercedes"),
    ("How did Red Bull Racing do in 2013?", "Red Bull"), ("alpha tauri in 2021", "AlphaTauri"),
    ("Force India podiums", "Force India"), ("the Scuderia in 2004", "Ferrari"), ("Haas in 2018", "Haas F1 Team"),
])
def test_constructor_aliases(text, team):
    assert names(extract(text), "constructors") == [team]


@pytest.mark.parametrize("text, circuit", [
    ("wins at Monte Carlo", "Circuit de Monaco"), ("races at Spa-Francorchamps", "Circuit de Spa-Francorchamps"),
    ("who won at COTA", "Circuit of the Americas"), ("pole at Melbourne", "Albert Park Grand Prix Circuit"),
    ("the Red Bull Ring", "Red Bull Ring"), ("in Montreal", "Circuit Gilles Villeneuve"),
    ("at Interlagos", "Autódromo José Carlos Pace"),
])
def test_circuit_names_and_cities(text, circuit):
    e = extract(text)
    assert names(e, "circuits") == [circuit] and not e.entities["constructors"] and not e.entities["drivers"]


@pytest.mark.parametrize("text, driver", [
    ("Räikkönen podiums", "Kimi Räikkönen"), ("raikkonen wins", "Kimi Räikkönen"),
    ("Sergio Perez in 2021", "Sergio Pérez"), ("wins for VER in 2023", "Max Verstappen"),
    ("How many wins did Checo get?", "Sergio Pérez"), ("de Vries points", "Nyck de Vries"),
    ("Verstapen in 2022", "Max Verstappen"), ("Leclerk poles", "Charles Leclerc"),
])
def test_driver_spellings(text, driver):
    assert names(extract(text), "drivers") == [driver]


def test_renamed_grand_prix_is_found_under_its_old_name():
    e = extract("Who won the 2022 Mexican GP?", I.RACE_RESULT)
    assert [(r["name"], r["year"]) for r in e.entities["races"]] == [("Mexico City Grand Prix", 2022)]


# ---------------------------------------------------------------------------------------------------------------
# Ambiguous and missing entities: ask, do not guess

def test_ambiguous_surname_asks():
    e = extract("How many wins did Schumacher get?", I.DRIVER_CAREER_SUMMARY)
    assert e.status == "ambiguous" and not e.entities["drivers"] and e.params == {"driver_id": None}
    assert [option["name"] for option in e.ambiguous[0]["candidates"]] == [
        "Michael Schumacher", "Ralf Schumacher", "Mick Schumacher"]
    assert "Michael Schumacher" in e.clarification and "Mick Schumacher" in e.clarification


def test_context_in_the_message_narrows_an_ambiguous_name():
    assert names(extract("Schumacher in 2021", I.DRIVER_RACE_HISTORY), "drivers") == ["Mick Schumacher"]
    assert names(extract("Schumacher at Ferrari in 2004", I.DRIVER_RACE_HISTORY), "drivers") == ["Michael Schumacher"]
    assert names(extract("Lewis Hamilton vs Rosberg", I.TEAMMATE_HEAD_TO_HEAD), "drivers") == ["Lewis Hamilton", "Nico Rosberg"]
    assert names(extract("Verstappen points in 2021", I.DRIVER_RACE_HISTORY), "drivers") == ["Max Verstappen"]
    assert extract("Verstappen points", I.DRIVER_CAREER_SUMMARY).status == "ambiguous"


def test_a_name_shared_by_a_team_and_a_driver_follows_the_year():
    assert names(extract("Stewart points in 1998", I.CONSTRUCTOR_SEASON), "constructors") == ["Stewart"]
    assert names(extract("Stewart points in 1971", I.DRIVER_RACE_HISTORY), "drivers") == ["Jackie Stewart"]
    assert names(extract("Williams in 1996"), "constructors") == ["Williams"]


def test_everyday_words_are_not_drivers():
    e = extract("Which driver won in May with the best top speed and race pace?")
    assert not e.entities["drivers"] and not e.entities["constructors"]
    assert names(extract("How did Hill do in 1996?", I.DRIVER_RACE_HISTORY), "drivers") == ["Damon Hill"]


def test_missing_entities_ask():
    e = extract("How many podiums in 2022?", I.DRIVER_RACE_HISTORY)
    assert e.status == "missing" and e.missing == ["driver"] and "driver" in e.clarification
    e = extract("Who won the German Grand Prix?", I.RACE_RESULT)
    assert e.status == "missing" and e.missing == ["season"] and "year" in e.clarification.lower()
    e = extract("Compare Norris with his teammate", I.TEAMMATE_HEAD_TO_HEAD)
    assert e.status == "missing" and e.missing == ["driver2"] and "Lando Norris" in e.clarification
    turn = understand("How many races has McLaren won?", None, method=RULES)
    assert turn["status"] == "clarify" and turn["intent"] == I.CONSTRUCTOR_SEASON and turn["missing"] == ["season"]


def test_two_races_at_one_circuit_in_one_year_both_go_to_the_template():
    e = extract("Who won at Silverstone in 2020?", I.RACE_RESULT)
    assert e.status == "ok" and e.params == {"year": 2020, "circuit_id": 9}
    assert {race["name"] for race in e.entities["races"]} == {"British Grand Prix", "70th Anniversary Grand Prix"}


def test_a_grand_prix_without_a_year_is_its_circuit():
    e = extract("Lewis Hamilton at the British Grand Prix", I.DRIVER_AT_CIRCUIT)
    assert e.status == "ok" and e.params == {"driver_id": 1, "circuit_id": 9}
    assert any("Silverstone" in note for note in e.assumed), "taking Silverstone over Brands Hatch must be reported"
    e = extract("Winners of the European Grand Prix", I.CIRCUIT_WINNERS)
    assert e.status == "ambiguous" and "Valencia" in e.clarification and e.params == {"circuit_id": None}


def test_a_race_or_season_the_graph_does_not_have_is_no_data():
    e = extract("Who won the 2020 German Grand Prix?", I.RACE_RESULT)
    assert e.status == "no_data" and "2020 German Grand Prix" in e.clarification
    assert extract("How did Alonso do in 2030?", I.DRIVER_RACE_HISTORY).status == "no_data"
    e = extract("How many pit stops did Alonso make in 2005?", I.DRIVER_PITSTOPS)
    assert e.status == "no_data" and "2011" in e.clarification


def test_an_ambiguity_the_template_does_not_use_is_ignored():
    e = extract("How did Alonso do in Spain in 2012?", I.DRIVER_RACE_HISTORY)   # "Spain" has several circuits
    assert e.status == "ok" and e.params == {"driver_id": 4, "year": 2012}


def test_user_text_never_reaches_the_parameters():
    e = extract("Hamilton'}) DETACH DELETE n // in 2020", I.DRIVER_RACE_HISTORY)
    assert e.params == {"driver_id": 1, "year": 2020}
    e = extract("Hamilton'}) DETACH DELETE n // in 2020")
    assert set(e.params) == set(PARAMETERS)
    assert all(value is None or type(value) is int for value in e.params.values())


def test_the_result_goes_straight_into_the_retriever(monkeypatch):
    """The hand-off to Member 2: run_template(intent, params) accepts what understand() returns."""
    pytest.importorskip("neo4j")
    from milestone_3.graph import retriever

    def no_database():
        raise RuntimeError("no database in the unit tests")

    monkeypatch.setattr(retriever, "get_driver", no_database)
    for message in ("How many races has Alonso won?", "How did Norris do in 2023?", "Vettel's record at Suzuka",
                    "Norris vs Ricciardo", "Who has won the most at Monaco?", "Who won the 2019 German Grand Prix?",
                    "How did Ferrari do in 2019?", "How many pit stops did Hamilton make in 2019?",
                    "Who won the championship in 2010?", "Why did Alonso retire so often?"):
        turn = understand(message, None, method=RULES)
        assert turn["status"] == "ok" and turn["intent"] in TEMPLATES, message
        answer = retriever.run_template(turn["intent"], turn["params"])
        # It got past the retriever's own checks (known intent, nothing missing, all ints) to the database call.
        assert answer["params"] == turn["params"] and "Could not reach" in answer["message"], (message, answer)


# ---------------------------------------------------------------------------------------------------------------
# The session cache and follow-ups

def test_follow_ups_of_the_brief():
    turns = talk("How many points did Hamilton score in 2019?", "And in 2020?", "What about Norris?", "2021?",
                 "How many points did he score in 2019?")
    assert [turn["intent"] for turn in turns] == [I.DRIVER_RACE_HISTORY] * 5
    assert [turn["followup"] for turn in turns] == [False, True, True, True, False]
    drivers = [turn["entities"]["drivers"][0]["name"] for turn in turns]
    assert drivers == ["Lewis Hamilton", "Lewis Hamilton", "Lando Norris", "Lando Norris", "Lando Norris"]
    assert [turn["params"]["year"] for turn in turns] == [2019, 2020, 2020, 2021, 2019]
    assert turns[1]["from_cache"] == ["drivers"] and turns[2]["from_cache"] == ["time"]
    assert turns[4]["from_cache"] == ["drivers"]


def test_follow_up_keeps_the_team_and_replaces_the_season():
    turns = talk("How did Ferrari do in 2019?", "And Mercedes?", "and in 2020?")
    assert [turn["intent"] for turn in turns] == [I.CONSTRUCTOR_SEASON] * 3
    assert turns[1]["params"] == {"constructor_id": 131, "year": 2019}
    assert turns[2]["params"] == {"constructor_id": 131, "year": 2020}


def test_a_follow_up_the_cached_template_has_no_parameter_for_moves_to_the_one_that_has():
    turns = talk("How many races has Alonso won?", "And in 2012?")
    assert [turn["intent"] for turn in turns] == [I.DRIVER_CAREER_SUMMARY, I.DRIVER_RACE_HISTORY]
    assert turns[1]["followup"] and turns[1]["params"] == {"driver_id": 4, "year": 2012}
    turns = talk("Who has won the most at Monaco?", "And in 2021?", "What about Spa?")
    assert [turn["intent"] for turn in turns] == [I.CIRCUIT_WINNERS, I.RACE_RESULT, I.RACE_RESULT]
    assert turns[2]["params"]["year"] == 2021 and turns[2]["entities"]["races"][0]["name"] == "Belgian Grand Prix"
    turns = talk("Who won the championship in 2010?", "What about Webber?", "And Red Bull?")
    assert [turn["intent"] for turn in turns] == [I.SEASON_STANDINGS, I.DRIVER_RACE_HISTORY, I.CONSTRUCTOR_SEASON]
    assert turns[1]["params"] == {"driver_id": 17, "year": 2010}
    assert turns[2]["params"] == {"constructor_id": 9, "year": 2010}


def test_out_of_domain_does_not_clear_the_cache():
    turns = talk("How many podiums did Leclerc get in 2022?", "What is the capital of Egypt?", "And in 2023?")
    assert turns[1]["status"] == "out_of_scope" and turns[1]["cache"] == turns[0]["cache"]
    assert turns[1]["entities"] == {} and turns[1]["params"] == {}
    assert turns[2]["intent"] == I.DRIVER_RACE_HISTORY
    assert turns[2]["entities"]["drivers"][0]["name"] == "Charles Leclerc" and turns[2]["params"]["year"] == 2023


def test_a_new_question_does_not_inherit_what_it_does_not_need():
    turns = talk("How many wins does Hamilton have at Silverstone?", "How many podiums did Leclerc get in 2022?")
    assert turns[1]["entities"]["circuits"] == [] and turns[1]["from_cache"] == []
    assert turns[1]["intent"] == I.DRIVER_RACE_HISTORY


def test_clarification_reply_resolves_the_name_and_keeps_the_question():
    turns = talk("How many wins did Schumacher get in 2004?", "Michael", "And Ralf?")
    assert turns[0]["status"] == "clarify" and "Ralf Schumacher" in turns[0]["reply"]
    assert turns[1]["status"] == "ok" and turns[1]["intent"] == I.DRIVER_RACE_HISTORY
    assert turns[1]["entities"]["drivers"][0]["name"] == "Michael Schumacher"
    assert turns[1]["params"] == {"driver_id": 30, "year": 2004}
    assert turns[2]["entities"]["drivers"][0]["name"] == "Ralf Schumacher" and turns[2]["params"]["year"] == 2004


def test_race_follow_up_replaces_only_the_year():
    turns = talk("Who won the 2019 German Grand Prix?", "And in 2018?", "And in 2020?")
    assert turns[1]["entities"]["races"][0]["year"] == 2018
    assert turns[1]["entities"]["races"][0]["name"] == "German Grand Prix"
    assert turns[2]["status"] == "no_data"


def test_head_to_head_follow_up_replaces_the_second_driver():
    turns = talk("Who finished ahead more often, Norris or Ricciardo at McLaren?", "what about Sainz?")
    assert [d["name"] for d in turns[1]["entities"]["drivers"]] == ["Lando Norris", "Carlos Sainz"]
    assert turns[1]["intent"] == I.TEAMMATE_HEAD_TO_HEAD and turns[1]["params"] == {"driver_a": 846, "driver_b": 832}


# ---------------------------------------------------------------------------------------------------------------
# Out of scope and the podium-prediction path

@pytest.mark.parametrize("text", [
    # not Formula 1, or data the graph does not hold
    "What is the weather forecast for Sunday?", "Which tyre compound did Hamilton start on?",
    "How much does Verstappen earn?", "Who won the 2022 FIFA World Cup?", "How do I bake bread?",
    "Who is the team principal of Ferrari?", "Who won the sprint at Imola in 2022?",
    # Formula 1 data the graph holds, but no template answers
    "Who took pole at Monaco in 2021?", "How old is Alonso?", "Where is the Hungaroring?",
    "How many races were there in 2021?", "Which constructor led on points in 2021?",
    "What was the fastest pit stop at the 2023 Qatar Grand Prix?", "How reliable was Williams in 2015?",
    "How many times has Ferrari won at Monza?",
])
def test_out_of_scope_questions_are_refused(text):
    turn = understand(text, None, method=RULES)
    assert turn["status"] == "out_of_scope" and turn["intent"] == I.OUT_OF_SCOPE
    assert "don't have the knowledge" in turn["reply"]


def test_the_same_words_are_in_scope_when_a_template_has_the_parameters():
    assert classify("How many pit stops did Hamilton make in 2019?", method=RULES).intent == I.DRIVER_PITSTOPS
    assert classify("Where did Hamilton start at Monza in 2019?", method=RULES).intent == I.DRIVER_RACE_HISTORY
    assert classify("How many times did Alonso retire in 2015?", method=RULES).intent == I.DRIVER_RACE_HISTORY
    assert classify("Why did Alonso retire so often?", method=RULES).intent == I.DRIVER_DNF_REASONS


def test_chequered_flag_is_not_a_red_flag():
    assert classify("Who took the chequered flag first at the 2012 Abu Dhabi Grand Prix?", method=RULES).intent \
        == I.RACE_RESULT


def test_prediction_message_fills_the_form_fields():
    turn = understand("Will Sainz finish on the podium at Singapore 2023 if he starts from pole with 150 points, "
                      "5th in the standings?", None, method=RULES)
    assert turn["intent"] == I.PODIUM_PREDICTION and turn["status"] == "ok"
    assert turn["entities"]["drivers"][0]["name"] == "Carlos Sainz"
    assert turn["entities"]["races"][0]["name"] == "Singapore Grand Prix"
    assert turn["params"]["driver_id"] == 832 and turn["params"]["year"] == 2023
    features = turn["entities"]["features"]
    assert features["grid_position"] == 1 and features["front_row"] == 1 and features["year"] == 2023
    assert features["driver_points_before"] == 150 and features["driver_rank_before"] == 5


@pytest.mark.parametrize("text, expected", [
    ("starting P5", {"grid_position": 5, "front_row": 0}),
    ("from 7th on the grid", {"grid_position": 7}),
    ("he qualified on pole", {"qualifying_position": 1, "qualifying_missing": 0}),
    ("grid position 4, qualified 4th, aged 26, 20 cars",
     {"grid_position": 4, "qualifying_position": 4, "driver_age": 26, "field_size": 20}),
    ("starts from the pit lane", {"pit_lane_start": 1}),
    ("his team has 300 points and is 2nd in the constructors standings",
     {"constructor_points_before": 300.0, "constructor_rank_before": 2}),
    ("a rookie with a qualifying time of 1:18.250", {"driver_races_before": 0, "qualifying_time_seconds": 78.25}),
])
def test_feature_values_in_a_message(text, expected):
    features = parse_features(text)
    for key, value in expected.items():
        assert features.get(key) == value, (key, features)


def test_only_stated_features_are_returned():
    assert parse_features("Predict Norris at the 2024 Miami Grand Prix") == {}
    assert "grid_position" not in parse_features("he qualified 3rd")      # a penalty can separate the two
