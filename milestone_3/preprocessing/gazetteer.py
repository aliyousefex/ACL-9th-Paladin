"""The gazetteer: every name the assistant can recognise, built from the Milestone 2 CSV files.

Those are the same files ``milestone_2/Create_kg.py`` loads into Neo4j, so every id returned here (driverId,
constructorId, circuitId, raceId) is the id of a node in the knowledge graph. Nothing here needs a running database,
and nothing here changes the graph.

A *surface* is one normalised way of writing a name ("hamilton", "lewis hamilton", "redbull", "monte carlo").
The index maps each surface to the candidates it can mean. One surface can have several candidates ("schumacher"
has three drivers, "williams" has a constructor and a driver); choosing between them is the extractor's job.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import pandas as pd

from .text import normalize

DATA_DIR = Path(__file__).resolve().parents[2] / "milestone_2"

DRIVER, CONSTRUCTOR, CIRCUIT, GRAND_PRIX = "driver", "constructor", "circuit", "grand_prix"

# How freely a single-word surface may match.
FREE = 0       # any spelling, any case: "hamilton", "redbull"
CAPITAL = 1    # only when typed with a capital letter and not as the first word: "Hill", "Hunt", "Jordan"
BLOCKED = 2    # never on its own; the full name is needed: "May" (Michael May), "Driver" (Paddy Driver)

# Surnames and team names that are also everyday words. Without this list "which driver won in May" would find
# Paddy Driver and Michael May, and "top speed" would find Scott Speed.
BLOCKED_WORDS = frozenset("""
    driver said may march south life re bar era ram token
    george james lewis lucas martin oliver scott simon ryan duncan bernard jean gene duke
    england ireland holland
""".split())
CAPITAL_WORDS = frozenset("""
    speed pace force cross mass love lovely ball green stuck miles hall fry hart rose ward reed sharp grim gaze
    banks gamble palm pic pon ide lang lees marr marsh hill hunt bell brown moss jones taylor wilson walker miller
    piper ruby webb herbert warwick button brooks clark fisher bailey barber arnold ashley bryan carter davis
    davies evans harris holmes kelly morgan murray owen peters turner adams stevens sutton sherman phillips
    langley olson dunn rae shannon ewing milano elder cooper moore watson martini craft cannon drake gould
    cade daly keller parkes rhodes thorne penske hobbs irwin larson linden mackey magee
    wolf shadow spirit eagle arrows virgin pacific jordan lola onyx boro maki alta lec ats
    kent charade
    lawrence jackson johnson thompson robinson campbell collins chapman gardner parsons crawford richardson
    nicholson williamson burgess freeland fairman prophet seaman trimmer walters
