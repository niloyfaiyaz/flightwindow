# FlightWindow — Idea Review and Roadmap

_Reviewed December 2026 against open-source flight-search projects on GitHub._

## 1. The idea in one line

Search a **window** of dates instead of one date pair. Show cached prices as a departure × return matrix, open real itineraries for one cell, compare them in code, and offer an optional AI explanation that is checked against those facts.

## 2. Verdict

The idea is sound and well defended. The way it's built is more careful than most open-source projects in this space. The gap was the **workflow after discovery**. You could look at only one date pair at a time and only round trips, with passengers and cabin hardcoded. That gap is what this change addresses.

| Dimension | Assessment |
| --- | --- |
| Problem fit | Strong. Flexible-date search is a real pain point. Google Flights' date grid is the main incumbent, and open-source tools (`fli search_dates`) only return lists of cheapest dates, not a two-dimensional matrix you can explore. |
| Trust model | Excellent and rare. Missing fares are never invented, numbers are computed in Python before any AI runs, the AI output is constrained to known candidate and evidence IDs, prose is checked against rules, and the factual comparison still works when AI fails. Most AI travel repos (LetsFG, flightclaw, tripsage) let the model rank or recommend freely. |
| Data honesty | Good. Cached prices and live offers are labelled as separate sources, and sandbox inventory is called out. |
| Workflow depth | Was weak: one cell at a time, round trip only, 1 adult in economy, and no way to keep options while moving between dates. |
| Operability | Process-local stores and a single worker. Fine for a student project. Moving to Redis is one module change. |

## 3. What comparable open-source projects do

