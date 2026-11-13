# Readable issue history

The automatic building review and the full record list share issue cards. Each card presents the issue, the agency status, an explicitly sourced location (or a missing-location statement), and a labeled timeline. Original city wording, status labels, and official record links remain available.

The exact “Cycle 9C unsafe report filed” description is explained as a historical report about exterior walls. Cycle 9C names the filing period, not a severity grade. This explanation follows [DOB's façade compliance guidance](https://www.nyc.gov/site/buildings/safety/facade-compliance.page); it does not determine the condition of the walls today. “Disposition recorded” is displayed as “Agency decision recorded,” with its source meaning retained. It is never relabeled as a repair date or a confirmed dismissal date.

Coverage shows records read and records still unread for each source. An unavailable total stays unknown. Theme counts describe only the records read; overlapping source counts are not added together. Cards identify examples when more records exist in the subject group.

Accessibility features include semantic definition lists and ordered event lists, textual status labels, visible keyboard focus, preserved disclosure/focus state during progress updates, 44-pixel controls, descriptive links, and layouts checked at 1280, 390, and 320 CSS pixels. These are emulated browser checks, not physical-phone or screen-reader certification.

Validation:

```sh
node --test client/tools/tests/record-card.mjs client/tools/tests/record-summary.mjs client/tools/tests/building-review.mjs
EXPLORER_URL=http://127.0.0.1:5219/ node tools/record-card-browser.mjs
```

The browser fixture uses the user-supplied dates and wording with synthetic building context. It is not a live API audit. Production compilation can be checked through Vite with `build.copyPublicDir: false` to avoid duplicating the city asset banks; that does not verify deployed assets.