""".split())

# Short names people actually use. Each maps to a driverRef.
DRIVER_NICKNAMES = {
    "lewis": "hamilton", "max": "max_verstappen", "checo": "perez", "seb": "vettel", "kimi": "raikkonen",
    "lando": "norris", "schumi": "michael_schumacher", "danny ric": "ricciardo", "kmag": "kevin_magnussen",
    "montoya": "montoya", "jpm": "montoya", "hulk": "hulkenberg",
}
NICKNAME_LEVEL = {"lewis": CAPITAL, "max": CAPITAL, "seb": CAPITAL, "hulk": CAPITAL, "jpm": CAPITAL}

# Team aliases by constructorRef: sponsor names, compact spellings, abbreviations.
CONSTRUCTOR_ALIASES = {
    "mercedes": ["mercedes amg", "mercedes amg petronas", "mercedesamg", "merc", "mercs", "silver arrows",
                 "mercedes benz", "mercedes gp", "mercedes f1"],
    "red_bull": ["redbull", "red bull racing", "redbull racing", "rbr", "oracle red bull", "oracle red bull racing",
                 "red bulls"],
    "ferrari": ["scuderia ferrari", "scuderia", "the scuderia"],
    "mclaren": ["mclaren f1", "mclaren mercedes", "mclaren honda", "mclaren racing", "maclaren"],
    "aston_martin": ["aston", "amr", "aston martin f1", "aston martin aramco"],
    "alpine": ["alpine", "alpine f1", "bwt alpine"],
    "alphatauri": ["alpha tauri", "scuderia alphatauri", "scuderia alpha tauri"],
    "rb": ["rb", "racing bulls", "visa cash app rb", "vcarb", "visa rb"],
    "toro_rosso": ["torro rosso", "tororosso", "str", "scuderia toro rosso"],
    "haas": ["haas", "haas f1"],
    "alfa": ["alfa", "alfa romeo racing", "alfa romeo sauber"],
    "sauber": ["kick sauber", "stake", "stake f1", "sauber f1"],
    "williams": ["williams racing", "williams f1", "williams martini"],
    "racing_point": ["racingpoint", "rp"],
    "force_india": ["forceindia", "sahara force india"],
    "renault": ["renault f1", "renault sport"],
    "lotus_f1": ["lotus f1 team", "lotus renault"],
    "team_lotus": ["team lotus", "lotus"],
    "lotus_racing": ["lotus racing"],
    "brawn": ["brawn gp", "brawngp"],
    "bmw_sauber": ["bmwsauber"],
    "manor": ["manor", "manor racing"],
    "hrt": ["hispania", "hispania racing"],
    "virgin": ["virgin racing"],
    "bar": ["british american racing", "bar honda"],
    "super_aguri": ["superaguri", "aguri"],
    "jaguar": ["jaguar racing"],
    "toyota": ["toyota racing", "toyota f1"],
    "honda": ["honda racing", "honda f1"],
    "benetton": ["benetton ford", "benetton renault"],
    "jordan": ["jordan grand prix"],
    "leyton": ["leyton house"],
}
CONSTRUCTOR_SUFFIXES = (" f1 team", " f1", " racing", " team")

# Circuit aliases by circuitRef, for names the CSV columns do not already give.
CIRCUIT_ALIASES = {
    "spa": ["spa francorchamps", "francorchamps"],
    "americas": ["cota", "circuit of the americas", "austin texas"],
    "catalunya": ["barcelona", "barcelona catalunya", "montmelo", "circuit de catalunya"],
    "red_bull_ring": ["a1 ring", "osterreichring", "spielberg"],
    "ricard": ["paul ricard", "le castellet"],
    "rodriguez": ["hermanos rodriguez", "mexico city"],
    "villeneuve": ["circuit gilles villeneuve", "montreal", "ile notre dame"],
    "interlagos": ["interlagos", "sao paulo"],
    "losail": ["lusail", "losail"],
    "yas_marina": ["yas marina", "yas island"],
    "marina_bay": ["marina bay"],
    "albert_park": ["albert park", "melbourne"],
    "imola": ["imola", "enzo e dino ferrari"],
    "indianapolis": ["indy", "indianapolis"],
    "las_vegas": ["caesars palace"],
    "vegas": ["las vegas strip"],
    "hockenheimring": ["hockenheim"],
    "nurburgring": ["nurburgring", "nurburg", "nordschleife"],
    "portimao": ["portimao", "algarve"],
    "monaco": ["monte carlo", "montecarlo"],
    "istanbul": ["istanbul park"],
    "jacarepagua": ["jacarepagua", "rio de janeiro", "rio"],
    "silverstone": ["silverstone"],
    "zandvoort": ["zandvoort"],
    "galvez": ["buenos aires"],
}
COUNTRY_SYNONYMS = {
    "uk": ["uk", "united kingdom", "britain", "great britain"],
    "usa": ["usa", "united states", "united states of america", "america"],
    "united states": ["usa", "united states", "united states of america", "america"],
    "uae": ["uae", "united arab emirates"],
    "korea": ["korea", "south korea"],
    "netherlands": ["netherlands"],
}
# Words dropped from the ends of a circuit's official name to get the short name people use.
CIRCUIT_GENERIC = frozenset("""
    circuit circuito international internacional internazionale autodromo autodrome autodrom grand prix street
    speedway raceway motor de di do da del of the nazionale city
