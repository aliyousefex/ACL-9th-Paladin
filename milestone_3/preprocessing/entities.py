"""Entity extraction: the values that go into a Cypher template as parameters.

Entity kinds: drivers, constructors, circuits, races (a Grand Prix name or a circuit, plus a year), and seasons or
year ranges. For the podium-prediction intent the pre-race feature values named in the message are read as well.

The work is in two steps so the intent classifier can sit between them:

    scan(message, cache)                 what the message itself names, with every name resolved or marked ambiguous
    finalize(scan, intent, cache, ...)   the entities to use: merged with the session cache, races resolved,
                                         missing and ambiguous entities turned into a question for the user

``extract(message, intent, cache)`` runs both.

Nothing is guessed silently. A name with several possible owners is narrowed only by what the message says (the
year, the team, the other driver); if more than one owner is left the user is asked, unless one of them accounts
for practically every race under that name ("Hamilton": Lewis 356 entries, Duncan 5). Every such assumption, and
every corrected spelling, is reported in ``assumed`` so the interface can show it.
"""

from __future__ import annotations

import difflib
import re
from dataclasses import dataclass, field

from . import intents as I
from .gazetteer import (BLOCKED, CIRCUIT, CONSTRUCTOR, DRIVER, FREE, GRAND_PRIX, Candidate, Gazetteer, get_gazetteer,
                        year_span)
from .text import Token, human_join, is_all_caps, normalize, tokenize

# A team or circuit name is taken without asking only when it has at least `floor` entries and every other owner
# of the name has at most `share` of that. Entries are race results for teams, races held for circuits.
# Drivers are not in this table: a surname that several drivers share is always asked about, however few races
# the namesake has ("Hamilton" is Lewis or Duncan), unless the message itself leaves only one of them possible.
DOMINANCE = {CONSTRUCTOR: (100, 0.05), CIRCUIT: (10, 0.25)}
# A name that is both a driver and a team goes to the side with at least this many times the other's entries
# (a driver's entries count double, since a team enters two cars).
CROSS_KIND_RATIO = 2.0

FUZZY_CUTOFF = 0.82
# Everyday words that are one letter away from a well-known name.
FUZZY_STOP = frozenset("""
    person people petrol burger picket scroll career between because before better points podium podiums winner
    winners finish finished season seasons driver drivers circuit circuits number during racing started
    starting qualify qualified average fastest slowest longest position positions overall record records history
    protest spanish british german french italian dutch belgian austrian mexican brazilian japanese chinese
    canadian american russian turkish monaco result results which where whose their there these those should
    would could about against versus compare compared comparison little former latest recent second third fourth
    championship champion constructor constructors teammate teammates reliable weather
""".split())

KIND_LABEL = {DRIVER: "driver", CONSTRUCTOR: "team", CIRCUIT: "circuit", GRAND_PRIX: "Grand Prix"}


# ------------------------------------------------------------------------------------------------------------------
# Seasons and year ranges

_Y = r"(?<![\d:.])((?:19[5-9]|20[0-3])\d)(?![\d:]|\.\d)(?!\s*(?:points|pts|laps)\b)"
_BETWEEN = re.compile(rf"\bbetween\s+{_Y}\s*(?:and|to|-|–|—)\s*{_Y}", re.I)
_SPAN = re.compile(rf"(?:\bfrom\s+)?{_Y}\s*(?:-|–|—|to|until|till|through|thru|up to)\s*{_Y}", re.I)
_DECADE = re.compile(r"(?<![\d:.])((?:19[5-9]|20[0-2])0)s\b", re.I)
_OPEN = re.compile(rf"\b(since|after|before|prior to|until|till|up to|through|by the end of|from)\s+"
                   rf"(?:the\s+)?(?:start of\s+|end of\s+)?{_Y}(\s+(?:onwards?|on))?", re.I)
_SINGLE = re.compile(_Y)


@dataclass
class TimeSlot:
    seasons: list[int] = field(default_factory=list)      # single years, ascending
    year_range: tuple[int, int] | None = None             # inclusive
    spans: list[tuple[int, int, str]] = field(default_factory=list)   # (start, end, "year" | "range") in the message

    def __bool__(self) -> bool:
        return bool(self.seasons) or self.year_range is not None

    def years(self) -> set[int]:
        if self.year_range:
            return set(range(self.year_range[0], self.year_range[1] + 1)) | set(self.seasons)
        return set(self.seasons)


def parse_time(message: str, min_year: int, max_year: int) -> TimeSlot:
    slot = TimeSlot()
    used: list[tuple[int, int]] = []

    def free(match) -> bool:
        return all(match.end() <= start or match.start() >= end for start, end in used)

    def claim(match, kind) -> None:
        used.append((match.start(), match.end()))
        slot.spans.append((match.start(), match.end(), kind))

    seasons: list[int] = []
    for pattern in (_BETWEEN, _SPAN):
        for match in pattern.finditer(message):
            if not free(match):
                continue
            first, last = sorted((int(match.group(1)), int(match.group(2))))
            slot.year_range = (first, last)
            seasons += [first, last]
            claim(match, "range")
    for match in _DECADE.finditer(message):
        if free(match):
            start = int(match.group(1))
            slot.year_range = (start, start + 9)
            claim(match, "range")
    for match in _OPEN.finditer(message):
        if not free(match):
            continue
        word, year = match.group(1).lower(), int(match.group(2))
        if word in ("since", "from"):
            slot.year_range = (year, max_year)
        elif word == "after":
            slot.year_range = (year + 1, max_year)
        elif word in ("before", "prior to"):
            slot.year_range = (min_year, year - 1)
        else:
            slot.year_range = (min_year, year)
        claim(match, "range")
    for match in _SINGLE.finditer(message):
        if free(match):
            seasons.append(int(match.group(1)))
            claim(match, "year")
    slot.seasons = sorted(set(seasons))
    slot.spans.sort()
    return slot


# ------------------------------------------------------------------------------------------------------------------
# Pre-race feature values for the podium model, named in a chat message

