# NYC address coverage against PAD 26c

Generated 2026-11-13 00:39 UTC by `node tools/pad-coverage/audit.mjs --write-doc` in 1 min. All address, BIN and footprint counts below cover the **entire** pinned PAD release; only the model join (section 6) is a sample, and GeoSearch presence (section 3) is a prediction checked by a small live spot check (section 9). None of these numbers is a safety, structural or records-completeness measure.

## Summary by borough

Measured over the full denominator unless marked. Percentages are of the borough's addresses.

|  | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| PAD addresses (denominator) | 135,427 | 162,510 | 537,810 | 560,303 | 159,089 | **1,555,139** |
| address discovery: predicted in GeoSearch *(model of index)* | 99.94% | 99.98% | 99.97% | 99.88% | 99.992% | **99.94%** |
| one valid BIN | 99.93% | 99.95% | 99.993% | 99.997% | 99.998% | **99.99%** |
| valid BIN with an official footprint | 99.06% | 99.12% | 98.32% | 98.88% | 98.81% | **98.72%** |
| footprint joined to one model building *(tile sample)* | 99.86% | 99.74% | 99.91% | 99.94% | 99.80% | **99.87%** |
| ambiguous: text also in another borough | 15,816 | 835 | 18,402 | 661 | 6,211 | **41,925** |
| ambiguous: several valid BINs | 0 | 0 | 0 | 2 | 0 | **2** |
| placeholder BIN (app treats as verified) | 97 | 75 | 39 | 13 | 3 | **227** |
| range rows that failed to expand | 0 | 0 | 0 | 1 | 0 | **1** |

## Findings

- **Placeholder BINs reach the app as verified identities.** PAD stores an empty BIN as the borough digit plus `000000`. 227 denominator addresses and all 84,682 pseudo-addresses carry one, GeoSearch indexes them, and the app's `/^[1-5]\d{6}$/` check accepts them, so `parseSearchResults` labels them `verified-bin` and the app would request records and footprints for BIN `x000000` (17 rows of the footprint dataset carry such BINs). All 5 pseudo-address spot checks came back as `verified-bin:x000000`. These should take the location-only path; this audit does not change the app.
- **Queens ranges whose hyphen prefix changes length are probably missing from search.** GeoSearch's normalizer re-inserts the hyphen after the low prefix's length, so a range such as 9-01..16-23 Seagirt Boulevard emits "1-001" instead of "10-01" (624 addresses; spot-checked: 15-93 SEAGIRT BOULEVARD, Queens absent).
- **No BIN used by an address has more than one footprint row** in the current footprint dataset, so the app's multi-footprint branch is not exercised by current data.
- **19,700 addresses (12,411 BINs) have a valid BIN but no official footprint**; the app keeps records available without placing a model building.

## Denominator

An **address** is a distinct (borough, five-digit street code, display house number) built from PAD 26c `bobaadr.txt` rows of type blank (real address range) or `V` (vanity address), after expanding each range into the house numbers of its parity. House numbers keep Queens-style hyphens, zero padding after the hyphen, and suffixes (`A`, `1/2`, `GARAGE`, `REAR`, ...). The borough is the tax lot's PAD borough, so the same text on same-named streets in two boroughs is two addresses. Every Street Name Dictionary name in the row's valid local group codes is kept as an alias of that address (aliases are not extra addresses). Pseudo-addresses (`Q`), non-addressable place names (`G`/`N`/`X`), unnamed buildings (`B`), blank walls (`W`), vacant frontages (`F`), vanity street pointers (`R`) and the undocumented `U`/`T` rows are counted in section 1 and excluded from the denominator. Unit numbers and mailing-only addresses are not in PAD and are not covered.

## Sources

