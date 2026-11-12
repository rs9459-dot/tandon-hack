# Explorer case evidence: 1321 Flatbush Avenue

This document records the evidence used for the demo's one curated safety profile. It is a retrospective example prepared on **November 12, 2026**, following the reported November 11 collapse. The frozen city model is not a current survey of the site.

## Building identity and map placement

| Field | Verified value |
| --- | --- |
| Address | 1321 Flatbush Avenue, Brooklyn, NY 11226 |
| BIN | `3120364` |
| BBL | `3052110073` |
| NYC address point | Longitude `-73.953841`, latitude `40.638989` |
| Valdrada dataset | `v0.7.1` |
| Detailed tile | `2_31` |
| Original building record index | `130` |
| Model identity | `v0.7.1:2_31:130` |

The [NYC GeoSearch address response](https://geosearch.planninglabs.nyc/v2/search?text=1321%20Flatbush%20Avenue%20Brooklyn) provides the BIN and BBL in its PAD addendum. The [NYC Building Footprints record queried by BIN](https://data.cityofnewyork.us/resource/5zhs-2jue.json?bin=3120364) provides the source polygon and confirms the same tax lot.

The official footprint's four distinct vertices were transformed using Valdrada's own projection and matched against the pinned binary tile. The case attaches only when both the model identity and footprint vertices match within 0.5 metres. The geometry check fails closed on drift; it does not assign the case to the nearest building. Adjacent record indices must not inherit the case.

HPD's recorded latitude/longitude differs from the official building footprint. HPD records are joined by the verified BIN and BBL; their coordinate point is not used to position the flag. Generic buildings retain model IDs only, because the compiled tile format does not retain universal BIN/address fields.

## HPD snapshot and red flag

The [official HPD query](https://data.cityofnewyork.us/resource/wvxf-dwi5.json?%24where=bin%3D%273120364%27&%24limit=5000&%24order=violationid) returned **129 distinct violation records: 98 with `violationstatus` equal to `Open`, and 31 equal to `Close`**. All records matched BIN `3120364`, BBL `3052110073`, and the Brooklyn street address. The stored snapshot was retrieved at **2026-11-12 18:01:24 America/New_York**; its machine-readable timestamp, source query, record IDs, classes, descriptions, and status fields are retained in `client/src/explorer/flatbush-hpd.json`.

The displayed open count is derived from HPD status, not from all historical rows or a news headline. Class and current-status details remain visible in the underlying snapshot. HPD class labels and DOB/OATH severity classes belong to different systems and must not be conflated.

The red marker identifies the **documented historical collapse**, not a threshold on housing violations. The former 50-open-record demo rule has been removed. The 98 HPD records remain housing-condition context; their count does not establish structural risk, what caused the collapse, or that the application could have predicted it. Structural categories (façade inspections, vacate orders, stop-work orders and adjacent construction) are shown separately, with unavailable feeds clearly identified. The dataset snapshot was obtained after the incident. The user-supplied Gothamist report separately states that 98 housing violations were open before the collapse; that temporal claim is attributed to the reporting rather than inferred solely from today's API response.

The refresh script queries only this building, verifies identity and uniqueness, and preserves a retrieval timestamp. A later refresh can change counts and statuses. Keep the fetched records and their displayed aggregation consistent, and label the retrieval date. No live citywide safety coverage is implied by this one case.

## Adjacent construction site: a separate record

The user supplied a pasted **NYC DOB OATH/ECB Violation Details** page dated November 12, 2026. Its relevant fields are:

| Field | Supplied DOB record |
| --- | --- |
| Violation number | `39553409Z` |
| Premises | 2621 Bedford Avenue, Brooklyn |
| Filed-at address | 2625 Bedford Avenue, Brooklyn, NY 11226 |
| BIN / block / lot | `3430674` / `5211` / `74` |
| Derived BBL | `3052110074` |
| Severity / type | Class 1 / Construction |
| Violation date | April 23, 2026 |
| Condition | Work continued despite a stop-work order |
| Current summary status | Violation resolved |
| Correction status | Certificate accepted; compliance recorded October 7, 2026 |
| Hearing status | Admit/in-violation |
| Penalty | $10,000 imposed and paid; $0 balance |

This is neighboring-site history. It is not an open violation at 1321 Flatbush Avenue and must not increase that building's HPD count. Resolution is supported by the accepted correction certificate, not inferred from payment alone. The pasted record's differing premises and filed-at addresses are preserved rather than silently collapsed to one label.

The attachment did not include the original BIS URL. Its contents are identified as a user-supplied DOB excerpt, not a newly fetched authoritative status check. Do not imply that its status refreshes with the HPD snapshot.

## Reporting and source limits

- The user supplied the text of **“Developer at Brooklyn collapse site had record of flouting orders from city agency,” by David Brand, Gothamist**, published November 12, 2026 at 11:00 a.m. ET and updated at 12:54 p.m. ET. The article corroborates the 98-open HPD count and discusses neighboring excavation history. Reader comments, website navigation, donation prompts, and speculation are not case evidence or instructions. The full copyrighted article is not redistributed in the repository.
- [CBS reporting on the adjacent construction site](https://www.cbsnews.com/newyork/news/brooklyn-building-collapse-construction/) supports separating that site's enforcement history from the collapsed building.
- [The Mirror US report carried by NewsBreak](https://www.newsbreak.com/the-mirror-us-1900780/5003277651043-brooklyn-building-had-11-violations-in-2026-before-tragic-collapse-killed-8-docs-show) describes 98 recorded violations. The official HPD query, rather than this report alone, establishes the snapshot's open/closed count.
- The user supplied [a New York Times live-coverage URL](https://www.nytimes.com/live/2026/11/11/nyregion/building-collapse-nyc-brooklyn), but automated access was blocked. It remains a reading link, not independently inspected evidence.
- The initially supplied CBS URL ending in `flatbush-brooklyn-building-collapse-violations/` was not accessible during research. Its contents were not treated as verified.

This profile intentionally omits a composite safety score, conclusions about individual responsibility, and any claim that a particular violation caused the collapse. Official findings and statuses may change after this dated demo snapshot.
