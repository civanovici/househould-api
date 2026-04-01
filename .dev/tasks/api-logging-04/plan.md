# Plan: api-logging-04
**Feature:** api-logging
**Goal:** Add a second `onRequest` hook in `index.js` that binds the authenticated agent name into every request's Pino child logger so all downstream log lines include `"agent"`.
**Branch:** feature/api-logging-04
**Stack:** Node.js ESM, Fastify 5, Pino, Vitest

## Approach

The existing auth hook already sets `req.agent` to `"mira"` or `"ori"` (or leaves it unset for unauthenticated routes). A second `onRequest` hook registered immediately after the auth hook can call `req.log = req.log.child({ agent: req.agent })` when `req.agent` is truthy. Because Fastify executes `onRequest` hooks in registration order, this second hook always runs after the auth hook and the guard `if (req.agent)` ensures unauthenticated routes such as `/health` are unaffected. The change is confined entirely to `index.js` — no route files or the auth hook itself are touched.

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `/home/orin/household-api/tests/api-logging-04.test.js` | Create | RED tests asserting the structural and behavioral requirements for the new hook |
| `/home/orin/household-api/index.js` | Modify | Register the child-logger `onRequest` hook immediately after the auth hook |

## Implementation Tasks

### Task 1: Write failing tests (RED)

**Test first:**
- File: `/home/orin/household-api/tests/api-logging-04.test.js`
- Tests to write (all must fail before the implementation is done):

  1. `index.js — child-logger hook exists` / `index.js source contains req.log.child call`
     - Assert `src` matches `/req\.log\s*=\s*req\.log\.child\s*\(/`
     - Expected failure: the pattern is absent from the current source.

  2. `index.js — child-logger hook exists` / `child call binds the agent field`
     - Assert `src` matches `/req\.log\.child\s*\(\s*\{\s*agent\s*:/`
     - Expected failure: the pattern is absent.

  3. `index.js — child-logger hook is guarded` / `assignment is inside an if (req.agent) guard`
     - Assert `src` matches `/if\s*\(\s*req\.agent\s*\)/`
     - Expected failure: the guard is absent.

  4. `index.js — child-logger hook registration` / `a second addHook onRequest is registered`
     - Count occurrences of `/app\.addHook\s*\(\s*['"]onRequest['"]/g` and assert the count is `>= 2`.
     - Expected failure: only one `addHook('onRequest'` exists today.

  5. `index.js — child-logger hook order` / `child-logger hook appears after the auth hook in source`
     - Find the index of the auth token check string (e.g. `TOKENS[token]`) in `src`.
     - Find the index of `req.log.child` in `src`.
     - Assert `req.log.child` index is greater than the `TOKENS[token]` index.
     - Expected failure: `req.log.child` is not present, so its index is `-1` which is not `> authIdx`.

**Implement (tests only — no production code in this task):**
- File: `/home/orin/household-api/tests/api-logging-04.test.js`
- Pattern to follow: use the same static-analysis style as `api-logging-03.test.js` — read `index.js` once at module load into `src`, wrap each assertion in a named `describe`/`it` block with `import { describe, it, expect } from 'vitest'`.
- Key structure:
  ```js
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

  describe('index.js — child-logger hook exists', () => {
    it('source contains req.log.child call', () => {
      expect(src).toMatch(/req\.log\s*=\s*req\.log\.child\s*\(/)
    })

    it('child call binds the agent field', () => {
      expect(src).toMatch(/req\.log\.child\s*\(\s*\{\s*agent\s*:/)
    })
  })

  describe('index.js — child-logger hook is guarded', () => {
    it('assignment is inside an if (req.agent) guard', () => {
      expect(src).toMatch(/if\s*\(\s*req\.agent\s*\)/)
    })
  })

  describe('index.js — child-logger hook registration', () => {
    it('a second addHook onRequest is registered', () => {
      const matches = src?.match(/app\.addHook\s*\(\s*['"]onRequest['"]/g) ?? []
      expect(matches.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('index.js — child-logger hook order', () => {
    it('child-logger hook appears after the auth hook in source', () => {
      const authIdx = src?.indexOf('TOKENS[token]') ?? -1
      const childIdx = src?.indexOf('req.log.child') ?? -1
      expect(authIdx).toBeGreaterThan(-1)
      expect(childIdx).toBeGreaterThan(authIdx)
    })
  })
  ```

**Verify (RED):**
- Run: `npm test -- --testPathPattern=api-logging-04`
- Expected: all 5 tests fail with assertion errors (patterns not found, count is 1 not 2, index ordering fails).

**Commit:** `test: add failing tests for api-logging-04 child-logger hook (RED)`

---

### Task 2: Implement the child-logger hook (GREEN)

**Test first:** (already written — Task 1)

**Implement:**
- File: `/home/orin/household-api/index.js`
- Location: immediately after the closing `})` of the existing auth `onRequest` hook (which ends at line 108 of the current file).
- Change: insert a new `app.addHook('onRequest', ...)` block.
- Key code:
  ```js
  // Bind agent name into the request logger for all authenticated requests
  app.addHook('onRequest', (req, _reply, done) => {
    if (req.agent) {
      req.log = req.log.child({ agent: req.agent })
    }
    done()
  })
  ```
- Place it between the closing `})` of the auth hook (line 108) and the `// --- Routes ---` comment (line 111).

**Verify (GREEN):**
- Run: `npm test -- --testPathPattern=api-logging-04`
- Expected: all 5 tests pass.
- Also run the full suite to confirm no regressions: `npm test`
- Expected: all previously-passing tests continue to pass.

**Commit:** `feat: bind agent name into Pino child logger on authenticated requests`

---

## Interfaces and Contracts

- `req.agent` is set by the auth hook to a string (`"mira"` or `"ori"`) for authenticated requests, and is `undefined` for unauthenticated routes (`/health`, `/docs/*`). The new hook must not call `.child()` unless `req.agent` is truthy.
- `req.log` is Fastify's per-request Pino logger instance. Reassigning `req.log = req.log.child({ agent: req.agent })` replaces it for the duration of that request; all subsequent `req.log.*()` calls within the same request lifecycle will include `"agent"` in their JSON output.
- The hook signature must use the three-argument callback form `(req, reply, done)` and call `done()` unconditionally (Fastify 5 hook contract). Using the two-argument async form is also acceptable but deviates from the style of the existing auth hook — prefer matching the existing style.

## Notes for Implementer

- **Registration order is load-bearing.** Both hooks must be registered at the root app scope (not inside a plugin). The new hook must appear _after_ the auth hook in the source file. If it appears before, `req.agent` will always be `undefined` when the child hook runs.
- **The test for hook count uses `>= 2`**, not `=== 2`. This is intentional — if a future task adds a third hook, the test stays green.
- **The test for ordering** uses `String.prototype.indexOf` on the raw source. The literal string `TOKENS[token]` is a stable anchor inside the auth hook body. Do not rename it.
- **No runtime/integration test is required** by this task. The spec's acceptance criterion about `api.log` containing `"agent":"mira"` is a manual smoke-test concern, not an automated test concern given the static-analysis testing pattern established by the prior api-logging tasks.
- **Vitest env vars** are set in `vitest.config.js` as `HOUSEHOLD_TOKEN_MIRA=test-token-mira` and `HOUSEHOLD_TOKEN_ORI=test-token-ori`. These do not affect the static-analysis tests in this task but are relevant context if a future task adds integration tests.
- **Do not touch the auth hook.** Only add one new block after it.
