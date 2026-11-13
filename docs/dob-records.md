# Automatic DOB records: source and coverage audit

Verified November 12, 2026 against official NYC Open Data metadata and BIN-filtered API responses. “Automatically load DOB records” means retrieve the published sources after a building identity is confirmed. It does not mean every DOB transaction, a live inspection feed, or an automated structural assessment.

## Verified feeds and fields

All five sources below expose `bin` as text. Query with `$where=bin='3120364'`, retain the BIN on every detail row, and reject rows for a different building. Grouped totals must use the same BIN predicate as the detail query. A page containing the most recent 20 rows is not the total record count.

| Source | Dataset | Detail identity | Date | Status | Description |
| --- | --- | --- | --- | --- | --- |
| Older BIS civil penalties | [3h2n-5cm9](https://data.cityofnewyork.us/d/3h2n-5cm9) | `isn_dob_bis_viol`; display `violation_number` too | `issue_date` (text `YYYYMMDD`) | `violation_category` | `description`, `violation_type`, `disposition_comments` |
| DOB OATH/ECB summonses | [6bgk-3dad](https://data.cityofnewyork.us/d/6bgk-3dad) | `ecb_violation_number` | `issue_date` (text `YYYYMMDD`) | `ecb_violation_status`; separate `certification_status`, `hearing_status` | `violation_description`; `severity` is a separate class field |
| DOB complaints | [eabe-havv](https://data.cityofnewyork.us/d/eabe-havv) | `complaint_number` | `date_entered` (text `MM/DD/YYYY`) | `status`; separate `disposition_code`, `disposition_date` | `complaint_category` is a code, not free-text findings |
| Newer DOB NOW civil penalties | [855j-jady](https://data.cityofnewyork.us/d/855j-jady) | `violation_number` | `violation_issue_date` (Socrata calendar date) | `violation_status` | `violation_type`, `violation_remarks` |
| DOB NOW façade compliance filings | [xubg-57si](https://data.cityofnewyork.us/d/xubg-57si) | `tr6_no` | `submitted_on`, `filing_date` (calendar dates, may be absent) | `current_status`, `filing_status` | `cycle`, `filing_type`; `prior_status`, `prior_cycle_filing_date` provide historical context |

The official BIS and NOW dataset descriptions explicitly warn that some civil penalties appear in both feeds. Display their counts separately unless an audited cross-source deduplication rule exists. ECB summonses form a different source category. The [DOB Public Portal FAQ](https://www.nyc.gov/site/buildings/industry/dob-now-public-portal-faqs.page) confirms that BIS and DOB NOW are not interchangeable; complaints remain in BIS, and certain records only appear in one system.

Metadata endpoints are `https://data.cityofnewyork.us/api/views/<dataset>.json`. The audit observed data-update timestamps of `2026-11-12T19:08:03Z` for DOB NOW penalties and `2026-11-12T18:32:16Z` for façade filings. Record retrieval time must be labeled separately from the underlying source update time.

## Concrete query shapes

For newer penalties:

```text
GET https://data.cityofnewyork.us/resource/855j-jady.json
  $where=bin='3120364'
  $select=violation_status,count(*) as count
  $group=violation_status

GET https://data.cityofnewyork.us/resource/855j-jady.json
  $where=bin='3120364'
  $select=bin,violation_number,violation_issue_date,violation_type,violation_remarks,violation_status
  $order=violation_issue_date DESC,violation_number DESC
  $limit=20
```

For ECB grouping, use `ecb_violation_status,severity,count(*) as count` and `$group=ecb_violation_status,severity`. For legacy DOB use `violation_category`; for complaints use `status`. Because complaint dates are text in month/day/year order, a plain descending sort is not chronological: use year/month/day substrings or an explicitly validated date conversion.

## Older records beyond the preview

Each source's record list starts with the newest 20 rows. **Load older records** fetches one page of up to 50 more rows for that source and BIN (`getRecordPage` in `client/src/explorer/nyc-api.js`). The page uses the preview's exact `$where`, `$select` and `$order` with `$offset` set to the number of rows already listed, so browsing continues the same ordering:

```text
GET https://data.cityofnewyork.us/resource/3h2n-5cm9.json
  $where=bin='1015862'
  $select=<the preview's columns>
  $order=issue_date DESC,isn_dob_bis_viol DESC
  $offset=20
  $limit=50
```

- **Bounded paging:** each press fetches one page. The offset is capped at 50,000. Paging is per source, and the sources are never merged, so the BIS and DOB NOW totals stay separate.
- **Row checks:** every row is checked against the BIN and must carry the source's record ID. The page is rejected if any row fails.
- **Caching:** successful pages share the five-minute cache. Failed pages are never cached and can be retried from the panel.
- **Cancellation:** selecting another building, clearing the selection, or refreshing the records discards any page still loading, so it can't be appended to a different building or snapshot.
- **Changing feeds:** offset paging over a live feed can shift if the agency publishes rows between pages. Rows are de-duplicated by record ID. A short page ends browsing for that source. If that happens before the grouped total is reached, the panel says the source may have changed and asks for a refresh, rather than presenting the list as complete.
- **What is inspected:** the panel shows how many records are loaded ("Showing the newest 70 of 691"). Problem-flag text checks read only the loaded descriptions, while the status counts always cover the whole source query. Loading older pages extends the text checks to those records. For example, an active façade violation from years ago becomes visible once its page is loaded.

## Live BIN checks

These are all-status source totals observed during this audit, not active violation totals or additive unique totals:

| Building / BIN | BIS DOB | ECB | Complaints | DOB NOW | Façade filings |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1321 Flatbush Avenue / 3120364 | 0 | 13 | 3 | 1 | 0 |
| Empire State Building / 1015862 | 691 | 241 | 142 | 76 | 8 |
| Neighboring Bedford site / 3430674 | 1 | 1 | 2 | 0 | 0 |

At Flatbush, the ECB grouping was **9 ACTIVE Class 1 and 4 RESOLVE Class 1**. The NOW row was `NOD-FTF-PL-PER-202312-0021956`, issued January 31, 2025, status `Active`, type `FTF-PL-PER`. Its remarks reference Cycle 1, Sub-cycle D, Community District 17; the code should not be expanded into an invented structural finding. The complaints were two closed records and one active record dated November 11, 2026. These are distinct from the 98 open HPD housing violations.

The neighboring site's ECB `39553409Z` returned `RESOLVE` and `CERTIFICATE ACCEPTED`, consistent with the supplied historical record. It must not be attached to BIN 3120364 or treated as an active order based on its historical description.

Empire State's BIS categories included `V-DOB VIOLATION - ACTIVE` (7), `V*-DOB VIOLATION - Resolved` (533), `V*-DOB VIOLATION - DISMISSED` (146), and `VW*-VIOLATION - WORK W/O PERMIT DISMISSED` (5). Its newer NOW penalties were 9 `Active` and 67 `Dismissed`. Preserve original category text; unknown categories must remain unknown rather than defaulting to active or resolved.

## Structural warning categories require separate evidence

**Façades:** the official filing feed is available, but filings span cycles and statuses. Empire State returned a dated cycle-10 `SAFE` filing alongside cycle-9 `SWARMP` rows, including a row whose original `filing_status` was `UNSAFE`. An autogenerated row had no submission date and sorted before dated rows with simple `submitted_on DESC`. Do not use the first row, count all historical unsafe filings as current, or promote a façade filing status into a whole-building safety judgment. The [official façade FAQ](https://www.nyc.gov/site/buildings/industry/dob-now-safety-facade-faqs.page) describes historical coverage split across systems and cycles.

**Stop-work orders:** DOB's [official map](https://www.nyc.gov/assets/buildings/html/swo-map.html) shows orders issued or rescinded in the preceding two years, distinguishing active full, active partial, and rescinded orders. The commonly linked Socrata view `3usq-5cid` is a community-owned filtered view about the COVID-era Executive Order 202.6, not an authoritative comprehensive current-order source. Do not substitute it for the official order state.

**Vacate orders:** this audit did not establish a canonical API containing all current DOB vacate orders. The public catalog's [HPD repair/vacate feed](https://data.cityofnewyork.us/d/tb8q-a3ar) and [FDNY vacate list](https://data.cityofnewyork.us/d/n5xc-7jfa) are different agencies. Keep their provenance distinct if connected; they cannot establish the absence of DOB orders.

DOB's [building-profile methodology](https://www.nyc.gov/assets/buildings/html/README.html) identifies stop-work activity using disposition codes `A3`, `K4`, `L1`, `V3`, and vacate activity using `Y1`, `Y3` in its source pipeline. These identify recorded events; historical descriptions or dispositions alone do not establish that an order remains active. Until current order state and rescission handling are connected and tested, display that category as unavailable instead of “none.”

Automatic requests should remain tied to a verified BIN, cancel on selection changes, show partial source failures separately, and offer a force-refresh action that bypasses cached results. A successful empty query means no rows were returned by that source at that time; it does not establish that the building is safe or that all DOB systems have been searched.

## Automatic building review

Selecting a verified BIN now starts a local, plain-language review after the initial source responses arrive. The summary uses the agency descriptions and published statuses; it does not call an external language-model service, require a private API key, or infer an engineering assessment. The same review appears in the map profile and the records-only view.

The first 20 records are a preview, not a complete review. The automatic review requests additional 20-record pages using the same BIN and source ordering. These background pages are independent of the manual list’s up-to-50-row pages: opening more detailed records preserves the existing automatic summary and does not restart its scan. It keeps at most two source scans active and reports progress for each source. Each source has a 250-additional-page limit (5,000 additional rows); a larger source remains explicitly incomplete. A failure, duplicate page or premature end to the returned pages, changed source totals, or an identity mismatch must not be reported as a complete review. Successful sources remain available when another source fails. Retry restarts the review; “Refresh official records” also retrieves fresh grouped counts and initial pages.

Descriptions are grouped into readable themes, with active, resolved/closed, and unknown states kept separate. The summary retains examples and official-source links so readers can inspect the evidence. It never adds BIS and DOB NOW totals into a unique-building incident count: the feeds can overlap. Likewise, a source's “resolved,” “dismissed,” or complaint “closed” status is an administrative record state, not proof of a repair date or of present structural safety. A missing filing is described as missing paperwork rather than a fabricated physical defect. Unexplained codes and unavailable descriptions remain explicit.

The review cancels when the selected building changes. Responses from an older selection cannot update the new building's summary. Updates to nearby permit context do not restart an unchanged record scan. Nearby properties' permits remain separate context and are not mixed into the selected BIN's records. No background monitoring or outbound alerts run after leaving the building.

Deterministic browser coverage is in `tools/building-review-browser.mjs`: automatic pagination, an older-page façade issue, separate source states, untrusted description text, failed-page retry, identity switching during a pending request, force refresh, and manual list expansion without restarting the automatic scan. These fixtures test behavior; they are not findings about real buildings or a substitute for live coverage audits.

The readable filing explanations use DOB's definitions of [elevator inspection/correction filings](https://www.nyc.gov/site/buildings/safety/resolve-dob-elevator-violations.page), [energy efficiency reports](https://www.nyc.gov/site/buildings/codes/energy-audits-retro-commissioning-violations.page), [benchmarking](https://www.nyc.gov/site/buildings/codes/ll84-benchmarking-violations.page), and [energy grade display](https://www.nyc.gov/site/buildings/codes/ll33-faqs.page). DOB's [resolution guidance](https://www.nyc.gov/site/buildings/dob/resolve-a-summons-or-violation.page) distinguishes a paid penalty from accepted correction and notes that dismissed OATH summonses can appear resolved. The app uses each API's explicit status, not payment or description keywords, to decide whether a record remains active.