""".split())

# Grand Prix names that changed while the event stayed the same; tried when the asked-for year has no such name.
GP_EQUIVALENT = {
    "mexican grand prix": "mexico city grand prix", "mexico city grand prix": "mexican grand prix",
    "brazilian grand prix": "sao paulo grand prix", "sao paulo grand prix": "brazilian grand prix",
}
GP_ALIASES = {
    "united states grand prix": ["us grand prix", "us gp", "usa grand prix", "usa gp", "american grand prix",
                                 "american gp"],
    "indianapolis 500": ["indy 500"],
    "70th anniversary grand prix": ["70th anniversary gp", "anniversary grand prix"],
    "emilia romagna grand prix": ["imola grand prix", "imola gp"],
    "saudi arabian grand prix": ["saudi grand prix", "saudi gp", "saudi arabia grand prix", "saudi arabia gp"],
}


@dataclass(frozen=True)
class Candidate:
    kind: str            # driver | constructor | circuit | grand_prix
    id: object           # driverId / constructorId / circuitId (int), or the official Grand Prix name (str)
    match: str           # how the surface relates to the entity: full, surname, alias, code, name, location, country
    level: int = FREE
    weak: bool = False   # a place name: on its own it does not show the message is about Formula 1


@dataclass
class Gazetteer:
    drivers: dict[int, dict] = field(default_factory=dict)
    constructors: dict[int, dict] = field(default_factory=dict)
    circuits: dict[int, dict] = field(default_factory=dict)
    races: dict[int, dict] = field(default_factory=dict)
    index: dict[str, list[Candidate]] = field(default_factory=dict)
    codes: dict[str, list[Candidate]] = field(default_factory=dict)
    race_by_name_year: dict[tuple[str, int], dict] = field(default_factory=dict)
    races_by_circuit_year: dict[tuple[int, int], list[dict]] = field(default_factory=dict)
    races_by_name: dict[str, list[dict]] = field(default_factory=dict)
    fuzzy_keys: dict[str, list[Candidate]] = field(default_factory=dict)
    max_tokens: int = 1
    min_year: int = 1950
    max_year: int = 2024

    # ---- lookups used by the extractor ----

    def record(self, kind: str, entity_id) -> dict:
        if kind == DRIVER:
            return self.drivers[entity_id]
        if kind == CONSTRUCTOR:
            return self.constructors[entity_id]
        if kind == CIRCUIT:
            return self.circuits[entity_id]
        return {"name": entity_id}

    def find_race(self, gp_name: str, year: int) -> dict | None:
        key = normalize(gp_name)
        race = self.race_by_name_year.get((key, year))
        if race is None and key in GP_EQUIVALENT:
            race = self.race_by_name_year.get((GP_EQUIVALENT[key], year))
        return race

    def races_at(self, circuit_id: int, year: int) -> list[dict]:
        return self.races_by_circuit_year.get((circuit_id, year), [])

    def races_named(self, gp_name: str) -> list[dict]:
        return self.races_by_name.get(normalize(gp_name), [])

    # ---- building ----

    def _add(self, surface: str, candidate: Candidate) -> None:
        surface = normalize(surface)
        if not surface:
            return
        bucket = self.index.setdefault(surface, [])
        for existing in bucket:
            if existing.kind == candidate.kind and existing.id == candidate.id:
                return                      # the first way a surface was added wins ("full" before "alias")
        bucket.append(candidate)
        self.max_tokens = max(self.max_tokens, surface.count(" ") + 1)


def _level(surface: str) -> int:
    if " " in surface:
        return FREE
    if surface in BLOCKED_WORDS:
        return BLOCKED
    if surface in CAPITAL_WORDS or len(surface) <= 2:
        return CAPITAL
    return FREE


def _read(name: str, data_dir: Path) -> pd.DataFrame:
    table = pd.read_csv(data_dir / f"{name}.csv", dtype=str, keep_default_na=False, na_values=["\\N", ""],
                        encoding="utf-8-sig")
    table.columns = [column.strip() for column in table.columns]
    return table


def _text(value) -> str | None:
    return None if pd.isna(value) else str(value)


def build_gazetteer(data_dir: Path | str = DATA_DIR) -> Gazetteer:
    data_dir = Path(data_dir)
    gaz = Gazetteer()

    races = _read("races", data_dir)
    races["raceId"] = races["raceId"].astype(int)
    races["year"] = races["year"].astype(int)
    races["circuitId"] = races["circuitId"].astype(int)
    results = _read("results", data_dir)[["raceId", "driverId", "constructorId"]].astype(int)
    results = results.merge(races[["raceId", "year"]], on="raceId")
    gaz.min_year, gaz.max_year = int(races["year"].min()), int(races["year"].max())

    # ---- drivers ----
    driver_years = results.groupby("driverId")["year"].agg(lambda s: frozenset(s))
    driver_entries = results.groupby("driverId").size()
    driver_teams: dict[int, dict[int, set[int]]] = {}
    for driver_id, constructor_id, year in results[["driverId", "constructorId", "year"]].drop_duplicates().itertuples(index=False):
        driver_teams.setdefault(driver_id, {}).setdefault(constructor_id, set()).add(year)

    ref_to_driver: dict[str, int] = {}
    drivers = _read("drivers", data_dir)
    for row in drivers.itertuples():
        driver_id = int(row.driverId)
        years = driver_years.get(driver_id, frozenset())
        gaz.drivers[driver_id] = {
            "driverId": driver_id, "name": f"{row.forename} {row.surname}", "forename": row.forename,
            "surname": row.surname, "code": _text(row.code), "driverRef": row.driverRef,
            "nationality": _text(row.nationality), "dob": _text(row.dob),
            "entries": int(driver_entries.get(driver_id, 0)), "years": years,
            "first_year": min(years) if years else None, "last_year": max(years) if years else None,
            "teams": driver_teams.get(driver_id, {}),
        }
        ref_to_driver[row.driverRef] = driver_id

    for driver_id, rec in gaz.drivers.items():
        surname = normalize(rec["surname"])
        gaz._add(f"{rec['forename']} {rec['surname']}", Candidate(DRIVER, driver_id, "full"))
        gaz._add(surname, Candidate(DRIVER, driver_id, "surname", _level(surname)))
        ref = normalize(rec["driverRef"].replace("_", " "))       # "max_verstappen", "raikkonen"
        gaz._add(ref, Candidate(DRIVER, driver_id, "full" if " " in ref else "surname", _level(ref)))
        parts = surname.split()
        if len(parts) > 1:
            gaz._add("".join(parts), Candidate(DRIVER, driver_id, "surname"))            # "dambrosio", "devries"
            gaz._add(f"{normalize(rec['forename'])} {''.join(parts)}", Candidate(DRIVER, driver_id, "full"))
            if len(parts[-1]) >= 5 and parts[-1] not in {"jones", "parker", "fraser", "evans", "brown", "taylor",
                                                         "rossi", "gavin"}:
                gaz._add(parts[-1], Candidate(DRIVER, driver_id, "surname", _level(parts[-1])))  # "vries", "montoya"
        if rec["code"]:
            gaz.codes.setdefault(rec["code"].upper(), []).append(Candidate(DRIVER, driver_id, "code"))
    for nickname, ref in DRIVER_NICKNAMES.items():
        if ref in ref_to_driver:
            gaz._add(nickname, Candidate(DRIVER, ref_to_driver[ref], "alias", NICKNAME_LEVEL.get(nickname, FREE)))

    # ---- constructors ----
    constructor_years = results.groupby("constructorId")["year"].agg(lambda s: frozenset(s))
    constructor_entries = results.groupby("constructorId").size()
    ref_to_constructor: dict[str, int] = {}
    for row in _read("constructors", data_dir).itertuples():
        constructor_id = int(row.constructorId)
        years = constructor_years.get(constructor_id, frozenset())
        gaz.constructors[constructor_id] = {
            "constructorId": constructor_id, "name": row.name, "constructorRef": row.constructorRef,
            "nationality": _text(row.nationality), "entries": int(constructor_entries.get(constructor_id, 0)),
            "years": years, "first_year": min(years) if years else None, "last_year": max(years) if years else None,
        }
        ref_to_constructor[row.constructorRef] = constructor_id
        name = normalize(row.name)
        gaz._add(name, Candidate(CONSTRUCTOR, constructor_id, "name", _level(name)))
        if " " in name:
            gaz._add(name.replace(" ", ""), Candidate(CONSTRUCTOR, constructor_id, "alias"))   # "redbull", "astonmartin"
        for suffix in CONSTRUCTOR_SUFFIXES:
            if name.endswith(suffix) and len(name) > len(suffix) + 2:
                short = name[: -len(suffix)]
                gaz._add(short, Candidate(CONSTRUCTOR, constructor_id, "alias", _level(short)))
    for ref, aliases in CONSTRUCTOR_ALIASES.items():
        if ref in ref_to_constructor:
            for alias in aliases:
                alias = normalize(alias)
                gaz._add(alias, Candidate(CONSTRUCTOR, ref_to_constructor[ref], "alias", _level(alias)))

    # ---- circuits ----
    circuit_years = races.groupby("circuitId")["year"].agg(lambda s: frozenset(s))
    circuit_races = races.groupby("circuitId").size()
    ref_to_circuit: dict[str, int] = {}
    by_country: dict[str, list[int]] = {}
    circuits = _read("circuits", data_dir)
    for row in circuits.itertuples():
        circuit_id = int(row.circuitId)
        years = circuit_years.get(circuit_id, frozenset())
        gaz.circuits[circuit_id] = {
            "circuitId": circuit_id, "name": row.name, "circuitRef": row.circuitRef, "location": row.location,
            "country": row.country, "entries": int(circuit_races.get(circuit_id, 0)), "years": years,
            "first_year": min(years) if years else None, "last_year": max(years) if years else None,
        }
        ref_to_circuit[row.circuitRef] = circuit_id
        by_country.setdefault(normalize(row.country), []).append(circuit_id)

    taken = set(gaz.index)   # driver and constructor surfaces already in the index
    for circuit_id, rec in gaz.circuits.items():
        name = normalize(rec["name"])
        gaz._add(name, Candidate(CIRCUIT, circuit_id, "name"))
        words = name.split()
        while words and words[0] in CIRCUIT_GENERIC:
            words.pop(0)
        while words and words[-1] in CIRCUIT_GENERIC:
            words.pop()
        short = " ".join(words)
        if short and short != name and short not in taken:
            gaz._add(short, Candidate(CIRCUIT, circuit_id, "name", _level(short)))
        ref = normalize(rec["circuitRef"].replace("_", " "))
        if ref not in taken:                                   # skips "villeneuve", "rodriguez", "galvez", "george"
            gaz._add(ref, Candidate(CIRCUIT, circuit_id, "name", _level(ref)))
        location = normalize(rec["location"])
        gaz._add(location, Candidate(CIRCUIT, circuit_id, "location", _level(location), weak=True))
    for ref, aliases in CIRCUIT_ALIASES.items():
        if ref in ref_to_circuit:
            for alias in aliases:
                gaz._add(alias, Candidate(CIRCUIT, ref_to_circuit[ref], "alias", weak=True))
    for country, circuit_ids in by_country.items():
        for surface in COUNTRY_SYNONYMS.get(country, [country]):
            for circuit_id in circuit_ids:
                gaz._add(surface, Candidate(CIRCUIT, circuit_id, "country", _level(normalize(surface)), weak=True))

    # ---- races and Grand Prix names ----
    for row in races.itertuples():
        race = {"raceId": int(row.raceId), "name": row.name, "year": int(row.year), "round": int(row.round),
                "date": _text(row.date), "circuitId": int(row.circuitId)}
        gaz.races[race["raceId"]] = race
        key = normalize(row.name)
        gaz.race_by_name_year[(key, race["year"])] = race
        gaz.races_by_circuit_year.setdefault((race["circuitId"], race["year"]), []).append(race)
        gaz.races_by_name.setdefault(key, []).append(race)
    for key, named in gaz.races_by_name.items():
        official = named[0]["name"]
        gaz._add(key, Candidate(GRAND_PRIX, official, "name"))
        if key.endswith(" grand prix"):
            gaz._add(key[: -len("grand prix")] + "gp", Candidate(GRAND_PRIX, official, "name"))
        for alias in GP_ALIASES.get(key, []):
            gaz._add(alias, Candidate(GRAND_PRIX, official, "alias"))

    # ---- spellings worth correcting: one-word names of entities people actually ask about ----
    for surface, candidates in gaz.index.items():
        if " " in surface or len(surface) < 5 or not surface.isalpha():
            continue
        keep = [c for c in candidates if c.level == FREE and c.kind != GRAND_PRIX and c.match != "country"
                and gaz.record(c.kind, c.id)["entries"] >= {DRIVER: 30, CONSTRUCTOR: 100, CIRCUIT: 5}[c.kind]]
        if keep:
            gaz.fuzzy_keys[surface] = keep
    return gaz


@lru_cache(maxsize=1)
def get_gazetteer() -> Gazetteer:
    """The gazetteer for the Milestone 2 files, built once per process (about half a second)."""
    return build_gazetteer(DATA_DIR)


def year_span(record: dict) -> str:
    """'1991-2012' or '2021' for a driver, team or circuit record; '' when it never raced."""
    first, last = record.get("first_year"), record.get("last_year")
    if first is None:
        return ""
    return str(first) if first == last else f"{first}-{last}"
