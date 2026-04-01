# Task: api-logging-04
**Feature:** api-logging
**Goal:** Add a second `onRequest` hook in `index.js` that binds the authenticated agent name into every request's Pino child logger so all downstream log lines include `"agent"`.
**Branch:** feature/api-logging-04

## Context
The existing auth hook sets `req.agent` to `"mira"` or `"ori"`. Without further action, that value never appears in log output. A child logger created with `req.log.child({ agent: req.agent })` propagates the field to every log call made during that request's lifetime.

## Acceptance Criteria
- [ ] A second `onRequest` hook is registered in `index.js` immediately after the existing auth hook
- [ ] The hook calls `req.log = req.log.child({ agent: req.agent })` only when `req.agent` is set (unauthenticated routes like `/health` are not affected)
- [ ] An authenticated request (`curl -H "Authorization: Bearer <token>" http://127.0.0.1:8400/shopping`) produces a log line containing `"agent":"mira"` (or `"ori"`) in `data/logs/api.log`
- [ ] A `/health` request produces a log line with no `"agent"` field

## Scope
**In scope:**
- Adding one `app.addHook('onRequest', ...)` block in `index.js`
- Committing `index.js`

**Out of scope:**
- Changes to route files
- Changes to the auth hook itself
- The onError hook (api-logging-05)

## Dependencies
- Depends on: api-logging-03 (dual-transport logger must be in place)
- Blocks: api-logging-06

## Notes
Hook registration order in Fastify is sequential within a scope. Because both hooks are registered on the root app (not inside a plugin), the second hook runs after the first on every request. The guard `if (req.agent)` keeps `/health` and `/docs` log lines clean.
