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
| non-hub Canadian origin (YLW, YYJ, YQM) | **nothing**: no published flights from it. Home searches it from the nearest hub, with a line saying so; /search/YLW/… says so and offers the nearest hub |
| airport Air Canada does not fly to (SEZ) | AC to a gateway + one partner flight when partners.json has one that day (section 3); else nothing (Home keeps Reach) |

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

- **Minimum connection:** the Settings value (45 / 60 / 90 / 120, the same as
  /plan and the flight pages) is used flat between Air Canada flights, domestic
  or international. Any connection involving a partner leg or a change of
  carrier (interline: re-check, new standby list) uses max(Settings, 90). The
  page's footer states both numbers. Without a Settings value the engine falls
  back to the `MIN_CONNECT` table (60 domestic, 90 international or partner).
- **Maximum layover:** 360 min (Settings); a layover that crosses midnight
  locally is allowed only with `allowOvernight`, up to 14 h.
- **Never revisit** an airport; **never chain two estimated legs**.
- **Backtrack (250 km):** after the first flight, a leg may end at most 250 km
  farther from the goal (great circle) than the airport it leaves. This keeps
  YUL→YVR from going out to YYZ and back over Montréal, and AKL→HNL from
  detouring through unrelated hubs.
- **Foreign stop:** no connection abroad between two Canadian airports
  (YTZ→LGA→YYZ, YUL→MEX→YVR): a hub-to-hub trip with a foreign stop means a
  second customs check. Foreign origins and destinations are not affected.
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
buy something: an itinerary is dropped only when another has **fewer legs**,
**departs no later**, **arrives no later** and is no worse on partner and
estimated legs. A connection that leaves earlier than every shorter itinerary
stays: it is a real standby fallback (a missed first flight, a full cabin).
Each itinerary carries legs, layovers, elapsed / flying / layover minutes,
per-layover overnight flags, and counts by kind.

Sorts: `arrival` (earliest arrival, fewer legs), `legs` (fewest flights, then
arrival), `partner` (fewest partner flights, then legs, then arrival; offered
only when a result has a partner flight; partner flights are booked
separately on that airline's staff-travel terms). Ties fall back to later
departure, then the flight-number key, so the order is deterministic.

### Longer routings

When the default search finds nothing on an open day, the page reruns it with
`maxDetour: Infinity`, the 250 km backtrack rule off and foreign stops
allowed. Anything found is listed under "Longer routings: these go well out of
the way" (AKL→HNL via Vancouver, LHR→CDG via Toronto, MIA→FLL), after a line
saying there is no routing within the default rules. If that is empty too, the
empty state explains why (past, not published, no flights from or to the
airport, none within four flights).

`findRoutes()` memoises per (from, to, day, options, scheduleVersion) in an
LRU of 500.

### Regression

With `{ maxLegs: 2, minConnect: flat, maxDetour: Infinity, via: hubs,
collapse: 'best', pruneExtraLegs: false }` the two-leg results equal
`findItineraries` (specs on fixtures and on the committed schedules).
`findItineraries` itself is unchanged: the /plan, flight and destination
pages keep their behaviour in wave 2.

## 3. Partner flights (wave 3)

Places Air Canada does not fly to (Seychelles SEZ, Mauritius MRU, Bali DPS,
Kathmandu KTM, Marrakesh RAK, Cape Town CPT, Nairobi NBO, Colombo CMB,
Zanzibar ZNZ, Malé MLE) get routings of the form **Air Canada to a gateway +
one flight of another airline**. Facts only: the airline, flight number and
times, who lists them and when they were checked. No prices, no odds.

### `public/data/partners.json` (hand-kept)

```json
{ "v": 1, "rows": [{
  "carrier": "EK", "carrierName": "Emirates", "alliance": "none",
  "no": "EK705", "from": "DXB", "to": "SEZ",
  "days": "123456", "dep": "02:40", "arr": "07:05", "arrDay": 0,
  "aircraft": "Boeing 777-300ER", "codeshares": ["AC7618"],
  "source": { "name": "FlightStats", "url": "https://www.flightstats.com/v2/flight-tracker/EK/705" },
  "checked": "2026-12-10", "confidence": "medium"
}] }
```

| Field | Meaning |
|---|---|
| `carrier`, `carrierName`, `no` | IATA code, name for the page, flight number (starts with the carrier) |
| `alliance` | `none`, `star`, `skyteam` or `oneworld` (the page shows a chip for the three alliances) |
| `group` | optional airline group that is not an alliance (`Lufthansa Group`: Discover, Edelweiss, which are not Star Alliance members); shown as a text chip |
| `from` | the gateway: an airport **Air Canada flies to** (a spec fails otherwise) |
| `to` | the place Air Canada does not fly to |
| `days` | ISO weekdays it operates, Mon = 1 … Sun = 7. Only **confirmed** days are listed (the first rows were seen Mon-Sat and Sunday could not be confirmed; the Lufthansa Group and Condor rows list the days FlightStats showed) |
| `dep`, `arr`, `arrDay` | `HH:MM` local at each airport; `arrDay` = local arrival date minus departure date |
| `codeshares` | other numbers it is sold under ("Also sold as AC7618") |
| `source` | who lists the time (`name`, https `url`), `checked` the day it was looked up, `confidence` low / medium / high |

Only rows with a confirmed flight number, confirmed days and confirmed times
are listed; a row with a "?" in any of them is left out (Condor DE2302 FRA-SEZ:
contradictory sources, flagged cancelled; BA61 LHR-MLE: low confidence;
Discover FRA-MLE: no times).

**Fixed local times and offset changes.** A row stores one local departure and
arrival time. That holds only while neither airport changes its UTC offset
inside the validity window (the EU moves clocks on the last Sunday of March,
after the window of rows checked in December; Morocco suspends DST for
Ramadan). A destination that changes offset mid-window makes the stored local
time wrong by an hour on the far side of the change: re-check such a row
before extending its window. `AF1776` CDG-RAK was removed for this reason (its
times were implausible at the real offsets and Morocco's Ramadan change falls
inside the window) until it is re-checked; RAK stays in the airport table.

Time zones come from the app's airport data (`utils/airports`; the partner
airports are in `EXTRA_AIRPORTS` with a zone and a position).

