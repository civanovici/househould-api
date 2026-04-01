import { lstatSync, readlinkSync, symlinkSync, unlinkSync } from 'fs'
import { join } from 'path'

const ACTIVE_LOG_ALIAS = 'api.log'
const CURRENT_LOG_LINK = 'current.log'
const DEFAULT_LOG_DIR = '/home/orin/household-api/data/logs'

export function getAgentLoggerBindings(authorizationHeader, tokens) {
  const token = (authorizationHeader ?? '').replace(/^Bearer\s+/, '')
  const agent = tokens[token]
  return agent ? { agent } : {}
}

export function ensureActiveLogAlias(logDir) {
  const aliasPath = join(logDir, ACTIVE_LOG_ALIAS)

  try {
    const stats = lstatSync(aliasPath)
    if (stats.isSymbolicLink() && readlinkSync(aliasPath) === CURRENT_LOG_LINK) {
      return aliasPath
    }
    unlinkSync(aliasPath)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  symlinkSync(CURRENT_LOG_LINK, aliasPath)
  return aliasPath
}

export function resolveLogDir(env = process.env) {
  return env.LOG_DIR || DEFAULT_LOG_DIR
}

export function createLoggerOptions(logDir, env = process.env) {
  return {
    level: env.LOG_LEVEL ?? 'info',
    base: null,
    formatters: {
      level(label) {
        return { level: label }
      },
    },
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    transport: {
      targets: [
        {
          target: 'pino/file',
          options: { destination: 1 },
        },
        {
          target: 'pino-roll',
          options: {
            file: join(logDir, 'api.log'),
            frequency: 'daily',
            limit: { count: 7 },
            mkdir: true,
            symlink: true,
          },
        },
      ],
    },
  }
}
