/**
 * Tests for task api-logging-03
 *
 * Spec: Replace `logger: true` with a reusable dual-transport Pino config.
 *
 * Acceptance criteria checked here:
 *   - index.js does NOT contain the literal string `logger: true`
 *   - index.js contains a LOG_DIR constant
 *   - index.js uses createLoggerOptions(LOG_DIR, process.env)
 *   - logging.js contains the transport/target details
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
const LOGGING_PATH = resolve(PROJECT_ROOT, 'lib', 'logging.js')

let src
let loggingSrc
try {
  src = readFileSync(INDEX_PATH, 'utf8')
} catch {
  src = null
}
try {
  loggingSrc = readFileSync(LOGGING_PATH, 'utf8')
} catch {
  loggingSrc = null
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

  it('derives LOG_DIR from resolveLogDir(process.env)', () => {
    expect(src).toMatch(/LOG_DIR\s*=\s*resolveLogDir\s*\(\s*process\.env\s*\)/)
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
  it('uses createLoggerOptions(LOG_DIR, process.env)', () => {
    expect(src).toMatch(/logger\s*:\s*createLoggerOptions\s*\(\s*LOG_DIR\s*,\s*process\.env\s*\)/)
  })
})

describe('logging.js — stdout transport target', () => {
  it('includes pino/file as a target', () => {
    expect(loggingSrc).toMatch(/['"]pino\/file['"]/)
  })

  it('stdout target uses destination: 1', () => {
    expect(loggingSrc).toMatch(/destination\s*:\s*1/)
  })
})

describe('logging.js — pino-roll file transport target', () => {
  it('includes pino-roll as a target', () => {
    expect(loggingSrc).toMatch(/['"]pino-roll['"]/)
  })

  it('sets frequency to daily', () => {
    expect(loggingSrc).toMatch(/frequency\s*:\s*['"]daily['"]/)
  })

  it('sets limit with count: 7', () => {
    expect(loggingSrc).toMatch(/count\s*:\s*7/)
  })

  it('sets mkdir: true', () => {
    expect(loggingSrc).toMatch(/mkdir\s*:\s*true/)
  })

  it('sets file option pointing to LOG_DIR (references LOG_DIR in the options)', () => {
    expect(loggingSrc).toMatch(/file\s*:.*logDir/)
  })

  it('enables the pino-roll current.log symlink', () => {
    expect(loggingSrc).toMatch(/symlink\s*:\s*true/)
  })
})
