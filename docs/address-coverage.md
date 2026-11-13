# NYC address coverage audit

Checked November 12, 2026. The app searches a citywide official address service. It does **not** contain a verified exhaustive inventory of every current NYC address, and a found address is not proof of a matching 3D building or available safety records.

## What the source covers

[NYC GeoSearch](https://geosearch.planninglabs.nyc/) uses NYC Planning's Property Address Directory (PAD), expanding address ranges into individual search records. It serves NYC Planning applications such as ZoLa. Search is independent of the currently loaded map tiles. The live Flatbush response exposed `properties.addendum.pad.version: "26c"`; this is the source version observed during this audit, not a promise about future responses.

The [official PAD guide](https://s-media.nyc.gov/agencies/dcp/assets/files/pdf/data-tools/bytes/padgui.pdf) distinguishes building BINs from tax-lot BBLs. It describes multiple addresses, vanity addresses, street aliases, and buildings without street addresses. Address ranges have parity rules; some entries are pseudo-addresses for frontages without real building addresses. Those are not necessarily mailing addresses. Condo buildings can relate to ranges of unit lots, so a BBL is not interchangeable with a building identity. These distinctions rule out treating every search row as a unique inhabited building.

[NYC's Geosupport TPAD documentation](https://nycplanning.github.io/Geosupport-UPG/chapters/chapterVI/section11/) describes the delay between PAD releases and transitional construction/demolition changes. PAD is generally quarterly; TPAD supplements it with newer BIN and job-status data. This app does not query TPAD. A service response and a pinned historical model can therefore disagree without either being a software parsing error.

## Reproducible live sample

Run from the repository root:

```sh
node tools/address-coverage.mjs
```

The script uses the application's `searchAddresses` function and checks that the expected BIN occurs in its returned choices. It runs ten sequential lookups, writes `output/playwright/address-coverage.json`, and exits unsuccessfully if a target is absent or the service fails. It does not require all results to be the target: fuzzy search can legitimately offer alternatives. Never interpret the first result as confirmed user intent.

The November 12 audit found all ten targets:

| Borough | Search | Expected BIN | Case |
| --- | --- | --- | --- |
| Manhattan | 350 5th Avenue | 1015862 | Numbered avenue |
| Manhattan | 1049 Fifth Avenue | 1046842 | Vanity address |
| Brooklyn | 1321 Flatbush Avenue | 3120364 | Curated historical case |
| Brooklyn | 209 Joralemon Street | 3000256 | Several addresses share a building |
| Queens | 120-55 Queens Boulevard | 4052812 | Hyphenated house number |
| Queens | 37-30 73rd Street | 4029772 | Hyphen and numbered street |
| Bronx | 851 Grand Concourse | 2002869 | Street aliases |
| Bronx | 660 West 237th Street | 2085870 | Directional street |
| Staten Island | 10 Richmond Terrace | 5000063 | North shore |
| Staten Island | 7455 Hylan Boulevard | 5087656 | South shore |

These expected identities were observed directly in official GeoSearch responses. This is a representative regression sample, not an independent certification of address assignment, a statistical coverage estimate, or an exhaustive citywide test. It checks address discovery; building geometry and record attachment need separate tests.

## Full PAD 26c audit

[PAD coverage](pad-coverage.md) pins PAD release 26c (URL and SHA-256), defines the address denominator (1,555,139 real and vanity addresses after range expansion), and reports per borough, offline and over the full release: predicted GeoSearch presence, valid BINs, official footprints, ambiguity and expansion failures, plus a seeded tile sample for the model join and a 47-query live spot check. Run `npm run audit:pad`. GeoSearch presence there is a model of the index checked by the spot check, not an enumeration of it, and none of it measures records availability or safety.

## Conditions for an every-address claim

To make a measured completeness claim, first define the denominator: a specific PAD release's real street addresses, excluding or separately classifying pseudo-addresses, non-addressable structures and unit-level mailing addresses. Then normalize the full release with its street-name and parity rules, retain aliases, enumerate the resulting corpus, and reconcile it against the search index in a controlled offline/batch audit. Do not issue millions of queries to the public autocomplete endpoint.

Report separate borough-level counts for searchable addresses, addresses with valid BINs, BINs with official footprints, footprints matched to the pinned model, and buildings with records successfully retrieved. Include unmatched, ambiguous and service-failure counts. Retain the source release and rerun after updates. Until that work is complete, use **“Search official NYC addresses across all five boroughs”**, not **“Every NYC address is verified.”**

Search must retain Queens hyphens and house-number suffixes, distinguish same-named streets across boroughs, offer explicit choices, and display records without inventing a model match when the historical tile lacks a building. Unknown or missing records must never become a zero-risk or safe label.
