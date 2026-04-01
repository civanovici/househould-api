# Task: api-logging-06
**Feature:** api-logging
**Goal:** Restart the live service and verify end-to-end that rotating log files are written with the correct JSON structure for both normal requests and the agent field.
**Branch:** feature/api-logging-06

## Context
This is an operational smoke-test task. All code changes from api-logging-01 through api-logging-05 must be merged to the feature branch before this task runs. It confirms the full stack works under the actual systemd service — not just `node index.js` in a shell.

## Acceptance Criteria
- [ ] `systemctl --user restart household-api.service` succeeds and `status` shows `Active: active (running)`
- [ ] `data/logs/api.log` (or `api.log.YYYY-MM-DD`) exists after the service starts
- [ ] A `/health` request produces a JSON log line containing `reqId`, `method`, `url`, `statusCode`, and `responseTime`
- [ ] An authenticated request (shopping list or recipes) produces a JSON log line additionally containing `"agent":"mira"` or `"agent":"ori"`
- [ ] No log lines appear for `.log` files being tracked by git (`git status` shows no unexpected staged files)

## Scope
**In scope:**
- Restarting the systemd user service
- Making test requests with curl
- Tailing `data/logs/api.log` to confirm log structure

**Out of scope:**
- Any further code changes
- Committing (this task produces no commit)

## Dependencies
- Depends on: api-logging-03, api-logging-04, api-logging-05 (all code tasks complete)
- Blocks: nothing

## Notes
This task produces no commit. If verification fails, the failing task (03, 04, or 05) should be reopened rather than making fixes here. The expected log line format is documented in the plan at `/home/orin/household-api/references/logging/plan.md`.