_ORDINALS = {"first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6, "seventh": 7, "eighth": 8,
             "ninth": 9, "tenth": 10, "eleventh": 11, "twelfth": 12, "thirteenth": 13, "fourteenth": 14,
             "fifteenth": 15, "sixteenth": 16, "seventeenth": 17, "eighteenth": 18, "nineteenth": 19,
             "twentieth": 20, "pole": 1, "pole position": 1}
_POS = r"(?:p\s?(?P<p{0}>\d{{1,2}})\b|(?P<n{0}>\d{{1,2}})(?:st|nd|rd|th)?\b(?!\s*(?:points|pts|cars|drivers|races|" \
       r"starts|years|podiums|laps|stops|seconds|secs|wins|%))|(?P<w{0}>" + "|".join(sorted(_ORDINALS, key=len, reverse=True)) + r")\b)"


def _position(match, tag: str) -> int | None:
    if match.group(f"p{tag}"):
        return int(match.group(f"p{tag}"))
    if match.group(f"n{tag}"):
        return int(match.group(f"n{tag}"))
    return _ORDINALS.get(match.group(f"w{tag}"))


_GRID_PATTERNS = [re.compile(p.replace("POS", _POS.format("a"))) for p in (
    r"\b(?:start(?:s|ed|ing)?|lin(?:es|ed|ing) up|launch(?:es|ing)?)\s+(?:the race\s+)?(?:from\s+|in\s+|at\s+|on\s+)?"
    r"(?:the\s+)?(?:grid\s+)?(?:position\s+|slot\s+|place\s+)?POS",
    r"\bgrid(?:\s+(?:position|slot|spot|place))?\s*(?:of|is|was|=|:)?\s*POS",
    r"\bPOS\s+on the (?:starting\s+)?grid\b",
    r"\bfrom\s+(?:the\s+)?POS\b(?=\s+(?:on|at|in|place|position)|\s*[?.!,]|\s*$)",
)]
_QUALI_PATTERNS = [re.compile(p.replace("POS", _POS.format("a"))) for p in (
    r"\bqualif(?:ied|ies|y|ying)\s+(?:in\s+|at\s+|on\s+|was\s+|position\s+|result\s+)?(?:the\s+)?POS",
)]
_ON_POLE = re.compile(r"\b(?:took|takes|take|on|got|gets|claimed|secured|grabbed)\s+(?:the\s+)?pole\b")
_LAP_TIME = re.compile(r"(?<![\d:])(\d):(\d{2}(?:\.\d{1,3})?)(?![\d:])")
_FIELD = re.compile(r"\b(\d{2})[- ](?:cars?|drivers|starters|runners)\b|\bfield of (\d{2})\b")
_AGE = re.compile(r"\b(?:aged?|age of)\s+(\d{2})\b|\b(\d{2})[- ]years?[- ]old\b")
_POINTS = re.compile(r"(\d{1,3}(?:\.\d)?)\s*(?:championship\s+)?(?:points|pts)\b")
_RANK = re.compile(_POS.format("a") + r"\s+in\s+the\s+(?:(?P<who>drivers?|constructors?|teams?|world)\s*s?\s+)?"
                   r"(?:championship|standings|table)")
_LEADER = re.compile(r"\b(?:championship|points|standings) leader\b|\blead(?:s|ing)? the (?:championship|standings)\b")
_STARTS = re.compile(r"\b(\d{1,3})\s+(?:previous\s+|prior\s+|career\s+)?(?:race\s+)?(?:starts|grands? prix)\b|"
                     r"\b(\d{1,3})\s+(?:previous|prior|career)\s+races\b")
_PODIUM_RATE = re.compile(r"\b(\d)\s+podiums?\s+(?:in|from|out of)\s+(?:his|her|their|the)?\s*(?:last|previous|past)\s+"
                          r"(?:5|five)\b")
_TEAM_WORD = re.compile(r"\b(?:team|constructor|car|squad)\w*\b[^.?!,;]{0,25}$")


def parse_features(message: str) -> dict:
    """Pre-race values the user stated, keyed by the Milestone 1 feature name. Only what is written is returned:
    nothing is inferred, so a qualifying position does not fill the grid position (a penalty can separate them)."""
    text = message.lower()
    features: dict = {}

    for pattern in _GRID_PATTERNS:
        match = pattern.search(text)
        if match and (value := _position(match, "a")):
            features["grid_position"] = value
            break
    for pattern in _QUALI_PATTERNS:
        match = pattern.search(text)
        if match and (value := _position(match, "a")):
            features["qualifying_position"] = value
            break
    if "qualifying_position" not in features and _ON_POLE.search(text):
        features["qualifying_position"] = 1
    if re.search(r"\bpit ?lane\b|\bfrom the pits\b", text):
        features["pit_lane_start"] = 1
    if "grid_position" in features:
        features["front_row"] = int(features["grid_position"] <= 2)
        features.setdefault("pit_lane_start", 0)
    elif re.search(r"\bfront row\b", text):
        features["front_row"] = 1
    if "qualifying_position" in features:
        features["qualifying_missing"] = 0

    if (match := _LAP_TIME.search(text)) and re.search(r"qualif|\blap\b|\btime\b|\bq[123]\b", text):
        features["qualifying_time_seconds"] = round(int(match.group(1)) * 60 + float(match.group(2)), 3)
    if match := _FIELD.search(text):
        features["field_size"] = int(match.group(1) or match.group(2))
    if match := _AGE.search(text):
        features["driver_age"] = int(match.group(1) or match.group(2))
    for match in _POINTS.finditer(text):
        owner = "constructor" if _TEAM_WORD.search(text[: match.start()]) else "driver"
        features.setdefault(f"{owner}_points_before", float(match.group(1)))
    for match in _RANK.finditer(text):
        who = match.group("who") or ""
        owner = "constructor" if who.startswith(("constructor", "team")) or (
            not who and _TEAM_WORD.search(text[: match.start()])) else "driver"
        if value := _position(match, "a"):
            features.setdefault(f"{owner}_rank_before", value)
    if "driver_rank_before" not in features and _LEADER.search(text):
        features["driver_rank_before"] = 1
    if match := _STARTS.search(text):
        features["driver_races_before"] = int(match.group(1) or match.group(2))
    elif re.search(r"\brookie\b|\bdebut\b|first ever race|first f1 race", text):
        features["driver_races_before"] = 0
    if match := _PODIUM_RATE.search(text):
        owner = "constructor" if _TEAM_WORD.search(text[: match.start()]) else "driver"
        features[f"{owner}_podium_rate_5"] = int(match.group(1)) / 5
    return features


