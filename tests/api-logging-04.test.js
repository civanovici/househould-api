/**
 * Tests for task api-logging-04
 *
 * Spec: Add a second onRequest hook in index.js that binds the authenticated
 * agent name into every request's Pino child logger so all downstream log
 * lines include "agent".
 *
 * Acceptance criteria checked here:
 *   - index.js contains a req.log = req.log.child(...) assignment
 *   - The child call binds the agent field: req.log.child({ agent: ...})
 *   - The assignment is guarded by if (req.agent)
 *   - At least two app.addHook('onRequest', ...) registrations exist
 *   - The child-logger hook appears after the auth hook (TOKENS[token]) in source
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
