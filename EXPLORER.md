# NYC Building Explorer

A local browser demo for exploring NYC's five boroughs, selecting a building, viewing its model attributes, and saving one building in this browser. The default experience uses mouse navigation; the original Valdrada simulator remains available separately.

## Run locally

Requirements: Node.js 22.12 or later, npm, Python 3.11 or later, and a WebGL2-capable desktop browser with hardware acceleration enabled. A discrete GPU is recommended upstream; actual performance depends on the device.

From the project root:

```sh
npm ci
npm --prefix client ci
npm run dev
```

Open [the explorer](http://127.0.0.1:5219/). The development server binds to localhost, uses port 5219, and fails if that port is occupied. The initial city view may take a moment to assemble and compile shaders.

**City assets load on demand.** The release's `Content/tiles`, `Content/models`, and `Content/textures` banks total **4,980 files, about 4.84 GB**, but a session only uses the tiles around the camera and the models and textures its features draw. The dev and preview servers (`client/tools/lazyAssets.js`) serve each file from `client/public` when it is present; otherwise they download that one file from the pinned Hugging Face release on its first request, check its size and SHA-256 against the release listing, store it atomically in `client/public`, and serve it. The first view of Lower Manhattan fetches about 360 MB, and each borough you visit adds its tiles. Later visits are served from disk. The release listing is cached in `.cache/`. A path outside the release returns 404.

To work offline, or to avoid all on-demand downloads, prefetch everything with `npm run assets` (equivalent to `python3 tools/explorer-assets.py`). It writes the same layout, so it can complete a partially filled cache. Interrupted downloads can be restarted with the same command; it reuses existing files after checking sizes and available SHA-256 checksums, retries failed files, and replaces completed files atomically. Set `VALDRADA_LAZY=0` to stop the server from downloading, so missing files return 404. The asset directories and partial downloads inside them are excluded from Git. Internet access is needed for on-demand assets, setup, and optional case refreshes.

## Explore and select

- Drag with the left mouse button to orbit, right-drag to pan, and scroll to zoom.
- Use borough shortcuts to jump between Manhattan, Brooklyn, Queens, the Bronx, and Staten Island. Reset returns to Lower Manhattan.
- Click a building to highlight its footprint and open its profile. Camera drags do not count as selections. Click empty space or press Escape to clear the selection.
- Save a selected building as **My building**. Use the return action to revisit it after navigating or reloading; replace or remove it at any time.
- Open the curated **1321 Flatbush Avenue** case to inspect its red review flag and supporting records.

The explorer leaves optional measured-ground packages disabled (`lc69=0`); these packages are outside the three downloaded asset banks.

The city streams nearby detailed tiles and distant geometry around the view. Building selection operates on loaded detailed footprints; distant skyline geometry requires moving closer before selection. The profile's height, floors, and footprint area describe the compiled model. Unknown values are left unavailable. The model can contain historical geometry, including the pre-collapse building at 1321 Flatbush Avenue.

The explorer defaults to a 500 m detail radius, a 4.5 km coarse skyline, and 1024 px shadows. It skips the simulator's detailed area kits, elevated-rail kit, campus decoration, ambient audio, and unused perception setup. Shader warm-up releases the map when the initial tiles are ready, including sparse views with fewer than five tiles. URL overrides such as `?near=700&macro=6000&sm=2048&ar32=1&el14=1` restore more scenery; the original simulator keeps its own defaults.

One saved building is held in browser local storage, with no account or server-side persistence. Its identity combines dataset version, tile key, and original building record index. The save is specific to this browser and origin; changing between `localhost` and `127.0.0.1` uses a different storage area. Saved model identities are not NYC Building Identification Numbers (BINs). An incompatible release or missing record must be reselected, rather than silently reassigned to a nearby building.

Open [the original simulator](http://127.0.0.1:5219/?mode=simulation) for Valdrada's original drone and first-person controls. Use this clean URL instead of retaining the explorer's performance parameters. See `client/README.md` for simulator controls.

## Case data and boundaries

The only connected safety example is the curated 1321 Flatbush Avenue case. Its official address, BIN, BBL, and footprint were matched to one exact record in the pinned city model. The November 12, 2026 HPD snapshot contains **98 open and 31 closed violations**. The red flag is a prompt to review documented conditions; it is not a structural safety score or a prediction of collapse.

The neighboring Bedford Avenue construction site's Class 1 violation is shown separately as historical context. The supplied DOB record marks it resolved with an accepted correction certificate and no remaining penalty balance. It is not included in the 98 open HPD violations.

This is a retrospective demonstration, not a live citywide safety service. Other buildings have no connected safety assessment, and missing data does not establish safety. Address search, general BIN matching, automated citywide violation ingestion, accounts, and public hosting are outside this demo. See [the evidence notes](docs/explorer-evidence.md) for identity checks, sources, dates, and status distinctions.

To intentionally refresh the one HPD snapshot:

```sh
npm run refresh:case
```

This queries official dataset `wvxf-dwi5` by BIN, checks identity and duplicate records, and rewrites `client/src/explorer/flatbush-hpd.json` with the retrieval timestamp. Review the diff and rerun the explorer tests. Counts and statuses can change; do not change the sourced count to preserve the original example. Refreshing HPD records does not refresh the city geometry, news reports, or the supplied adjacent-site DOB record.

## Verification and release pin

```sh
npm test
npm run test:explorer
npm run build
```

With the dev server running and Google Chrome installed in `/Applications` on this Mac, run `npm run test:browser` for the isolated headless browser acceptance suite. It covers all five boroughs, actual map clicks, saved-building persistence, retry recovery, blocked storage, simulator compatibility, and the WebGL2 fallback. Screenshots and the results report are written to the ignored `output/playwright/` folder.

The first command runs upstream geometry checks. Explorer checks cover picking, saved identities, the HPD snapshot, and the exact Flatbush footprint match; download the assets first for the real-tile check. The production build is written to `client/dist`; serve it at a web server's root path, as required by Valdrada's asset URLs. A build may copy the large downloaded asset banks, so reserve additional disk space.

Browser verification should include selecting neighboring buildings and courtyard buildings, moving across all five boroughs, saving/replacing/removing a building, reloading and returning to it, tile-load failures and retry, and repeated borough jumps to check resource cleanup. Test the original simulator URL separately when changing shared renderer code.

Source and assets are pinned to **Valdrada v0.7.1**. The upstream source commit is `6348e328b7c1127bd900143d8c2de86686cfe4f9`. Keep the release, downloader revision, model identity version, and curated case geometry checks aligned when upgrading. Do not update the dependency lockfiles or downloaded dataset independently without retesting.

Valdrada code remains MIT licensed. Compiled city data includes OpenStreetMap-derived content under ODbL; model, texture, and documentation licenses differ. Preserve the on-screen attribution and consult [LICENSE](LICENSE), [LICENSING.md](LICENSING.md), and [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md) before distributing the demo or its assets.
