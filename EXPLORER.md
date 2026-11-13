# NYC Building Explorer

A local browser demo for exploring NYC's five boroughs, selecting a building, and watching one building in this browser. The default viewer draws simple footprint extrusions, keeping attention on structural warning records rather than photorealistic scenery. The original Valdrada simulator remains available separately.

## Run locally

Requirements: Node.js 22.12 or later, npm, Python 3.11 or later, and a WebGL2-capable desktop browser with hardware acceleration enabled. The lightweight viewer avoids the simulator's textures, detailed models, shadows, and postprocessing. Actual performance still depends on the device.

From the project root:

```sh
npm ci
npm --prefix client ci
npm run dev
```

Open [the explorer](http://127.0.0.1:5219/). The development server binds to localhost, uses port 5219, and fails if that port is occupied. Nearby city tiles stream in as the map opens.

The Vite dev and preview servers download missing city assets on demand from the pinned Hugging Face release. Downloads are verified against the release listing's size and available SHA-256 hash, then cached in `client/public`. First visits need internet access; subsequent requests reuse the local cache. The lightweight viewer only requests tiles. The original simulator can also request models and textures. The complete release has **4,980 files totaling approximately 4.84 GB**, but the initial view does not require downloading it all.

For offline exploration, prefetch all tiles with `npm run assets` (equivalent to `python3 tools/explorer-assets.py`). Use `python3 tools/explorer-assets.py --full` to also prefetch the simulator's models and textures. Both commands can complete a partially filled cache and verify reused files. Set `VALDRADA_LAZY=0` to disable server downloads so missing files return 404. Asset banks and partial downloads are excluded from Git. Plain static production hosting has no download middleware: package the required assets or serve the build with Vite preview for local use.

## Explore and select

- Drag with the left mouse button to orbit, right-drag to pan, and scroll to zoom.
- Use borough shortcuts to jump between Manhattan, Brooklyn, Queens, the Bronx, and Staten Island. Reset returns to Lower Manhattan.
- Search NYC's citywide PAD address index, including Queens hyphenated numbers and address aliases. Select a result explicitly; results without a verified BIN remain location-only and do not inherit nearby buildings' records.
- Click a building to highlight its footprint and open its profile. Camera drags do not count as selections. Click empty space or press Escape to clear the selection.
- Watch one selected building in this browser. Use the return action to revisit it after navigating or reloading; replace or remove it at any time.
- Open the curated **1321 Flatbush Avenue** case to inspect its red review flag and supporting records.

The lightweight viewer retains at most nine nearby tiles, fetches two at a time, caps drawing at 30 fps and one million physical pixels, and stops GPU drawing while idle or hidden. It loads building footprints and heights from nearby tiles only. It does not load the detailed simulator, facade meshes, texture banks, moving crowds, shadows, or postprocessing. Distant city geometry is omitted; jump to a borough or pan the map to load its buildings. Courtyard holes and original building identities remain available for selection.

The profile's height, floors, and footprint area describe the compiled model. Unknown values are left unavailable. The model can contain historical geometry, including the pre-collapse building at 1321 Flatbush Avenue.

One saved building is held in browser local storage, with no account or server-side persistence. Its identity combines dataset version, tile key, and original building record index. The save is specific to this browser and origin; changing between `localhost` and `127.0.0.1` uses a different storage area. Saved model identities are not NYC Building Identification Numbers (BINs). An incompatible release or missing record must be reselected, rather than silently reassigned to a nearby building.

Open [the original simulator](http://127.0.0.1:5219/?mode=simulation) for Valdrada's original drone and first-person controls, after installing the full asset banks. This optional simulator has much higher GPU requirements. Use this clean URL instead of retaining the explorer's performance parameters. See `client/README.md` for simulator controls.

## Case data and boundaries

The curated 1321 Flatbush Avenue case has an official address, BIN, BBL, and footprint matched to one exact model record. Its November 12, 2026 HPD snapshot contains **98 open and 31 closed violations**. The red marker identifies a retrospective collapse case. The HPD count is housing-condition context, not a structural-risk threshold or prediction of collapse. Its current agency records load separately from the historical snapshot.

Selecting an address with a verified BIN automatically queries DOB BIS civil penalties, DOB NOW civil penalties, DOB OATH/ECB violations, DOB complaints, and HPD housing violations. Clicking a model first requires a reliable official footprint match. The panel shows source statuses, retrieval time, separate grouped totals, and a bounded recent-record preview. DOB BIS and DOB NOW can overlap; their totals are never summed. Successful results are cached for five minutes; **Refresh official records** bypasses that cache. Failed sources show unavailable, never zero. See [DOB source coverage](docs/dob-records.md).

**Building summary** starts automatically when a verified building is selected. It reviews older record pages in the background, summarizes the main reported issues and agency statuses, and shows progress or partial coverage. Switching buildings cancels the previous review; refreshing starts a fresh review. The summary reads published API text, not scanned documents, and does not assess structural safety.

**Issues and resolution history** explains each record in plain language, with its published status and labeled dates. The original city wording remains expandable. Missing resolution dates are explicit; inspection, certification, and disposition dates are not presented as proof of repair. **Load more issues** fetches older records in bounded pages for that same BIN, so the history is not limited to the initial 20 records per source.

The profile includes six demo **record-review priorities**: U (Unrated), A (No flagged records in checked sources), B (Monitor), C (Priority review), D (Red flag), and E (Official emergency, reserved). Active Class 1 OATH/ECB records or documented collapse history produce D. Flatbush's D includes retrospective evidence; the app does not claim to have predicted its collapse. The 98 HPD violations alone cannot create D. Missing or uncertain coverage cannot create A. See [the exact rules and limitations](docs/rating-methodology.md).

Nearby construction context automatically queries official BIS and DOB NOW permit locations within 100 metres. Each result retains its own BIN, work type, source status, issuance/expiration dates and distance. Issued unexpired permits may produce B context; they do not establish active work, a shared wall or unsafe conditions. Results are bounded, and missing, partial or stale coverage is explicit. The supplied Bedford Avenue stop-work violation remains a separately resolved historical record.

Current façade-condition assessments, active vacate orders and active stop-work orders are not yet connected as dedicated feeds. Historical violations or complaint dispositions do not establish whether an order is currently active.

The neighboring Bedford Avenue construction site's Class 1 violation is shown separately as historical context. The supplied DOB record marks it resolved with an accepted correction certificate and no remaining penalty balance. It is not included in the 98 open HPD violations.

Watching a building currently saves it locally; no background monitoring or outbound alerts are connected. Neighbor reports are local drafts with photo previews and a download action, not city filings. Use the supplied official NYC reporting link to submit a report separately. Safety warnings are intended to remain free, and the demo has no payment flow.

Published records load on selection; this is not background citywide monitoring or a structural safety assessment. Missing records do not establish safety. The official address index covers all five boroughs, but a search result is not a guarantee of a matching historical 3D model or complete records. See [address coverage](docs/address-coverage.md) and [case evidence](docs/explorer-evidence.md). Accounts, automated alerts and public hosting remain outside this demo.

Live record lookups are unauthenticated by default, and NYC Open Data throttles them per IP address; a busy demo can see "NYC data service is busy". To raise that limit, create a free app token in a NYC Open Data account and start the server with `VITE_NYC_APP_TOKEN=<token> npm run dev` (or put it in `client/.env.local`). The token is added to Open Data queries as `$$app_token`, never to GeoSearch. An app token only identifies the client and is visible in the built page; never use the account's secret token. An invalid token makes Open Data reject every lookup with HTTP 403.

To intentionally refresh the one HPD snapshot:

```sh
npm run refresh:case
```

This queries official dataset `wvxf-dwi5` by BIN, checks identity and duplicate records, and rewrites `client/src/explorer/flatbush-hpd.json` with the retrieval timestamp. Review the diff and rerun the explorer tests. Counts and statuses can change; do not change the sourced count to preserve the original example. Refreshing HPD records does not refresh the city geometry, news reports, or the supplied adjacent-site DOB record.

## Verification and release pin

```sh
npm test
npm run test:explorer
npm run test:addresses
npm run test:ratings
npm run build
```

Run `npm run audit:addresses` for the live, representative five-borough address audit (internet required). This is a smoke check, not an exhaustive census. `npm run audit:pad` runs the offline audit against the pinned PAD 26c release (per-borough address, BIN, footprint and sampled model-join counts; see [PAD coverage](docs/pad-coverage.md)); it downloads about 0.5 GB into `.cache/address-coverage` once. With the development server running, `node tools/address-browser.mjs` verifies automatic DOB pulls, explicit refresh, and missing-BIN behavior using deterministic API fixtures.

With the dev server running, run `npm run test:browser` for the isolated headless browser acceptance suite. It covers all five boroughs, actual map clicks, saved-building persistence, retry recovery, blocked storage, bounded rendering resources, and the WebGL2 fallback. The heavy simulator compatibility check is opt-in: `npm run test:browser -- --simulation`. Screenshots and the results report are written to the ignored `output/playwright/` folder.

Browser harnesses (`tools/*-browser.mjs`) launch headless Chrome through `tools/browser.mjs`: `CHROME_PATH` overrides the executable; otherwise a local macOS Chrome is used when installed, else Playwright's bundled Chromium (`npx playwright install chromium`). `EXPLORER_URL` points them at another server, and `EXPLORER_MOCK_NYC=1` replaces live NYC Open Data and GeoSearch with empty responses in `explorer-browser.mjs`, whose checks do not depend on agency data. The other harnesses always use their own fixtures.

**Continuous integration.** `.github/workflows/explorer.yml` runs on every pull request and on pushes to `main`, as three required checks: `unit` (`node --test client/tools/tests/*.mjs`, including geometry, identity/API, ratings/flags and performance policy), `build` (source compilation; `client/public` holds no city bank on CI), and `browser` (all five harnesses against `npm run dev` on Playwright Chromium, with NYC services mocked). CI never downloads the tile bank: `npm run assets:test` (`client/tools/fetch-test-tiles.mjs`) fetches only the ~40 tiles the unit tests read (about 31 MB), and the dev server's lazy loader streams the tiles each browser check views, both verified against the release listing and cached between runs. A failed browser run uploads `output/playwright` screenshots and reports plus the dev-server log as the `explorer-browser-reports` artifact.

The first command runs upstream geometry checks. Explorer checks cover picking, saved identities, the HPD snapshot, and the exact Flatbush footprint match; download the assets first for the real-tile check. The production build is written to `client/dist`; serve it at a web server's root path, as required by Valdrada's asset URLs. A plain build copies any downloaded asset banks, so reserve additional disk space. For a public deployment, build with `VALDRADA_ASSET_REVISION=<dataset commit>` instead: the banks are then left out of `dist` and read from that immutable release with SHA-256 verification and browser caching. See [docs/hosting.md](docs/hosting.md#verified-release-assets-in-the-browser).

Browser verification should include selecting neighboring buildings and courtyard buildings, moving across all five boroughs, saving/replacing/removing a building, reloading and returning to it, tile-load failures and retry, and repeated borough jumps to check resource cleanup. Test the original simulator URL separately when changing shared renderer code.

Source and assets are pinned to **Valdrada v0.7.1**. The upstream source commit is `6348e328b7c1127bd900143d8c2de86686cfe4f9`. Keep the release, downloader revision, model identity version, and curated case geometry checks aligned when upgrading. Do not update the dependency lockfiles or downloaded dataset independently without retesting.

Valdrada code remains MIT licensed. Compiled city data includes OpenStreetMap-derived content under ODbL; model, texture, and documentation licenses differ. Preserve the on-screen attribution and consult [LICENSE](LICENSE), [LICENSING.md](LICENSING.md), and [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md) before distributing the demo or its assets.
