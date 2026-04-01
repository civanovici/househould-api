# Plan: api-logging-03
**Feature:** api-logging
**Goal:** Replace `logger: true` in `index.js` with a dual-transport Pino config that writes to both stdout and a daily-rotating file in `data/logs/`.
**Branch:** feature/api-logging-03
**Stack:** Node.js 22, ESM, Fastify 5, Vitest

## Approach

The only file that changes is `index.js`. The `Fastify({ logger: true })` call is replaced with a structured `logger` object containing a `transport.targets` array — one target for stdout using `pino/file` with `destination: 1`, and one for `pino-roll` pointing to `data/logs/api.log` with daily rotation and a 7-file cap. A `LOG_DIR` constant is added immediately after the existing `__dirname` line, derived from it, so there is no path duplication. The `data/logs/` directory already exists (created by api-logging-02) and `pino-roll` is already installed (api-logging-01), so no dependency work is needed.

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `/home/orin/household-api/index.js` | Modify | Replace `logger: true` with dual-transport Pino config; add `LOG_DIR` constant |
| `/home/orin/household-api/tests/api-logging-03.test.js` | Create | New test file asserting the structural shape of the logger config in `index.js` |

## Implementation Tasks

### Task 1: Write the failing test (RED)

**Test first:**
- File: `/home/orin/household-api/tests/api-logging-03.test.js`
- Tests: See exact descriptions below
- Expected failure: All tests fail because `index.js` still contains `logger: true`

Create a new test file. The tests parse `index.js` as text (using `readFileSync`) rather than importing it, because importing would boot the server and require env vars + a live DB. Text-based assertions are sufficient to verify structural conformance and are the same pattern used by api-logging-01 and api-logging-02.

```js
/**
 * Tests for task api-logging-03
 *
 * Spec: Replace `logger: true` with a dual-transport Pino config in index.js.
 *
 * Acceptance criteria checked here:
 *   - index.js does NOT contain the literal string `logger: true`
 *   - index.js contains a LOG_DIR constant defined from __dirname
 *   - The Fastify call contains `transport` and `targets`
 *   - The stdout target uses `pino/file` with destination: 1
 *   - The pino-roll target uses `pino-roll` as the target name
 *   - The pino-roll options include file, frequency: 'daily', limit: { count: 7 }, mkdir: true
 *   - __dirname is not redefined (only one declaration)
 *   - LOG_DIR is not duplicated (only one declaration)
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

describe('index.js — can be read', () => {
  it('index.js exists and can be read', () => {
    expect(src).not.toBeNull()
    expect(typeof src).toBe('string')
    expect(src.length).toBeGreaterThan(0)
  })
})

describe('index.js — logger: true is removed', () => {
  it('does not contain the bare `logger: true` pattern', () => {
    expect(src).not.toMatch(/logger\s*:\s*true/)
  })
})

describe('index.js — LOG_DIR constant', () => {
  it('defines a LOG_DIR constant', () => {
    expect(src).toMatch(/const\s+LOG_DIR\s*=/)
  })

  it('derives LOG_DIR from __dirname (join or path.join)', () => {
    // LOG_DIR should be built from __dirname, not hardcoded
    expect(src).toMatch(/LOG_DIR\s*=\s*.*__dirname/)
  })

  it('LOG_DIR is declared exactly once (no duplication)', () => {
    const matches = src.match(/const\s+LOG_DIR\s*=/g) ?? []
    expect(matches.length).toBe(1)
  })

  it('__dirname is declared exactly once (no duplication)', () => {
    const matches = src.match(/const\s+__dirname\s*=/g) ?? []
    expect(matches.length).toBe(1)
  })
})

describe('index.js — Fastify logger config shape', () => {
  it('contains a transport key inside the logger config', () => {
    expect(src).toMatch(/transport\s*:/)
  })

  it('contains a targets array (plural) inside transport', () => {
    expect(src).toMatch(/targets\s*:/)
  })
})

describe('index.js — stdout transport target', () => {
  it('includes pino/file as a target', () => {
    expect(src).toMatch(/['"]pino\/file['"]/)
  })

  it('stdout target uses destination: 1', () => {
    expect(src).toMatch(/destination\s*:\s*1/)
  })
})

describe('index.js — pino-roll file transport target', () => {
  it('includes pino-roll as a target', () => {
    expect(src).toMatch(/['"]pino-roll['"]/)
  })

  it('sets frequency to daily', () => {
    expect(src).toMatch(/frequency\s*:\s*['"]daily['"]/)
  })

  it('sets limit with count: 7', () => {
    expect(src).toMatch(/count\s*:\s*7/)
  })

  it('sets mkdir: true', () => {
    expect(src).toMatch(/mkdir\s*:\s*true/)
  })

  it('sets file option pointing to LOG_DIR (references LOG_DIR in the options)', () => {
    expect(src).toMatch(/file\s*:.*LOG_DIR/)
  })
})
```

