# Task: api-logging-02
**Feature:** api-logging
**Goal:** Create the `data/logs/` directory on disk with a `.gitkeep`, and update `.gitignore` so log files are never committed.
**Branch:** feature/api-logging-02

## Context
pino-roll writes log files to `data/logs/`. The `data/` directory is already gitignored, which would suppress the `.gitkeep` marker file. `.gitignore` needs explicit negation or targeted entries so the directory skeleton is tracked while log files are not. The directory must exist before Node starts, or be guaranteed to be created by pino-roll's `mkdir: true` option.

## Acceptance Criteria
- [ ] `data/logs/.gitkeep` exists in the repository
- [ ] `.gitignore` contains entries that prevent `*.log` and `*.log.*` files inside `data/logs/` from being committed
- [ ] `git status` after this task shows only `.gitignore` and `data/logs/.gitkeep` as new/changed — no `.log` files
- [ ] The existing `data/` gitignore rule is not removed (it still suppresses `household.db` and other data files)

## Scope
**In scope:**
- Creating `data/logs/.gitkeep`
- Adding `data/logs/*.log` and `data/logs/*.log.*` lines to `.gitignore` (and any negation pattern needed so `.gitkeep` is tracked under the existing `data/` exclusion)
- Committing both files

**Out of scope:**
- Any changes to `index.js` or `package.json`
- Log rotation configuration

## Dependencies
- Depends on: none
- Blocks: api-logging-03

## Notes
The current `.gitignore` has `data/` on line 2, which blanket-ignores everything under `data/`. To track `data/logs/.gitkeep`, a negation like `!data/logs/.gitkeep` must appear after the `data/` line. Verify with `git check-ignore -v data/logs/.gitkeep` before committing.
