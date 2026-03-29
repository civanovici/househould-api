import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'

vi.mock('../lib/video-extractor.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    extractFromVideo: vi.fn(),
  }
})

import recipesRoutes from '../routes/recipes.js'
import {
  claimNextRecipeExtractionJob,
  createQueuedRecipeExtractionJob,
  getRecipeExtractionJobById,
} from '../lib/recipe-extraction-jobs.js'
import { processClaimedRecipeExtractionJob } from '../lib/recipe-extraction-executor.js'
import { extractFromVideo } from '../lib/video-extractor.js'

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

describe('recipe extraction video pause and resume', () => {
  let app
  let db

  beforeEach(async () => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    app = await buildApp(db)
    extractFromVideo.mockReset()
  })

  afterEach(async () => {
    await app.close()
    db.close()
  })

  it('marks a video job paused when Whisper is unavailable and resumes it through the endpoint', async () => {
    extractFromVideo.mockResolvedValue({
      ok: false,
      pause: true,
      error: {
        code: 'WHISPER_UNAVAILABLE',
        message: 'Remote Whisper unavailable',
        stage: 'video.whisper',
      },
    })

    const queued = createQueuedRecipeExtractionJob(db, {
      url: 'https://www.youtube.com/watch?v=pause-me',
      sourceType: 'video',
      persist: true,
      agent: 'ori',
    })

    const claimed = claimNextRecipeExtractionJob(db)
    const paused = await processClaimedRecipeExtractionJob(db, claimed, {
      logger: { info() {}, warn() {}, error() {} },
    })

    expect(paused).toMatchObject({
      id: queued.id,
      status: 'paused',
      stage: 'video.whisper',
      progress: 45,
      pauseReason: 'whisper_unavailable',
    })

    const resumeRes = await app.inject({
      method: 'POST',
      url: '/recipes/extract-jobs/resume-paused',
    })

    expect(resumeRes.statusCode).toBe(200)
    expect(resumeRes.json()).toEqual({ resumed: 1 })

    const resumed = getRecipeExtractionJobById(db, queued.id)
    expect(resumed).toMatchObject({
      status: 'queued',
      stage: 'queued',
      progress: 0,
      pauseReason: null,
    })
  })
})
