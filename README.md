# Routes

A phone-first, installable (PWA) planner for Air Canada flights from a Canadian home airport: what flies this week and today, where you can go for a weekend, and a private place for your trips and boarding passes. Built with Angular 21 (standalone components and signals) and a d3-geo world map. Everything personal (trips, passes, preferences) stays on the device unless you choose to share it.

Not affiliated with Air Canada or Air Canada Vacations. Schedules come from public pages and can be wrong or out of date: always check aircanada.com before you travel. No prices, no ads, no affiliate links.

## Pages

Routes are defined in `src/app/app.routes.ts` (all lazy-loaded):

| Path | Page |
| --- | --- |
| `/` | Home: pick your airport, browse destinations |
| `/to/:code` | Destination: flights, weather, typical climate, ground options, photos |
| `/flight/:code/:date[/:flight]` | One day's flights to a destination, with return picks |
| `/map` | World map of routes from your airport |
| `/calendar`, `/calendar/:code` | Week and day view of flights |
| `/saved` | Saved destinations |
| `/today` | Today's flights and live status (optional) |
| `/weekend` | Weekend finder |
| `/commute` | Commute-to-base planner for crew (flights that arrive before report) |
| `/trips`, `/trips/:id` | Your trips; `/trips/import` opens a shared trip |
| `/trips/:id/passes/add`, `/trips/:id/pass/:passId` | Scan or add a boarding pass; the pass view |
| `/trips/:id/files`, `/share`, `/recap`, `/recover` | Trip files, sharing, recap, and "still reachable" if a flight changes |
| `/share-in` | Share target: add a shared PDF, image or calendar file to a trip |
| `/g/:id` | Group trip link (optional, encrypted) |
| `/logbook`, `/profile` | Past flights and travel profile |
| `/reach/:place[/:code]` | Places reachable from a destination |

## Development

```bash
npm install
npm start                 # ng serve on http://localhost:4200
npm test                  # vitest with coverage; `npx vitest run <path>` for a single spec
npm run e2e               # Playwright (set E2E_PORT to pick a port)
npm run build             # production build to dist/ac-explorer/browser
pip install -r scripts/requirements.txt
python3 -m pytest -q scripts/tests   # data pipeline tests
```

The initial bundle budget is 700 kB (warning) and 900 kB (error). `src/app/csp.spec.ts` guards the Content-Security-Policy in `netlify.toml`: no inline scripts and no new external hosts without updating both. `src/app/data/data-health.spec.ts` fails in CI (`CI=1`) when committed data goes stale.

## Data pipeline

The app reads small JSON files from `public/data/`, built by Python scripts in `scripts/` and refreshed by GitHub Actions in `.github/workflows/` (each commits to master only when something changed, rebasing and retrying if another job pushed first; a failed run opens an issue).

