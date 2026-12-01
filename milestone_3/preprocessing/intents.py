"""The intent catalogue: one intent per Cypher template, plus podium prediction and out of scope.

The ten in-scope labels are exactly the keys of ``TEMPLATES`` in ``milestone_3/graph/queries.py`` (Member 2), so
``run_template(intent, params)`` can be called with what this stage returns. A test checks that the two stay equal.

For each intent this file holds:

    needs      the entity slots the template cannot run without (a missing one is asked for)
    uses       the entity kinds the template has a parameter for (an ambiguous name of any other kind is ignored,
               and a year or team the template cannot filter on is reported back as ignored)
    examples   the example phrasings the embedding classifier is built from

Slots used in ``needs``:
    driver       one resolved driver            driver2     two resolved drivers
    constructor  one resolved team              circuit     one resolved circuit
    season       exactly one year (a Grand Prix name with its year counts)

The example phrasings are the classifiers' "training" material. The labelled sets in ``milestone_3/data`` are
phrased differently on purpose and must never be copied here.
"""

from __future__ import annotations

from dataclasses import dataclass, field

DRIVER_CAREER_SUMMARY = "driver_career_summary"
DRIVER_RACE_HISTORY = "driver_race_history"
DRIVER_AT_CIRCUIT = "driver_at_circuit"
TEAMMATE_HEAD_TO_HEAD = "teammate_head_to_head"
CIRCUIT_WINNERS = "circuit_winners"
RACE_RESULT = "race_result"
CONSTRUCTOR_SEASON = "constructor_season"
DRIVER_PITSTOPS = "driver_pitstops"
SEASON_STANDINGS = "season_standings"
DRIVER_DNF_REASONS = "driver_dnf_reasons"
PODIUM_PREDICTION = "podium_prediction"
OUT_OF_SCOPE = "out_of_scope"

PIT_STOPS_FROM = 2011      # the first season with pit-stop rows in the graph


@dataclass(frozen=True)
class Intent:
    label: str
    title: str
    description: str                     # what the template returns, so what the intent can answer
    needs: tuple[str, ...] = ()
    uses: frozenset[str] = frozenset()   # of: driver, constructor, circuit, time
    examples: tuple[str, ...] = field(default=())
    params: tuple[str, ...] = ()         # the parameters of the Cypher template, as queries.py names them


