"""Symbolic checks that run before either intent classifier.

Four questions are answered here with word lists and the entities found, never with a similarity score:

1. Is the message about something the knowledge graph has no data for (weather, tyres, money, another sport)?
2. Is it a Formula 1 question that none of the ten Cypher templates can answer (qualifying, a driver's date of
   birth, where a circuit is, the calendar, the teams' championship)?
3. Does the message show any sign of being about Formula 1 at all?
4. Is the message a follow-up that names no new intent ("And in 2020?", "What about Norris?")?

The brief requires that the embedding classifier never marks a message out of scope by similarity alone. Keeping
the out-of-scope decision here, in rules both classifiers share, is how that is guaranteed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from . import intents as I
from .entities import Scan
from .gazetteer import CIRCUIT, CONSTRUCTOR, DRIVER, GRAND_PRIX
from .text import FILLER, normalize

# Topics the graph holds no data for, each with the reason shown in the trace. Matched on the normalised message.
UNSUPPORTED = [
    ("weather", r"\bweather\b|\brain(ed|ing|y|s)?\b|\bwet (race|track|weather)\b|\btemperatures?\b|\bsunny\b"),
    # A "tyre change" is a pit stop, which the graph does hold.
    ("tyres", r"\bt[yi]res?\b(?! changes?\b)|\bcompounds?\b|\bpirelli\b|\bslicks\b|\bintermediates\b"),
    ("money", r"\bsalar(y|ies)\b|\bearns?\b|\bearned\b|\bearnings\b|net worth|\bpaid\b|\bcontracts?\b|\bsponsors?\b|"
              r"\brich(est)?\b|\bworth\b|\bbudget\b|prize money|\bprices?\b|\btickets?\b|\bcosts?\b|\bspen[dt]\b"),
    ("team staff", r"team principal|\bprincipal\b|\bboss\b|\bceo\b|\bowners?\b|\bengineers?\b|\bmechanics?\b|"
                   r"\bstrategists?\b|\bmanagers?\b|\bdesign(ed|er|ers|s)?\b"),
    ("car technology", r"(what|which) engines?|engine (supplier|does|did|do)|power unit|top speed|horsepower|\bdrs\b|"
                       r"downforce|aerodynamic|\bturbo\w*\b|\bweighs?\b"),
    # Whole words only: "chequered flag" contains "red flag".
    ("race control", r"\bsafety cars?\b|\bvsc\b|\bred flags?\b|\byellow flags?\b|\bblack flags?\b|"
                     r"\bpenalt(y|ies)\b|\bstewards?\b|\binvestigat\w+\b"),
    ("lap-by-lap timing", r"lap times?|lap record|fastest laps?|\bsectors?\b|\blap \d+\b|\bovertak\w+\b"),
    ("sprint races", r"\bsprints?\b"),
    ("the race timetable", r"\bwhat time\b|\bstart time\b|\btimetable\b|\b(sun|satur|fri)day\b"),
    ("private life", r"\bradio\b|\btweet\w*\b|instagram|\binterview\w*\b|girlfriend|\bwife\b|\bmarried\b|\bheight\b|"
                     r"how tall"),
    ("opinions and forecasts", r"\bgoat\b|\bgreatest\b|of all time|best (driver|team|car) ever|do you think|"
                               r"your (opinion|favou?rite)|who will (win|be)|next (year|season|race|week|weekend)|"
                               r"this weekend|\btomorrow\b|\btonight\b"),
    ("another subject", r"\bfootball\b|\bsoccer\b|\bfifa\b|world cup|\bnba\b|basketball|\btennis\b|\bcricket\b|"
                        r"olympic|motogp|nascar|indycar|\bwrc\b|\brally\b|champions league|premier league|"
                        r"super bowl|baseball|\bgolf\b|\brecipes?\b|\bcook\w*\b|\bbak(e|ing)\b|\bpoems?\b|\bjokes?\b|"
                        r"\bsongs?\b|\bmovies?\b|\bfilms?\b|\bstocks?\b|bitcoin|\bpresident\b|capital of|population|"
                        r"\btranslat\w+\b|\bpython\b|javascript|homework|\bessay\b|\bemail\b|\bbook (me|a)\b|"
                        r"\bflights?\b|\bhotels?\b"),
]
_UNSUPPORTED = [(topic, re.compile(pattern)) for topic, pattern in UNSUPPORTED]

# Words that make a message about motor racing even when it names nobody.
F1_STRONG = re.compile(
    r"\bf1\b|formula (1|one)|grands? prix|\bgp\b|\bpoles?\b|\bpodiums?\b|pit ?stops?|\bpits?\b|\bpitted\b|qualif\w*|"
    r"\bq[123]\b|\bgrid\b|\bconstructors?\b|\bdnfs?\b|\braces?\b|\braced\b|\bracing\b|\bdrivers?\b|team ?mates?|"
    r"\bcircuits?\b|\bchampionships?\b|\bchampions?\b|\bstandings\b|chequered|\blaps?\b")
# Words that fit Formula 1 and plenty else.
F1_WEAK = re.compile(r"\bseasons?\b|\bteams?\b|\bpoints\b|\bwon\b|\bwins?\b|\bwinners?\b|\btitles?\b|\bfinish\w*\b|"
                     r"\btracks?\b|\bstops?\b|\bvictor(y|ies)\b|\bscored?\b|\bcalendar\b|\bschedule\b|\brounds?\b|"
                     r"\bretire\w*\b")

# Wording shared by the gate and the rule-based classifier. All of it is matched on the residual: the message with
# its names and years removed, so "Racing Point" cannot look like a points question.
PREDICT = re.compile(
    r"\bpredict\w*\b|\bforecast\w*\b|\bprobabilit\w+\b|\bchances?\b|\bodds\b|\blikelihood\b|\b(un)?likely\b|"
    r"\b(will|would|could|can|might|should|going to)\b.*\b(podium|top (3|three)|rostrum)\b|"
    r"\b(podium|top (3|three))\b.*\bexpect(ed)?\b|\bexpect(ed)?\b.*\b(podium|top (3|three))\b|\bmodel\b")
COMPARE = re.compile(
    r"\bvs\b|\bversus\b|head to head|\bh2h\b|\bcompar\w+\b|\bagainst\b|team ?mates? (comparison|battle|duel)|"
    r"\bout ?scor\w*\b|\bstack up\b|upper hand")
PIT = re.compile(
    r"\bpits?\b|\bpitted\b|\bpitting\b|pit ?stops?\b|\bpitstops?\b|pit ?lane|\bstops? per\b|"
    r"\b(number of|how many|most|average|total|mean|fewest) (pit )?stops\b|"
    r"\b(fastest|quickest|slowest|longest|shortest|best|worst) (pit )?stop\b|\bstopped (the most|\w+ times)\b|"
    r"\bstationary\b|\b(one|two|three|1|2|3) stop\b|\bstops did\b|\bt[yi]re changes?\b|"
    r"\blaps? did\b.*\bstop\b|\bstop(ped)? on lap\b|\bfor (his|her|their) stops\b")
DNF = re.compile(
    r"\bretire\w*\b|\bdnf\w*\b|did not finish|didn t finish|(not|from) finishing|fail\w* to (finish|complete)|\bfailures?\b|"
    r"\bcrash\w*\b|\baccidents?\b|\bcollisions?\b|\bbreakdowns?\b|\bmechanical\b|\breliab\w*\b|\bdependab\w*\b|"
    r"\bgearbox\b|\bengine (problem|trouble|issue)s?\b|out of (a |the )?races?\b|ended .*\braces? early|"
    r"finish rate|\bclassified\b|\bwent wrong\b|(see|saw|reach\w*|ma[dk]e it to) the (chequered |checkered )?(flag|finish|end)\b|"
    r"\bspun? (out|off)\b")

_QUALIFYING = re.compile(r"\bpoles?\b|qualif\w*|\bquali\b|\bq[123]\b|front row")
_GRID = re.compile(
    r"\bgrid\b|\bstart(ed|ing|s)? (from|on|position|slot|spot|place)\b|where they started|\blined? up\b|"
    r"\b(gain|made up|make up|climb|lost|lose|drop|recover|fell|fall|jump|mov)\w* .*(places|positions|spots|back|order)\b|"
    r"(places|positions|spots) (gained|lost)")
_PERSONAL = re.compile(
    r"nationalit|\bborn\b|\bbirth\w*\b|\bdob\b|how old|\bage\b|(car|race|racing) number|(what|which) number|"
    r"number (does|did|is|on)\b|driver code|three letter|abbreviat|\bcode\b|comes? from|\bis .*\bfrom\b|"
    r"where (is|was|does) .*\bfrom\b|(which|what) country|\bcitizen|\bpassport\b")
_IS_SOMETHING = re.compile(r"^(is|was) (he |she )?(an? )?[a-z]+$")
_CIRCUIT_FACTS = re.compile(
    r"\bwhere\b|\blocat\w+\b|\bcountry\b|\bcity\b|\btown\b|\bheld\b|\bhost\w*\b|\bstaged?\b|\brun at\b|\braced at\b|"
    r"first (race|grand prix|formula)|how many (races|grands? prix|times)|\bin (which|what) years?\b|\blong\b|"
    r"\baltitude\b|\bcoordinates\b|\bcorners\b")
_CALENDAR = re.compile(
    r"how many (drivers|competitors|entrants|races|rounds|grands? prix|events|teams|constructors)\b|\bcalendar\b|"
    r"\bschedule\b|\brounds\b|(list|which|what|name) .*\b(races|grands? prix)\b|\b(took|take) part\b|"
    r"\bcompetitors\b|\bentrants\b|\bentry list\b|(which|what|list|name) (the |all )?drivers (raced|competed|drove|"
    r"entered|participated)")
_TEAMS = re.compile(r"\bconstructors?\b|\bteams?\b")
_RACE_LEVEL = re.compile(r"\bwho\b|\bwhose\b|\bwhich driver\b|\bper (driver|car)\b|\baverage\b|\bmean\b|\btypical\b|"
                         r"\b(fastest|quickest|slowest|longest|shortest)\b|\btotal\b")


@dataclass
class Signals:
    text: str                 # normalised message
    residual: str             # the message without its names and years, normalised
    unsupported: str | None   # the topic the graph has no data for, or no template for, if the message is about one
    evidence: str             # strong | weak | none: how clearly the message is about Formula 1
    followup_shape: bool      # names and years only, no words that carry an intent
    drivers: int
    constructors: int
    circuits: int
    grand_prix: bool
    seasons: int
    has_range: bool
    is_reply: bool            # an answer to a clarifying question
    he: bool = False          # "he", "his", "that driver": a driver is meant without being named
    they: bool = False        # "they", "their", "that team"
    there: bool = False       # "there", "that race", "that circuit": a venue is meant without being named
    has_cache: bool = False   # an earlier turn exists for such words to point at

    @property
    def venue(self) -> bool:
        return self.circuits > 0 or self.grand_prix or self.there

    @property
    def timed(self) -> bool:
        return self.seasons > 0 or self.has_range

    @property
    def driver_meant(self) -> bool:
        return self.drivers >= 1 or self.he

    @property
    def any_entity(self) -> bool:
        return bool(self.drivers or self.constructors or self.venue)

    def plausible(self, intent: str) -> bool:
        """Whether ``intent`` is possible at all given which kinds of entity the message names.

        This is knowledge about the templates, not about wording: each template takes fixed parameters, so a message
        that names a team and no driver cannot be a driver question, and one that names a year cannot be answered
        by a career-wide template. The embedding classifier only ranks the intents that pass, so a sentence that
        merely sounds like another template's examples cannot be routed to it."""
        one_driver = self.driver_meant and self.drivers <= 1
        if intent == I.DRIVER_CAREER_SUMMARY:
            return one_driver and not self.timed and not self.venue
        if intent == I.DRIVER_DNF_REASONS:
            return one_driver and not self.timed
        if intent == I.DRIVER_RACE_HISTORY:
            return one_driver and (self.timed or self.has_cache)
        if intent == I.DRIVER_AT_CIRCUIT:
            return one_driver and (self.venue or self.has_cache) and self.seasons != 1
        if intent == I.DRIVER_PITSTOPS:
            return self.driver_meant or self.constructors == 0
        if intent == I.TEAMMATE_HEAD_TO_HEAD:
            return self.drivers >= 2 or COMPARE.search(self.residual) is not None
        if intent == I.CIRCUIT_WINNERS:
            return (self.drivers == 0 and self.constructors == 0 and (self.venue or self.has_cache)
                    and self.seasons != 1)
        if intent == I.RACE_RESULT:
            # A race is a venue and a year; a Grand Prix named without its year can still be one (the year is asked).
            return self.drivers == 0 and (self.venue or self.has_cache) and (
                self.timed or self.grand_prix or self.has_cache)
        if intent == I.CONSTRUCTOR_SEASON:
            return (self.constructors >= 1 or self.they) and self.drivers == 0
        if intent == I.SEASON_STANDINGS:
            return not self.any_entity
        return True


