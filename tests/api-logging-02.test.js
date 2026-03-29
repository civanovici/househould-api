/**
 * Tests for task api-logging-02
 *
 * Spec: create data/logs/.gitkeep and update .gitignore so log files are
 * never committed while the directory marker is tracked.
 *
 * Acceptance criteria:
 *   - data/logs/.gitkeep exists on disk
 *   - .gitignore contains data/logs/*.log
 *   - .gitignore contains data/logs/*.log.*
 *   - .gitignore contains !data/logs/ (directory negation — not file negation,
 *     because git cannot un-ignore a file whose parent directory is ignored)
 *   - .gitignore still contains the existing data/ rule
 *   - !data/logs/ appears after data/ in .gitignore (order is load-bearing)
 *   - git check-ignore reports data/logs/.gitkeep as NOT ignored (exit 1)
 *   - git check-ignore reports a .log file as ignored (exit 0)
 *
 * These tests are intentionally written before the implementation exists and
 * will fail (RED) until the implementer creates the file and updates .gitignore.
 */

import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { execSync } from 'child_process'

// ---------------------------------------------------------------------------
// Constants — resolved once at module load time for all tests to share.
// ---------------------------------------------------------------------------

const PROJECT_ROOT = resolve(import.meta.dirname, '..')
const GITIGNORE_PATH = resolve(PROJECT_ROOT, '.gitignore')
const GITKEEP_PATH = resolve(PROJECT_ROOT, 'data/logs/.gitkeep')

// Read .gitignore defensively — if it cannot be read, tests that depend on it
// will fail with an informative message rather than throw.
let gitignoreContent
try {
  gitignoreContent = readFileSync(GITIGNORE_PATH, 'utf8')
} catch {
  gitignoreContent = null
}

// ---------------------------------------------------------------------------
// Helper: run `git check-ignore` and return the process exit code.
// exit 0  → path IS ignored
// exit 1  → path is NOT ignored  (desired for .gitkeep)
// exit 128 → git error (not a repo, etc.)
// ---------------------------------------------------------------------------

function gitCheckIgnoreExitCode(relativePath) {
  try {
    execSync(`git check-ignore --quiet ${relativePath}`, {
      cwd: PROJECT_ROOT,
      stdio: 'pipe',
    })
    return 0
  } catch (err) {
    return err.status
  }
}

// ---------------------------------------------------------------------------
// 1. Marker file on disk
// ---------------------------------------------------------------------------

describe('data/logs/.gitkeep — marker file exists on disk', () => {
  it('data/logs/.gitkeep exists', () => {
    expect(existsSync(GITKEEP_PATH)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 2. .gitignore structural assertions
// ---------------------------------------------------------------------------

describe('.gitignore — can be read and parsed', () => {
  it('.gitignore exists and can be read', () => {
    expect(gitignoreContent).not.toBeNull()
    expect(typeof gitignoreContent).toBe('string')
    expect(gitignoreContent.length).toBeGreaterThan(0)
  })
})

describe('.gitignore — existing data/ rule is preserved', () => {
  it('still contains the data/ blanket-ignore rule', () => {
    expect(gitignoreContent).not.toBeNull()
    const lines = gitignoreContent.split('\n').map(l => l.trim())
    expect(lines).toContain('data/*')
  })
})

describe('.gitignore — log file suppression entries are present', () => {
  it('contains data/logs/*.log', () => {
    expect(gitignoreContent).not.toBeNull()
    const lines = gitignoreContent.split('\n').map(l => l.trim())
    expect(lines).toContain('data/logs/*.log')
  })

  it('contains data/logs/*.log.*', () => {
    expect(gitignoreContent).not.toBeNull()
    const lines = gitignoreContent.split('\n').map(l => l.trim())
    expect(lines).toContain('data/logs/*.log.*')
  })
})

describe('.gitignore — directory negation for data/logs/', () => {
  it('contains !data/logs/ negation entry', () => {
    // git cannot un-ignore a file (data/logs/.gitkeep) when its parent
    // directory (data/) is already ignored.  The correct fix is to negate the
    // subdirectory itself with !data/logs/ so git descends into it.
    expect(gitignoreContent).not.toBeNull()
    const lines = gitignoreContent.split('\n').map(l => l.trim())
    expect(lines).toContain('!data/logs/')
  })

  it('!data/logs/ appears after data/ in .gitignore (order is load-bearing)', () => {
    expect(gitignoreContent).not.toBeNull()
    const lines = gitignoreContent.split('\n').map(l => l.trim())
    const dataIdx = lines.indexOf('data/*')
    const negationIdx = lines.indexOf('!data/logs/')
    // Both entries must be present for this ordering assertion to be meaningful.
    expect(dataIdx).toBeGreaterThan(-1)
    expect(negationIdx).toBeGreaterThan(-1)
    // The negation must come after the rule it overrides.
    expect(negationIdx).toBeGreaterThan(dataIdx)
  })
})

// ---------------------------------------------------------------------------
// 3. git check-ignore — effective ignore status
// ---------------------------------------------------------------------------

describe('git check-ignore — effective ignore status', () => {
  it('data/logs/.gitkeep is NOT git-ignored (exit code 1)', () => {
    // After implementing the !data/logs/ negation, git check-ignore should
    // exit 1 for .gitkeep (meaning: "this path is not ignored").
    const exitCode = gitCheckIgnoreExitCode('data/logs/.gitkeep')
    // Guard against a git error (exit 128) being confused with "not ignored".
    expect(exitCode).not.toBe(128)
    expect(exitCode).toBe(1)
  })

  it('data/logs/app.log IS git-ignored (exit code 0)', () => {
    // data/logs/*.log must still suppress log files even after the negation.
    const exitCode = gitCheckIgnoreExitCode('data/logs/app.log')
    expect(exitCode).not.toBe(128)
    expect(exitCode).toBe(0)
  })

  it('data/logs/app.2024-01-01.log IS git-ignored (exit code 0)', () => {
    // Rotated log file matching the data/logs/*.log pattern.
    const exitCode = gitCheckIgnoreExitCode('data/logs/app.2024-01-01.log')
    expect(exitCode).not.toBe(128)
    expect(exitCode).toBe(0)
  })

  it('data/logs/app.log.1 IS git-ignored (exit code 0)', () => {
    // Rotated log file matching the data/logs/*.log.* pattern.
    const exitCode = gitCheckIgnoreExitCode('data/logs/app.log.1')
    expect(exitCode).not.toBe(128)
    expect(exitCode).toBe(0)
  })
})
