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

vi.mock('../lib/video-extractor.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    extractFromVideo: vi.fn(),
  }
})

import recipesRoutes from '../routes/recipes.js'
import { extractFromUrl } from '../lib/recipe-extractor.js'
import { extractFromVideo } from '../lib/video-extractor.js'

async function buildApp(database) {
  const instance = Fastify()
  instance.addHook('onRequest', (req, _reply, done) => {
    req.agent = 'test-agent'
    done()
  })
  await instance.register(recipesRoutes, {
    db: database,
    startExtractionWorker: true,
    extractionWorkerPollIntervalMs: 10,
  })
  await instance.ready()
  return instance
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
    review: { status: 'accepted', confidence: 'medium', lowConfidenceFields: [] },
  }
}

function makeVideoDraft() {
  return {
    title: 'Frame Recipe',
    titlu: 'Frame Recipe',
    ingredients: ['2 eggs'],
    ingrediente: ['2 eggs'],
    steps: ['Cook eggs.'],
    metadata: {
      sourceType: 'video',
      sourceUrl: 'https://www.youtube.com/watch?v=ocr',
      extractor: 'video-ocr-v1',
      extractedAt: new Date().toISOString(),
    },
    review: { status: 'accepted', confidence: 'low', lowConfidenceFields: [] },
  }
}

async function waitForJob(app, jobId) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const res = await app.inject({
      method: 'GET',
      url: `/recipes/extract-jobs/${jobId}`,
    })
    const body = res.json()
    if (body.status === 'finished' || body.status === 'failed' || body.status === 'paused') {
      return body
    }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`job ${jobId} did not reach a terminal state in time`)
}

describe('async recipes extraction integration', () => {
  let app
  let db

  beforeEach(async () => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    app = await buildApp(db)
    extractFromUrl.mockReset()
    extractFromVideo.mockReset()
  })

  afterEach(async () => {
    await app.close()
    db.close()
  })

  it('processes an enqueued website job in the background and saves the recipe', async () => {
    extractFromUrl.mockResolvedValue({ ok: true, draft: makeWebsiteDraft() })

    const enqueue = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/garlic-pasta' },
    })

    expect(enqueue.statusCode).toBe(202)
    const terminal = await waitForJob(app, enqueue.json().jobId)
    expect(terminal).toMatchObject({
      status: 'finished',
      recipeId: 'garlic-pasta',
    })
  })

  it('processes an enqueued video job in the background and persists the OCR result', async () => {
    extractFromVideo.mockResolvedValue({ ok: true, draft: makeVideoDraft() })

    const enqueue = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://www.youtube.com/watch?v=ocr' },
    })

    expect(enqueue.statusCode).toBe(202)
    const terminal = await waitForJob(app, enqueue.json().jobId)
    expect(terminal).toMatchObject({
      status: 'finished',
      recipeId: 'frame-recipe',
    })
    expect(terminal.result.recipe.metadata.extractor).toBe('video-ocr-v1')
  })
})