# ------------------------------------------------------------------------------------------------------------------
# Mentions: finding names in the message

@dataclass
class Mention:
    text: str                       # as typed
    start: int
    end: int
    first_token: int
    last_token: int
    candidates: list[Candidate]
    how: str = "exact"              # exact | code | fuzzy | reply (an answer to a clarifying question)
    kind: str | None = None         # set by resolution
    chosen: list[Candidate] = field(default_factory=list)   # one: resolved. Several: ambiguous.
    note: str | None = None         # why one candidate was taken without asking
    race_name: bool = False         # a circuit followed by "Grand Prix": "Monza GP"

    @property
    def resolved(self) -> bool:
        return len(self.chosen) == 1

    @property
    def ambiguous(self) -> bool:
        return len(self.chosen) > 1


# Words that sit next to a person's name: "did Hill win", "Hunt vs Lauda", "wins for Brown".
_BEFORE_NAME = frozenset("""did does do has have had is was were for by of about vs versus v or and against between
    compare will can could would should predict beat beats with than""".split())
_AFTER_NAME = frozenset("vs versus v or and against s won win wins beat beats at in finish finished get got".split())


def _allowed(candidate: Candidate, token: Token, tokens: list[Token], caps_off: bool, no_caps: bool) -> bool:
    """Whether a one-word name that is also an everyday word ("Hill", "Max", "Jordan") is meant as a name here.

    A capital letter in the middle of a message settles it. At the start of a message, or in a message typed without
    any capitals, the capital says nothing, so the neighbouring word decides."""
    if candidate.level == FREE:
        return True
    if candidate.level == BLOCKED:
        return False
    informative = token.index > 0 and not caps_off and not no_caps
    if informative:
        return token.capitalised
    before = tokens[token.index - 1].norm if token.index > 0 else ""
    after = tokens[token.index + 1].norm if token.index + 1 < len(tokens) else ""
    return before in _BEFORE_NAME or after in _AFTER_NAME or after.isdigit() or len(tokens) <= 2


def _find_mentions(message: str, tokens: list[Token], time: TimeSlot, gaz: Gazetteer) -> list[Mention]:
    caps_off = is_all_caps(message)
    no_caps = not any(ch.isupper() for ch in message)
    in_time = lambda token: any(start <= token.start < end for start, end, _ in time.spans)   # noqa: E731
    mentions: list[Mention] = []
    covered: set[int] = set()
    i = 0
    while i < len(tokens):
        if in_time(tokens[i]):
            i += 1
            continue
        length = 0
        for size in range(min(gaz.max_tokens, len(tokens) - i), 0, -1):
            window = tokens[i:i + size]
            if any(in_time(token) for token in window):
                continue
            candidates = gaz.index.get(" ".join(token.norm for token in window))
            if not candidates:
                continue
            if size == 1:
                candidates = [c for c in candidates if _allowed(c, window[0], tokens, caps_off, no_caps)]
            if candidates:
                mentions.append(Mention(message[window[0].start:window[-1].end], window[0].start, window[-1].end,
                                        i, i + size - 1, list(candidates)))
                length = size
                break
        if not length:
            token = tokens[i]
            if token.is_upper and len(token.raw) == 3 and not caps_off and token.raw in gaz.codes:
                mentions.append(Mention(token.raw, token.start, token.end, i, i, list(gaz.codes[token.raw]), how="code"))
                length = 1
        if length:
            covered.update(range(i, i + length))
            i += length
        else:
            i += 1

    # "Monza Grand Prix", "Bahrain GP": a circuit followed by the words Grand Prix is still that circuit.
    for mention in mentions:
        if not all(c.kind == CIRCUIT for c in mention.candidates):
            continue
        after = [token.norm for token in tokens[mention.last_token + 1: mention.last_token + 3]]
        extra = 2 if after[:2] == ["grand", "prix"] else 1 if after[:1] == ["gp"] else 0
        if extra and not covered & set(range(mention.last_token + 1, mention.last_token + 1 + extra)):
            covered.update(range(mention.last_token + 1, mention.last_token + 1 + extra))
            mention.last_token += extra
            mention.end = tokens[mention.last_token].end
            mention.text = message[mention.start:mention.end]
            mention.race_name = True

    # Misspelt names: a long unknown word that is one or two letters away from a well-known one-word name.
    keys = list(gaz.fuzzy_keys)
    for token in tokens:
        if (token.index in covered or in_time(token) or len(token.norm) < 6 or not token.norm.isalpha()
                or token.norm in gaz.index or token.norm in FUZZY_STOP or token.norm in _vocabulary()):
            continue
        close = [key for key in difflib.get_close_matches(token.norm, keys, n=3, cutoff=FUZZY_CUTOFF)
                 if key[0] == token.norm[0] and abs(len(key) - len(token.norm)) <= 1]
        if close:
            mentions.append(Mention(token.raw, token.start, token.end, token.index, token.index,
                                    list(gaz.fuzzy_keys[close[0]]), how="fuzzy"))
            covered.add(token.index)
    mentions.sort(key=lambda mention: mention.start)
    return mentions


_VOCABULARY: frozenset[str] | None = None


def _vocabulary() -> frozenset[str]:
    """Every word used in the intent example phrasings, plus English stop words: never a misspelt name."""
    global _VOCABULARY
    if _VOCABULARY is None:
        words = {token.norm for intent in I.INTENTS for example in intent.examples for token in tokenize(example)}
        try:
            from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS
            words |= set(ENGLISH_STOP_WORDS)
        except ImportError:      # pragma: no cover - scikit-learn is a project requirement
            pass
        _VOCABULARY = frozenset(words)
    return _VOCABULARY


