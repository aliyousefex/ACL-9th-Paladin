# Label definitions for a Formula 1 question-answering assistant

The assistant answers questions about Formula 1 history from a database covering the 1950 to 2024 seasons
(drivers, teams, circuits, races, race results, and pit stops from 2011 on). It has exactly ten canned queries.
Every user question gets exactly one of twelve labels: the query that answers it, `podium_prediction`, or
`out_of_scope`.

## The twelve labels

| Label | The query returns | The question names |
|---|---|---|
| `driver_career_summary` | One driver's whole career: races, wins, podiums, points, the teams driven for and the seasons raced. | one driver, no season, no circuit |
| `driver_race_history` | One driver in ONE season, race by race: circuit, team, grid slot, finishing position, points and status. | one driver and one season |
| `driver_at_circuit` | One driver's record at ONE circuit over all the years: races, wins, podiums, points, best and average finish. | one driver and one circuit (or Grand Prix), no single season |
| `teammate_head_to_head` | Two drivers in the races they shared as teammates: how many races, and who finished ahead more often. | two drivers |
| `circuit_winners` | The ten drivers with the most wins at one circuit, with their first and last win there. | one circuit (or Grand Prix), no season, no driver |
| `race_result` | The top ten of ONE race: driver, team, grid slot, points and status. | a Grand Prix or circuit, and one year; no particular driver |
| `constructor_season` | One team in ONE season, driver by driver: races, wins, podiums, points and best finish. | one team and one season |
| `driver_pitstops` | One driver's pit stops in ONE season (2011 or later), race by race: number of stops, the laps, the fastest stop. | one driver and one season, and asks about pit stops |
| `season_standings` | The ten drivers with the most points in ONE season, with their wins, podiums and races. | one season only |
| `driver_dnf_reasons` | Why one driver failed to finish races over a career: each reason (engine, accident, gearbox ...) and how often. | one driver, and asks about retirements / not finishing |
| `podium_prediction` | (not a query) A request to PREDICT whether a driver will finish in the top three of a race, optionally giving pre-race values such as grid position. | usually a driver and a race |
| `out_of_scope` | (the refusal) Anything none of the above can answer. | anything |

## Rules that settle the boundaries

- A question about one driver in one particular race of one year ("How did Leclerc get on in the 2019 Belgian
  Grand Prix?", "Where did Alonso start the 2012 European Grand Prix?") is `driver_race_history`: the season
  listing contains that race.
- A question about one driver at a circuit with no year, or over many years, is `driver_at_circuit`.
- A question about who won / who was on the podium / what the result was of one race in one year is `race_result`.
- A question about who won the drivers' title, who scored most points, or the drivers' standings of one year is
  `season_standings`.
- A comparison of two drivers (as teammates) is `teammate_head_to_head`.
- A pit-stop question about one driver in one season is `driver_pitstops`. A retirement / did-not-finish question
  about one driver over a career is `driver_dnf_reasons`.

## What is `out_of_scope`

Three groups, all labelled `out_of_scope`:

1. **Nothing to do with Formula 1**: cooking, other sports, geography, programming, small talk, and so on.
2. **Formula 1 topics the database holds nothing about**, for example: weather, tyres, lap times and fastest laps,
   overtakes, sprint results, safety cars, flags and penalties, money and contracts, team staff, engines and car
   technology, drivers' private lives, opinions ("who is the greatest?"), and forecasts other than the podium
   prediction ("who will win next year's title?").
3. **Formula 1 topics the database holds but none of the ten queries returns**, for example: qualifying sessions
   and pole positions, the full starting grid of a race, a driver's personal details (date of birth, nationality,
   car number), facts about a circuit (where it is, how many races it has held), the calendar or entry list of a
   season, the constructors' (teams') championship, which team a driver moved to, a team's reliability, a team's
   record at one circuit, the pit stops of a whole race (rather than of one driver over a season).

The lists in groups 2 and 3 are examples, not complete lists. The test is always: does one of the ten queries
return what is asked?