def _no_template(residual: str, drivers: int, teams: int, venue: bool, single_year: bool, timed: bool,
                 he: bool) -> str | None:
    """The Formula 1 topic this message is about that no template covers, or None.

    Wording alone is not enough here, because the same words are answerable for one set of entities and not for
    another: "pit stops" with a driver has a template, "the fastest pit stop of the race" has none."""
    driver_meant = drivers >= 1 or he
    if _QUALIFYING.search(residual):
        return "qualifying sessions, which no template covers"
    if _GRID.search(residual) and not (driver_meant and single_year):
        return "the starting grid of a race, which no template covers"
    if driver_meant and not venue and (_PERSONAL.search(residual) or (
            drivers == 1 and teams == 0 and not timed and _IS_SOMETHING.search(residual))):
        return "a driver's personal details, which no template covers"
    if PIT.search(residual) and not driver_meant and (venue or _RACE_LEVEL.search(residual)):
        return "the pit stops of a whole race; the pit-stop template needs one driver"
    if teams >= 1 and not driver_meant and DNF.search(residual):
        return "a team's reliability, which no template covers"
    if teams >= 1 and not driver_meant and venue and not timed:
        return "a team's record at one circuit, which no template covers"
    if drivers == 0 and teams == 0:
        if venue and not single_year and _CIRCUIT_FACTS.search(residual):
            return "facts about a circuit (where it is, how many races it has held), which no template covers"
        if not venue and _CALENDAR.search(residual):
            return "the calendar or the entry list of a season, which no template covers"
        if not venue and not he and _TEAMS.search(residual):
            return "the teams' championship or team changes, which no template covers"
    return None