# ------------------------------------------------------------------------------------------------------------------
# Resolution: which entity a mention means

def _narrow(candidates: list[Candidate], keep) -> list[Candidate]:
    """Keep the candidates that pass, unless none does: context narrows a choice, it never empties it."""
    kept = [c for c in candidates if keep(c)]
    return kept or candidates


def _team_cue(mention: Mention, tokens: list[Token]) -> bool:
    before = tokens[mention.first_token - 1].norm if mention.first_token > 0 else ""
    after = tokens[mention.last_token + 1].norm if mention.last_token + 1 < len(tokens) else ""
    return before in {"team", "constructor"} or after in {"team", "constructor", "cars", "car", "garage"}


def _weight(candidate: Candidate, gaz: Gazetteer) -> float:
    entries = gaz.record(candidate.kind, candidate.id)["entries"]
    return entries * 2 if candidate.kind == DRIVER else entries


def _were_teammates(a: dict, b: dict) -> bool:
    return any(years & b["teams"][team] for team, years in a["teams"].items() if team in b["teams"])


def _resolve(mention: Mention, gaz: Gazetteer, tokens: list[Token], years: set[int],
             teams: list[int] = (), mates: list[int] = ()) -> None:
    candidates = list(mention.candidates)
    mention.note = None
    if all(c.kind == GRAND_PRIX for c in candidates):
        mention.kind, mention.chosen = GRAND_PRIX, candidates[:1]
        return

    if years:
        candidates = _narrow(candidates, lambda c: c.kind == GRAND_PRIX or bool(gaz.record(c.kind, c.id)["years"] & years))
    drivers = [c for c in candidates if c.kind == DRIVER]
    if len(drivers) > 1 and teams:
        def drove_for(c):
            record = gaz.drivers[c.id]["teams"]
            return any(team in record and (not years or record[team] & years) for team in teams)
        drivers = _narrow(drivers, drove_for)
    if len(drivers) > 1 and mates:
        drivers = _narrow(drivers, lambda c: any(c.id != mate and _were_teammates(gaz.drivers[c.id], gaz.drivers[mate])
                                                 for mate in mates))
    candidates = drivers + [c for c in candidates if c.kind != DRIVER]

    kinds = {c.kind for c in candidates}
    if len(kinds) > 1:
        if CONSTRUCTOR in kinds and _team_cue(mention, tokens):
            candidates = [c for c in candidates if c.kind == CONSTRUCTOR]
        else:
            best = {kind: max(_weight(c, gaz) for c in candidates if c.kind == kind) for kind in kinds}
            ranked = sorted(best, key=best.get, reverse=True)
            if best[ranked[0]] >= CROSS_KIND_RATIO * max(best[ranked[1]], 1):
                candidates = [c for c in candidates if c.kind == ranked[0]]
    kinds = {c.kind for c in candidates}
    candidates.sort(key=lambda c: -gaz.record(c.kind, c.id)["entries"])
    mention.kind = candidates[0].kind if len(kinds) == 1 else max(kinds, key=lambda k: max(_weight(c, gaz) for c in candidates if c.kind == k))

    if len(candidates) > 1 and len(kinds) == 1 and mention.kind in DOMINANCE:
        floor, share = DOMINANCE[mention.kind]
        top = gaz.record(mention.kind, candidates[0].id)["entries"]
        rest = gaz.record(mention.kind, candidates[1].id)["entries"]
        if top >= floor and rest <= share * top:
            mention.note = (f"\"{mention.text}\" could be {len(candidates)} {KIND_LABEL[mention.kind]}s; "
                            f"{gaz.record(mention.kind, candidates[0].id)['name']} was taken because the others "
                            f"have at most {rest} entries against {top}")
            candidates = candidates[:1]
    if mention.how == "fuzzy" and len(candidates) == 1:
        mention.note = f"\"{mention.text}\" was read as {gaz.record(mention.kind, candidates[0].id)['name']} (closest spelling)"
    mention.chosen = candidates


def _reply_mentions(message: str, tokens: list[Token], questions: list[dict], taken: list[Mention],
                    gaz: Gazetteer, live: bool) -> list[Mention]:
    """Pick one of the options of a clarifying question.

    ``live`` is the question the assistant has just asked: "Michael", "Ralf Schumacher", "the second one", "the team"
    and "the 2004 one" all answer "Which Schumacher do you mean?". Otherwise the options are those of the last
    question that was answered, and only a name picks one: "And Ralf?".
    """
    words = [token.norm for token in tokens]
    years = {int(word) for word in words if word.isdigit() and len(word) == 4}
    busy = {index for m in taken for index in range(m.first_token, m.last_token + 1)}
    replies = []
    for question in questions or []:
        options = [o for o in question.get("candidates", []) if o["kind"] != GRAND_PRIX]
        hits: list[tuple[dict, list[str] | None]] = []
        for option in options:
            record = gaz.record(option["kind"], option["id"])
            name_words = normalize(record["name"]).split()
            first = normalize(record.get("forename", "")).split()
            if all(word in words for word in name_words):
                hits.append((option, name_words))
            elif first and all(word in words for word in first):
                hits.append((option, first))
            elif live and option["kind"] == CONSTRUCTOR and any(word in words for word in ("team", "constructor")) \
                    and len({o["kind"] for o in options}) > 1:
                hits.append((option, None))
            elif live and years and years & record["years"] and not any(
                    years & gaz.record(o["kind"], o["id"])["years"] for o in options if o is not option):
                hits.append((option, None))
        if not hits and live:
            order = {"first": 0, "1st": 0, "second": 1, "2nd": 1, "third": 2, "3rd": 2, "last": len(options) - 1}
            picked = [order[word] for word in words if word in order]
            if len(picked) == 1 and picked[0] < len(options) and len(words) <= 4:
                hits = [(options[picked[0]], None)]
        if len(hits) != 1:
            continue
        chosen, matched = hits[0]
        if any(m.resolved and m.chosen[0].kind == chosen["kind"] and m.chosen[0].id == chosen["id"] for m in taken):
            continue
        span = [t for t in tokens if matched and t.norm in matched] or tokens
        if any(t.index in busy for t in span) or not span:
            continue
        candidate = Candidate(chosen["kind"], chosen["id"], "reply")
        mention = Mention(message[span[0].start:span[-1].end], span[0].start, span[-1].end, span[0].index,
                          span[-1].index, [candidate], how="reply" if live else "forename")
        mention.kind, mention.chosen = candidate.kind, [candidate]
        replies.append(mention)
    return replies


