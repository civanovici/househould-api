# Task: api-logging-03
**Feature:** api-logging
**Goal:** Replace `logger: true` in `index.js` with a dual-transport Pino config that writes to both stdout and a daily-rotating file in `data/logs/`.
**Branch:** feature/api-logging-03

## Context
The server currently passes `logger: true` to Fastify, which logs only to stdout. This task wires up a second transport (pino-roll) so every log line is also written to `data/logs/api.log`, rotated daily, with a 7-file cap. stdout output is preserved so the systemd journal continues to receive logs.

## Acceptance Criteria
- [ ] `index.js` no longer contains `logger: true`; it contains a structured `logger: { level, transport: { targets: [...] } }` block
- [ ] The stdout target uses `pino/file` with `destination: 1`
- [ ] The file target uses `pino-roll` with `file` pointing to `data/logs/api.log`, `frequency: 'daily'`, `limit: { count: 7 }`, and `mkdir: true`
- [ ] `node index.js` starts without error
- [ ] After a `curl http://127.0.0.1:8400/health`, a log file appears at `data/logs/api.log` (or `api.log.YYYY-MM-DD`)
- [ ] The `__dirname` / `LOG_DIR` constants are not duplicated (the file already defines `__dirname`)

## Scope
**In scope:**
- Modifying the `Fastify({ ... })` call in `index.js`
- Adding a `LOG_DIR` constant derived from the existing `__dirname`
- Committing `index.js`

**Out of scope:**
- Changes to any route files
- The agent-identity hook (api-logging-04)
- The onError hook (api-logging-05)

## Dependencies
- Depends on: api-logging-01 (pino-roll must be installed), api-logging-02 (log directory must exist)
- Blocks: api-logging-04, api-logging-05, api-logging-06

## Notes
`__dirname` is already defined at line 10 of `index.js`. Only `LOG_DIR` needs to be added. The `pino/file` target name is a string path — it resolves correctly from inside a Fastify transport worker thread without special handling in Node 22 ESM.
