import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, lstatSync, readlinkSync, symlinkSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import {
  createLoggerOptions,
  ensureActiveLogAlias,
  getAgentLoggerBindings,
  resolveLogDir,
} from '../lib/logging.js'

let tempDirs = []

afterEach(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true })
  tempDirs = []
})

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'household-api-logging-'))
  tempDirs.push(dir)
  return dir
}

describe('ensureActiveLogAlias', () => {
  it('creates api.log as a symlink to current.log when absent', () => {
    const logDir = makeTempDir()

    ensureActiveLogAlias(logDir)

    expect(lstatSync(join(logDir, 'api.log')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(logDir, 'api.log'))).toBe('current.log')
  })

  it('replaces an incorrect existing api.log target', () => {
    const logDir = makeTempDir()
    const aliasPath = join(logDir, 'api.log')

    writeFileSync(join(logDir, 'stale.log'), '')
    symlinkSync('stale.log', aliasPath)

    ensureActiveLogAlias(logDir)

    expect(readlinkSync(aliasPath)).toBe('current.log')
  })
})

describe('getAgentLoggerBindings', () => {
  it('returns the agent for a valid bearer token', () => {
    expect(getAgentLoggerBindings('Bearer token-mira', {
      'token-mira': 'mira',
      'token-ori': 'ori',
    })).toEqual({ agent: 'mira' })
  })

  it('returns an empty object for an unknown token', () => {
    expect(getAgentLoggerBindings('Bearer no-match', {
      'token-mira': 'mira',
    })).toEqual({})
  })
})

describe('resolveLogDir', () => {
  it('uses the canonical live service path by default', () => {
    expect(resolveLogDir({})).toBe('/home/orin/household-api/data/logs')
  })

  it('allows LOG_DIR to override the canonical path', () => {
    expect(resolveLogDir({ LOG_DIR: '/tmp/custom-logs' })).toBe('/tmp/custom-logs')
  })
})

describe('createLoggerOptions', () => {
  it('uses ISO timestamps and string log levels for human-readable logs', () => {
    const options = createLoggerOptions('/tmp/logs', { LOG_LEVEL: 'warn' })

    expect(options.level).toBe('warn')
    expect(options.base).toBeNull()
    expect(options.formatters.level('info')).toEqual({ level: 'info' })
    expect(options.timestamp()).toMatch(/^,"timestamp":"\d{4}-\d{2}-\d{2}T/)
  })

  it('writes to stdout and the rolling api log file', () => {
    const options = createLoggerOptions('/tmp/logs', {})

    expect(options.transport.targets).toHaveLength(2)
    expect(options.transport.targets[0]).toEqual({
      target: 'pino/file',
      options: { destination: 1 },
    })
    expect(options.transport.targets[1]).toEqual({
      target: 'pino-roll',
      options: {
        file: '/tmp/logs/api.log',
        frequency: 'daily',
        limit: { count: 7 },
        mkdir: true,
        symlink: true,
      },
    })
  })
})
