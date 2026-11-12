# Official building connection: measured sample

Measured November 12, 2026, at 6:37 p.m. America/New_York against the downloaded **Valdrada v0.7.1** city and the live [NYC Building Footprints dataset](https://data.cityofnewyork.us/resource/5zhs-2jue.json).

**99 of 100 sampled model buildings passed the conservative footprint match.** This is a small, fixed neighborhood sample, **not a citywide accuracy estimate or a guarantee that every NYC address has a matching 3D building**. The model and official dataset share source geometry, so close geometric agreement is expected; this does not independently verify the building's present physical condition.

## Sample and results

The harness takes ten evenly spaced original record indices from each of two fixed tiles per borough. It considers records with a valid polygon-interior point and does not choose buildings based on whether a match succeeds. The API is queried with a point inside the filled footprint, excluding courtyard holes. There are at most two concurrent requests.

| Borough | Neighborhoods / tile keys | Sampled | Matched | Ambiguous | No match | Service errors |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Manhattan | Financial District `-7_16`; Harlem `3_-6` | 20 | 20 | 0 | 0 | 0 |
| Brooklyn | Flatbush `2_31`; Downtown Brooklyn `-4_19` | 20 | 20 | 0 | 0 | 0 |
| Queens | Long Island City `4_8`; Jackson Heights `13_7` | 20 | 19 | 0 | 1 | 0 |
| The Bronx | Grand Concourse `7_-10`; Fordham `12_-18` | 20 | 20 | 0 | 0 | 0 |
| Staten Island | St. George `-18_30`; Great Kills `-30_50` | 20 | 20 | 0 | 0 | 0 |
| **Total** | **10 tiles** | **100** | **99** | **0** | **1** | **0** |

Matching requires at least **90% area coverage of both polygons** and an intersection-over-union (IoU) of at least **0.82**. The implementation compares the complete polygon area, including holes and MultiPolygon components, rather than choosing a nearest centroid. Multiple qualifying candidates remain ambiguous. These are conservative application thresholds, not agency-issued identity criteria, and this small sample was not used to tune them.

For the 99 matched samples, minimum IoU was **0.993552**, median **0.999997**, and maximum **0.9999999**. The only unmatched sample was `v0.7.1:4_8:67` in Long Island City: the official point query returned **zero candidates** at longitude `-73.94365250004205`, latitude `40.74289700002801`. This establishes only that the tested point lookup found no footprint. It does not establish a demolition, missing legal registration, or unsafe condition.

## Address-to-model probes

Each probe used live [NYC GeoSearch](https://geosearch.planninglabs.nyc/v2/search?text=1321%20Flatbush%20Avenue%20Brooklyn&size=8), retained a result with a valid BIN in the intended borough, fetched that BIN's official footprint, then compared it with the model records in the target tile and its eight neighbors.

| Address query | Official BIN | Matched model ID | IoU |
| --- | --- | --- | ---: |
| 20 West 34th Street, Manhattan | `1015862` | `v0.7.1:-3_7:35` | 1.000000 |
| 1321 Flatbush Avenue, Brooklyn | `3120364` | `v0.7.1:2_31:130` | 0.999999 |
| 22-25 Jackson Avenue, Queens | `4608235` | `v0.7.1:3_8:215` | 0.993359 |
| 851 Grand Concourse, Bronx | `2002869` | `v0.7.1:7_-10:18` | 1.000000 |
| 10 Richmond Terrace, Staten Island | `5000063` | `v0.7.1:-18_30:164` | 0.999999 |

All five probes matched. IoU is rounded in this table. The Flatbush result resolves to the same BIN and model ID as the separately maintained curated case; its live lookup does not update that frozen case snapshot.

Two malformed BIN inputs and a location outside NYC were also rejected with `INVALID_INPUT` before a network request. No service errors occurred during this live run. Timeout, cancellation, wrong-BIN replies, empty data, and partial dataset failure are separate offline API/connection tests; this sample does not claim those failures occurred live.

## Reproduce and inspect

After downloading the release-matched city tiles:

```sh
node tools/explorer-match-rate.mjs --refresh
```

The default is ten buildings per tile, 100 in total. `--per-tile=5` runs a smaller 50-building sample. The source script records the exact neighborhood coordinates and selection procedure.

The run writes ignored local evidence to `output/coverage/report.json` (model IDs, query points, result statuses, scores, BINs, retrieval times, and address probes) and `output/coverage/footprints.json` (normalized footprint responses). A run without `--refresh` reuses stored footprint responses and their original retrieval timestamps; address probes still query live services. Remove the cache or use `--refresh` for a new measurement. The results above describe the November 12 run and are not rewritten automatically when the script runs again.

The direct records view should remain usable by official BIN when no unique model match exists. Unmatched and ambiguous model buildings must not inherit a nearby property's records. A missing result, zero violations, or a successful geometric match is never a structural safety assessment.
