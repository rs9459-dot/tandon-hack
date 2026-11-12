---
status: draft # draft → confirmed (user approved) → in-progress → done
created: 2026-11-12
branch: "feature/building-explorer"
---

# Address search and live records for any building — Plan

## Objective

Today the explorer knows one building: 1321 Flatbush Avenue is hand-matched to a BIN, and every other building shows as "Building 131 · tile 2_31" with no address or records. This plan makes any building identifiable and inspectable. A user can type an address and fly to that building, or click any building and see its official address, BIN, and current HPD and DOB records, fetched live from NYC's public services. It is for a demo audience who will ask "what about my building?" right after seeing the Flatbush case.

## Do-not-change boundaries

- Upstream Valdrada rendering and streaming (`client/src/world/`, `client/src/core/`, `client/src/shared/`). Read `project`/`unproject` from `shared/geo.js`; do not edit it.
- The original simulator at `?mode=simulation`.
- The curated Flatbush case: `cases.js`, `flatbush-hpd.json`, `tools/explorer-case.py`, and the wording in `docs/explorer-evidence.md`. It stays a frozen, dated snapshot.
- The saved-building identity format (`v0.7.1:<tile>:<index>`) and its storage key. Existing saves must keep working.
- The downloaded tile assets and the asset downloader.

## Decisions locked

- **No backend.** All three services answer cross-origin requests from the browser (checked 2026-11-12, `Access-Control-Allow-Origin: *`). The demo stays a static client.
- **Identity comes from the official footprint, not from the nearest address.** Click → a point inside the model footprint → NYC Building Footprints (`5zhs-2jue`, `intersects(the_geom, POINT)`) → BIN. The returned polygon is then compared with the model footprint. This is the same rule the Flatbush case uses, generalised.
- **Fail closed.** If the footprint query returns nothing, returns several, or the polygons do not overlap enough, the building shows model facts only and says no official match was found. Records are never attached to a neighbour.
- **Address is shown only when GeoSearch agrees on the BIN.** GeoSearch results carry `addendum.pad.bin`; an address whose BIN differs from the matched one is discarded.
- **Records are joined by BIN only.** HPD's own latitude/longitude is known to be off (see the evidence notes) and is not used.
- **Live records are labelled with their retrieval time** and are kept separate in the UI from the curated Flatbush snapshot.
- **No API token in the client.** Requests are unauthenticated, cached per BIN for the session, and cancelled when the selection changes. A token can be added later through an env var if throttling shows up.
- **Missing data never reads as safe.** Zero records, a failed request, and no match each get their own wording.
- **DOB and HPD severity classes are shown side by side, never merged** into one count.

## Phases

### Phase 1: Measure how often model buildings match official footprints

The whole plan rests on the model footprints lining up with NYC's. Flatbush matched within 0.5 m; one building is not a rate.

- [ ] Add `tools/explorer-match-rate.mjs`: read a fixed sample of tiles (at least two per borough, about 500 buildings in total), take an interior point per footprint, query `5zhs-2jue`, and score polygon overlap.
- [ ] Report per borough: matched, ambiguous (several footprints), none, and the overlap distribution.
- [ ] Pick the overlap threshold from the data and record it and the results in `docs/explorer-evidence.md`.

**Acceptance:** a written match rate per borough and a chosen threshold. If the citywide rate is under about 85%, stop and revise this plan before Phase 2.
**Verify:** `node tools/explorer-match-rate.mjs` (needs downloaded assets and network).

### Phase 2: Identity module — click to BIN and address

- [ ] `client/src/explorer/identity.js` (pure, no network): interior point of a polygon with holes, polygon overlap score, point-in-footprint, and the match decision (`matched` / `ambiguous` / `none`).
- [ ] `client/src/explorer/nyc-api.js`: footprint-by-point, footprint-by-BIN, GeoSearch autocomplete and reverse. Each validates the response shape, takes an `AbortSignal`, times out, and returns a typed error instead of throwing raw.
- [ ] Session cache keyed by model identity and by BIN.
- [ ] Tests in `client/tools/tests/explorer.mjs` with recorded fixtures: a clean match, a courtyard building, an L-shaped building whose vertex average falls outside it, two footprints on one point, an empty response, a malformed response, and Flatbush resolving to BIN 3120364 while its neighbour does not.

**Acceptance:** the new tests pass offline; Flatbush's live lookup returns the same BIN and BBL as the curated case.
**Verify:** `npm run test:explorer`

### Phase 3: Profile panel shows identity and live HPD records

