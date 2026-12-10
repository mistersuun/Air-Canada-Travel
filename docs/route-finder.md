# Route finder (wave 2): design note

The planner, flight and destination pages search **hub → destination** with
at most one connection (`utils/connections.ts findItineraries`). Wave 2 adds a
general From → To search (`/search/:orig/:dest?dep&ret&sort`) on a new engine,
`src/app/planner/route-finder.ts`. This note records what the data can answer
today and how the engine is built so wave 3 can add partner legs.

## 1. What the data holds (schedules.json, scrape of 2026-12-07)

| Fact | Value |
|---|---|
| Routes / records | 680 airport pairs, 25 174 date-range records |
| Coverage | 2026-12-06 → 2027-12-03 (`meta.coverageByHub`, per hub) |
| Flight instances per day | ~800 (Dec–Mar) to ~970 (July) |
| Carrier | Air Canada only (every flight number is `AC…`; mainline, Rouge and Express are not told apart) |
| `meta.hubToHub` | `true`: the domestic PDFs were parsed, so estimated hub legs (`HUB_FLIGHTS`) are **never** used with today's data |

**Every route touches one of the 10 hubs** (YYZ YUL YVR YYC YOW YHZ YEG YQB
YWG YTZ). The data is the Air Canada Vacations / hub PDFs, one per hub, each
listing flights out of and back into that hub. Consequences:

- **Origins:** 168 airports appear as origins: the 10 hubs plus 158 foreign
  airports, but a foreign origin only ever flies **back to a hub**
  (`LHR-YYZ`, `CUN-YUL`, …). There is no foreign ↔ foreign leg
  (no `LHR-CDG`) and no non-hub Canadian airport at all (no YLW, YYJ, YQM,
  YYT…: the regional network is in `route-network.json` without times).
- **Hub ↔ hub:** 58 published hub pairs (YUL-YVR, YYZ-YYC, YOW-YHZ, …), so a
  domestic connection is always on a published leg.
- **Published vs estimated:** every leg in the file is published. Estimated
  legs exist only in fixtures or a scrape run with `--skip-domestic`
  (`meta.hubToHub` false); the engine still supports them and never chains two.
- **Time zones:** every schedule airport has an IANA zone (hubs,
  `DESTINATIONS`, `EXTRA_AIRPORTS`; the data-integrity spec fails otherwise).
  Times are local at each end; instances carry UTC instants
  (`week.ts buildInstance`), so layovers are exact across zones and the date
  line (AKL→YVR lands "before" it leaves; YVR→SYD lands +2).

### What a general search can find today

| Search | Today |
|---|---|
| hub → destination (YUL→LIS) | nonstop + connections via another hub (same as /plan) |
| hub → hub (YUL→YVR, YHZ→YYC) | nonstop + 1–2 domestic connections |
| destination → hub (LIS→YVR) | LIS→YUL/YYZ then a domestic leg |
| destination → destination (CUN→LHR) | via a hub: CUN→YYZ→LHR (2–3 legs) |
| non-hub Canadian origin (YLW, YYJ, YQM) | **nothing**: no published flights from it (the page says so and offers the nearest hub) |
| airport Air Canada does not fly to (SEZ) | **nothing** until wave 3 partner legs (Home keeps sending these to Reach) |

So the multi-leg engine mostly adds: hub ↔ hub, foreign → hub and
foreign → foreign via a hub, and 3-leg trips (e.g. a domestic positioning leg
plus a connection).

## 2. Engine

### Legs from several sources

```ts
type LegKind = 'published' | 'estimated' | 'partner';
interface RouteLeg extends FlightInstance { carrier: string; kind: LegKind }
interface LegNetwork {
  departures(airport): readonly RouteLeg[]; // sorted by depUtc, the search window
  originsOf(airport): readonly string[];    // airports with any leg into it
}
```

`scheduleNetwork(dateKey)` builds a network over the local dates D−1 … D+3
from the published schedules (and the estimated hub table when allowed),
lazily per airport and cached per (scheduleVersion, day). `listNetwork(legs)`
builds one from plain legs (specs; wave 3's hand-kept partner timetable with
`carrier: 'LH'`, `kind: 'partner'`), and `mergeNetworks(...)` combines them.

### Search: trip-based rounds (RAPTOR / McRAPTOR family)

Round *k* holds journeys of *k* flights. A label is "a way to be on flight
instance *f*" with criteria **(origin departure later, legs fewer, partner
legs fewer, estimated legs fewer)**. Labels are kept Pareto-optimal **per
(flight instance, round)** rather than per (airport, round): with a maximum
layover, a carrier-dependent minimum connection and the "never chain two
estimated legs" rule, whether a journey can continue depends on the flight it
arrived on, not only on the airport and time, so airport labels would prune
journeys that are still useful (the same refinement as Trip-Based routing,
Witt 2015). A label at another airport only dominates if its intermediate
airports are a subset (the "never revisit" rule stays exact).

Expanding a label scans the departures from its airport inside
`[arrival + min connect, arrival + max layover]` (binary search on the
time-sorted list). Prunes:

- **Minimum connection** (`MIN_CONNECT`): 60 min same carrier, domestic both
  legs; 90 min when either leg is international, or a partner / interline
  change; plus an optional standby buffer (the page uses the Settings minimum
  − 60). A flat `minConnect` overrides the table (the regression mode).
- **Maximum layover:** 360 min (Settings); a layover that crosses midnight
  locally is allowed only with `allowOvernight`, up to 14 h.
- **Never revisit** an airport; **never chain two estimated legs**.
- **Detour:** distance flown so far + great circle to the goal ≤
  `maxDetour` (2.0) × direct distance + 500 km (the slack keeps short trips,
  YTZ→YQB via YUL, from being cut). Airports with no known position are not
  pruned.
- **Reachability:** a BFS over `originsOf` gives each airport's fewest legs
  to the goal; a leg whose destination cannot reach the goal in the legs left
  is skipped.
- **Total time** ≤ 48 h.

### Output

One result per **final flight** into the goal (every reachable final flight
stays listed: standby backups), with the Pareto prefixes for it (or the single
latest-departing one in `collapse: 'best'` mode). Then an extra flight must
buy something: an itinerary is dropped when another has **fewer legs** and is
no worse on departure, arrival, partner and estimated legs. Each itinerary
carries legs, layovers, elapsed / flying / layover minutes, per-layover
overnight flags, and counts by kind.

Sorts: `arrival` (earliest arrival, fewer legs), `legs` (fewest flights,
then arrival), `partner` (fewest partner flights: each is a ZED fare plus
taxes, each extra flight more taxes; then legs, then arrival). Ties fall back
to later departure, then the flight-number key, so the order is deterministic.

`findRoutes()` memoises per (from, to, day, options, scheduleVersion) in an
LRU of 500.

### Regression

With `{ maxLegs: 2, minConnect: flat, maxDetour: Infinity, via: hubs,
collapse: 'best', pruneExtraLegs: false }` the two-leg results equal
`findItineraries` (specs on fixtures and on the committed schedules).
`findItineraries` itself is unchanged: the /plan, flight and destination
pages keep their behaviour in wave 2.

## 3. Wave 3 hook

Partner legs arrive as a `listNetwork` of `RouteLeg`s with `kind: 'partner'`
and their `carrier`, merged with `scheduleNetwork`. Nothing else in the
engine changes; the page's "Fewest partner flights" sort appears as soon as a
result has a partner leg, and Home routes a non-Air Canada To to `/search`
once the engine finds an itinerary to it.