# ------------------------------------------------------------------------------------------------------------------
# Step 1: scan

_PRONOUNS = {
    DRIVER: re.compile(r"\b(he|his|him|she|her|hers|that driver|this driver|the same driver)\b"),
    CONSTRUCTOR: re.compile(r"\b(they|their|them|that team|this team|the same team|that constructor)\b"),
    "venue": re.compile(r"\b(that (race|circuit|track|grand prix|gp|event)|this (race|circuit|track)|"
                        r"the same (race|circuit|track|grand prix))\b"),
    "time": re.compile(r"\b(that (season|year)|this (season|year)|the same (season|year)|then)\b"),
}
MASKS = {
    "tag": {DRIVER: "[DRIVER]", CONSTRUCTOR: "[TEAM]", CIRCUIT: "[CIRCUIT]", GRAND_PRIX: "[GRAND PRIX]",
            "year": "[YEAR]", "range": "[YEARS]"},
    "word": {DRIVER: "the driver", CONSTRUCTOR: "the team", CIRCUIT: "the circuit", GRAND_PRIX: "the Grand Prix",
             "year": "that year", "range": "those years"},
}


_EXISTENTIAL = frozenset("is are was were will has have had be been a an any no".split())


def _there_is_a_place(tokens: list[Token]) -> bool:
    """"the most wins there" points at a place; "how many races were there" and "is there a record" do not."""
    for token in tokens:
        if token.norm != "there":
            continue
        before = tokens[token.index - 1].norm if token.index > 0 else ""
        after = tokens[token.index + 1].norm if token.index + 1 < len(tokens) else ""
        if before not in _EXISTENTIAL and after not in _EXISTENTIAL:
            return True
    return False


@dataclass
class Scan:
    message: str
    tokens: list[Token]
    mentions: list[Mention]
    time: TimeSlot
    features: dict
    anaphora: set[str]

    def spans(self) -> list[tuple[int, int, str]]:
        # A bare country ("Spain") is left as it is: "Is Alonso from Spain?" is not about a circuit.
        items = [(m.start, m.end, m.kind or DRIVER) for m in self.mentions
                 if not (m.chosen and all(c.match == "country" for c in m.chosen) and not m.race_name)]
        items += [span for span in self.time.spans]
        return sorted(items)

    def masked(self, style: str = "tag") -> str:
        """The message with every name and year replaced by a placeholder, so two questions that differ only in
        who or when they ask about read the same."""
        out, at = [], 0
        for start, end, kind in self.spans():
            if start < at:
                continue
            out.append(self.message[at:start])
            out.append(MASKS[style][kind])
            at = end
        out.append(self.message[at:])
        return re.sub(r"\s+", " ", "".join(out)).strip()

    def residual(self) -> list[str]:
        """The words left once names and years are taken out: what the message says ABOUT its entities."""
        spans = self.spans()
        return [t.norm for t in self.tokens if not any(start <= t.start < end for start, end, _ in spans)]

    def count(self, kind: str) -> int:
        """Distinct entities of one kind named in the message; an ambiguous name counts once."""
        seen = set()
        for m in self.mentions:
            if m.kind == kind:
                seen.add((m.chosen[0].id,) if m.resolved else ("?", normalize(m.text)))
        return len(seen)

    @property
    def evidence(self) -> str:
        """'strong' if the message names a driver, a team, a Grand Prix or a circuit by its own name; 'weak' if it
        only names a place that happens to have a circuit; 'none' otherwise."""
        level = "none"
        for m in self.mentions:
            if m.kind in (DRIVER, CONSTRUCTOR, GRAND_PRIX) or m.race_name:
                return "strong"
            if any(not c.weak for c in m.chosen):
                return "strong"
            level = "weak"
        return level


def scan(message: str, cache: dict | None = None, gaz: Gazetteer | None = None) -> Scan:
    """Find and resolve every name in ``message``. The cache is used only as context: its season narrows an
    ambiguous name when the message has no year of its own, and its open question lets "Michael" answer
    "Which Schumacher do you mean?"."""
    gaz = gaz or get_gazetteer()
    cache = cache or {}
    cached = cache.get("entities") or {}
    tokens = tokenize(message)
    time = parse_time(message, gaz.min_year, gaz.max_year)
    mentions = _find_mentions(message, tokens, time, gaz)

    years = time.years()
    if not years:
        cached_range = cached.get("year_range")
        years = set(cached.get("seasons") or [])
        if cached_range:
            years |= set(range(cached_range[0], cached_range[1] + 1))
    for mention in mentions:
        _resolve(mention, gaz, tokens, years)
    teams = [m.chosen[0].id for m in mentions if m.resolved and m.kind == CONSTRUCTOR]
    mates = [m.chosen[0].id for m in mentions if m.resolved and m.kind == DRIVER]
    for mention in mentions:
        if mention.ambiguous and any(c.kind == DRIVER for c in mention.chosen) and (teams or mates):
            _resolve(mention, gaz, tokens, years, teams, mates)

    if cache.get("pending"):
        mentions += _reply_mentions(message, tokens, cache["pending"], mentions, gaz, live=True)
    elif cache.get("options"):
        mentions += _reply_mentions(message, tokens, cache["options"], mentions, gaz, live=False)
    mentions.sort(key=lambda mention: mention.start)
    lowered = message.lower()
    anaphora = {slot for slot, pattern in _PRONOUNS.items() if pattern.search(lowered)}
    if _there_is_a_place(tokens):
        anaphora.add("venue")
    return Scan(message, tokens, mentions, time, parse_features(message), anaphora)