**Validity.** A row applies to dates from `checked` to `checked + 90 days`
(`PARTNER_VALID_DAYS`), never outside; after that there are no partner legs
and nothing on the page pretends otherwise. The results say "Times listed by
FlightStats, checked Dec 10, 2026 · check with Emirates before you go".
`partners.spec.ts` validates the file (schema, IATA codes in airports.json,
`HH:MM`, days, https source, AC-served gateway, no duplicates) and **warns**
(does not fail) when a row is older than 90 days: re-check the times and bump
`checked`.

### In the engine

`planner/partners.ts` decodes the file and builds `kind: 'partner'` legs for
the local dates D−1 … D+3 of a search; `networkFor` merges them with
`mergeNetworks` **only once the file is installed**, and `PartnersService`
installs it lazily (the results page, Reach, Home once a To that Air Canada
does not fly to is picked; a lazy service-worker group). /plan and the flight
and destination pages use `findItineraries`, never this network.

- Minimum connection involving a partner leg: max(Settings, 90).
- **Layover before a partner flight: up to 24 h, overnight included**, even
  with overnight connections off or a 360-minute maximum in Settings. Partner
  airlines fly these routes once a day (EK705 leaves Dubai at 02:40; AC arrives
  the evening before), so the normal 6 h / 14 h caps would drop every real
  routing. Every other connection keeps the Settings caps.
- The partner sort ("Fewest partner flights") is offered when a result has a
  partner leg; the footer says partner flights are on another airline's
  staff-travel terms (separate listing and booking).

### Where it shows

- **/search**: partner legs with carrier, flight number, a "Partner" badge, an
  alliance chip, the codeshare line, and the source line with a link to the
  source.
- **Home**: a To that Air Canada does not fly to goes to /search/{from}/{to}
  when the engine finds an itinerary that day (without dates: the first of the
  next 14 days that has one, and that is the `dep` sent), else to Reach. Go is
  disabled while partners.json loads and waits at most 4 s before Reach.
- **Reach**: with no Air Canada gateway within 900 km but a partner flight into
  an airport within 150 km of the place, a card "Partner flights reach Victoria
  (SEZ) from Dubai (Emirates)" with a button to the results, **only when the
  route finder reaches the place from the hub on the search day or the nearest
  day within 3 (the button opens that day)**. Otherwise an information line
  states the airline's flight and that Air Canada has no flight to the gateway
  on that date, with no button. While partners.json loads Reach shows a
  loading line (no empty card first); when it failed, a retry.