- [ ] Move panel rendering out of `explorer.js` (287 lines today) into `client/src/explorer/panel.js` before adding to it.
- [ ] On selection: show model facts at once, then the address and BIN when the match resolves, with loading, no-match, offline, and error states.
- [ ] HPD violations (`wvxf-dwi5`) by BIN: open and closed counts by class (A, B, C, I), the most recent open items, the retrieval time, and a link to the source query. Counts come from a grouped query; the list is paged.
- [ ] Saved building shows its address when one is known, falling back to the current label.
- [ ] The Flatbush case keeps its curated panel. A selection that resolves to BIN 3120364 opens that case, not the generic panel.
- [ ] Tests for count aggregation and for each panel state.

**Acceptance:** clicking any matched building shows its address, BIN, and HPD counts within a few seconds; switching selection quickly never shows one building's records under another's address.
**Verify:** `npm run test:explorer && npm run build`, then `npm run test:browser` extended to select three buildings in different boroughs.

### Phase 4: Address search

- [ ] Search box in the header with debounced GeoSearch autocomplete, keyboard navigation, and Escape to close.
- [ ] Choosing a result: take its BIN, fetch the footprint by BIN, project its interior point, fly there, wait for the tile, then select the model building that contains the point and passes the overlap check.
- [ ] If the model has no matching building (new construction, demolished, or a merged footprint), keep the camera on the location and say so. Do not select the nearest building.
- [ ] Results outside the five boroughs or without a BIN are not offered.
- [ ] Tests for result filtering and for the "address found, no model building" path.

**Acceptance:** searching "1321 Flatbush Avenue" selects model record `v0.7.1:2_31:130`; an address in each other borough lands on the right building; a no-BIN result gives a clear message.
**Verify:** `npm run test:explorer && npm run build && npm run test:browser`

### Phase 5: DOB records

- [ ] Add DOB violations (`3h2n-5cm9`), OATH/ECB violations (`6bgk-3dad`), and DOB complaints (`eabe-havv`) by BIN, each in its own section with its own status vocabulary.
- [ ] One failed dataset does not blank the others; its section shows the error.
- [ ] Field names and status values are checked against live responses first and recorded in the evidence notes.

**Acceptance:** Flatbush's neighbour at 2621 Bedford Avenue (BIN 3430674) shows the ECB violation already cited in the evidence notes, with the same resolved status.
**Verify:** `npm run test:explorer && npm run build && npm run test:browser`

### Phase 6: Documentation

- [ ] Update `EXPLORER.md`: what is live, what is curated, that selecting or searching sends an address or coordinates to NYC services, and offline behaviour. Remove address search and BIN matching from the "outside this demo" list.
- [ ] Add the measured match rate and its limits to `docs/explorer-evidence.md`.

**Acceptance:** the docs describe the shipped behaviour and no longer contradict it.
**Verify:** `npm test && npm run test:explorer && npm run build`

## Risks

- HIGH: model footprints may not match official ones outside the tested case (simplified, merged, or out-of-date geometry). → Phase 1 measures this first and can stop the plan; unmatched buildings fail closed.
- MEDIUM: unauthenticated Socrata requests can be throttled during a live demo. → per-BIN cache, request cancellation, grouped count queries, and a visible retry; an env-var token is the fallback.
- MEDIUM: fast clicking can show stale records under a new selection. → every request is tied to the selection and aborted when it changes; a test covers it.
- MEDIUM: a lot with several buildings, or one building with several addresses, gives a surprising address. → show the BIN's address only when GeoSearch agrees on the BIN, and show BBL so the lot is visible.
- LOW: the model contains buildings that no longer exist (it has pre-collapse Flatbush). → the panel shows the footprint's status and construction year from `5zhs-2jue` where present.
- LOW: dataset field names change. → response validation fails with a clear message, not a blank panel.

## Open questions

Must be resolved before `status: confirmed`.

1. **Does the red flag apply to every building, or stay Flatbush-only?** The 50-open-violations rule is documented today as "not applied to unconnected buildings". Options: (a) show counts for every building and keep the flag for the curated case only; (b) apply the same 50-open rule everywhere, labelled as a demo rule; (c) flag on open Class C (immediately hazardous) violations instead of a raw total. A raw total favours large buildings: a 300-unit building reaches 50 far more easily than a six-unit one. Recommendation: (a) for this plan, and decide the citywide rule when the flag map is planned.

## Project checklist

- [ ] Existing saved buildings still load after the change
- [ ] New logic with meaningful branching has tests
- [ ] No hardcoded secrets or magic values; thresholds and dataset IDs are named constants
- [ ] `npm test`, `npm run test:explorer`, and `npm run build` run and passing before claiming done