# ------------------------------------------------------------------------------------------------------------------
# Step 2: finalize

@dataclass
class Extraction:
    entities: dict                 # what the template should use (after the cache merge)
    params: dict                   # the template's parameters, named as milestone_3/graph/queries.py names them
    status: str                    # ok | ambiguous | missing | no_data
    clarification: str | None      # what to say to the user when status is not "ok"
    found: dict                    # what THIS message named, before the cache
    from_cache: list[str]          # slots reused from the cache
    ambiguous: list[dict]
    missing: list[str]
    not_found: list[dict]
    assumed: list[str]             # names taken without asking, corrected spellings
    ignored: list[str]             # things the user named that the template has no parameter for
    masked: str
    mentions: list[dict]

    def to_dict(self) -> dict:
        return dict(self.__dict__)


def _driver(gaz: Gazetteer, driver_id: int) -> dict:
    record = gaz.drivers[driver_id]
    return {"driverId": driver_id, "name": record["name"], "driverRef": record["driverRef"], "code": record["code"]}


def _constructor(gaz: Gazetteer, constructor_id: int) -> dict:
    record = gaz.constructors[constructor_id]
    return {"constructorId": constructor_id, "name": record["name"], "constructorRef": record["constructorRef"]}


def _circuit(gaz: Gazetteer, circuit_id: int) -> dict:
    record = gaz.circuits[circuit_id]
    return {"circuitId": circuit_id, "name": record["name"], "circuitRef": record["circuitRef"],
            "location": record["location"], "country": record["country"]}


def _option(gaz: Gazetteer, candidate: Candidate) -> dict:
    record = gaz.record(candidate.kind, candidate.id)
    return {"kind": candidate.kind, "id": candidate.id, "name": record["name"], "years": year_span(record)}


def _empty() -> dict:
    return {"drivers": [], "constructors": [], "circuits": [], "grand_prix": None, "races": [], "seasons": [],
            "year_range": None}


def _one_season(entities: dict) -> int | None:
    """The single season the message is about, or None. A range, or two years, is not one season."""
    if entities["year_range"] is None and len(entities["seasons"]) == 1:
        return entities["seasons"][0]
    if entities["year_range"] is None and not entities["seasons"] and len(entities["races"]) == 1:
        return entities["races"][0]["year"]          # a Grand Prix that was run once names its own year
    return None


def _resolve_races(entities: dict, gaz: Gazetteer) -> tuple[list[dict], list[dict]]:
    """Races named by (Grand Prix or circuit) + year. Returns (races, the ones the graph does not have)."""
    seasons, name, circuits = entities["seasons"], entities["grand_prix"], entities["circuits"]
    races, not_found = [], []
    if name:
        if seasons:
            for year in seasons:
                race = gaz.find_race(name, year)
                if race:
                    races.append(dict(race))
                else:
                    not_found.append({"slot": "race", "grand_prix": name, "year": year})
        elif entities["year_range"] is None and len(gaz.races_named(name)) == 1:
            races.append(dict(gaz.races_named(name)[0]))        # run once only: "70th Anniversary Grand Prix"
    elif len(circuits) == 1 and len(seasons) == 1:
        # Two races in one year at one circuit (Silverstone 2020) are both kept: the race template returns both.
        held = gaz.races_at(circuits[0]["circuitId"], seasons[0])
        races += [dict(race) for race in held]
        if not held and gaz.min_year <= seasons[0] <= gaz.max_year:
            not_found.append({"slot": "race", "circuit": circuits[0]["name"], "year": seasons[0]})
    return races, not_found


def _circuits_of(grand_prix: str, gaz: Gazetteer) -> list[tuple[int, int]]:
    """The circuits that have held this Grand Prix, as (circuitId, races held), most races first."""
    counts: dict[int, int] = {}
    for race in gaz.races_named(grand_prix):
        counts[race["circuitId"]] = counts.get(race["circuitId"], 0) + 1
    return sorted(counts.items(), key=lambda item: -item[1])


def _satisfied(slot: str, entities: dict) -> bool:
    return {
        "driver": len(entities["drivers"]) >= 1,
        "driver2": len(entities["drivers"]) >= 2,
        "constructor": len(entities["constructors"]) >= 1,
        # A Grand Prix name counts: with its year it names the race, and so the circuit.
        "circuit": bool(entities["circuits"]) or bool(entities["races"]) or bool(entities["grand_prix"]),
        "season": _one_season(entities) is not None,
    }[slot]


_ASK = {
    "driver": "Which driver do you mean?",
    "constructor": "Which team do you mean?",
    "circuit": "Which circuit do you mean?",
}


def _ask_missing(missing: list[str], entities: dict) -> str:
    slot = missing[0]
    if slot == "driver2":
        if entities["drivers"]:
            return f"Who should I compare {entities['drivers'][0]['name']} with?"
        return "Which two drivers should I compare?"
    if slot == "season":
        if entities["year_range"]:
            first, last = entities["year_range"]
            return f"I can look at one season at a time. Which season between {first} and {last} do you mean?"
        if len(entities["seasons"]) > 1:
            return f"I can look at one season at a time. Which do you mean: {human_join([str(year) for year in entities['seasons']])}?"
        venue = entities["grand_prix"] or (entities["circuits"][0]["name"] if entities["circuits"] else None)
        if venue and "circuit" not in missing:
            return f"Which year do you mean for {venue}?"
        return "Which season do you mean?"
    return _ASK[slot]


def _ask_ambiguous(question: dict) -> str:
    options = [f"{o['name']} ({o['years']})" if o["years"] else o["name"] for o in question["candidates"]]
    kinds = {o["kind"] for o in question["candidates"]}
    if question.get("hosts"):
        return (f"The {question['mention']} has been held at {len(options)} circuits: {human_join(options)}. "
                f"Which circuit do you mean?")
    if len(kinds) > 1:
        options = [text if o["kind"] != CONSTRUCTOR else f"the {o['name']} team ({o['years']})"
                   for text, o in zip(options, question["candidates"])]
    return f"Which \"{question['mention']}\" do you mean: {human_join(options)}?"


