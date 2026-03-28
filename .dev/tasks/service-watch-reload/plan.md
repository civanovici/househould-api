# Plan: service-watch-reload
**Goal:** Make `household-api.service` automatically reload when source files change.

## Context

- Node 22 ships `--watch` flag built-in — no extra dependencies needed.
- `node --watch index.js` watches the entry point plus all imported modules
  (`routes/`, `lib/`, etc.). Any save triggers a clean in-process restart.
- The two other running services are unaffected:
  - `openclaw-gateway.service` — independent process, separate port.
  - Tailscale serve — kernel-level, not a Node process.
- OpenClaw connects to the API via `HOUSEHOLD_API_URL`. During the ~1 s
  restart window it will get ECONNREFUSED; it retries automatically.

## Change required

**File:** `household-api.service` (repo copy + installed copy)

| Setting | Before | After | Reason |
|---|---|---|---|
| `ExecStart` | `node index.js` | `node --watch index.js` | enables file-watch restart |
| `Restart` | `on-failure` | `always` | `--watch` exits with code 0 on change; systemd must restart on clean exit too |
| `RestartSec` | `5` | `1` | 5 s gap is too long for a dev reload cycle |

## Steps

1. Update `household-api.service` in the repo.
2. Copy updated unit to `~/.config/systemd/user/household-api.service`.
3. `systemctl --user daemon-reload`
4. `systemctl --user restart household-api`
5. Verify: `systemctl --user status household-api` shows the new `ExecStart`.
6. Smoke-test: touch a source file, confirm the service restarts within ~2 s.

## What is NOT changing

- Port (`8400`), env file, working directory — all unchanged.
- `openclaw-gateway.service` — untouched.
- No new npm dependencies.
