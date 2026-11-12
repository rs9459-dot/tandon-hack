# Automatic building concern flags

The building profile derives concern flags when official records load or refresh. The same panel appears in the map profile and the records-only view. Flags explain evidence alongside the six-level record-review rating; they do not assign an engineering safety assessment.

The rules distinguish:

- Active agency records requiring review, with structural wording highlighted where it appears in the retrieved descriptions.
- HPD housing-condition context, which does not by itself establish structural danger.
- Resolved records and documented incident history, kept separate from current concerns.
- Nearby permit context, which does not prove work is occurring, a shared wall, or a hazard.
- Missing, stale, mismatched, or incomplete data.

Records must belong to the selected verified BIN. Changing the selected building clears prior flags. Source status, retrieval time, and evidence links remain visible; sources that can overlap are not combined into a citywide violation total.

Detailed records are a bounded preview, generally the newest 20 per feed. Aggregate counts cover additional records, but those additional descriptions have not been checked for structural wording. Complaint categories are not free-text inspection findings. Missing matches therefore cannot establish that structural concerns are absent.

This feature runs in the open app when records load or refresh. It does not provide background monitoring, send notifications, or submit reports to NYC. Current vacate orders, stop-work orders, façade assessments, and emergency notices are not comprehensive connected feeds. The Flatbush collapse case is explicitly retrospective.

Verification:

```sh
node --test client/tools/tests/problem-flags.mjs
node tools/problem-flags-browser.mjs # requires the local dev server
```
