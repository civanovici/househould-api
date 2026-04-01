# Plan: api-logging-05
**Feature:** api-logging
**Goal:** Add an `onError` hook in `index.js` that logs unhandled errors with request URL, method, and agent so failures are diagnosable from the log file alone.
**Branch:** feature/api-logging-05
**Stack:** Node.js (ESM), Fastify 5, Vitest

## Approach

All prior api-logging tasks follow a pure source-inspection pattern: tests read `index.js` as a string and assert on its structure with regex/indexOf checks. This task follows the same pattern — no server is spun up, no HTTP calls are made. The test file checks for the presence and correctness of the `onError` hook in source, then the implementation adds that one hook block to `index.js`. The hook itself is trivial (log + done), so one task covers it end-to-end.

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `/home/orin/household-api/tests/api-logging-05.test.js` | Create | RED tests asserting the onError hook exists with correct shape |
| `/home/orin/household-api/index.js` | Modify | Add `app.addHook('onError', ...)` block after the two onRequest hooks |

## Implementation Tasks

### Task 1: Write failing tests for the onError hook
**Test first:**
- File: `/home/orin/household-api/tests/api-logging-05.test.js`
- Tests: see full list under "Implement" — write all of these, then verify they all fail RED before touching `index.js`
- Expected failure: each `expect` call fails because `index.js` does not yet contain any `onError` hook text

**Implement:**

Create `/home/orin/household-api/tests/api-logging-05.test.js` with the following content:

```js
/**
 * Tests for task api-logging-05
 *
 * Spec: Add an onError hook in index.js that calls req.log.error with
 * { err: error, url: req.url, method: req.method } and the message
 * 'unhandled error', then calls done().
 *
 * Acceptance criteria checked here:
 *   - index.js registers app.addHook('onError', ...)
 *   - The hook calls req.log.error(...)
 *   - The error object is passed as err: error
 *   - url: req.url is included in the log call
 *   - method: req.method is included in the log call
 *   - The message string 'unhandled error' is present
 *   - The hook calls done() at the end
 *   - The onError hook appears after both onRequest hooks in source
 */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const PROJECT_ROOT = resolve(import.meta.dirname, '..')
const INDEX_PATH = resolve(PROJECT_ROOT, 'index.js')

let src
try {
  src = readFileSync(INDEX_PATH, 'utf8')
} catch {
  src = null
}

describe('index.js — onError hook registration', () => {
  it('registers an onError hook with app.addHook', () => {
    expect(src).toMatch(/app\.addHook\s*\(\s*['"]onError['"]/)
  })
})

describe('index.js — onError hook body calls req.log.error', () => {
  it('calls req.log.error inside the hook', () => {
    expect(src).toMatch(/req\.log\.error\s*\(/)
  })

  it('passes err: error in the log object', () => {
    expect(src).toMatch(/err\s*:\s*error/)
  })

  it('passes url: req.url in the log object', () => {
    expect(src).toMatch(/url\s*:\s*req\.url/)
  })

  it('passes method: req.method in the log object', () => {
    expect(src).toMatch(/method\s*:\s*req\.method/)
  })

  it('passes the message string "unhandled error"', () => {
    expect(src).toMatch(/['"]unhandled error['"]/)
  })
})

describe('index.js — onError hook calls done()', () => {
  it('calls done() in the hook body', () => {
    expect(src).toMatch(/done\s*\(\s*\)/)
  })
})

describe('index.js — onError hook position', () => {
  it('onError hook appears after the second onRequest hook in source', () => {
    // The child-logger onRequest hook contains req.log.child; onError must follow it
    const childLoggerIdx = src?.indexOf('req.log.child') ?? -1
    const onErrorIdx = src?.indexOf("addHook('onError'") ?? src?.indexOf('addHook("onError"') ?? -1
    expect(childLoggerIdx).toBeGreaterThan(-1)
    expect(onErrorIdx).toBeGreaterThan(childLoggerIdx)
  })
})
```

**Verify:**
- Run: `cd /home/orin/household-api && npx vitest run tests/api-logging-05.test.js`
- Expected: all tests in this file FAIL (RED) — `index.js` has no `onError` hook yet

**Commit:** `test: add RED tests for onError hook (api-logging-05)`

---

### Task 2: Add the onError hook to index.js

**Implement:**
- File: `/home/orin/household-api/index.js`
- Change: Insert a new `app.addHook('onError', ...)` block immediately after the second `onRequest` hook (lines 111–116 in the current file). Place it between the closing of the child-logger hook and the `// --- Routes ---` comment.
- Key code:
  ```js
  // Log unhandled errors with enriched request context
  app.addHook('onError', (req, _reply, error, done) => {
    req.log.error({ err: error, url: req.url, method: req.method }, 'unhandled error')
    done()
  })
  ```

Specifically, insert this block after line 116 (`})`) and before line 118 (`// --- Routes ---`) in the current `index.js`.

**Verify:**
- Run: `cd /home/orin/household-api && npx vitest run tests/api-logging-05.test.js`
- Expected: all tests in `api-logging-05.test.js` pass (GREEN)
- Also run the full suite to confirm no regressions: `cd /home/orin/household-api && npx vitest run`
- Expected: all prior api-logging tests (01–04) continue to pass

**Commit:** `feat: add onError hook to log unhandled errors with request context (api-logging-05)`

---

## Interfaces and Contracts

The `onError` hook signature in Fastify 5 is:

```js
app.addHook('onError', (request, reply, error, done) => { ... })
```

- `request` — the Fastify request object; use `req` as the parameter name to match the existing hook style in `index.js`
- `reply` — unused; name it `_reply` to signal intentional non-use (matches `_reply` in the existing child-logger hook at line 111)
- `error` — the unhandled Error instance; must be passed as `err: error` in the log payload
- `done` — must be called with no arguments at the end of the hook body; the hook must NOT call `reply.send()` or otherwise respond

The exact `req.log.error(...)` call shape required by the spec:
```js
req.log.error({ err: error, url: req.url, method: req.method }, 'unhandled error')
```

## Notes for Implementer

**Existing hook style to follow.** Both `onRequest` hooks in `index.js` use the `(req, reply, done)` → `done()` callback style (not async). The `onError` hook must also be callback-style with an explicit `done()` call, as specified.

**Position in source is load-bearing for the test.** The test for hook order checks that the string `addHook('onError'` appears at a higher character index than `req.log.child`. The new hook block must be placed after line 116 (end of child-logger hook) — not before the existing `onRequest` hooks.

**`_reply` naming.** The second `onRequest` hook already uses `_reply` to mark the reply parameter as intentionally unused. Use the same convention for the `onError` hook's reply parameter to be consistent.

**Do not modify route files.** The spec explicitly excludes changes to `routes/shopping.js` and `routes/recipes.js`. Any existing `setErrorHandler` logic in those plugins is out of scope.

**Test file uses `indexOf` with both quote styles for the order assertion.** The position check uses:
```js
src?.indexOf("addHook('onError'") ?? src?.indexOf('addHook("onError"') ?? -1
```
Use single quotes in the implementation (`'onError'`) to keep it consistent with the existing `'onRequest'` hooks — the test covers both quote styles.