- **/search** waits on partners.json (skeleton) only when To is not an Air
  Canada destination or is a partner destination; an Air Canada route paints at
  once. A failed file shows "Partner flights could not be loaded" with Retry,
  never "no routing". Past `checked + 90 days` the empty state says the partner
  times are listed up to a date and need re-checking.

Direction: the rows are **into** the places Air Canada does not fly to. A way
home (/search/SEZ/YUL) has no partner legs yet.

## Air Transat (a separate airline, IATA TS)

**One discount per person: "My discount" = Air Canada (default) or Air Transat.** It is a single radio in Settings
(prefs `benefitAirlines`, a one-item list; an old store holding both keeps Air Canada; the retired "also show Air
Transat" switch `showTransat` is ignored). Everything uses only the chosen airline and the two are never combined
in one itinerary, one person's Meet up round trip, or a trip:

- Air Canada discount: the route finder, results and Meet up are Air Canada only (exactly as without Air Transat).
- Air Transat discount: `TransatService` installs the timed rows as the network the route finder searches
  (`setPrimarySource` in `planner/route-finder.ts`): only Air Transat nonstops; Air Canada schedules and partner legs
  are not used. Meet up uses Air Transat rows for that person.
- One cross-airline hint, `ui/transat-also.component.ts`: a text chip "Air Transat also flies this route" (or "Air
  Canada also flies this route") on the destination and search pages, only when the data has exactly that pair.
  Tapping it opens a short read-only list of the other airline's nonstop flights (confidence, source, the
  not-affiliated notice). It never adds to a plan or trip.

With an Air Transat discount the other surfaces follow the same rule: **never Air Canada data, or an honest note**:

- **Calendar** (`pages/calendar/transat-calendar.component.ts`, shown by `calendar.page.ts` instead of the Air Canada
  picker): the chooser lists the airports Air Transat flies to from the home airport (`transatDestinations`; the
  `/calendar/:code` guard also accepts such airports Air Canada does not serve). A day dot comes only from a `timed` or
  `pattern` row: the published weekday inside the row's own dates, so never past an inferred end (`validToInferred`) or
  before an inferred start (`validFromInferred`). `route` rows give no dot; opening a day in their season says "Days not
  published, check airtransat.com". The day panel lists the flights of the day (timed: flight and local times; pattern:
  "Flies this day · times not published") with source, checked date and the stale tag, or "No Air Transat flight listed this
  day". A seg switches between flights out of and back to the home airport. The legend names Air Transat only. No
  round-trip picking: pattern rows have no times, so no plan can be built from them. Logic: `planner/transat-days.ts`.
- **Reach** (`pages/reach/transat-reach.component.ts`, shown by `reach.page.ts` instead of the gateway list): only Air
  Transat nonstops from the home airport to airports within 150 km of the place (positions from the app's airport list);
  timed rows as flight and local times, pattern rows "Flies on {date} · Times not published", route rows "Season only ·
  days not published". Airports that do not fly on the date are listed under "Other days and seasons" with their weekdays.
  No Air Canada gateways, partner cards or ground estimates.
- **Trips**: an Air Transat result (search page, hub to place) has "Add to trips". The trip stores the flights as the
  snapshot the traveller saw (`trips/transat-trip.ts`, `TripsService.addFlightRefs`); change detection skips `TS` flight
  numbers (`utils/transat-flight.ts`), the leg sheet and "On the day" link to airtransat.com, and nothing links to
  aircanada.com. A Meet up trip for an Air Transat person saves its timed flights the same way. Air Canada trips are
  unchanged.
- **Banner, not data**: the round-trip planner (`/plan`), the flight page, the destination page and the trip editor's
  flight list still read Air Canada schedules only; with an Air Transat discount each shows "This page shows Air Canada
  flights only. Your discount is Air Transat." (`ui/ac-only-note.component.ts`) instead of passing them off as Air Transat.

**Data: `public/data/transat.json`, hand-curated (plus the optional weekly AeroDataBox rows below), never scraped.** airtransat.com's
terms forbid automated extraction, so rows are read by a person from public
pages (press releases, trade news) and each cites its `source` and `checked`
date. `v: 1`, `rows[]`: `from`, `to`, `days` (ISO weekdays confirmed, `"36"`),
`validFrom`, `validTo`, `source` (https), `checked`, `confidence`:

- `route`: the route operates in the season the source states. No `days`, no times. The card says
  "Flies this season · days not published".
- `pattern`: route + weekdays + season only. No `flight`, `dep` or `arr` (the spec fails if a pattern row carries
  them). Never invent times or numbers. Aruba, Barbados and Los Cabos carry the day codes the AeroRoutes page prints
  (outbound days 6, 37, 4; the page gives no separate return days, so only the outbound is listed).
- `timed`: also a verified `flight` (`TS123`), local `dep` / `arr` and `arrDay`. Times are the local times the
  source prints; the conversion uses each airport's own zone.

**Inferred dates are flagged, never shown as fact.** When the source states no end date the row carries
`validToInferred: true` (and `validFromInferred: true` when no start is stated). `validTo` is then only a
horizon (the winter season end 2027-03-27, the day before the clocks change 2027-03-13 for timed rows, or the
end of the IATA summer season for year-round Montréal–Barcelona); the card shows "From Dec 12 · season end
not published" (fr-CA equivalent) instead of a firm range. Only dates a source states (Nantes 13 Jan, Dakar
26 Mar, Windsor / Fredericton, the summer-2027 rows, the Las Palmas pattern end of 4 Apr) are shown as ranges.
The first operating day of a row is the first matching weekday on or after the source's effective date
(Montréal–Barcelona starts 27 Oct 2026 per the source; Las Palmas returns the day after the outbound).