| Source | Pin | Details |
| --- | --- | --- |
| PAD 26c (NYC Planning, Bytes of the Big Apple) | SHA-256 `7d37fd4d1d194cbe29e37069ac402bc4e99344fa6a05d6ed4688b68b1e23d21a` | [pad_26c.zip](https://s-media.nyc.gov/agencies/dcp/assets/files/zip/data-tools/bytes/pad/pad_26c.zip), 46,236,382 bytes, 1,325,025 ADR rows |
| GeoSearch PAD normalizer (rules modelled in section 3) | commit `bac9456b5ff4` | https://github.com/NYCPlanning/labs-geosearch-pad-normalize (26c) |
| NYC Open Data `5zhs-2jue` (footprints) | SHA-256 `d0f5a7c66bbe9eb9…` of saved export | 1,082,972 rows of `bin,doitt_id,base_bbl,feature_code,last_status_type`; retrieved 2026-11-13T00:12Z; dataset rows updated 2026-11-08 |
| NYC Open Data `u9wf-3gbt` (centroids) | SHA-256 `a7f353bb163966ed…` of saved export | 1,084,423 rows of `bin,doitt_id,the_geom`; retrieved 2026-11-13T00:18Z; dataset rows updated 2026-05-17 |
| NYC Open Data `64uk-42ks` (pluto) | SHA-256 `cb1d084d8e1e3cb1…` of saved export | 857,347 rows of `bbl,version` where `latitude IS NOT NULL`; retrieved 2026-11-13T00:24Z; dataset rows updated 2026-08-24 |
| Valdrada v0.7.1 model tiles | release SHA-256 per tile | 332 tiles in the 3×3 neighbourhoods of the sample (307 downloaded for this audit, about 285 MB; the rest were already local) |

Open Data exports are live datasets, so they are pinned by retrieval time and file hash rather than an upstream version.

## 1. PAD 26c address-directory rows by type

| ADR rows | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| real | 60,092 | 115,864 | 368,073 | 487,829 | 148,308 | **1,180,166** |
| vanity | 591 | 136 | 294 | 213 | 108 | **1,342** |
| pseudo | 3,752 | 7,359 | 15,204 | 12,372 | 5,332 | **44,019** |
| vanity-real-street | 19 | 69 | 11 | 78 | 41 | **218** |
| naub | 765 | 3,136 | 4,855 | 6,669 | 3,126 | **18,551** |
| blank-wall | 844 | 4,858 | 4,254 | 12,870 | 9,226 | **32,052** |
| vacant-frontage | 1,296 | 4,894 | 4,223 | 12,080 | 12,046 | **34,539** |
| nap-complex | 239 | 233 | 401 | 324 | 89 | **1,286** |
| nap-simplex | 1,218 | 1,026 | 1,050 | 935 | 320 | **4,549** |
| nap-constituent | 1,609 | 1,511 | 2,071 | 1,741 | 555 | **7,487** |
| undocumented-U | 200 | 99 | 199 | 147 | 30 | **675** |
| undocumented-T | 53 | 27 | 24 | 31 | 6 | **141** |

## 2. Address denominator

| Addresses | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Addresses (denominator)** | **135,427** | **162,510** | **537,810** | **560,303** | **159,089** | **1,555,139** |
| from expanded ranges | 96,550 (71.29%) | 58,921 (36.26%) | 209,003 (38.86%) | 93,030 (16.60%) | 15,991 (10.05%) | **473,495 (30.45%)** |
| hyphenated house number | 117 (0.086%) | 98 (0.060%) | 979 (0.18%) | 531,084 (94.79%) | 184 (0.12%) | **532,462 (34.24%)** |
| house-number suffix | 3,564 (2.63%) | 18,705 (11.51%) | 62,061 (11.54%) | 133,420 (23.81%) | 23,398 (14.71%) | **241,148 (15.51%)** |
| vanity only | 1,083 (0.80%) | 340 (0.21%) | 628 (0.12%) | 358 (0.064%) | 125 (0.079%) | **2,534 (0.16%)** |
| real and vanity | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | **0 (0.00%)** |
| in a range crossing its hyphen prefix | 59 (0.044%) | 0 (0.00%) | 0 (0.00%) | 9,087 (1.62%) | 0 (0.00%) | **9,146 (0.59%)** |
| with street-name aliases | 43,228 (31.92%) | 41,980 (25.83%) | 169,832 (31.58%) | 88,058 (15.72%) | 34,696 (21.81%) | **377,794 (24.29%)** |
| street-name forms (address × alias) | 279,040 | 312,374 | 974,918 | 898,214 | 252,929 | **2,717,475** |
| same key also a pseudo-address | 1 (0.001%) | 0 (0.00%) | 0 (0.00%) | 3 (0.001%) | 0 (0.00%) | **4 (0.000%)** |
| pseudo-addresses (excluded) | 9,838 | 12,404 | 34,014 | 21,457 | 6,969 | **84,682** |

Range rows that could not be expanded: **1** (Queens vanity:unparseable-house-number: 1).

## 3. Address discovery (predicted GeoSearch presence)

The app searches NYC GeoSearch, which indexes PAD through NYC Planning's normalizer. This audit reproduces that normalizer's row filters, range classification, street-name join and coordinate requirement offline. It is a **model of an external pipeline**, using today's footprint-centroid and PLUTO exports in place of the ones GeoSearch used at build time, so these are predictions, not measurements of the live index.

| Addresses | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| predicted indexed (building centroid) | 132,676 (97.97%) | 159,479 (98.13%) | 523,958 (97.42%) | 550,056 (98.17%) | 155,204 (97.56%) | **1,521,373 (97.83%)** |
| predicted indexed (tax-lot centroid only) | 2,665 (1.97%) | 3,006 (1.85%) | 13,678 (2.54%) | 9,549 (1.70%) | 3,873 (2.43%) | **32,771 (2.11%)** |
| predicted absent: house-number form not emitted | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 624 (0.11%) | 0 (0.00%) | **624 (0.040%)** |
| predicted absent: no BIN or lot centroid | 49 (0.036%) | 13 (0.008%) | 99 (0.018%) | 27 (0.005%) | 6 (0.004%) | **194 (0.012%)** |
| predicted absent: no street name for its local groups | 37 (0.027%) | 12 (0.007%) | 68 (0.013%) | 47 (0.008%) | 6 (0.004%) | **170 (0.011%)** |
| predicted absent: range type the normalizer skips (e.g. GARAGE/REAR ranges) | 0 (0.00%) | 0 (0.00%) | 7 (0.001%) | 0 (0.00%) | 0 (0.00%) | **7 (0.000%)** |

## 4. Building identification numbers

| Addresses | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| one valid BIN | 135,330 (99.93%) | 162,435 (99.95%) | 537,771 (99.993%) | 560,288 (99.997%) | 159,086 (99.998%) | **1,554,910 (99.99%)** |
| ambiguous: several distinct valid BINs | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 2 (0.000%) | 0 (0.00%) | **2 (0.000%)** |
| placeholder BIN (borough + 000000) | 97 (0.072%) | 75 (0.046%) | 39 (0.007%) | 13 (0.002%) | 3 (0.002%) | **227 (0.015%)** |
| unusable BIN that the app's `/^[1-5]\d{6}$/` check still accepts | 97 (0.072%) | 75 (0.046%) | 39 (0.007%) | 13 (0.002%) | 3 (0.002%) | **227 (0.015%)** |

## 5. Official building footprints

Addresses with one usable BIN, checked against the app's footprint dataset (`5zhs-2jue`). The app rejects a BIN with 50 or more footprint rows and, for 2–49 rows, places the building only if the GeoSearch point lies in exactly one.

| Addresses with one usable BIN | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| addresses | 135,330 | 162,435 | 537,771 | 560,288 | 159,086 | **1,554,910** |
| BIN has exactly one footprint | 134,149 (99.13%) | 161,081 (99.17%) | 528,771 (98.33%) | 554,007 (98.88%) | 157,202 (98.82%) | **1,535,210 (98.73%)** |
| BIN has 2–49 footprints | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | **0 (0.00%)** |
| BIN has ≥ 50 footprints (app rejects) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | **0 (0.00%)** |
| BIN has no footprint | 1,181 (0.87%) | 1,354 (0.83%) | 9,000 (1.67%) | 6,281 (1.12%) | 1,884 (1.18%) | **19,700 (1.27%)** |

| Distinct BINs used by addresses | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| distinct BINs | 44,982 | 102,293 | 331,185 | 460,246 | 141,778 | **1,080,484** |
| with exactly one footprint | 44,602 (99.16%) | 101,606 (99.33%) | 326,433 (98.57%) | 455,348 (98.94%) | 140,084 (98.81%) | **1,068,073 (98.85%)** |
| with 2–49 footprints | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | **0 (0.00%)** |
| with ≥ 50 footprints | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | **0 (0.00%)** |
| without a footprint | 380 (0.84%) | 687 (0.67%) | 4,752 (1.43%) | 4,898 (1.06%) | 1,694 (1.19%) | **12,411 (1.15%)** |

## 6. Official footprint → 3D model join (sample)

**Sample, not a census.** Seed 26: for each borough, 8 model tiles (512 m) were drawn by picking random footprint centroids of that borough, so busier tiles are likelier. Every official footprint whose interior point lies in a drawn tile was joined with the app's `matchModelBuilding` (≥ 90 % coverage of both polygons and IoU ≥ 0.82) against all model buildings in the 3×3 surrounding tiles. Rows are grouped by the footprint BIN's borough. Because tiles are clusters, these rates are not precise citywide estimates; the per-tile spread is in `output/pad-coverage/report.json`.

Tiles drawn: Manhattan `5_-14`, `-6_9`, `4_-7`, `7_-18`, `-3_12`, `-3_4`, `-4_5`, `2_1`; Bronx `19_-22`, `18_-19`, `20_-20`, `11_-23`, `25_-13`, `24_-8`, `9_-9`, `11_-16`; Brooklyn `-2_35`, `7_26`, `0_35`, `-6_31`, `2_33`, `-10_35`, `3_38`, `4_36`; Queens `18_45`, `6_9`, `20_15`, `27_5`, `16_5`, `18_17`, `36_16`, `20_28`; Staten Island `-32_49`, `-28_34`, `-31_49`, `-33_50`, `-25_49`, `-27_45`, `-30_31`, `-31_35`.

| Official footprint rows | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| footprints evaluated | 2,938 | 3,832 | 6,414 | 5,293 | 3,061 | **21,538** |
| matched one model building | 2,934 (99.86%) | 3,822 (99.74%) | 6,408 (99.91%) | 5,290 (99.94%) | 3,055 (99.80%) | **21,509 (99.87%)** |
| no qualifying model building | 4 (0.14%) | 9 (0.23%) | 6 (0.094%) | 3 (0.057%) | 6 (0.20%) | **28 (0.13%)** |
| placeholder or invalid BIN | 0 (0.00%) | 1 (0.026%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | **1 (0.005%)** |

| PAD addresses on those single-footprint BINs | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| addresses | 7,397 | 5,334 | 9,072 | 6,362 | 3,296 | **31,461** |
| matched one model building | 7,363 (99.54%) | 5,325 (99.83%) | 9,062 (99.89%) | 6,360 (99.97%) | 3,295 (99.97%) | **31,405 (99.82%)** |
| no qualifying model building | 34 (0.46%) | 9 (0.17%) | 10 (0.11%) | 2 (0.031%) | 1 (0.030%) | **56 (0.18%)** |

Matched IoU: minimum 0.9272, 5th percentile 0.9941, median 1.0000.

## 7. Ambiguity

| Addresses | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| same house number + preferred street name exists in another borough | 15,816 (11.68%) | 835 (0.51%) | 18,402 (3.42%) | 661 (0.12%) | 6,211 (3.90%) | **41,925 (2.70%)** |
| same text on two different street codes in one borough | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | **0 (0.00%)** |
| several distinct valid BINs | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 2 (0.000%) | 0 (0.00%) | **2 (0.000%)** |

Text shared across boroughs is resolved only by including the borough (or a ZIP) or by an explicit user choice; the app shows every result and does not bias toward a borough.

## 8. What the explorer can do with each address

Assuming search returns the address, its identity and footprint determine the path the app takes. The model step is estimated in section 6 only.

| Addresses | Manhattan | Bronx | Brooklyn | Queens | Staten Island | **NYC** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| records by BIN + one footprint to place in the model | 134,149 (99.06%) | 161,081 (99.12%) | 528,771 (98.32%) | 554,007 (98.88%) | 157,202 (98.81%) | **1,535,210 (98.72%)** |
| records by BIN only (no usable footprint) | 1,181 (0.87%) | 1,354 (0.83%) | 9,000 (1.67%) | 6,281 (1.12%) | 1,884 (1.18%) | **19,700 (1.27%)** |
| user must choose between BINs | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 2 (0.000%) | 0 (0.00%) | **2 (0.000%)** |
| placeholder/mismatched BIN that the app would treat as verified | 97 (0.072%) | 75 (0.046%) | 39 (0.007%) | 13 (0.002%) | 3 (0.002%) | **227 (0.015%)** |

## 9. Live spot check

47 sequential GeoSearch queries on 2026-11-13 (one every 1.5 s; seed 26), drawn from the offline corpus by stratum. A hit needs a result with the same house number in the same borough carrying an expected BIN. This checks the pipeline; it does not estimate coverage.

"App identity" is how the app's `parseSearchResults` labels the results with that house number in that borough (results on other streets with the same number are included; they are not hits).

| Borough | Stratum | Query | Prediction | Result | App identity |
| --- | --- | --- | --- | --- | --- |
| Manhattan | single address, predicted indexed | 56 BROADWAY, Manhattan | indexed | found, expected BIN | verified-bin:1000814, verified-bin:1003501 |
| Manhattan | inside an expanded range, predicted indexed | 1264 MADISON AVENUE, Manhattan | indexed | found, expected BIN | verified-bin:1046983 |
| Manhattan | hyphenated house number | 159-24 RIVERSIDE DRIVE WEST, Manhattan | indexed | found, expected BIN | verified-bin:1063300 |
| Manhattan | house-number suffix | 16B ORCHARD STREET, Manhattan | indexed | found, expected BIN | verified-bin:1075788 |
| Manhattan | vanity address | 756 BROADWAY, Manhattan | indexed | found, expected BIN | verified-bin:1008952 |
| Manhattan | street-name alias | 469 DR MARTIN L KING BOULEVARD, Manhattan | indexed | found, expected BIN | verified-bin:1059529 |
| Manhattan | same text in another borough | 56 EAST 91 STREET, Manhattan | indexed | found, expected BIN | verified-bin:1047009 |
| Manhattan | predicted absent: no coordinate | 1658 PARK AVENUE, Manhattan | no-coordinate | absent | – |
| Manhattan | pseudo-address (outside denominator) | 8 12 AVENUE, Manhattan | pseudo | found, expected BIN | verified-bin:1000000, verified-bin:1009321, verified-bin:1083138 (+1 more) |
| Bronx | single address, predicted indexed | 718 EAST 228 STREET, Bronx | indexed | found, expected BIN | verified-bin:2063527 |
| Bronx | inside an expanded range, predicted indexed | 2525 BELMONT AVENUE, Bronx | indexed | found, expected BIN | verified-bin:2116012 |
| Bronx | hyphenated house number | 10-01C PENNYFIELD AVENUE, Bronx | indexed | found, expected BIN | verified-bin:2101498 |
| Bronx | house-number suffix | 3223 REAR ELY AVENUE, Bronx | indexed | found, expected BIN | verified-bin:2121767 |
| Bronx | vanity address | 787A ST ANNS AVENUE, Bronx | indexed | found, expected BIN | verified-bin:2096529 |
| Bronx | street-name alias | 3040 GD CONCOURSE, Bronx | indexed | found, expected BIN | verified-bin:2017278 |
| Bronx | same text in another borough | 1090 LAFAYETTE AVENUE, Bronx | indexed | found, expected BIN | verified-bin:2005839 |
| Bronx | predicted absent: no coordinate | 326 EAST 138 STREET, Bronx | no-coordinate | absent | – |
| Bronx | pseudo-address (outside denominator) | 1187 UNIVERSITY AVENUE, Bronx | pseudo | found, expected BIN | verified-bin:2000000 |
| Brooklyn | single address, predicted indexed | 2530 EAST 27 STREET, Brooklyn | indexed | found, expected BIN | verified-bin:3204627 |
| Brooklyn | inside an expanded range, predicted indexed | 917 65 STREET, Brooklyn | indexed | found, expected BIN | verified-bin:3141926 |
| Brooklyn | hyphenated house number | 105-89 FLATLANDS 4 STREET, Brooklyn | indexed | found, expected BIN | verified-bin:3232425 |
| Brooklyn | house-number suffix | 1535 GARAGE WEST 3 STREET, Brooklyn | indexed | found, expected BIN | verified-bin:3367850, verified-bin:3367624 |
| Brooklyn | vanity address | 1572 FULTON STREET, Brooklyn | indexed | found, expected BIN | verified-bin:3398101 |
| Brooklyn | street-name alias | 432 HUMBOLT STREET, Brooklyn | indexed | found, expected BIN | verified-bin:3256428 |
| Brooklyn | same text in another borough | 276 ST NICHOLAS AVENUE, Brooklyn | indexed | found, expected BIN | verified-bin:3076006 |
| Brooklyn | predicted absent: range form not emitted | 267 GARAGE VAN SICLEN AVENUE, Brooklyn | dropped:unclassified-range | absent | – |
| Brooklyn | predicted absent: no coordinate | 38 BROOKLYN AVENUE, Brooklyn | no-coordinate | absent | verified-bin:3337450 |
| Brooklyn | pseudo-address (outside denominator) | 1050 EAST 12 STREET, Brooklyn | pseudo | found, expected BIN | verified-bin:3000000 |
| Queens | single address, predicted indexed | 86-17 75 STREET, Queens | indexed | found, expected BIN | verified-bin:4183063 |
| Queens | inside an expanded range, predicted indexed | 48-48 36 STREET, Queens | indexed | found, expected BIN | verified-bin:4003397 |
| Queens | hyphenated house number | 58-62 54 AVENUE, Queens | indexed | found, expected BIN | verified-bin:4059708, verified-bin:4439861, verified-bin:4054277 (+4 more) |
| Queens | house-number suffix | 45-19 GARAGE 97 PLACE, Queens | indexed | found, expected BIN | verified-bin:4519324, verified-bin:4560223, verified-bin:4524430 (+16 more) |
| Queens | vanity address | 112-09 QUEENS BOULEVARD, Queens | indexed | found, expected BIN | verified-bin:4312034 |
| Queens | street-name alias | 41-58 NORGAY WAY, Queens | indexed | found, expected BIN | verified-bin:4594968 |
| Queens | same text in another borough | 144 HILLSIDE AVENUE, Queens | indexed | found, expected BIN | verified-bin:4464385 |
| Queens | predicted absent: range form not emitted | 15-93 SEAGIRT BOULEVARD, Queens | not-emitted | absent | – |
| Queens | predicted absent: no coordinate | 146-59 228 STREET, Queens | no-coordinate | absent | – |
| Queens | pseudo-address (outside denominator) | 176-54 133 AVENUE, Queens | pseudo | found, expected BIN | verified-bin:4000000 |
| Staten Island | single address, predicted indexed | 541A LIBERTY AVENUE, Staten Island | indexed | found, expected BIN | verified-bin:5129467 |
| Staten Island | inside an expanded range, predicted indexed | 440 RICHMOND TERRACE, Staten Island | indexed | found, expected BIN | verified-bin:5113004 |
| Staten Island | hyphenated house number | 511-02 WILLOW ROAD EAST, Staten Island | indexed | found, expected BIN | verified-bin:5130295 |
| Staten Island | house-number suffix | 75 GARAGE STAFFORD AVENUE, Staten Island | indexed | found, expected BIN | verified-bin:5163269, verified-bin:5160324, verified-bin:5160652 (+3 more) |
| Staten Island | vanity address | 24 BENEDICT ROAD, Staten Island | indexed | found, expected BIN | verified-bin:5022810 |
| Staten Island | street-name alias | 246 LAGUARDIA AVENUE, Staten Island | indexed | found, expected BIN | verified-bin:5017561 |
| Staten Island | same text in another borough | 270 EVERGREEN AVENUE, Staten Island | indexed | found, expected BIN | verified-bin:5049766 |
| Staten Island | predicted absent: no coordinate | 344 TARGEE STREET, Staten Island | no-coordinate | absent | – |
| Staten Island | pseudo-address (outside denominator) | 539 MERKEL PLACE, Staten Island | pseudo | found, expected BIN | verified-bin:5000000, verified-bin:5017193 |

Predicted present and found with the expected BIN: **35/35**. Predicted absent and not found: **7/7**. Pseudo-addresses found with their placeholder BIN: **5/5**. All hits: 40/47; service errors: 0. Every response reported PAD version 26c.

## Limits

- Address presence in the live GeoSearch index is predicted (section 3), not enumerated; only the spot check touches the service.
- Footprint and centroid exports are today's datasets; the PAD release is from July 2026, so recent construction or demolition can disagree with either.
- The model join is a seeded cluster sample of tiles and joins footprints to a pinned historical model; it says nothing about current physical condition.
- Records retrieval per BIN was not measured: it needs one live query set per building and is out of scope for an offline audit.
- PAD ranges are expanded by parity per the PAD guide; a range can include numbers that were never posted on a building.
- Rows of undocumented types `U` and `T` are labelled from what they contain, not from an official definition.

## Rerun

```sh
node tools/pad-coverage/audit.mjs            # downloads once into .cache/address-coverage, then offline
node tools/pad-coverage/spot-check.mjs       # ~50 live GeoSearch queries, 1.5 s apart
node tools/pad-coverage/audit.mjs --write-doc  # regenerate this page
```

Options: `--skip-model`, `--tiles-per-borough=8`, `--seed=26`, `--refresh-open-data`. To audit a newer PAD release, update `PAD` in `tools/pad-coverage/sources.mjs` (URL, size, SHA-256) and the GeoSearch normalizer commit.
