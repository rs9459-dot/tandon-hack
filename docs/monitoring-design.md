# Opt-in building monitoring: design

Status: **design, delivery disabled.** Issue #8. Nothing in this repository sends messages or runs in the background.
The change-detection rules below are implemented and tested in `client/src/explorer/record-changes.js`
(`node --test client/tools/tests/record-changes.mjs`); everything else is a specification for a future service.

## What exists today

"Watch" stores one building in the visitor's browser (local storage). The sample alert is a static preview. Records
load only while the explorer is open, as a bounded preview (newest 20 per source plus grouped counts). There is no
account, no server, and no way to learn about a change while the page is closed.

## Why monitoring needs a small server-side job

A static page cannot check records on a schedule or send a message after the tab closes. Browser background APIs
(periodic background sync, web push) are not dependable across iOS and desktop browsers and would still need a push
server. Monitoring therefore needs one scheduled job with a little storage. It can be any host with a cron trigger and a
key-value or SQL store. The choice is open (see below).

The job calls the same public NYC Open Data endpoints the explorer uses, by BIN only, with the optional app token
(`$$app_token`, #15).

## What the service may store

| Data | Why | Retention |
|---|---|---|
| Subscriber email address | Delivery | Until unsubscribe; unconfirmed sign-ups deleted after 7 days |
| Consent record: wording version, time, confirmation time | Proof of opt-in | Same as the subscription, then 1 year as a hashed audit row |
| Watched BINs (max 5 per subscriber) with the address label shown at sign-up | What to check | Until removed or unsubscribed |
| Latest complete snapshot per watched BIN | Change detection | Only the latest one; deleted when no subscriber watches the BIN |
| Sent change keys per subscription | Never resend the same change | 90 days |
| Operational logs | Debugging | 30 days, with no email addresses or street addresses |

The service stores no records under an address. A BIN only gets watched after the explorer's identity rules verify it,
the same exact-BIN rule that fills the profile. A location-only or unverified search result cannot be watched.

## Channels and consent

- **v1: email only**, with double opt-in. The visitor enters an address in the profile of a verified building. The
  service sends a confirmation link valid for 48 hours. Monitoring starts only after the link is used. Checkboxes are
  never pre-checked, and confirmation mail never contains record content.
- The sign-up text states exactly what is sent: changes to published DOB/OATH/HPD records for that BIN, at most one
  email per day, not a safety assessment, and how to stop.
- **Later, not v1:** SMS (needs express written consent under TCPA and a paid provider) and web push (browser-scoped,
  unreliable on iOS). Each would need its own consent flow.
- Sign-ups are rate-limited per IP and per address, and each subscriber is capped at 5 buildings.

## Frequency

The NYC datasets update about daily, so the job checks each watched BIN **once a day**. It sends at most **one digest
per subscriber per day**, covering all of their buildings. There is no "instant" alert, because a daily source cannot
support one honestly.

## Unsubscribe

Every message carries a one-click unsubscribe link and the `List-Unsubscribe` / `List-Unsubscribe-Post` headers
(RFC 8058). Unsubscribing removes the subscription at once and deletes the subscriber's data within 24 hours. The link
can stop one building or all of them. Repeated bounces or complaints end the subscription.

## Snapshots

A snapshot is the complete list of record IDs and published statuses per source for one BIN, plus the retrieval time
and the official source URL. Sources: DOB BIS violations, DOB NOW safety violations, DOB OATH/ECB violations, DOB
complaints and HPD housing violations. The job pages through each source with `getRecordPage()` from `nyc-api.js` (#7),
deduplicating by record ID because pages can overlap when a source updates mid-scan. A source counts as **complete** only
when the deduplicated IDs equal the source's counted total. A source larger than `getRecordPage()`'s maximum offset, or
than the job's request budget, is kept but marked incomplete.

`snapshotFromRecords()` converts the explorer's `getBuildingRecords()` shape. Because the live panel's 20-record
preview is usually incomplete, that preview cannot by itself support a "resolved" claim.

## Change detection (implemented)

`diffSnapshots(previous, current)` compares two snapshots of the **same verified BIN**; any other pair is not
comparable. For each source it reports:

| Kind | Meaning | Requires |
|---|---|---|
| `new-record` | An ID not seen before | Complete previous snapshot, or, if truncated, a record dated after everything previously seen |
| `resolved` / `reopened` | The published status moved between active and resolved | Same ID in both |
| `status-changed` | Any other published-status change | Same ID in both |
| `no-longer-published` | An ID present before and absent now. This is **not** a resolution | Both snapshots complete |
| `count-changed` | The source total moved but records cannot be attributed | Either snapshot incomplete |
| `source-unknown` | The source failed, is missing, repeats IDs or itself, or has a non-official URL | Either snapshot |

Every change carries the source URL and both retrieval times. Changes are deduplicated by a stable key
(`BIN:source:recordID:kind:newStatus`), so rerunning the job over the same snapshots never resends.

Status vocabularies follow the explorer: DOB/OATH via `publishedStatusState()`, while HPD and complaints map
`Open`/`Active` to active and `Close(d)` to resolved. Anything else stays `unknown`.

## Stale and failed sources

- A snapshot older than 36 hours, or timestamped in the future, is **stale**. Its message says statuses may have
  changed since.
- A failed source is `source-unknown`, never "no change", and makes no record-level claims for that source. It is
  mentioned only when it is the only news, so one flaky feed doesn't turn every digest into an error report.
- If a BIN has had an unknown source for 3 consecutive days, the subscriber is told once that monitoring of that
  source is degraded.
- After a failure, the previous good snapshot is kept as the comparison base, so a recovering source doesn't produce a
  burst of false "new" records.

## Message wording

`draftAlert()` produces the subject and plain text:

- It quotes each published status exactly as the agency wrote it, with the record number and date.
- It links every source query.
- It always ends with: "These are agency record updates, not a structural safety assessment. Missing or unchanged
  records do not establish that a building is safe."
- It never uses the explorer's review rating or flag severity as a headline. Those remain explorer-only judgments.
- Curated retrospective cases (Flatbush) are never monitored as current events.

## Testing before real recipients

1. **Unit (done):** synthetic, BIN-scoped fixtures cover every change kind, truncation, failures, identity mismatch,
   spoofed source URLs, staleness and resend suppression.
2. **Dry run (done):** the test's in-memory outbox drafts real messages without recipients and checks the wording.
3. **Staging:** run the job daily against real BINs. Delivery goes only to team-owned inboxes behind
   `MONITORING_DELIVERY=team`, and output is reviewed for a week.
4. **Limited beta:** opt-in team members and invited users only, with the delivery flag still required. Real
   recipients stay off (`MONITORING_DELIVERY=off`) until the open questions below are settled.

## Open questions for the team

- Host and store for the job, and the email provider (SPF/DKIM/DMARC on a project-owned domain).
- Whether HPD housing violations belong in alerts by default. They describe living conditions, and tenants may not
  want them emailed.
- Who reviews the consent wording, and which languages to support beyond English.
- Whether a "monitoring degraded" notice should also go to the team's own alert channel.
