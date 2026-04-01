/**
 * Tests for task api-logging-04
 *
 * Spec: Bind the authenticated agent name into request logs without duplicating
 * the field in downstream entries.
 *
 * Acceptance criteria checked here:
 *   - index.js contains a childLoggerFactory
 *   - childLoggerFactory uses getAgentLoggerBindings(...)
 *   - index.js no longer contains req.log = req.log.child(...) rebinding
 *   - only the auth onRequest hook remains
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

describe('index.js — child logger factory exists', () => {
  it('source contains childLoggerFactory', () => {
    expect(src).toMatch(/childLoggerFactory\s*\(/)
  })

  it('factory uses getAgentLoggerBindings', () => {
    expect(src).toMatch(/getAgentLoggerBindings\s*\(/)
  })
})

describe('index.js — duplicate agent rebinding is removed', () => {
  it('does not reassign req.log via req.log.child', () => {
    expect(src).not.toMatch(/req\.log\s*=\s*req\.log\.child\s*\(/)
  })
})

describe('index.js — onRequest hook count', () => {
  it('keeps only one onRequest hook for auth', () => {
    const matches = src?.match(/app\.addHook\s*\(\s*['"]onRequest['"]/g) ?? []
    expect(matches.length).toBe(1)
  })
})