| Project | What it shows | Lesson for FlightWindow |
| --- | --- | --- |
| [punitarani/fli](https://github.com/punitarani/fli) (~3.5k★) | Google Flights library, CLI and MCP server. Separate `search_flights` and `search_dates` (cheapest dates across a range). Rich filters: `max_stops`, departure time window, airlines, alliances, layover min/max, `sort_by`, passenger mix. | Expose **filters as configuration**, not hardcoded values. Its `top_n` cap (round trips cost `1 + top_n` fetches) is a good example of bounding provider fan-out, the same concern as the week-block planner here. |
| [AWeirdDev/flights](https://github.com/AWeirdDev/flights) (fast-flights, ~2.1k★) | A typed query of `FlightQuery` legs, with `trip="multi-city"` and per-leg filters (stops, airlines, time windows, layovers). | **Model trips as a list of legs.** Round trip is just two legs. This is how multi-city was added here (`journeys[]`). |
| [MikkoParkkola/trvl](https://github.com/MikkoParkkola/trvl) | Merges several providers, "shift-day pricing", typed source statuses, a learned traveller profile. | Its rule "honest when a source fails, never an empty result presented as nothing found" matches FlightWindow's missing-fare stance. Its saved traveller profile supports **saved presets**. |
| [lesecuritae/Traviorel](https://github.com/lesecuritae/Traviorel) | Self-hosted, *deterministic* travel comparison. | Confirms the "deterministic first, AI optional" positioning. |
| [duffelhq/duffel-components](https://github.com/duffelhq/duffel-components), [duffel-api-javascript](https://github.com/duffelhq/duffel-api-javascript) | Official Duffel UI components (ancillaries, seat maps) and SDK. | A path to bags and seat selection later, without building that UI yourself. The Duffel offer-request body supports `max_connections` and N slices, both used now. |
| [Telsho/react-google-flight-datepicker](https://github.com/Telsho/react-google-flight-datepicker) | A range date picker modelled on Google Flights. | A possible UX upgrade over four separate `<input type="date">` fields. |
| [kevit/awesome-flights](https://github.com/kevit/awesome-flights) | Curated list of flight-search tools. | A useful competitive scan for the project write-up. |

**Where FlightWindow is ahead:** grounded AI with validation that rejects bad output, explicit sandbox and cache disclosures, no invented data, and accessibility work (drawer focus handling, keyboard listbox, screen-reader captions).

**Where it was behind:** no multi-city, no filters (stops, cabin, passengers), no way to keep options across searches, and no saved searches. Discovery requests ran strictly one after another with no caching.

## 4. What was built in this change

### 4.1 Config file + UI presets
- **`flightwindow.config.json`** (repo root, override with `FLIGHTWINDOW_CONFIG`) holds non-secret settings. It is validated by Pydantic with `extra="forbid"`, and an invalid file stops the backend at startup with the file name in the error.
  - `search`: default currency, adults, cabin, max connections.
  - `limits`: window size, multi-city legs, shortlist size, discovery concurrency.
  - `cache`: TTLs and capacities for fares, offers, comparisons and shortlists.
  - `presets`: shared search presets, **relative to today** (`depart_in_days`, `trip_length_days`) so they never go stale. Validated so a preset can't exceed the window limit.
- **`GET /api/config`** serves only the public part (cache internals stay on the server). The frontend falls back to built-in defaults if the call fails.
- **UI**: preset chips above the search form, "+ Save current search" (saved in the browser, with every storage access wrapped in try/catch), and an Adults / Cabin / Stops row that now reaches Duffel. Previously this was hardcoded to 1 adult in economy.

### 4.2 Multi-flight selection
- **Shortlist across dates.** Every detailed-offer card (round trip or multi-city) has a ☆ Shortlist button. Pinned options collect in a tray (up to `max_shortlist`, one route at a time). **Compare N options** calls `POST /api/shortlist/compare` with offer **IDs only**. The server looks the offers up in its own store, so the client can't inject data into the AI prompt. It builds the comparison with every pinned option as a candidate (`include_all=True`), and the existing AI panel works on the result. Candidates now include `travel_dates`, so options on different dates can be told apart.
- **Multi-city trips.** A "Multi-city" tab with 2 to `max_multi_city_legs` legs calls `POST /api/multi-city`, which sends one Duffel offer request with N slices. Offers are normalized to `TripOffer.journeys[]` and compared by the same engine, now generalized from outbound/inbound to any list of journeys.

### 4.3 Workflow optimizations
| Before | After |
| --- | --- |
| Fare blocks fetched strictly one at a time | Bounded worker pool (`discovery_concurrency`, default 2). The first failure cancels the remaining blocks, so the whole search still fails rather than showing partial data. |
| Every reopen or re-search called the provider again | TTL caches: Travelpayouts blocks (15 min) and Duffel offer responses (5 min), keyed by the full search. |
| One date pair visible at a time; options lost when switching cells | Shortlist tray keeps options across cells and compares them together. |
| Typing every leg's origin | Leg chaining: the next leg starts where the previous one ended, and new legs default to the previous date + 3 days. |
| Re-entering common searches | Relative presets plus saved searches. |
| Backend URL hardcoded in 4 files | `lib/apiBase.ts` with a `VITE_API_BASE` override. |

### 4.4 Bug found during live testing (fixed)
A per-offer shortlist store with a 2,000-entry cap was evicted by a single Duffel sandbox response, which can hold 1,400–1,600 offers. Pinning from a second date pair then made the first pin "expire". The store now keeps **one entry per search** (`shortlist_search_capacity`). There is a regression test for this.

## 5. Known issues and recommended next steps

1. ~~**Airport codes break the matrix.**~~ **Fixed.** Travelpayouts returns city codes (`NYC`, `LON`) for airport searches (`JFK`, `LHR`), and the strict route check rejected the whole response with a 502. The backend now asks Duffel Places for the airport's city code (cached for 24 hours) and accepts rows only for that confirmed city. The response reports `origin_city`/`destination_city`, and the matrix shows a "City-wide fares" disclosure. An unknown city or a failed lookup still rejects the response, as before.
2. **Flexible dates per multi-city leg.** Today each leg has one date. A ±N-day window per leg multiplies the number of provider calls, so it needs a budget, as `fli`'s `top_n` cap does.
3. **Shared state for multiple workers.** The caches and stores are process-local. Moving them behind one interface backed by Redis allows several workers and survives restarts.
4. **Filters on the cached matrix.** Travelpayouts rows include `number_of_changes`, so "nonstop only" could also apply to the matrix, with clear wording that this is still cached data.
5. **Price watch.** Save a preset and re-run it on a schedule, alerting when the lowest observed fare drops. This is the most common feature in the deal-tracker repos.
6. **AI key.** The `OPENAI_API_KEY` in the local `.env` returned 401 during testing. The factual comparison still worked, which is the intended behaviour.
