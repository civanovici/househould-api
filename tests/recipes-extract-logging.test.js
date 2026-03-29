import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'

vi.mock('../lib/recipe-extractor.js', () => ({
  extractFromUrl: vi.fn(),
}))

vi.mock('../lib/video-extractor.js', () => ({
  extractFromVideo: vi.fn(),
}))

import recipesRoutes from '../routes/recipes.js'
import { saveRecipe } from '../lib/recipes-utils.js'
import { extractFromUrl } from '../lib/recipe-extractor.js'
import { extractFromVideo } from '../lib/video-extractor.js'

function makeLogger() {
  const entries = []
  const logger = {
    entries,
    child(bindings) {
      return makeChildLogger(entries, bindings)
    },
    info(obj, msg) {
      entries.push({ level: 'info', obj, msg })
    },
    warn(obj, msg) {
      entries.push({ level: 'warn', obj, msg })
    },
    error(obj, msg) {
      entries.push({ level: 'error', obj, msg })
    },
    debug(obj, msg) {
      entries.push({ level: 'debug', obj, msg })
    },
    trace(obj, msg) {
      entries.push({ level: 'trace', obj, msg })
    },
    fatal(obj, msg) {
      entries.push({ level: 'fatal', obj, msg })
    },
  }
  return logger
}

function makeChildLogger(entries, bindings) {
  return {
    child(extraBindings) {
      return makeChildLogger(entries, { ...bindings, ...extraBindings })
    },
    info(obj, msg) {
      entries.push({ level: 'info', obj: { ...bindings, ...obj }, msg })
    },
    warn(obj, msg) {
      entries.push({ level: 'warn', obj: { ...bindings, ...obj }, msg })
    },
    error(obj, msg) {
      entries.push({ level: 'error', obj: { ...bindings, ...obj }, msg })
    },
    debug(obj, msg) {
      entries.push({ level: 'debug', obj: { ...bindings, ...obj }, msg })
    },
    trace(obj, msg) {
      entries.push({ level: 'trace', obj: { ...bindings, ...obj }, msg })
    },
    fatal(obj, msg) {
      entries.push({ level: 'fatal', obj: { ...bindings, ...obj }, msg })
    },
  }
}

async function buildApp(database, logger) {
  const app = Fastify({ loggerInstance: logger })
  app.addHook('onRequest', (req, _reply, done) => {
    req.agent = 'test-agent'
    done()
  })
  await app.register(recipesRoutes, { db: database })
  await app.ready()
  return app
}

function findEvent(entries, event) {
  return entries.find((entry) => entry.obj?.event === event)
}

function makeWebsiteDraft() {
  return {
    title: 'Garlic Pasta',
    titlu: 'Garlic Pasta',
    ingredients: ['200 g pasta'],
    ingrediente: ['200 g pasta'],
    steps: ['Boil pasta.'],
    metadata: {
      sourceType: 'website',
      sourceUrl: 'https://example.com/garlic-pasta',
      extractor: 'website-v1',
      extractedAt: new Date().toISOString(),
    },
    review: { status: 'accepted', lowConfidenceFields: [] },
  }
}

let app
let db
let logger

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  logger = makeLogger()
  app = await buildApp(db, logger)
  extractFromUrl.mockReset()
  extractFromVideo.mockReset()
})

afterEach(async () => {
  await app.close()
  db.close()
})

describe('POST /recipes/extract logging', () => {
  it('logs route start, source detection, and job enqueue for website extraction requests', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/garlic-pasta' },
    })

    expect(res.statusCode).toBe(202)
    expect(findEvent(logger.entries, 'recipes.extract.start')).toBeDefined()
    expect(findEvent(logger.entries, 'recipes.extract.source_detected')).toBeDefined()
    expect(findEvent(logger.entries, 'recipes.extract.job.enqueued')).toBeDefined()
  })

  it('returns the existing job id on duplicate submissions and logs enqueue for both requests', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/garlic-pasta' },
    })

    const second = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/garlic-pasta' },
    })

    expect(first.statusCode).toBe(202)
    expect(second.statusCode).toBe(202)
    expect(second.json().jobId).toBe(first.json().jobId)
    expect(logger.entries.filter((entry) => entry.obj?.event === 'recipes.extract.job.enqueued')).toHaveLength(2)
  })

  it('logs video source detection for video hosts before enqueueing the job', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://www.youtube.com/watch?v=testid' },
    })

    expect(res.statusCode).toBe(202)
    expect(findEvent(logger.entries, 'recipes.extract.source_detected')?.obj?.sourceType).toBe('video')
  })
})