`also` lists further https pages that confirm the row.

**Staleness is a UI tag, not a failing test.** A row last `checked` more than 180 days before today shows
"Checked over 180 days ago, confirm on airtransat.com" in the card. `transat.spec.ts` and
`scripts/tests/test_transat_data.py` validate the file (schema, IATA codes in airports.json, https source) and
compare `checked` against the file's own newest date, never the real clock, so CI does not go red with time.

**Carrier model.** `schedules.json` is untouched (all Air Canada). Air Transat lives in its own store
(`planner/transat.ts`), loaded lazily by `TransatService` (ngsw `places` lazy group) when the chip or an Air Transat
discount needs it. Meet up reads the rows directly: a person with an Air Transat discount sees Air Transat nonstops
only, a person with an Air Canada discount sees Air Canada only (`MeetSide.carrier`, one value; links carry format
version 2). Pairs of people are matched, including meeting at one person's home airport (only the other flies).

**Bundle.** All Air Transat text lives in `planner/transat-text.ts` (EN + fr-CA, `tt()`), not in the main
catalogues, and Settings itself is a deferred chunk (with a loading placeholder and an error state that offers
Reload (a failed module import is remembered by the page); the chunk is covered by the ngsw `/*.js` prefetch), so the feature adds nothing to the initial bundle. On
Reach the card lists the rows into airports within 150 km of the place.