def _ask_not_found(item: dict, gaz: Gazetteer) -> str:
    if item["slot"] == "season":
        return (f"The knowledge graph has no data for {item['year']}. It covers the {gaz.min_year} to "
                f"{gaz.max_year} seasons.")
    if item["slot"] == "pit_stops":
        return (f"The knowledge graph has pit-stop data from {I.PIT_STOPS_FROM} onwards, so there is none for "
                f"{item['year']}.")
    if "grand_prix" in item:
        return f"The knowledge graph has no {item['year']} {item['grand_prix']}."
    return f"The knowledge graph has no race at {item['circuit']} in {item['year']}."


def _years_text(entities: dict) -> str:
    if entities["year_range"]:
        return f"the years {entities['year_range'][0]} to {entities['year_range'][1]}"
    return human_join([str(year) for year in entities["seasons"]], "and")


def finalize(scanned: Scan, intent: str | None = None, cache: dict | None = None, followup: bool = False,
             gaz: Gazetteer | None = None) -> Extraction:
    """Turn a scan into the entities to use.

    ``followup`` says the message did not name a new intent ("And in 2020?"): the cached entities are kept and only
    the slots this message names are replaced. Otherwise the message stands on its own, and the cache only fills a
    slot the template REQUIRES and the message left out ("How many points did he score in 2019?").
    """
    gaz = gaz or get_gazetteer()
    cached = (cache or {}).get("entities") or _empty()
    known = intent in I.BY_LABEL
    uses = I.BY_LABEL[intent].uses if known else frozenset({"driver", "constructor", "circuit", "time"})
    required = I.needs(intent)

    # ---- what this message names ----
    found = _empty()
    named: set[str] = set()                    # slots the message speaks about, resolved or not
    questions: list[dict] = []
    assumed: list[str] = []
    for mention in scanned.mentions:
        slot = {DRIVER: "drivers", CONSTRUCTOR: "constructors", CIRCUIT: "circuits", GRAND_PRIX: "grand_prix"}[mention.kind]
        named.add(slot)
        if mention.note:
            assumed.append(mention.note)
        if mention.ambiguous:
            questions.append({"slot": "constructor" if mention.kind == CONSTRUCTOR else KIND_LABEL[mention.kind],
                              "kind": mention.kind, "mention": mention.text,
                              "candidates": [_option(gaz, c) for c in mention.chosen]})
            continue
        chosen = mention.chosen[0]
        if chosen.kind == DRIVER and chosen.id not in [d["driverId"] for d in found["drivers"]]:
            found["drivers"].append(_driver(gaz, chosen.id))
        elif chosen.kind == CONSTRUCTOR and chosen.id not in [c["constructorId"] for c in found["constructors"]]:
            found["constructors"].append(_constructor(gaz, chosen.id))
        elif chosen.kind == CIRCUIT and chosen.id not in [c["circuitId"] for c in found["circuits"]]:
            found["circuits"].append(_circuit(gaz, chosen.id))
        elif chosen.kind == GRAND_PRIX:
            found["grand_prix"] = chosen.id
    if scanned.time:
        named.add("time")
        found["seasons"], found["year_range"] = list(scanned.time.seasons), (
            list(scanned.time.year_range) if scanned.time.year_range else None)
    venue_named = "circuits" in named or "grand_prix" in named

    # ---- merge with the cache ----
    entities = {key: (list(value) if isinstance(value, list) else value) for key, value in found.items()}
    from_cache: list[str] = []

    def reuse(slot: str) -> None:
        if slot == "venue":
            if not venue_named and (cached["circuits"] or cached["grand_prix"]):
                entities["circuits"], entities["grand_prix"] = list(cached["circuits"]), cached["grand_prix"]
                from_cache.append("venue")
        elif slot == "time":
            if "time" not in named and (cached["seasons"] or cached["year_range"]):
                entities["seasons"], entities["year_range"] = list(cached["seasons"]), cached["year_range"]
                from_cache.append("time")
        elif slot not in named and cached[slot]:
            entities[slot] = list(cached[slot])
            from_cache.append(slot)

    if followup:
        for slot in ("drivers", "constructors", "venue", "time"):
            reuse(slot)
        # "Norris vs Ricciardo" then "what about Sainz?": the first driver stays, the second is replaced.
        if intent == I.TEAMMATE_HEAD_TO_HEAD and len(found["drivers"]) == 1 and len(cached["drivers"]) >= 2 and not any(
                q["kind"] == DRIVER for q in questions):
            keep = [d for d in cached["drivers"] if d["driverId"] != found["drivers"][0]["driverId"]][:1]
            entities["drivers"] = keep + found["drivers"]
            from_cache.append("drivers")
    else:
        if DRIVER in scanned.anaphora:
            reuse("drivers")
        if CONSTRUCTOR in scanned.anaphora and not entities["drivers"]:
            reuse("constructors")
        if "venue" in scanned.anaphora:
            reuse("venue")
        if "time" in scanned.anaphora:
            reuse("time")

    def settle() -> tuple[list[dict], list[str]]:
        entities["races"], not_found = _resolve_races(entities, gaz)
        return not_found, [slot for slot in required if not _satisfied(slot, entities)]

    not_found, missing = settle()
    if missing and not followup:
        # A required slot the message left out is taken from the cache: "How many points did he score in 2019?"
        wanted = {"driver": "drivers", "driver2": "drivers", "constructor": "constructors", "circuit": "venue",
                  "season": "time"}
        before = len(from_cache)
        for slot in missing:
            if slot == "driver2" and len(found["drivers"]) == 1 and cached["drivers"] and "drivers" in named:
                other = [d for d in cached["drivers"] if d["driverId"] != found["drivers"][0]["driverId"]][:1]
                if other and not any(q["kind"] == DRIVER for q in questions):
                    entities["drivers"] = other + found["drivers"]
                    from_cache.append("drivers")
            elif wanted[slot] not in from_cache:
                reuse(wanted[slot])
        if len(from_cache) > before:
            not_found, missing = settle()

    # ---- a Grand Prix named without a year, for a template that wants the circuit ----
    # "Hamilton at the British Grand Prix" means the place. One circuit, or one that held nearly all of them, is
    # taken (and reported); otherwise the user is asked which circuit.
    if (known and "circuit" in required and "season" not in required and entities["grand_prix"]
            and not entities["circuits"] and not entities["races"]):
        hosts = _circuits_of(entities["grand_prix"], gaz)
        floor, share = DOMINANCE[CIRCUIT]
        if len(hosts) == 1 or (len(hosts) > 1 and hosts[0][1] >= floor and hosts[1][1] <= share * hosts[0][1]):
            entities["circuits"] = [_circuit(gaz, hosts[0][0])]
            if len(hosts) > 1:
                assumed.append(f"the {entities['grand_prix']} has been held at {len(hosts)} circuits; "
                               f"{entities['circuits'][0]['name']} was taken because it held {hosts[0][1]} of them")
        elif hosts:
            questions.append({"slot": "circuit", "kind": CIRCUIT, "mention": entities["grand_prix"], "hosts": True,
                              "candidates": [_option(gaz, Candidate(CIRCUIT, circuit_id, "name"))
                                             for circuit_id, _ in hosts]})

    # ---- seasons the data does not have ----
    for year in entities["seasons"]:
        if not gaz.min_year <= year <= gaz.max_year:
            not_found.append({"slot": "season", "year": year})
    season = _one_season(entities)
    if intent == I.DRIVER_PITSTOPS and season is not None and gaz.min_year <= season < I.PIT_STOPS_FROM:
        not_found.append({"slot": "pit_stops", "year": season})

    # ---- what still needs asking ----
    relevant = {DRIVER: "driver" in uses, CONSTRUCTOR: "constructor" in uses, CIRCUIT: "circuit" in uses,
                GRAND_PRIX: "circuit" in uses}
    ambiguous = [q for q in questions if any(relevant.get(o["kind"], False) for o in q["candidates"])]
    # A slot whose name is ambiguous is not "missing": the user named it, we just do not know which one yet.
    asked = {q["slot"] for q in ambiguous}
    season_unknown = any(n["slot"] in ("season", "pit_stops") for n in not_found)
    missing = [slot for slot in missing if not ({slot, slot.rstrip("2")} & asked)
               and not (slot == "season" and season_unknown)]
    race_matters = "circuit" in uses and "time" in uses          # the race template and the prediction view

    if intent == I.OUT_OF_SCOPE:
        status, clarification = "ok", None
    elif ambiguous:
        status, clarification = "ambiguous", _ask_ambiguous(ambiguous[0])
    elif season_unknown and "time" in uses:
        status, clarification = "no_data", _ask_not_found(
            next(n for n in not_found if n["slot"] in ("season", "pit_stops")), gaz)
    elif not_found and not missing and race_matters:
        status, clarification = "no_data", _ask_not_found(not_found[0], gaz)
    elif missing:
        status, clarification = "missing", _ask_missing(missing, entities)
    else:
        status, clarification = "ok", None

    # ---- what the template cannot use ----
    ignored: list[str] = []
    if known and intent != I.OUT_OF_SCOPE and "time" in named and "time" not in uses:
        ignored.append(f"{_years_text(found)}: the {intent} template covers every season and cannot be limited to "
                       f"a period")

    features = dict(scanned.features)
    if intent == I.PODIUM_PREDICTION or (intent is None and features):
        if entities["races"]:
            features.setdefault("year", entities["races"][0]["year"])
        elif len(entities["seasons"]) == 1:
            features.setdefault("year", entities["seasons"][0])
        entities["features"] = features

    return Extraction(
        entities=entities, params=_params(entities, intent), status=status, clarification=clarification, found=found,
        from_cache=sorted(set(from_cache)), ambiguous=ambiguous, missing=missing, not_found=not_found,
        assumed=assumed, ignored=ignored, masked=scanned.masked("tag"),
        mentions=[{"text": m.text, "start": m.start, "end": m.end, "kind": m.kind, "how": m.how,
                   "resolved": m.resolved} for m in scanned.mentions],
    )


