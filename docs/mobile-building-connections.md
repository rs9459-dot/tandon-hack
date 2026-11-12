# Phone performance and official building records

The default explorer uses a lightweight map and can open official NYC records by address or Building Identification Number (BIN). It supports searches across all five boroughs, but does **not** guarantee every address has a usable BIN, available records, or a matching 3D footprint.

## Run locally

From the repository root:

```sh
npm install
npm --prefix client install
npm run assets
npm --prefix client run dev -- --host 0.0.0.0
```

Use the URL printed by Vite. On a phone connected to the same network, use the computer's local network address and that port. `npm run assets` downloads the pinned v0.7.1 tile bank and verifies existing files; it does not download the original simulator's model and texture banks. Those are optional with `npm run assets -- --full`.

The records-only route needs no city assets. It still needs an internet connection to retrieve official data.

## Display modes and links

| URL | Behavior |
| --- | --- |
| `/?quality=low` | Lightweight map with at most 350,000 drawing-buffer pixels and a maximum scale of 0.8 relative to CSS dimensions. |
| `/?quality=balanced` | Same lightweight map, up to 1,000,000 pixels and scale 1.0. |
| `/?view=records` | Address search and official records without importing the 3D map or creating a WebGL context. |
| `/?view=records&bin=3120364` | Shareable records link for a seven-digit BIN. |
| `/?quality=low&bin=3120364` | Open the BIN's records and attempt to locate its exact model footprint. |

Without an explicit quality choice, touch devices with a viewport at most 1,024 CSS pixels wide, devices reporting at most 4 GB memory or four CPU cores, and connections reporting Save-Data use Low. Other devices use Balanced. The quality control reloads the selected mode. WebGL2 creation failure automatically opens the records-only view.

Both map modes load at most nine neighboring tiles with two concurrent tile requests. They use simple geometry and colors, without the original texture/model banks, shadows, or post-processing. Map drawing is capped at 30 frames per second during changes; an idle map does not redraw, and hidden tabs suspend GPU drawing. High device pixel ratios do not multiply the drawing-buffer resolution. These are rendering budgets, not measured guarantees of frame rate, battery life, or phone temperature.

For development, `window.__LITE_EXPLORER_STATS()` reports loaded tiles, drawing-buffer pixels, texture count, rendered frames, and context state. The old simulator remains available through its existing simulation routes; these lightweight budgets describe the default explorer.

## How records attach to a building

Address search uses NYC GeoSearch/PAD. Enter at least three characters, then choose the exact suggestion; adding a borough or ZIP helps distinguish similar addresses. Requests are debounced and superseded requests are canceled. A returned location without a valid BIN is shown as unverified and receives no building records.

A BIN from a selected address can open records independently of the map. To attach those records to a model building, the app compares official and model footprints. Clicking a model first queries official footprints at a point inside its filled polygon. Matching accounts for courtyard holes and MultiPolygon geometry and requires at least 90% coverage of **both** shapes and intersection-over-union of at least 0.82. Multiple qualifying shapes, malformed geometry, or no qualifying shape leave the model unconnected. The app never substitutes the nearest building's identity.

While map tiles load, official BIN records can remain visible. A failed or ambiguous model match does not prevent using the records-only view. Changing selection cancels previous work, and late responses cannot replace the new building's records. A direct BIN link validates the identifier's format; it is not proof that an agency has current records for that building.

See [the measured footprint sample](explorer-coverage.md) and [address coverage](address-coverage.md) for dated, bounded checks. Neither is a citywide completeness guarantee.

## Sources, freshness, and privacy

Browser requests go directly to [NYC GeoSearch](https://geosearch.planninglabs.nyc/v2/) and NYC Open Data. Search text, query coordinates, and selected BINs are therefore sent to those public services. The app's saved watchlist stays in this browser's local storage; saving a building does not subscribe it to monitoring or send a notification.

The live panel keeps each agency dataset separate:

| Data | Official dataset |
| --- | --- |
| Building footprints | [5zhs-2jue](https://data.cityofnewyork.us/resource/5zhs-2jue.json) |
| HPD violations | [wvxf-dwi5](https://data.cityofnewyork.us/resource/wvxf-dwi5.json) |
| DOB violations | [3h2n-5cm9](https://data.cityofnewyork.us/resource/3h2n-5cm9.json) |
| DOB ECB violations | [6bgk-3dad](https://data.cityofnewyork.us/resource/6bgk-3dad.json) |
| DOB complaints | [eabe-havv](https://data.cityofnewyork.us/resource/eabe-havv.json) |

Grouped counts come from the full matching dataset query; the recent-record preview is limited to 20 rows per section. Agency statuses retain their original meanings, including HPD class and ECB certification/hearing status when available. Counts across agencies are not added into a safety score.

Successful responses use a bounded, five-minute, in-memory cache with at most 128 entries. The panel displays when records were retrieved; this is the app's retrieval time, **not** a promise that the underlying agency data was updated then. Reloading clears this memory cache. Requests time out after 15 seconds. Rate limits, network failures, malformed responses, and individual dataset failures appear as errors with retry controls; failed sections are not represented as zero records. Partial record responses are not cached.

The curated Flatbush case remains a separate, dated historical snapshot. Opening live records does not refresh that snapshot. General violations and complaints do not imply a connected façade inspection, vacate-order, stop-work-order, or adjacent-construction feed. Report drafts and sample alerts do not file a report or send a notification.

There is no structural scoring or collapse prediction in this connection flow. A complaint is a report, a geometric match establishes only a proposed record identity, and missing or empty records do not establish safety.

## Verification

```sh
npm run test:addresses
node --test client/tools/tests/explorer-performance.mjs
npm run test:explorer
npm test
npm run build
```

With the local server running, `node tools/explorer-mobile-browser.mjs` checks phone layout, rendering budgets, matching and stale-response behavior, records-only navigation, and WebGL fallback using deterministic NYC-service fixtures. Set `EXPLORER_URL` if the server is not at `http://127.0.0.1:5219/`. The current harness launches the macOS Google Chrome executable; its screenshots and report go under ignored `output/playwright/mobile/`. Desktop browser checks are available through `npm run test:browser`.

For a new live footprint sample, run `node tools/explorer-match-rate.mjs --refresh`. Live audits depend on external service availability and are separate from the deterministic tests.
