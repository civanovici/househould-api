# Task: api-logging-05
**Feature:** api-logging
**Goal:** Add an `onError` hook in `index.js` that logs unhandled errors with request URL, method, and agent so failures are diagnosable from the log file alone.
**Branch:** feature/api-logging-05

## Context
Fastify already logs unhandled errors automatically, but without the enriched context added by the agent-identity hook. An explicit `onError` hook calling `req.log.error(...)` ensures every 500-class error in the log file includes `url`, `method`, and `agent` fields alongside the error object.

## Acceptance Criteria
- [ ] An `onError` hook is registered in `index.js` that calls `req.log.error({ err: error, url: req.url, method: req.method }, 'unhandled error')`
- [ ] The hook calls `done()` at the end
- [ ] When a request produces an unhandled error, `data/logs/api.log` contains a line with `"msg":"unhandled error"`, `"url"`, `"method"`, and `"err"` fields
- [ ] The log line also contains `"agent"` for authenticated routes (because the child logger from api-logging-04 is in effect)

## Scope
**In scope:**
- Adding one `app.addHook('onError', ...)` block in `index.js`
- Committing `index.js`

**Out of scope:**
- Changes to route files (`recipes.js`, `shopping.js`)
- Any changes to the existing `setErrorHandler` logic in route plugins

## Dependencies
- Depends on: api-logging-04 (agent context must be bound before onError fires for the agent field to appear)
- Blocks: api-logging-06

## Notes
Fastify's `onError` hook fires before the error response is sent. It receives `(req, reply, error, done)`. The hook should not attempt to send a response — only log and call `done()`.