PARAMETERS = ("driver_id", "driver_a", "driver_b", "constructor_id", "circuit_id", "year")


def _params(entities: dict, intent: str | None = None) -> dict:
    """The template parameters, under the names the templates use (milestone_3/graph/queries.py).

    For a template intent only that template's parameters are returned, so the dict can be handed to
    ``run_template(intent, params)`` as it is; a value that could not be resolved is None. Every value is an int
    taken from the gazetteer or parsed as a year: the user's text itself never becomes a parameter."""
    drivers, constructors = entities["drivers"], entities["constructors"]
    circuits, races = entities["circuits"], entities["races"]
    values = {
        "driver_id": drivers[0]["driverId"] if drivers else None,
        "driver_a": drivers[0]["driverId"] if drivers else None,
        "driver_b": drivers[1]["driverId"] if len(drivers) > 1 else None,
        "constructor_id": constructors[0]["constructorId"] if constructors else None,
        "circuit_id": circuits[0]["circuitId"] if circuits else races[0]["circuitId"] if races else None,
        "year": _one_season(entities),
    }
    wanted = I.BY_LABEL[intent].params if intent in I.TEMPLATE_INTENTS else PARAMETERS
    return {name: values[name] for name in wanted}


def extract(message: str, intent: str | None = None, cache: dict | None = None, followup: bool = False) -> Extraction:
    """Extract the entities of ``message`` for ``intent``.

    ``cache`` is the session cache returned by the previous turn (``{"intent": ..., "entities": ..., "pending": ...}``)
    or None. With ``intent=None`` nothing is required, so nothing is reported missing.
    """
    return finalize(scan(message, cache), intent, cache, followup)
