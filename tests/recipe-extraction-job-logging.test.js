import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'

vi.mock('../lib/recipe-extractor.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    extractFromUrl: vi.fn(),
  }
})

import recipesRoutes from '../routes/recipes.js'
import {
  claimNextRecipeExtractionJob,
  createQueuedRecipeExtractionJob,
  getRecipeExtractionJobById,
} from '../lib/recipe-extraction-jobs.js'
import { extractFromUrl } from '../lib/recipe-extractor.js'
import { processClaimedRecipeExtractionJob } from '../lib/recipe-extraction-executor.js'

function makeLogger() {
  const entries = []
  return {
    entries,
    info(obj, msg) {
      entries.push({ level: 'info', obj, msg })
    },
    warn(obj, msg) {
      entries.push({ level: 'warn', obj, msg })
    },
    error(obj, msg) {
      entries.push({ level: 'error', obj, msg })
    },
  }
}

async function buildApp(database) {
  const instance = Fastify()
  instance.addHook('onRequest', (req, _reply, done) => {
    req.agent = 'test-agent'
    done()
  })
  await instance.register(recipesRoutes, { db: database })
  await instance.ready()
  return instance
}

function makeDraft() {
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
    review: { status: 'accepted', confidence: 'medium', lowConfidenceFields: [] },
  }
}

describe('recipe extraction durable job logging', () => {
  let app
  let db
  let logger

  beforeEach(async () => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    app = await buildApp(db)
    logger = makeLogger()
    extractFromUrl.mockReset()
  })

  afterEach(async () => {
    await app.close()
    db.close()
  })

  it('appends durable events and emits runtime logs for a successful website job', async () => {
    extractFromUrl.mockResolvedValue({ ok: true, draft: makeDraft() })
    const queued = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/garlic-pasta',
      sourceType: 'website',
      persist: true,
      agent: 'mira',
    })

    const claimed = claimNextRecipeExtractionJob(db)
    await processClaimedRecipeExtractionJob(db, claimed, { logger })

    const stored = getRecipeExtractionJobById(db, queued.id)
    expect(stored.events.map(event => event.event)).toEqual([
      'recipes.extract.job.queued',
      'recipes.extract.job.claimed',
      'recipes.extract.job.stage',
      'recipes.extract.job.stage',
      'recipes.extract.job.finished',
    ])

    expect(stored.events[0]).toMatchObject({
      level: 'info',
      stage: 'queued',
      progress: 0,
    })
    expect(stored.events.at(-1)).toMatchObject({
      level: 'info',
      stage: 'finished',
      progress: 100,
    })

    expect(logger.entries.some(entry => entry.obj?.jobId === queued.id)).toBe(true)
    expect(logger.entries.some(entry => entry.obj?.stage === 'website.fetch')).toBe(true)
    expect(logger.entries.some(entry => entry.obj?.progress === 100)).toBe(true)
  })

  it('persists failure events with compact error details', async () => {
    extractFromUrl.mockResolvedValue({
      ok: false,
      error: { code: 'FETCH_ERROR', message: 'HTTP 503' },
    })
    const queued = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/failure',
      sourceType: 'website',
      persist: true,
      agent: 'mira',
    })

    const claimed = claimNextRecipeExtractionJob(db)
    await processClaimedRecipeExtractionJob(db, claimed, { logger })

    const stored = getRecipeExtractionJobById(db, queued.id)
    expect(stored.events.at(-1)).toMatchObject({
      level: 'warn',
      event: 'recipes.extract.job.failed',
      stage: 'failed',
      progress: 20,
      error: {
        code: 'FETCH_ERROR',
        message: 'HTTP 503',
        stage: 'website.fetch',
      },
    })

    expect(logger.entries.at(-1)).toMatchObject({
      level: 'warn',
      obj: expect.objectContaining({
        jobId: queued.id,
        stage: 'failed',
        progress: 20,
      }),
    })
  })
})