**Verify (RED state):**
- Run: `npm test -- api-logging-03`
- Expected: Multiple failures — `logger: true` still present, no `LOG_DIR`, no `transport`, no `targets`, etc.

**Commit:** `test: add RED tests for api-logging-03 dual-transport logger config`

---

### Task 2: Implement the dual-transport logger config (GREEN)

**Implement:**
- File: `/home/orin/household-api/index.js`
- Change 1: After the existing `const __dirname = ...` line (line 10), add a `LOG_DIR` constant.
- Change 2: Replace `Fastify({ logger: true })` with the structured logger object.

The `__dirname` line currently reads:
```js
const __dirname = dirname(fileURLToPath(import.meta.url))
```

Add immediately after it:
```js
const LOG_DIR = join(__dirname, 'data', 'logs')
```

Note: `join` is already imported from `'path'` at line 5 — no new import is needed.

Then replace the `Fastify` call. Currently at line 32:
```js
const app = Fastify({ logger: true })
```

Replace with:
```js
const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    transport: {
      targets: [
        {
          target: 'pino/file',
          options: { destination: 1 },
        },
        {
          target: 'pino-roll',
          options: {
            file: join(LOG_DIR, 'api.log'),
            frequency: 'daily',
            limit: { count: 7 },
            mkdir: true,
          },
        },
      ],
    },
  },
})
```

**Verify (GREEN state):**
- Run: `npm test -- api-logging-03`
- Expected: All tests pass.

**Commit:** `feat: replace logger: true with dual-transport pino config in index.js`

---

### Task 3: Smoke-test the running server (manual verification)

This task is not automated — it verifies the acceptance criteria that cannot be checked with text-based tests:

1. Start the server: `HOUSEHOLD_TOKEN_MIRA=x HOUSEHOLD_TOKEN_ORI=y node /home/orin/household-api/index.js`
2. In a second terminal: `curl http://127.0.0.1:8400/health`
3. Verify a file appears at `data/logs/` — it will be named `api.log` or `api.<YYYY-MM-DD>.<n>.log` (pino-roll v4 Extension Last Format).
4. Verify the process logs to stdout simultaneously.
5. Stop the server with Ctrl-C.

No commit is created for this step — it is purely observational.

---

## Interfaces and Contracts

The `logger` object passed to `Fastify()` must conform to this shape (the implementer must not deviate):

```js
{
  level: string,          // e.g. process.env.LOG_LEVEL ?? 'info'
  transport: {
    targets: [
      {
        target: 'pino/file',
        options: { destination: 1 },
      },
      {
        target: 'pino-roll',
        options: {
          file: join(LOG_DIR, 'api.log'),   // absolute path via LOG_DIR
          frequency: 'daily',
          limit: { count: 7 },
          mkdir: true,
        },
      },
    ],
  },
}
```

`LOG_DIR` must be:
```js
const LOG_DIR = join(__dirname, 'data', 'logs')
```

It must appear between the `__dirname` declaration and the `Fastify()` call. It must not replace or duplicate the `__dirname` declaration.

## Notes for Implementer

- `join` is already imported at line 5 of `index.js` (`import { join, dirname } from 'path'`). Do not add a second import.
- `pino/file` is bundled with Pino itself — it does not require a separate npm install.
- pino-roll v4 uses Extension Last Format for rotated filenames: `api.<date>.<n>.log`. The `file` option is still set to `api.log`; pino-roll handles the naming automatically. The acceptance criteria mention `api.log.YYYY-MM-DD` as a pattern but this reflects the actual emitted filename shape — the `file` option value is always `api.log`.
- The `level` field on the logger config is not explicitly required by the spec but is conventional and makes the config extensible via env var. If the reviewer objects, it can be hardcoded to `'info'` or omitted (Fastify defaults to `'info'`).
- The test file uses `readFileSync` on `index.js` source text rather than importing it. This avoids needing a live DB and env vars in the test environment. The same pattern was used in api-logging-01 and api-logging-02.
- All `npm test` runs in this project use the `vitest run` command (no watch mode). To run only the new test file: `npm test -- api-logging-03`.
- The `data/logs/` directory is guaranteed to exist by api-logging-02 (it is a dependency of this task). The `mkdir: true` option in pino-roll is belt-and-suspenders.
