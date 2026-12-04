"""Rule-based intent classification: keyword and paraphrase patterns over the message, plus which entities it names.

It is a decision list. The rules are tried in order and the first one that holds gives the intent.

Two kinds of evidence are used, because an intent here is one Cypher template with fixed parameters:

    wording     pit-stop words, retirement words, comparison words, prediction words pick the template family
    entities    which kinds of entity the message names pick the template inside the family: a driver with a year
                is the driver's season, a driver with a circuit is the driver's record there, a driver alone is the
                career summary

The patterns are matched on the *residual* of the message, that is the message with its names and years removed,
so "Red Bull Ring" cannot trigger a team rule and "Racing Point" cannot trigger a points rule.
"""

from __future__ import annotations

import re

from . import intents as I
from .gate import COMPARE, DNF, PIT, PREDICT, Signals, refit

# Results wording: with it, a rule that otherwise rests on the entities alone is confident.
_RESULTS = re.compile(
    r"\bpoints\b|\bwins?\b|\bwon\b|\bwinn\w+\b|\bvictor\w+\b|\bpodiums?\b|\brostrum\b|\btop (3|three|ten|10|five|5)\b|"
    r"\bfinish\w*\b|\bscored?\b|\braces\b|\bresults?\b|\bperform\w*\b|\brecord\b|\bcareer\b|\bseasons?\b|"
    r"\bclassification\b|\bcame (first|second|third|home)\b|\bbeat\b|\bstandings\b|\btable\b|\bchampion\w*\b|"
    r"\btitles?\b|\bdrove\b|\bdriven\b|\braced?\b|\bdebut\b|\bstart(ed|s)?\b|\bteams?\b|\bconstructors?\b")
# "Who won the German Grand Prix?" asks about one race (the year is then asked for); "who has won the most at
# Monaco?" asks about the circuit's whole history.
_ALL_TIME = re.compile(r"\bmost\b|\brecord\b|\bever\b|all time|\bhistory\b|\bover the years\b|\bwinners\b|\blist\b|"
                       r"\b(has|have) (won|taken|triumphed)\b|\bsuccessful\b|\boften\b|\bbest\b|\bking\b")
_ONE_RACE = re.compile(r"\bwon\b|\bwinner\b|\bpodium\b|\brostrum\b|\btop (3|three|ten|10)\b|\bresults?\b|"
                       r"\bclassification\b|\bfinish\w*\b|\bcame\b|\bvictory\b|\bhappened\b")
_SEASON = re.compile(
    r"\bchampions?\b|\bchampionships?\b|\btitles?\b|\bstandings\b|points (table|leader|lead)|\bled\b|\btopped\b|"
    r"top of the|most (wins|races|victories|points|podiums)|\bwinners?\b|\bwon\b|\btop (3|three|ten|10|five|5)\b|"
    r"\brunner up\b|\bpoints\b|\bdrivers\b")
_THEY = re.compile(r"\b(they|their|them)\b")


def nothing_to_route(signals: Signals) -> bool:
    """True for a Formula 1 message that no template could take and no clarifying question could complete.

    It names no driver, team, circuit, race or season, points at none from an earlier turn ("he", "they", "there"),
    and uses no wording that belongs to a template (prediction, pit stops, comparison, retirements, championship,
    results). "How fast is a Formula 1 car?" is the example: asking the user to rephrase it leads nowhere, so the
    gate refuses it. "Who won the championship?" is not such a message: it only lacks its season, which is asked for.
    """
    if signals.any_entity or signals.timed or signals.he or signals.they:
        return False
    text = signals.residual
    return not any(pattern.search(text) for pattern in (PREDICT, PIT, COMPARE, DNF, _SEASON, _RESULTS))


def classify_rules(signals: Signals, cached_intent: str | None = None) -> tuple[str | None, float, str, bool]:
    """Return (intent or None, confidence, the rule that fired, whether the message is a follow-up).

    The out-of-scope checks in ``gate`` have already run; this only chooses among the in-scope intents.
    Confidence 0.9 means the rule fired on wording that names a template. 0.8 and below means it rests on which
    entities are named (0.8 when ordinary results wording goes with them), and nothing in the wording decides.
    """
    text = signals.residual
    drivers, teams, venue = signals.drivers, signals.constructors, signals.venue
    driver_meant, timed = signals.driver_meant, signals.timed
    followup = signals.followup_shape and cached_intent is not None
    results = _RESULTS.search(text) is not None

    # ---- wording that names a template family ----
    if PREDICT.search(text):
        return I.PODIUM_PREDICTION, 0.9, "prediction wording (predict, chance, likely, will ... podium)", False
    if PIT.search(text):
        return I.DRIVER_PITSTOPS, 0.9, "pit-stop wording", False
    if COMPARE.search(text) or (drivers >= 2 and not followup):
        reason = "comparison wording (vs, compare, against)" if COMPARE.search(text) else "two drivers named"
        return I.TEAMMATE_HEAD_TO_HEAD, 0.9 if drivers >= 2 else 0.7, reason, False
    if DNF.search(text) and drivers <= 1 and teams == 0:
        if timed:
            return I.DRIVER_RACE_HISTORY, 0.9, ("retirement wording with a season: the season's race-by-race rows "
                                                "hold each status"), False
        if not venue:
            return I.DRIVER_DNF_REASONS, 0.9, "retirement wording (retire, DNF, crash, failure)", False

    # ---- a message that names no intent of its own ----
    if followup:
        intent, reason = refit(cached_intent, signals)
        return intent, 0.8, reason, True

    # ---- which entities are named ----
    if driver_meant and drivers <= 1:
        one_season = signals.seasons == 1 and not signals.has_range
        if one_season or (timed and not venue):
            return (I.DRIVER_RACE_HISTORY, 0.8 if results else 0.6,
                    "one driver and a season" + (", with results wording" if results else ""), False)
        if venue:
            # "at Silverstone before 2020": the circuit template is the one that fits; the period is reported
            # back as something it cannot filter on.
            return (I.DRIVER_AT_CIRCUIT, 0.8 if results else 0.6,
                    "one driver and a circuit, no single season" + (", with results wording" if results else ""),
                    False)
        return (I.DRIVER_CAREER_SUMMARY, 0.8 if results else 0.5,
                "one driver, no season and no circuit" + (", with results wording" if results else ""), False)
    if teams >= 1 or (_THEY.search(text) and signals.has_cache and not venue):
        if venue and timed:
            return I.RACE_RESULT, 0.7, "a team, a circuit and a season: the result of that race", False
        return (I.CONSTRUCTOR_SEASON, 0.8 if results else 0.7,
                "a team and no driver" + (", with results wording" if results else ""), False)
    if venue:
        if timed:
            return (I.RACE_RESULT, 0.9 if _ONE_RACE.search(text) else 0.7,
                    "a race or circuit with a year, and no driver or team", False)
        if signals.grand_prix and signals.circuits == 0 and _ONE_RACE.search(text) and not _ALL_TIME.search(text):
            return I.RACE_RESULT, 0.8, "a Grand Prix is named with race-result wording (the year is asked for)", False
        return (I.CIRCUIT_WINNERS, 0.9 if _ALL_TIME.search(text) or _ONE_RACE.search(text) else 0.7,
                "a circuit and no year, driver or team: the winners there", False)
    if _SEASON.search(text):
        return (I.SEASON_STANDINGS, 0.9 if timed else 0.7,
                "season wording (champion, standings, most wins) and no driver, team or circuit", False)
    if timed and results:
        return I.SEASON_STANDINGS, 0.5, "results wording about a season, naming nobody", False
    return None, 0.0, "no rule matched", False