**Pattern and route rows are day-level availability.** They show the weekdays and "Times not published"
(`ui/transat-card.component.ts`, inside the chip's list). Timed rows show the flight, local times and `+1` for an
overnight arrival.

### Live Air Transat data (AeroDataBox, optional)

A weekly GitHub Actions job (`.github/workflows/update-transat.yml` → `scripts/build-transat-live.py`) adds
**observed** Air Transat flights to `transat.json` from [AeroDataBox](https://aerodatabox.com/), a licensed
flight-data API. It is **off until the owner adds an API key**: with no key the script prints
"AERODATABOX_KEY not set, skipping", changes nothing and the run is green. It is build time only: no user data goes
to AeroDataBox, and the app never calls it. airtransat.com is still never scraped.

**API** ([docs](https://doc.aerodatabox.com/), OpenAPI for each marketplace in `/docs/openapi-*-v1.json`). Endpoint
`GET /flights/airports/iata/{code}/{fromLocal}/{toLocal}` ("FIDS by local time range", **Tier 2 = 2 API units a
call**). `fromLocal`/`toLocal` are `YYYY-MM-DDTHH:mm`; the range may not exceed **12 hours** (the script sends
00:00–11:59 and 12:00–23:59 of each day). Parameters used: `direction=Departure`, `withLeg=true` (gives the arrival
airport and its local time), `withCodeshared=false`, `withCancelled=false`, `withCargo=false`, `withPrivate=false`.
Auth: **RapidAPI** (default) base `https://aerodatabox.p.rapidapi.com`, headers `X-RapidAPI-Key` and
`X-RapidAPI-Host: aerodatabox.p.rapidapi.com`; **API.market** base `https://prod.api.market/api/v1/aedbx/aerodatabox`,
header `x-api-market-key`. Pick with `AERODATABOX_PROVIDER` (`rapidapi` or `apimarket`).

**Quota and calls.** Plans ([pricing](https://aerodatabox.com/pricing/)): Basic (free) 400 units a month, Pro
($8 RapidAPI / $7.50 API.market) 5 000, Ultra 50 000. The Basic plan has 1 request a second (the script paces itself
at 1.1 s and backs off on 429/5xx). Defaults: YUL, YYZ, YQB × 7 days × 2 windows = **42 calls = 84 units a run**; with
at most 4 runs a month (the workflow skips a 5th Tuesday) that is **168 calls, 336 units a month, inside the free 400**.
On a paid plan set the repository variable `AERODATABOX_DAYS` (max 14, then 28 calls an airport a run, 3 airports =
168 units a run, about 730 units a month) and/or `AERODATABOX_AIRPORTS` (e.g. add YOW,YHZ,YVR).

**Terms** ([aerodatabox.com/terms](https://aerodatabox.com/terms/)): data from free/trial plans must be attributed
(§5.4: clearly visible, names AeroDataBox, links to its site); data from a paid plan needs no attribution and may be
used commercially (§5.3). The app credits AeroDataBox in all cases. Caching is limited (§5.5: do not keep copies of
the contents beyond 7 days; §5.2: no permanent copies / databases of the raw contents). The script therefore never
stores a response: only the aggregated weekly pattern (flight, route, weekdays, local times, observed dates) is kept
as a derived work, shown to end users only. This is a judgement call for the owner: if you want to be strictly
inside §5.2 / §5.5, ask AeroDataBox, or keep it off. Data is "informational only, may be delayed, incomplete or
inaccurate" (§4.4), which is what the app's notice says too. The app does not claim a partnership (§5.7).

**What a live row is.** `origin: "aerodatabox"`, `confidence: "timed"`, `source: https://aerodatabox.com/`,
`checked` = run date. Only flights Air Transat operates (no codeshares, no cargo, no cancelled). One row per flight
number + route + local times + UTC offsets: `days` are the weekdays seen, `validFrom`/`validTo` are the first and last
date seen (**never extrapolated**; a flight seen once gets that one weekday), `arrDay` is the arrival date minus the
departure date. Offsets are part of the key, so a row never spans a clock change (it is split there). Rows whose
destination is not in `airports.json`, or whose block time does not fit the distance, are skipped and logged.

**Merge rules** (`merge_rows`). Window = tomorrow … tomorrow+N−1.
- For a route with live flights in the window, stored rows for that route (curated or older live) lose those dates:
  a row inside the window goes, one crossing an edge is cut (the cut end is flagged `…Inferred` on curated rows and
  restarts on the first weekday the row operates), one spanning the window is split in two.
- A route with **no** live flights keeps every stored row: absence in a short window is not a cancellation.
- Rows outside the window stay. Old live rows are dropped once they end before the run date.
- Fails loudly (non-zero exit, nothing written, the file is replaced atomically only at the end) on any HTTP, quota
  or schema error, or if no Air Transat departure is found at all.

**UI.** Where a row's source is shown (Air Transat card, compare, calendar, Meet up results footer) a live row says
"Flight data: AeroDataBox, updated {date}" / « Données de vol : AeroDataBox, mises à jour le {date} »; Settings →
Data credits names AeroDataBox with a link and keeps the not-affiliated notice.

**Turn it on** (GitHub Actions secret, not Netlify: it runs at build time in Actions):
1. Create an AeroDataBox key: subscribe to the free Basic plan on [RapidAPI](https://rapid.aerodatabox.com/) or
   [API.market](https://apimarket.aerodatabox.com/) and copy the key.
2. GitHub repository → Settings → Secrets and variables → Actions → *New repository secret* `AERODATABOX_KEY`.
3. Only for API.market: *Variables* tab → `AERODATABOX_PROVIDER` = `apimarket` (default is `rapidapi`). Optional:
   `AERODATABOX_DAYS`, `AERODATABOX_AIRPORTS`.
4. Actions → "Update Air Transat Schedule" → *Run workflow* once by hand, and check the summary.
Run locally: `AERODATABOX_KEY=… python3 scripts/build-transat-live.py --dry-run`. Tests (no network):
`python3 -m pytest scripts/tests/test_build_transat_live.py`.

**Display rules.** Air Transat text says "Air Transat" in words (never colour alone), links to airtransat.com
(never the Air Canada flight page), and has no live status. The bilingual notice "Routes is not affiliated
with Air Transat. Check airtransat.com before you travel." appears wherever TS data shows and in Settings.
Plain text name only; no logo.

## Meet up on one phone, and Compare airlines

**Meet up** (`/meetup`). Two compact rows (airport + airline, segmented) and optional dates (default: the next 60
days, clipped to the Air Canada schedules). Results follow the inputs (200 ms debounce), no submit button. The first
answer is by city (Paris = CDG + ORY, London = LHR + LGW...): a city counts when each person's own airline flies there
from home (Air Canada: published schedule, nonstop or one hub connection; Air Transat: any row, timed, pattern or
route-only, in either direction). A card per city shows one line per person, a 14-day strip of the days each can leave
and the days both can (a bonus that ranks the list and never hides a place). Route-only rows say "season only, days not
published"; nothing is invented. Tap a card for flights, times, Add to trips (my side only) and Compare airlines.
Names, nights, connections and the optional invite/reply links (unchanged format, old links open) are under More
options. The form survives a reload in this tab only (`sessionStorage`, `ac.meetup.both.v1`).

**Compare airlines** (`/compare-airlines/:code?from=&date=`, lazy). One route, Air Canada and Air Transat in two
separate sections that stack on a phone. Each side uses only its own data (`compare/compare-model.ts`): Air Canada
from the schedule records, Air Transat from `transat.json` rows with their confidence label (flight and times,
weekdays only, season only), source, checked date, inferred-date wording and the not-affiliated notice. They are
never merged into one itinerary, and the page never reads or writes "My discount". No date shows weekly patterns;
a date shows the flights that day (a `route` row has no weekdays, so it is listed as not confirmed for that day).
A side with nothing says so plainly. Entry point: a "Compare side by side" link next to the "also flies this
route" chip (`ui/transat-also.component.ts`), which appears on the destination page and in search results only when
the other airline serves the pair.

## One-pass trips and From my airports

For a traveller whose trip stays open until the first of: a flight lands at the trip's origin, N days pass since the
first flight, or N flights are flown. The app only counts (`one-pass/count.ts`, pure, specs next to it); the limits
(default 8 flights, 30 days) are the traveller's own settings (Settings once, a per-trip override), with the neutral
note "Limits come from your employee travel rules; check them on your employee travel site." No policy text is kept.

- **Trip mode.** `Trip.onePass = { origin, start, maxFlights, maxDays }`, switched on in the Plan tab's edit mode (origin
  defaults to the home airport, start to the first flight). Counted: every sector of every flight leg that is not
  abandoned, missed or skipped (planned ones too: the counter shows the plan); a one-stop leg is two sectors; ground legs
  are never counted. Day 1 is the first flight's date, day `maxDays` the last day; "Closes by" is that date. Red flags on a
  leg: lands at the origin, the flight number `maxFlights`, a flight after the last day, any flight after the closing one.
  Status: Open, Closes on this flight (a closing flight is planned), Closed (it is past or boarded, or day `maxDays` is over).
  A file holding a one-pass trip is schema 2, so an older app reads it read-only instead of dropping the field.
- **Where next?** (`where-next.component.ts`, only while Open). From the last flight's arrival, or any other home-area
  airport when you are home. (i) Nonstop destinations on the traveller's airline within the days left, with published
  weekdays; (ii) "Come home without closing": nonstop to the other home-area airports, each with the ground link to the origin
  city from `ground.json` (operator, ride and stations of the timetable for that day, else "check bus/train options";
  never an estimate); (iii) "Close the trip: fly to {origin}", last. Tapping a row lists dated flights with published
  times; tapping one adds the leg. Air Transat rows without times (day-level, route-only) list the route but cannot be added.
- **From my airports** (`/nearby`, lazy, linked from Home and from a one-pass trip). `one-pass/network.ts` builds, for each
  home-area airport, the nonstop destinations in a date range with weekdays ("daily", "Tue, Sat", "season only" for
  route-only Air Transat rows), a region filter (Europe, Sun, Canada, US, other) and the "Out YUL, back YQB ✓" highlight:
  the destination also flies back to a different home-area airport. One airline per person, from "My discount".
- **Home area.** The traveller's own set of hubs (`prefs.homeArea`, edited on /nearby), else the home airport plus the
  Canadian hubs within about 550 km (YUL: YOW, YQB, YYZ; Toronto's island airport YTZ is left out, add it by hand).
  Ground timetables exist only for YUL–Québec and YUL–Ottawa today; Toronto says "check bus/train options".
- **Text** lives in `one-pass/one-pass-text.ts` (lazy, EN and fr-CA); the main catalogues only gained the Home link and the page title.