def read_signals(scanned: Scan, has_cache: bool = False) -> Signals:
    text = normalize(scanned.message)
    residual_words = scanned.residual()
    residual = " ".join(residual_words)
    drivers, teams = scanned.count(DRIVER), scanned.count(CONSTRUCTOR)
    circuits, grand_prix = scanned.count(CIRCUIT), scanned.count(GRAND_PRIX) > 0
    seasons, has_range = len(scanned.time.seasons), scanned.time.year_range is not None
    he, there = DRIVER in scanned.anaphora, "venue" in scanned.anaphora

    unsupported = next((f"{topic}, which the knowledge graph does not hold"
                        for topic, pattern in _UNSUPPORTED if pattern.search(text)), None)
    if unsupported is None and not PREDICT.search(residual):
        # A prediction request may mention pole or the grid: those are inputs to the model, not the question.
        unsupported = _no_template(residual, drivers, teams, circuits > 0 or grand_prix or there,
                                   seasons == 1 and not has_range, seasons > 0 or has_range, he)

    evidence = scanned.evidence
    if evidence != "strong":
        if F1_STRONG.search(residual):
            evidence = "strong"
        elif evidence == "none" and (F1_WEAK.search(residual) or (scanned.anaphora and has_cache)):
            evidence = "weak"      # "Compare them", "How did he do?": the previous turn says what is meant

    is_reply = any(m.how == "reply" for m in scanned.mentions)
    names_something = bool(scanned.mentions) or bool(scanned.time)
    followup_shape = names_something and all(word in FILLER for word in residual_words)
    return Signals(
        text=text, residual=residual, unsupported=unsupported, evidence=evidence, followup_shape=followup_shape,
        drivers=drivers, constructors=teams, circuits=circuits, grand_prix=grand_prix, seasons=seasons,
        has_range=has_range, is_reply=is_reply, he=he, they=CONSTRUCTOR in scanned.anaphora, there=there,
        has_cache=has_cache,
    )