INTENTS: tuple[Intent, ...] = (
    Intent(
        DRIVER_CAREER_SUMMARY, "Driver career summary",
        "One driver's whole career: races, wins, podiums, points, the teams driven for and the seasons raced.",
        ("driver",), frozenset({"driver"}),
        (
            "How many races has Alonso won in his career?",
            "How many career podiums does Raikkonen have?",
            "Number of races Button started in his career",
            "Which teams has Alonso driven for?",
            "When did Hamilton make his Formula 1 debut?",
            "How many seasons did Button race in Formula 1?",
            "Which constructors did Ricciardo race for during his career?",
            "Tell me about Kubica",
            "Who is Lando Norris?",
            "Total career points for Nico Rosberg",
            "Summarise Mark Webber's Formula 1 career",
            "Has Perez ever won a race?",
        ),
        params=("driver_id",),
    ),
    Intent(
        DRIVER_RACE_HISTORY, "Driver season, race by race",
        "One driver in one season, race by race: circuit, team, grid slot, finishing position, points and status.",
        ("driver", "season"), frozenset({"driver", "time"}),
        (
            "How many points did Verstappen score in 2021?",
            "How many podiums did Leclerc get in 2022?",
            "How many races did Vettel win in 2013?",
            "How did Norris do in the 2023 season?",
            "Did Ricciardo win any race in 2018?",
            "Where did Sainz finish in the 2022 British Grand Prix?",
            "Show me Hamilton's results in 2014, race by race",
            "Which team did Alonso race for in 2008?",
            "How many times did Verstappen retire in 2022?",
            "Did Hamilton win at Silverstone in 2019?",
            "Where did Leclerc start the 2022 Spanish Grand Prix?",
            "Russell's finishing positions through 2022",
        ),
        params=("driver_id", "year"),
    ),
    Intent(
        DRIVER_AT_CIRCUIT, "Driver at one circuit",
        "One driver's record at one circuit over all the years: races, wins, podiums, points, best and average finish.",
        ("driver", "circuit"), frozenset({"driver", "circuit"}),
        (
            "How many wins does Hamilton have at Silverstone?",
            "What was Alonso's average finishing position at Monaco?",
            "What is Perez's record at Baku?",
            "How many times has Vettel won at Singapore?",
            "How does Verstappen usually do at Spa?",
            "Ricciardo's podiums at Monaco",
            "Has Norris ever won at Monza?",
            "What is Sainz's best finish at Silverstone?",
            "How many races has Raikkonen done at Spa?",
            "Bottas at the Red Bull Ring: how has he fared?",
            "How many points has Leclerc scored at Bahrain over the years?",
            "In which years did Button race at Suzuka?",
            "How has Hamilton done at the British Grand Prix over the years?",
            "Vettel's wins at the Italian Grand Prix",
        ),
        params=("driver_id", "circuit_id"),
    ),
    Intent(
        TEAMMATE_HEAD_TO_HEAD, "Teammate head-to-head",
        "Two drivers in the races they shared as teammates: how many races, and who finished ahead more often.",
        ("driver2",), frozenset({"driver"}),
        (
            "Who finished ahead more often, Norris or Ricciardo at McLaren?",
            "Compare Hamilton and Bottas as teammates",
            "Hamilton vs Rosberg in 2016",
            "Did Leclerc beat Vettel when they were teammates at Ferrari?",
            "Head to head between Verstappen and Perez",
            "Who scored more points in 2021, Sainz or Leclerc?",
            "Alonso against Button at McLaren: who came out on top?",
            "How many times did Webber finish in front of Vettel?",
            "Teammate comparison for Gasly and Ocon",
            "Was Verstappen better than Ricciardo in the races they shared at Red Bull?",
            "Massa or Raikkonen: who did better at Ferrari?",
            "How many races did Russell and Hamilton share as teammates?",
        ),
        params=("driver_a", "driver_b"),
    ),
    Intent(
        CIRCUIT_WINNERS, "Winners at a circuit",
        "The ten drivers with the most wins at one circuit, with their first and last win there.",
        ("circuit",), frozenset({"circuit"}),
        (
            "Which driver has the most wins at Spa?",
            "Who has won the most races at Silverstone?",
            "Who are the most successful drivers at Monaco?",
            "Which drivers have won at Monza?",
            "Who has the best winning record at the Hungaroring?",
            "Top winners at Suzuka",
            "Who won at Interlagos most often?",
            "Past winners at the Red Bull Ring",
            "Who is the king of Monaco in terms of victories?",
            "Which drivers have taken the most victories at Zandvoort?",
            "Who has won at Bahrain?",
            "Most race wins at the Circuit Gilles Villeneuve",
            "Who has won the Monaco Grand Prix the most times?",
            "Most successful drivers at the Belgian Grand Prix",
        ),
        params=("circuit_id",),
    ),
    Intent(
        RACE_RESULT, "Result of one race",
        "The top ten of one race, named by Grand Prix and year or by circuit and year: driver, team, grid slot, "
        "points and status.",
        ("circuit", "season"), frozenset({"circuit", "time"}),
        (
            "Who won the 2019 German Grand Prix?",
            "Who was on the podium at the 2021 Monaco Grand Prix?",
            "Who finished in the top three at the 2020 Italian Grand Prix?",
            "What was the result of the 2012 Brazilian Grand Prix?",
            "Winner of the 2008 Singapore Grand Prix",
            "Who won at Monza in 2020?",
            "Who finished second at the 2016 Spanish Grand Prix?",
            "Top ten of the 2014 Bahrain Grand Prix",
            "Who scored points at Spa in 2021?",
            "Give me the classification of the 2010 Abu Dhabi Grand Prix",
            "Which team won the 2012 Malaysian Grand Prix?",
            "Results of the 2023 Dutch GP",
        ),
        params=("year", "circuit_id"),
    ),
    Intent(
        CONSTRUCTOR_SEASON, "Team season",
        "One team in one season, driver by driver: races, wins, podiums, points and best finish.",
        ("constructor", "season"), frozenset({"constructor", "time"}),
        (
            "How many points did Ferrari score in 2019?",
            "How many wins did Mercedes take in 2016?",
            "How many podiums did Red Bull get in 2023?",
            "How did Renault perform in the 2005 season?",
            "Who drove for McLaren in 2007?",
            "Which drivers did Williams have in 1996?",
            "What was Brawn's best result in 2009?",
            "Did Haas score any points in 2018?",
            "Force India's 2017 season",
            "How good was Lotus in 2012?",
            "Number of race victories for Red Bull in 2011",
            "How many points did each Ferrari driver score in 2004?",
        ),
        params=("constructor_id", "year"),
    ),
    Intent(
        DRIVER_PITSTOPS, "Driver pit stops in a season",
        f"One driver's pit stops in one season (from {PIT_STOPS_FROM}), race by race: number of stops, the laps, and "
        "the fastest stop.",
        ("driver", "season"), frozenset({"driver", "time"}),
        (
            "How many pit stops did Hamilton make in 2019?",
            "How many times did Verstappen pit in the 2022 Hungarian GP?",
            "On which lap did Leclerc pit at Monza in 2019?",
            "Average pit stop duration for Perez in 2021",
            "How long was Bottas's pit stop at Monaco in 2021?",
            "What was Vettel's fastest pit stop in 2018?",
            "Show Norris's pit stops for 2023",
            "How many stops did Alonso make in each race of 2012?",
            "Did Ricciardo do a one-stop race at Monza in 2021?",
            "When did Sainz come into the pits during the 2022 British Grand Prix?",
            "Number of pit stops by Raikkonen in 2016",
            "Russell pit laps in 2022",
        ),
        params=("driver_id", "year"),
    ),
    Intent(
        SEASON_STANDINGS, "Season standings",
        "The ten drivers with the most points in one season, with their wins, podiums and races.",
        ("season",), frozenset({"time"}),
        (
            "Who led the championship on points in 2012?",
            "Who won the drivers' championship in 2008?",
            "Who won the most races in 2004?",
            "Final points standings for 2016",
            "How many different race winners were there in 2012?",
            "Who were the top five drivers in 2018?",
            "Who was world champion in 2001?",
            "Which driver scored the most points in 1998?",
            "Who finished second in the 2010 championship?",
            "Drivers' championship table for 2022",
            "Who had the most podiums in 2015?",
            "Who took the title in 1976?",
        ),
        params=("year",),
    ),
    Intent(
        DRIVER_DNF_REASONS, "Driver retirements",
        "Why one driver failed to finish races over a career: each reason (engine, accident, gearbox ...) and how "
        "often.",
        ("driver",), frozenset({"driver"}),
        (
            "Why did Alonso retire from races most often?",
            "What are Maldonado's most common reasons for not finishing?",
            "How many engine failures has Raikkonen had?",
            "How many times has Hamilton retired because of a collision?",
            "What caused most of Vettel's DNFs?",
            "List the reasons Ricciardo failed to finish races",
            "How often did Senna crash out?",
            "Breakdown of Button's retirements by cause",
            "How many DNFs does Grosjean have, and why?",
            "What kind of mechanical failures did Barrichello suffer?",
            "How many accidents ended a race for Sainz?",
            "Which problems stopped Massa from finishing?",
        ),
        params=("driver_id",),
    ),
    Intent(
        PODIUM_PREDICTION, "Podium prediction",
        "A request to run the Milestone 1 podium model for one driver in one race, with any pre-race values the user "
        "gives (grid position, qualifying position, standings). Opens the prediction view.",
        (), frozenset({"driver", "constructor", "circuit", "time"}),
        (
            "Predict Norris at the 2024 Miami Grand Prix",
            "Will Leclerc finish on the podium at Monza in 2023?",
            "What are Hamilton's chances of a podium at the 2021 British Grand Prix starting from second?",
            "Podium probability for Verstappen at the 2022 Dutch Grand Prix",
            "Is Sainz likely to finish in the top three if he starts from pole at Singapore in 2023?",
            "Run the podium model for Russell with grid position 4",
            "Forecast Perez's result at the 2023 Saudi Arabian Grand Prix",
            "Can Alonso make the podium at the 2023 Canadian GP starting P2?",
            "Predict whether Piastri gets a top-3 finish at the 2024 Hungarian Grand Prix",
            "How likely is a podium for Gasly from 10th on the grid?",
            "Predict the podium chance for a driver starting 3rd with 150 points",
            "Would the model expect Ricciardo on the podium at Monza in 2021?",
        ),
    ),
    Intent(
        OUT_OF_SCOPE, "Out of scope",
        "Anything no template can answer: topics outside Formula 1, Formula 1 topics the graph holds no data for "
        "(weather, tyres, money, staff, lap times, penalties), and Formula 1 topics no template covers (qualifying "
        "sessions, a driver's personal details, facts about a circuit, the calendar, the teams' championship).",
        (), frozenset(),
        (
            "What is the weather forecast for the race weekend?",
            "Which tyre compound did Hamilton use in Bahrain?",
            "How much does Verstappen earn per year?",
            "Who is the team principal of Ferrari?",
            "What is the capital of France?",
            "Write me a poem about racing",
            "Who won the 2022 FIFA World Cup?",
            "How do I bake a chocolate cake?",
            "What engine does Red Bull use?",
            "What was the lap time on lap 30 of the race?",
            "Who will win the championship next year?",
            "Who is the greatest driver of all time?",
            "How many safety cars were there at Monza?",
            "Tell me a joke",
            "Who won the sprint race at Imola in 2022?",
            "Who took pole position at the 2021 Monaco Grand Prix?",
            "How many pole positions did Hamilton get in 2019?",
            "What nationality is Fernando Alonso?",
            "When was Sebastian Vettel born?",
            "What car number does Norris use?",
            "Where is the Hungaroring located?",
            "How many races have been held at Monza?",
            "How many races were there in 2021?",
            "Which constructor scored the most points in 2014?",
            "Which drivers changed teams between 2020 and 2021?",
            "What was the fastest pit stop at the 2023 Qatar Grand Prix?",
            "How reliable was Williams between 2014 and 2021?",
            "How many times has Ferrari won at Monza?",
        ),
    ),
)

