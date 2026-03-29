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
  it('calls done() after the onError hook registration in source', () => {
    // done() already exists in the onRequest hooks; this test checks that
    // a done() call appears AFTER the addHook('onError') registration,
    // confirming the onError hook body itself calls done()
    const onErrorIdx = src?.indexOf("addHook('onError'") ?? src?.indexOf('addHook("onError"') ?? -1
    expect(onErrorIdx).toBeGreaterThan(-1)
    const doneAfterOnError = src?.slice(onErrorIdx).match(/done\s*\(\s*\)/)
    expect(doneAfterOnError).not.toBeNull()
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
