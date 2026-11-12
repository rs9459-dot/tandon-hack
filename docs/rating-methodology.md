# Building records review rating

This demo assigns a **records-review priority**, not an engineering safety grade, probability of collapse, inspection result, or city-issued classification. The letter summarizes the evidence that warrants review. It does not certify a building as safe, and a missing flag does not establish safety.

The rules are deterministic and visible in `client/src/explorer/rating.js`. They use the selected building's verified BIN, published source statuses and severities, and separately identified nearby-work context. The app does not tune a numerical score until a preferred building receives a chosen result.

## Six levels

| Level | Label | Rule |
| --- | --- | --- |
| U | Unrated | No usable identity or insufficient, stale, failed, ambiguous, or unknown-status evidence, with no positive trigger that independently supports a higher review priority. |
| A | No flagged records in checked sources | All five configured record feeds and the nearby-work lookup were successfully checked within 24 hours, their identities and statuses are understood, and no configured review trigger was found. This is limited to those sources; it is not “safe.” |
| B | Monitor | Other explicitly active DOB records, active complaint reports, or qualifying nearby permit context warrants attention. Complaints are reports, and a permit is authorization for work, not evidence of unsafe construction. |
| C | Priority review | Published active ECB Class 2 records warrant review. |
| D | Red flag | Published active ECB Class 1 records, or a separately documented historical collapse case, warrants a red review flag. The reasons distinguish current source records from historical evidence. |
| E | Official emergency | Reserved for an explicitly verified current official emergency notice. The current connected feeds do not assign this level; a high violation count never creates an emergency declaration. |

The app's choice to map source Class 1 to D and Class 2 to C is a transparent demonstration rule, not a validated structural-risk model. DOB's [official violation guidance](https://www.nyc.gov/site/buildings/dob/resolve-a-summons-or-violation.page) explains its severity classes. The app preserves original agency status labels instead of treating payment, a hearing result, or a historical description as proof that a violation has been corrected or remains active.

## Why Flatbush is D

The curated case is **1321 Flatbush Avenue, BIN 3120364**, matched to model `v0.7.1:2_31:130` and the official footprint. The documented November 11, 2026 collapse is historical evidence for a retrospective D flag. The app does not claim that it issued this warning before the collapse or that the grade predicted the event.

The November 12 DOB source audit also found nine active Class 1 ECB records for the same BIN; that is a separate source-backed D trigger under the shared rule. A later refresh may change those current counts. The dated history remains explicitly historical and must not be relabeled as a newly detected emergency.

The **98 open HPD housing violations are context, not a D trigger**. They may include housing issues unrelated to structural integrity. They are not added to DOB counts or converted into a probability of collapse. See [the case evidence](explorer-evidence.md) and [DOB source audit](dob-records.md).

## Nearby construction and separate properties

Nearby permit results are presented as work context within 100 meters of the lookup point, with the permit's source, dates, distance and property identity. The lookup checks official BIS permit issuance (`ipu4-2q9a`) and DOB NOW approved permits (`rbx6-tga4`), excludes the selected BIN, and applies a final point-to-point distance check. A distance search does not prove that two lots share a boundary. A permit issue date does not establish that crews are currently on site, and an unexpired permit does not establish unsafe work or a cause of damage.

The Bedford Avenue construction-site record in the Flatbush case belongs to **BIN 3430674**, not 3120364. Its supplied Class 1 ECB record is marked resolved with a correction certificate accepted October 7, 2026. This resolved historical record stays separate and must not be counted as an active violation of the watched building. A source failure or a result with an unknown BIN never transfers a neighbor's records to the selected property.

## Missing data, age and counting

- A requires complete usable checks under the implemented rule. A failed service is unavailable, never zero.
- A positive B, C or D trigger may remain visible despite a separate feed failure, but the coverage limitation must remain visible too.
- Observations older than 24 hours retain their timestamps and cannot support a fresh “no flagged records” conclusion. Positive review triggers may remain visible alongside an explicit stale-data caveat.
- BIS and DOB NOW may overlap. Their counts are never added into one unique-violation total.
- Grouped source totals are used where available; the recent-record preview is bounded and is not the total count.
- Unknown source status text remains unknown. A free-text mention of “stop-work order,” “unsafe,” or “vacate” is not sufficient to declare an active official order.
- Current façade findings, current vacate orders and current stop-work orders require their own verified feeds and rescission handling. Their absence from the connected data is not evidence of absence.

## Verification

Run `node client/tools/tests/rating.mjs` for deterministic rule tests. With the local dev server running, run `node tools/rating-browser.mjs` for browser checks using controlled source fixtures. The browser checks verify identity separation, partial-source behavior, the Flatbush historical label, and that HPD counts or resolved neighboring records do not manufacture a structural red flag.

All browser fixtures are synthetic test inputs. Live source observations cited in the audits are dated snapshots, and the resulting sample checks do not validate citywide predictive accuracy.
