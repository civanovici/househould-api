import { lstatSync, readlinkSync, symlinkSync, unlinkSync } from 'fs'
import { join } from 'path'

const ACTIVE_LOG_ALIAS = 'api.log'
const CURRENT_LOG_LINK = 'current.log'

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
