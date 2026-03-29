/**
 * Tests for task api-logging-01
 *
 * Spec: pino-roll must be installed as a production dependency.
 *   - package.json lists "pino-roll" under `dependencies` (not `devDependencies`)
 *   - package-lock.json records the resolved entry for pino-roll
 *   - The module resolves at runtime (import succeeds)
 *
 * These are structural / manifest assertions. They are intentionally written
 * before `npm install pino-roll` has been run, so they fail (RED) until the
 * implementer completes the install step.
 */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { createRequire } from 'module'

// ---------------------------------------------------------------------------
// Helpers — parse manifests once per module load (not per test) for speed.
// ---------------------------------------------------------------------------

const PROJECT_ROOT = resolve(import.meta.dirname, '..')

let pkg
let lock

try {
  pkg = JSON.parse(readFileSync(resolve(PROJECT_ROOT, 'package.json'), 'utf8'))
} catch {
  pkg = null
}

try {
  lock = JSON.parse(readFileSync(resolve(PROJECT_ROOT, 'package-lock.json'), 'utf8'))
} catch {
  lock = null
}

// ---------------------------------------------------------------------------
// package.json assertions
// ---------------------------------------------------------------------------

describe('package.json — pino-roll dependency placement', () => {
  it('package.json can be parsed as valid JSON', () => {
    expect(pkg).not.toBeNull()
    expect(typeof pkg).toBe('object')
  })

  it('lists pino-roll under dependencies', () => {
    expect(pkg?.dependencies).toBeDefined()
    expect(pkg.dependencies).toHaveProperty('pino-roll')
  })

  it('pino-roll version entry in dependencies is a non-empty string', () => {
    const version = pkg?.dependencies?.['pino-roll']
    expect(typeof version).toBe('string')
    expect(version.length).toBeGreaterThan(0)
  })

  it('does NOT list pino-roll under devDependencies (requires it to be in dependencies first)', () => {
    // pino-roll must be present in dependencies before this assertion is useful.
    // Pre-install: this will fail because pino-roll is not in dependencies yet.
    expect(pkg?.dependencies).toHaveProperty('pino-roll')
    // Post-install: additionally assert it was not placed in devDependencies.
    const devDeps = pkg?.devDependencies ?? {}
    expect(devDeps).not.toHaveProperty('pino-roll')
  })

  it('pino-roll version string looks like a semver range (starts with ^ ~ or digit)', () => {
    const version = pkg?.dependencies?.['pino-roll'] ?? ''
    expect(version).toMatch(/^[\^~><=]?\d/)
  })
})

// ---------------------------------------------------------------------------
// package-lock.json assertions
// ---------------------------------------------------------------------------

describe('package-lock.json — pino-roll lockfile entry', () => {
  it('package-lock.json can be parsed as valid JSON', () => {
    expect(lock).not.toBeNull()
    expect(typeof lock).toBe('object')
  })

  it('lockfile packages map contains node_modules/pino-roll', () => {
    expect(lock?.packages).toBeDefined()
    expect(lock.packages).toHaveProperty('node_modules/pino-roll')
  })

  it('lockfile entry for pino-roll has a version field', () => {
    const entry = lock?.packages?.['node_modules/pino-roll']
    expect(entry).toBeDefined()
    expect(typeof entry?.version).toBe('string')
    expect(entry.version.length).toBeGreaterThan(0)
  })

  it('lockfile entry for pino-roll has an integrity hash', () => {
    const entry = lock?.packages?.['node_modules/pino-roll']
    expect(entry).toBeDefined()
    expect(typeof entry?.integrity).toBe('string')
    expect(entry.integrity.length).toBeGreaterThan(0)
  })

  it('lockfile entry for pino-roll is NOT marked as a devDependency (requires entry to exist first)', () => {
    // The entry must exist before we can assert its dev flag.
    // Pre-install: this fails because node_modules/pino-roll is not in the lockfile.
    const entry = lock?.packages?.['node_modules/pino-roll']
    expect(entry).toBeDefined()
    // npm sets entry.dev = true for devDependencies; production deps omit the field.
    expect(entry.dev).toBeFalsy()
  })

  it('lockfile uses version 3 format with packages map (sanity check)', () => {
    // This documents the format expected. It passes already and is kept as a guard.
    expect(lock?.lockfileVersion).toBe(3)
    expect(lock?.packages).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// Runtime resolution assertion
// ---------------------------------------------------------------------------

describe('pino-roll runtime resolution', () => {
  it('can be dynamically imported without throwing', async () => {
    // This will throw MODULE_NOT_FOUND until `npm install pino-roll` has run.
    await expect(import('pino-roll')).resolves.toBeDefined()
  })

  it('default export (or named exports) from pino-roll is a function or object', async () => {
    const mod = await import('pino-roll')
    // pino-roll exports a function as its default; at minimum the module object must be truthy.
    expect(mod).toBeTruthy()
    // The actual default should be callable (it's an async factory).
    const exported = mod.default ?? mod
    expect(typeof exported).toBe('function')
  })
})
