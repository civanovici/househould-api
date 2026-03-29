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
import { saveRecipe } from '../lib/recipes-utils.js'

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

function makeDraft(overrides = {}) {
  return {
    title: overrides.title ?? 'Garlic Pasta',
    titlu: overrides.titlu ?? 'Garlic Pasta',
    ingredients: overrides.ingredients ?? ['200 g pasta', '2 cloves garlic'],
    ingrediente: overrides.ingrediente ?? ['200 g pasta', '2 cloves garlic'],
    steps: overrides.steps ?? ['Boil pasta.', 'Saute garlic.'],
    metadata: overrides.metadata ?? {
      sourceType: 'website',
      sourceUrl: 'https://example.com/garlic-pasta',
      extractor: 'website-v1',
      extractedAt: new Date().toISOString(),
    },
    review: overrides.review ?? { status: 'accepted', confidence: 'medium', lowConfidenceFields: [] },
  }
}

describe('recipe extraction executor — website jobs', () => {
  let app
  let db

  beforeEach(async () => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    app = await buildApp(db)
    extractFromUrl.mockReset()
  })

  afterEach(async () => {
    await app.close()
    db.close()
  })

  it('finishes a persisted website job and saves the recipe', async () => {
    extractFromUrl.mockResolvedValue({ ok: true, draft: makeDraft() })
    const queued = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/garlic-pasta',
      sourceType: 'website',
      persist: true,
      agent: 'mira',
    })

    const claimed = claimNextRecipeExtractionJob(db)
    const finished = await processClaimedRecipeExtractionJob(db, claimed, {
      logger: { info() {}, warn() {}, error() {} },
    })

    expect(finished).toMatchObject({
      id: queued.id,
      status: 'finished',
      stage: 'finished',
      progress: 100,
      recipeId: 'garlic-pasta',
    })

    const storedJob = getRecipeExtractionJobById(db, queued.id)
    expect(storedJob).toMatchObject({
      status: 'finished',
      stage: 'finished',
      progress: 100,
      recipeId: 'garlic-pasta',
    })
    expect(storedJob.result).toMatchObject({
      draft: expect.objectContaining({ title: 'Garlic Pasta' }),
      recipe: expect.objectContaining({ id: 'garlic-pasta', title: 'Garlic Pasta' }),
    })

    const savedRecipe = db.prepare('SELECT id, title FROM recipes WHERE id = ?').get('garlic-pasta')
    expect(savedRecipe).toEqual({ id: 'garlic-pasta', title: 'Garlic Pasta' })
  })

  it('finishes a persist=false website job without saving a recipe row', async () => {
    extractFromUrl.mockResolvedValue({ ok: true, draft: makeDraft() })
    const queued = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/test-only',
      sourceType: 'website',
      persist: false,
      agent: 'ori',
    })

    const claimed = claimNextRecipeExtractionJob(db)
    const finished = await processClaimedRecipeExtractionJob(db, claimed, {
      logger: { info() {}, warn() {}, error() {} },
    })

    expect(finished).toMatchObject({
      id: queued.id,
      status: 'finished',
      stage: 'finished',
      progress: 100,
      recipeId: null,
    })

    const savedRecipeCount = db.prepare('SELECT COUNT(*) AS total FROM recipes').get().total
    expect(savedRecipeCount).toBe(0)

    const storedJob = getRecipeExtractionJobById(db, queued.id)
    expect(storedJob.result).toMatchObject({
      draft: expect.objectContaining({ title: 'Garlic Pasta' }),
      recipe: null,
    })
  })

  it('marks the job failed and stores the extraction error when website extraction fails', async () => {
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
    const failed = await processClaimedRecipeExtractionJob(db, claimed, {
      logger: { info() {}, warn() {}, error() {} },
    })

    expect(failed).toMatchObject({
      id: queued.id,
      status: 'failed',
      stage: 'failed',
      progress: 20,
      error: {
        code: 'FETCH_ERROR',
        message: 'HTTP 503',
        stage: 'website.fetch',
      },
    })

    const savedRecipeCount = db.prepare('SELECT COUNT(*) AS total FROM recipes').get().total
    expect(savedRecipeCount).toBe(0)
  })

  it('finishes from duplicate_check without re-extracting when the source URL already exists', async () => {
    const saved = saveRecipe(db, makeDraft())
    const queued = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/garlic-pasta',
      sourceType: 'website',
      persist: true,
      agent: 'mira',
    })

    const claimed = claimNextRecipeExtractionJob(db)
    const finished = await processClaimedRecipeExtractionJob(db, claimed, {
      logger: { info() {}, warn() {}, error() {} },
    })

    expect(extractFromUrl).not.toHaveBeenCalled()
    expect(finished).toMatchObject({
      id: queued.id,
      status: 'finished',
      stage: 'finished',
      progress: 100,
      recipeId: saved.id,
      result: {
        draft: null,
        recipe: expect.objectContaining({ id: saved.id, title: saved.title }),
        duplicate: true,
      },
    })
  })
})
