# Project collaboration

This checkout is the NYC building explorer in `rs9459-dot/tandon-hack`.
The upstream Valdrada remote may still be named `origin`; verify the remote URL
before publishing. Never push project updates to the upstream repository.

## Issues and progress updates

- The user wants ongoing work tracked on GitHub. Use issue #2 as the roadmap
  and development-log index. Check existing issues before creating duplicates.
- For each new feature or fix, create or reuse a scoped issue with the problem,
  acceptance criteria, and relevant source or test evidence. Link it from #2.
- During active work, post concise updates at meaningful milestones: what
  changed, validation results, remaining work or blockers, and commit/PR links.
  Do not post repetitive polling or promise unattended background monitoring.
- Commit and push completed, tested changes during the task. The user's standing
  instruction authorizes these repository updates and issue comments; do not
  repeatedly ask for permission. Never include secrets, local reports/photos,
  downloaded city banks, or unrelated unfinished edits.
- Close an issue only when its acceptance criteria are met. Link the pushed
  commit and checks. Record remaining work in linked issues rather than claiming
  completion. A roadmap entry alone is not authorization to build every feature.

## Shared working tree

- Inspect status and fetch the project remote before integrating changes.
- Preserve edits from the user and other chats. Use an isolated worktree for
  merges when the checkout is dirty; do not stash, reset, or overwrite their work.
- Resolve overlaps by preserving current functionality and incorporating the
  incoming change's intent. Explain any superseded implementation in the issue.
- Use `codex/` branches for new work. Push without force; integrate new remote
  commits if another contributor updates the target branch.

## Validation

- Run the checks appropriate to the changed behavior. Explorer unit tests live
  under `client/tools/tests`; browser harnesses live under `tools`.
- Run a production build for runtime changes. A no-public-copy build validates
  source compilation without duplicating multi-gigabyte city banks; explicitly
  distinguish that from deployment or asset verification.
- Validate touch/layout changes in the browser and asset changes with integrity,
  caching, missing-file, and failure checks. Keep live API audits separate from
  deterministic mocked checks, and physical-phone results separate from emulation.

## Data meaning

Keep BIN identity, source status, retrieval time, missing data, and historical
evidence explicit. Records-review ratings are not structural safety assessments.
Never turn an unavailable service into zero records or transfer a neighbor's
records to the selected building.