| File | What it is | Script | Workflow and schedule (UTC) |
| --- | --- | --- | --- |
| `schedules.json` | Flights per route from the Air Canada Vacations "Where we fly" PDFs, with coverage dates | `fetch-schedules.py` | `update-schedules.yml`, Mondays 06:00 |
| `route-network.json` | Routes flown from the hubs that the PDFs leave out (Wikipedia, OurAirports; no times) | `fetch-route-network.py` | `update-schedules.yml` |
| `transat.json` | Air Transat (TS) routes and flights: hand-curated rows from public pages, plus rows observed weekly in AeroDataBox departure boards (`origin: "aerodatabox"`). The weekly part is **off until you add the `AERODATABOX_KEY` secret** (see [Live Air Transat data](docs/route-finder.md#live-air-transat-data-aerodatabox-optional)) | `build-transat-live.py` | `update-transat.yml`, Tuesdays 07:23 (a green no-op without the key) |
| `advisories.json` | Government of Canada travel advice levels | `build-advisories.py` | `update-reference-data.yml`, Mondays 07:30 |
| `fx.json` | ECB reference rates via Frankfurter (CAD base) | `build-fx.py` | `update-reference-data.yml` |
| `holidays.json` | Public holidays (Nager.Date), this year and next | `build-holidays.py` | `update-reference-data.yml` |
| `ground.json` | Train and bus timetables from open GTFS feeds (corridors to airports) | `build-ground.py` | `update-ground.yml`, 1st and 15th, 05:00 |
| `airport-hotels.json` | Hotels near each hub and gateway airport (OpenStreetMap, ODbL) | `build-airport-hotels.py` | `update-airport-hotels.yml`, quarterly (3rd of Jan/Apr/Jul/Oct), 04:00 |
| `things/<CODE>.json` | Things to do per destination (Wikivoyage EN/FR, CC BY-SA 4.0; OpenStreetMap, ODbL, where Wikivoyage has few) | `build-things.py` | `update-things.yml`, quarterly (10th of Jan/Apr/Jul/Oct), 05:00 |
| `events/<CODE>.json` | Festivals and events per destination (Wikidata, CC0; Paris dated events from Que faire à Paris, ODbL) | `build-events.py` | `update-events.yml`, monthly (6th), 05:20 |
| `climate.json` | Typical monthly weather per destination and hub (Open-Meteo ERA5, CC BY 4.0) | `build-climate.py` | `update-climate.yml`, yearly (2 Sep), 05:17 |
| `cities.json` | City list for places search | `build-cities.py` | manual |
| `land-110m.json` | World outline for the map (Natural Earth, via topojson) | n/a | static |

Destination photos live in `public/img/dest/` (`scripts/photos/`, credits in `credits.json`). Every workflow can also be started by hand from the Actions tab. `schedules.json` refuses to shrink by more than 20% or end less than four weeks ahead unless you tick the override inputs.

## Hosting and Netlify

Netlify builds with `npm ci && npm run build` and serves `dist/ac-explorer/browser`. `netlify.toml` sets the security headers (CSP, Permissions-Policy: camera for boarding-pass scanning, geolocation for the nearest-airport button), `no-cache` for `index.html`, the service worker files and `/data/*`, and long-lived immutable caching for content-hashed build files. The service worker is `public/sw.js` (share target, periodic schedule checks, notifications) wrapping Angular's `ngsw-worker.js`; `ngsw-config.json` lists what it caches. When a new version is ready the app offers a reload, and reloads by itself the next time you come back to it, except on forms and boarding passes.

Netlify functions in `netlify/functions/` (all optional; the app hides the feature quietly when one is missing or its env var is unset):

| Function | Purpose | Env vars |
| --- | --- | --- |
| `flight-status.mts` | Live flight status | `AEROAPI_KEY`, `AEROAPI_DAILY_LIMIT` |
| `events.mts` | Events near a destination | `TICKETMASTER_KEY`, `TICKETMASTER_DAILY_LIMIT` |
| `group.mts`, `group-sweep.mts` | Encrypted group trip links and their daily expiry sweep | `GROUP_DAILY_CREATES` |

## Optional live data

### Live flight status (optional)

On the day of travel, Today and the flight page can show live status (estimated time, gate, inbound aircraft, cancelled) from FlightAware AeroAPI. It is off until you set a key; without one the function answers 503 and the app shows nothing extra.

1. Create an AeroAPI **Personal** key at <https://www.flightaware.com/aeroapi/portal>. The free tier includes about $5 of usage a month, and every AeroAPI query is billed per call (the inbound-aircraft lookup is a second call).
2. In Netlify: Site settings > Environment variables > add `AEROAPI_KEY` (secret, scope: Functions). Optionally add `AEROAPI_DAILY_LIMIT` (default `40` AeroAPI calls per UTC day, counted in Netlify Blobs; `0` turns the feature off). Redeploy.

How it works: `netlify/functions/flight-status.mts` receives only an Air Canada flight number, the origin airport and the scheduled departure minute (never anything else), queries AeroAPI for +/- 3 hours around that departure, keeps the flight that leaves that airport nearest that time, and returns a small normalised JSON. It never contacts Air Canada.

Cost controls, in the order a request meets them:
- Netlify's CDN caches each answer (varied on ident, origin and dep): up to 30 minutes while departure is more than 6 hours away (shortened so an answer never outlives the 6-hour mark), 5 minutes within 6 hours, 1 minute for upstream errors; every cached response carries the same `Netlify-Vary`. The app shows a result for up to 40 minutes when it polls every 30, and 10 minutes within 6 hours. Many people watching AC834 cost one query per window, not one each.
- Only cache misses reach the function. Each IP gets about 10 of those per 10 minutes (429 after), and cross-site requests are refused.
- A global daily budget of `AEROAPI_DAILY_LIMIT` upstream calls (default 40). Past it the function answers `503 {error:'budget'}` until the next UTC day; the app backs off quietly. The counter lives in a strongly consistent Blobs store and every update is conditional (create-if-new, or update-if-ETag-unchanged, retried a few times), so concurrent misses cannot over-spend; if Blobs is unavailable or the retries lose, the function refuses rather than spends.
- The app asks only about flights within 12 h before to 36 h after departure (the flight page: within 6 h), polls every 30 minutes until 6 hours before departure and every 5 minutes after, only while the tab is visible, and stops 30 minutes after departure or on arrival. The endpoint is never cached by the service worker.

Fields to verify on the first live call (the AeroAPI docs were not reachable when this was written, so parsing follows the documented v4 names defensively): `origin.code_iata`, `scheduled_out` / `estimated_out` / `actual_out`, `scheduled_in` / `estimated_in` / `actual_in`, `gate_origin` / `gate_destination`, `terminal_origin` / `terminal_destination`, `inbound_fa_flight_id` (fetched with `ident_type=fa_flight_id`), `actual_on` / `actual_in` on the inbound leg, `aircraft_type`, `cancelled`, `diverted`, and `ident_type=designator` for `ACA###`.

Locally, `netlify dev` serves the function (and a local Blobs store); `ng serve` and the e2e static server do not, and the app hides the status line quietly when the endpoint is missing.

### What's on (optional)

The destination page, the weekend finder and a trip's Prep tab can list events near a destination for the dates in question ("Sat Oct 10 · 20:00 · Coldplay · Estádio da Luz"), from the Ticketmaster Discovery API v2. Each links to Ticketmaster and the card says "Events from Ticketmaster". No prices and no affiliate parameters (the app is non-commercial; Ticketmaster's terms also forbid deriving revenue). **It is off until you add `TICKETMASTER_KEY` in Netlify (step 2 below); adding it turns on live dated events everywhere the card appears. Without it the function answers 503 and the app shows nothing.**

1. Get a free key at <https://developer.ticketmaster.com/> (create an account, then "My Apps"). The free tier allows 5000 calls per day and 5 requests per second.
2. In Netlify: Site settings > Environment variables > add `TICKETMASTER_KEY` (secret, scope: Functions). Optionally add `TICKETMASTER_DAILY_LIMIT` (default `500` upstream calls per UTC day, counted in Netlify Blobs; `0` turns the feature off). Redeploy.

How it works: `netlify/functions/events.mts` takes `?code=<IATA>&from=YYYY-MM-DD&to=YYYY-MM-DD` (a code the app knows; at most 7 days; the app asks for Monday to Sunday weeks, so `from` may be up to 6 days back if `to` is today or later, and `from` at most 121 days ahead), maps the code to city-centre coordinates from `netlify/functions/lib/places.json`, searches within 40 km (`locale=*`, `source=ticketmaster`, `size=200`, `sort=relevance,desc`), drops cancelled and postponed events, keeps the 10 most relevant inside the dates and returns them sorted by date. Airports far from their city (NRT, CDG, MXP...) use the centre coordinates in `netlify/functions/lib/place-centres.json`. After changing `src/app/data/destinations.ts` or that file run `node --experimental-strip-types scripts/gen-places.mjs` (a spec fails when the JSON is stale).

Limits and cost controls: the CDN caches each answer for 6 hours (`Netlify-Vary` on code, from and to); only misses reach the function; each IP gets about 10 misses per 10 minutes; cross-site requests are refused; a global daily budget applies. The app asks only when a view is shown (the weekend finder only after tapping "What's on" on a row), and stays silent on any failure. The response fields (`_embedded.events[].name`, `url`, `dates.start.localDate` / `localTime`, `dates.status.code`, `_embedded.venues[0].name`, `classifications[0].segment.name`) follow the documented v2 names; the docs were not reachable when this was written, so verify them on the first live call.

### Festivals & events (no key needed)

The destination page and a trip's Prep tab list annual festivals near the destination and, for Paris, dated events. It works without any key: the data is built at build time into `public/data/events/<CODE>.json` (same destination list as Things to do) and the app loads one small file when the card is shown (lazy service-worker group `festivals`, so it works offline after the first view). Nothing about the traveller is sent.

- **Annual festivals**: Wikidata (CC0), found by coordinates (festival items within 30 km of the city), ranked by how many Wikimedia pages describe them, at most 15 per destination, English label required, French label only where Wikidata has one. The month is shown only when a source states it (Wikidata's "day in year for periodic occurrence", or the start month agreed by the latest dated editions); otherwise the app says "Month not listed". Festivals whose month overlaps the trip dates are listed first and marked "Same month as your dates" (a whole-month match: check the festival site for this year's dates). Editions of a series, world's fairs and horticultural expos, shrines and other religious buildings are left out, and so are names with an ordinal, a year or "Expo"; items with evidence of recurrence are kept first.
- **Dated events, Paris only**: "Que faire à Paris" open data (ODbL), the next six months, at most 25, events shorter than 90 days, facts only (name, dates, venue, link to paris.fr); price fields are dropped, and contests, workshops, classes, talks and children's activities are left out. Each file records `datedUntil`, the last day the dated list covers; a trip that ends after it reads "Events are listed up to ...", not "no events". **Licence**: Contains data from Ville de Paris, Que faire à Paris, under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) ([dataset](https://opendata.paris.fr/explore/dataset/que-faire-a-paris-/)). The extracts in `public/data/events/` are a derived database redistributed under the same licence (ODbL), and each file's `sources` carries the licence link.
- **Credits**: each card says "Festivals from Wikidata (CC0)" and "Events: Ville de Paris, Que faire à Paris, Open Database License (ODbL). This extract is shared under the same licence." with links; Settings, Data credits lists both. When the Things to do file carries a Wikivoyage article, the card also links its festivals section.
- **Workflow**: `.github/workflows/update-events.yml` runs `scripts/build-events.py` monthly (the Paris dates go stale) and on demand. A destination whose fetch fails keeps its previous file; if fewer than 60 % of destinations are fetched, nothing is written. Run locally with `python3 scripts/build-events.py --only YUL,CDG`; tests: `python3 -m pytest scripts/tests/test_build_events.py`.

### Group trip links (optional)

A trip's menu has "Group trip": one link for your travel companions that shows the shared plan (read-only) plus every member's own status ("On AC834", "Plan B: AC836", "Bus to YUL"), an expected arrival and a meet-up point. No accounts.

How it works: the device generates an AES-GCM 256 key and a random 128-bit group id. The link is `/g/<groupId>#k=<key>[&w=<write token>]`. The key sits in the URL fragment, which browsers never send to a server, so the server (`netlify/functions/group.mts`, Netlify Blobs store `groups`, strong consistency) only holds ciphertext (AES-GCM with the group id bound as additional data, `ac-group:v1:<id>`), the IV, a version and an expiry. The decrypted document is the trip share payload (`src/app/trips/share-codec.ts`: no prep state, changes, offline/calendar marks or "usual" items) with every leg's free-text note and "If we split up" blanked and no load notes plus a member map `{memberId: {name, planLabel, arrival, updatedAt}}` and a meet-up text. Standby list position, PNR and loads are never part of it. The write token is only ever stored on the server as its sha256; a link without `&w=` is view only.

Concurrency: `GET ?id=` returns `{ciphertext, iv, version, updatedAt, expiresAt}`. `PUT ?id=` with `X-Group-Write: <token>` and `{ciphertext, iv, baseVersion}` is a conditional Blobs write (create-if-new or update-if-ETag-unchanged). A stale `baseVersion` or lost race answers 409; the app then re-fetches, merges member entries and the meet-up by `updatedAt` and retries (up to three times). The app remembers the highest version it has seen per group and ignores older answers; a group is capped at 30 members (the stalest entries are evicted on merge, and joining a full group is refused). `DELETE` with the token is "Stop sharing".

Limits and privacy:
- Ciphertext at most 96 KB (a trip that does not fit is retried without its backups); 30 writes and 300 reads per IP per 10 minutes; new groups are limited to 5 per IP per hour and spend from a global daily budget (only a genuine create is charged, right before the write), `GROUP_DAILY_CREATES` (Netlify env var, default `50` per UTC day, `0` turns creating off; counted in the strongly consistent Blobs store `groups-budget` with conditional writes; past it creating answers `503 {error:'budget'}` and the app says sharing is unavailable right now); cross-site requests refused; ids and tokens validated; every response is `Cache-Control: no-store`; `/g/*` is served with `Referrer-Policy: no-referrer`.
- Expiry: 30 days after the trip's last date by default (at least a week and at most 90 days from creation, clamped by the server). A `GET` or `PUT` after expiry answers 410 and deletes the blob; `netlify/functions/group-sweep.mts` (`@daily`) deletes any that are never opened again.
- Anyone holding the link can read it, and with `&w=` can update it, so keep it to your travel companions. Air Canada pass rules do not allow sharing passes or listing details, and the group page says so. Nicknames are 24 characters at most, labels 40, the meet-up note 80.
- The key and token are also kept in this browser's local storage so a reload still works (the router drops the fragment). Clearing site data forgets them; the link itself still works.
- The group page polls every 2 minutes while it is visible. On a host without functions (the e2e static server, `ng serve`) it says "Group sharing needs the online service" and nothing else.

## Service worker switch-off

`public/sw.js` is the registered worker: it adds the share target, periodic schedule checks and notification clicks, then `importScripts('./ngsw-worker.js')`. If a deploy ever has to switch the worker off (a bad `sw.js`, or a cache that cannot recover), do not just delete it: browsers keep running the old copy. Replace the contents of `public/sw.js` with a safety worker and deploy. It should skip waiting, delete every cache (`caches.keys()` then `caches.delete`), call `registration.unregister()` and reload open windows (`clients.matchAll()` then `client.navigate(client.url)`). `/sw.js` is served `no-cache` (see `netlify.toml`), so it is picked up on the next visit. Angular ships a similar `safety-worker.js` for the same purpose.