# What a follow-up turns the cached intent into when it names a slot the cached template has no parameter for.
_WITH_A_SEASON = {I.DRIVER_CAREER_SUMMARY: I.DRIVER_RACE_HISTORY, I.DRIVER_DNF_REASONS: I.DRIVER_RACE_HISTORY,
                  I.DRIVER_AT_CIRCUIT: I.DRIVER_RACE_HISTORY, I.CIRCUIT_WINNERS: I.RACE_RESULT}
_WITH_A_CIRCUIT = {I.DRIVER_CAREER_SUMMARY: I.DRIVER_AT_CIRCUIT, I.DRIVER_DNF_REASONS: I.DRIVER_AT_CIRCUIT,
                   I.SEASON_STANDINGS: I.RACE_RESULT, I.CONSTRUCTOR_SEASON: I.RACE_RESULT}
_WITH_A_DRIVER = {I.CONSTRUCTOR_SEASON: I.DRIVER_RACE_HISTORY, I.SEASON_STANDINGS: I.DRIVER_RACE_HISTORY,
                  I.RACE_RESULT: I.DRIVER_RACE_HISTORY, I.CIRCUIT_WINNERS: I.DRIVER_AT_CIRCUIT}


def refit(cached: str, signals: Signals) -> tuple[str, str]:
    """The intent of a follow-up that names no intent of its own, and the reason for the trace.

    The cached intent is kept. The one exception follows from an intent being one template: when the follow-up
    names something the cached template has no parameter for, the same question is carried to the template that
    has it. After "How many races has Alonso won?" (career summary, no season parameter), "And in 2012?" can only
    be answered by the driver's season template."""
    kept = "follow-up: names and years only, so the previous intent is kept"
    if cached in (I.PODIUM_PREDICTION, I.OUT_OF_SCOPE, I.TEAMMATE_HEAD_TO_HEAD):
        return cached, kept
    intent = cached
    if signals.drivers >= 2:
        intent = I.TEAMMATE_HEAD_TO_HEAD
    elif signals.constructors >= 1 and signals.drivers == 0:
        intent = I.CONSTRUCTOR_SEASON
    else:
        if signals.drivers == 1:
            intent = _WITH_A_DRIVER.get(intent, intent)
        if signals.timed:
            intent = _WITH_A_SEASON.get(intent, intent)
        if signals.circuits > 0 or signals.grand_prix:
            intent = _WITH_A_CIRCUIT.get(intent, intent)
    if intent == cached:
        return cached, kept
    return intent, (f"follow-up to {cached}: it names something that template has no parameter for, so the same "
                    f"question goes to {intent}")