INTENT_LABELS: tuple[str, ...] = tuple(intent.label for intent in INTENTS)
BY_LABEL: dict[str, Intent] = {intent.label: intent for intent in INTENTS}
# The intents that run a Cypher template: everything but the prediction view and the refusal.
TEMPLATE_INTENTS: tuple[str, ...] = tuple(label for label in INTENT_LABELS
                                          if label not in (PODIUM_PREDICTION, OUT_OF_SCOPE))

# Shown to the user. The interface prints these as they are.
OUT_OF_SCOPE_MESSAGE = (
    "I don't have the knowledge to answer that. I can answer questions about a driver's career, a driver's season "
    "race by race, a driver's record at a circuit, two teammates head to head, the winners at a circuit, the result "
    "of a race, a team's season, a driver's pit stops, the season standings and why a driver retired from races "
    "(1950 to 2024), and I can predict a podium finish."
)
REPHRASE_MESSAGE = (
    "I'm not sure what you're asking. Could you rephrase it? For example: \"How many points did Verstappen score in "
    "2021?\" or \"Who won the 2019 German Grand Prix?\""
)


def needs(label: str | None) -> tuple[str, ...]:
    """The entity slots the template of this intent cannot run without."""
    return BY_LABEL[label].needs if label in BY_LABEL else ()
