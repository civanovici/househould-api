import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import swagger from '@fastify/swagger'
import Database from 'better-sqlite3'
import recipesRoutes from '../routes/recipes.js'
import { createQueuedRecipeExtractionJob } from '../lib/recipe-extraction-jobs.js'

async function buildApp(database, { withSwagger = false } = {}) {
  const instance = Fastify()
  instance.addHook('onRequest', (req, _reply, done) => {
    req.agent = 'test-agent'
    done()
  })
  if (withSwagger) {
    await instance.register(swagger, {
      openapi: {
        openapi: '3.0.0',
        info: {
          title: 'Household API',
          version: '1.0.0',
        },
      },
    })
  }
  await instance.register(recipesRoutes, { db: database })
  await instance.ready()
  return instance
}

function updateJob(database, id, fields) {
  const clauses = Object.keys(fields).map(key => `${key} = @${key}`)
  database.prepare(`
    UPDATE recipe_extraction_jobs
    SET ${clauses.join(', ')}
    WHERE id = @id
  `).run({ id, ...fields })
}

describe('recipes extraction job read endpoints', () => {
  let app
  let db

  beforeEach(async () => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    app = await buildApp(db, { withSwagger: true })
  })

  afterEach(async () => {
    await app.close()
    db.close()
  })

  it('returns a full queued job shape from GET /recipes/extract-jobs/:id', async () => {
    const job = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/garlic-pasta',
      sourceType: 'website',
      persist: true,
      agent: 'mira',
    })

    const res = await app.inject({
      method: 'GET',
      url: `/recipes/extract-jobs/${job.id}`,
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      id: job.id,
      url: 'https://example.com/garlic-pasta',
      normalizedUrl: 'https://example.com/garlic-pasta',
      sourceType: 'website',
      persist: true,
      agent: 'mira',
      status: 'queued',
      stage: 'queued',
      progress: 0,
      attempts: 0,
      recipeId: null,
      result: null,
      error: null,
      events: [
        expect.objectContaining({
          event: 'recipes.extract.job.queued',
          stage: 'queued',
          progress: 0,
        }),
      ],
      pauseReason: null,
      createdAt: expect.any(String),
      startedAt: null,
      updatedAt: expect.any(String),
      finishedAt: null,
    })
  })

  it('lists jobs newest-first and filters by status, sourceType, and agent', async () => {
    const websiteQueued = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/one',
      sourceType: 'website',
      persist: true,
      agent: 'mira',
    })
    const videoQueued = createQueuedRecipeExtractionJob(db, {
      url: 'https://www.youtube.com/watch?v=abc123',
      sourceType: 'video',
      persist: true,
      agent: 'ori',
    })
    updateJob(db, videoQueued.id, {
      status: 'paused',
      stage: 'video.whisper',
      progress: 45,
      pause_reason: 'whisper_unavailable',
    })

    const res = await app.inject({
      method: 'GET',
      url: '/recipes/extract-jobs?status=paused&sourceType=video&agent=ori&limit=10&offset=0',
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      total: 1,
      results: [
        expect.objectContaining({
          id: videoQueued.id,
          url: 'https://www.youtube.com/watch?v=abc123',
          sourceType: 'video',
          agent: 'ori',
          status: 'paused',
          stage: 'video.whisper',
          progress: 45,
          pauseReason: 'whisper_unavailable',
        }),
      ],
    })

    const newestFirst = await app.inject({
      method: 'GET',
      url: '/recipes/extract-jobs?limit=10&offset=0',
    })

    expect(newestFirst.statusCode).toBe(200)
    expect(newestFirst.json().results.map(job => job.id)).toEqual([videoQueued.id, websiteQueued.id])
  })

  it('publishes the async extraction workflow in Swagger', async () => {
    const spec = app.swagger()

    expect(spec.paths['/recipes/extract'].post.summary).toBe('Queue recipe extraction from a URL')
    expect(spec.paths['/recipes/extract'].post.responses['202']).toBeDefined()
    expect(spec.paths['/recipes/extract-jobs/{id}'].get).toBeDefined()
    expect(spec.paths['/recipes/extract-jobs'].get).toBeDefined()
    expect(spec.paths['/recipes/extract-jobs'].get.parameters.some(param => param.name === 'status')).toBe(true)
  })
})
