import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'
import recipesRoutes from '../routes/recipes.js'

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

const { extractFromUrl } = await import('../lib/recipe-extractor.js')
const { extractFromVideo } = await import('../lib/video-extractor.js')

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

function getJobs(database) {
  return database.prepare(`
    SELECT id, normalized_url, original_url, source_type, persist, status, stage, progress
    FROM recipe_extraction_jobs
    ORDER BY created_at ASC
  `).all()
}

describe('POST /recipes/extract async enqueue contract', () => {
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

  it('returns 202 with a queued job and does not perform extraction inline', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: {
        url: 'https://example.com/garlic-pasta',
      },
    })

    expect(res.statusCode).toBe(202)

    const body = res.json()
    expect(body.jobId).toEqual(expect.any(String))
    expect(body.status).toBe('queued')
    expect(body.stage).toBe('queued')
    expect(body.progress).toBe(0)
    expect(body.url).toBe('https://example.com/garlic-pasta')
    expect(body.sourceType).toBe('website')
    expect(body.persist).toBe(true)
    expect(extractFromUrl).not.toHaveBeenCalled()
    expect(extractFromVideo).not.toHaveBeenCalled()

    const jobs = getJobs(db)
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({
      id: body.jobId,
      normalized_url: 'https://example.com/garlic-pasta',
      original_url: 'https://example.com/garlic-pasta',
      source_type: 'website',
      persist: 1,
      status: 'queued',
      stage: 'queued',
      progress: 0,
    })
  })

  it('dedupes by normalized url and returns the existing job instead of creating another one', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: {
        url: 'https://Example.com/recipe?id=42&utm_source=openclaw',
      },
    })

    const second = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: {
        url: 'https://example.com/recipe?utm_medium=chat&id=42',
      },
    })

    expect(first.statusCode).toBe(202)
    expect(second.statusCode).toBe(202)

    const firstBody = first.json()
    const secondBody = second.json()

    expect(secondBody.jobId).toBe(firstBody.jobId)
    expect(secondBody.status).toBe('queued')

    const jobs = getJobs(db)
    expect(jobs).toHaveLength(1)
    expect(jobs[0].normalized_url).toBe('https://example.com/recipe?id=42')
  })

  it('stores persist=false jobs without saving recipes', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: {
        url: 'https://example.com/testing-only',
        persist: false,
      },
    })

    expect(res.statusCode).toBe(202)

    const body = res.json()
    expect(body.persist).toBe(false)

    const jobs = getJobs(db)
    expect(jobs).toHaveLength(1)
    expect(jobs[0].persist).toBe(0)
  })
})
