import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import {
  createQueuedRecipeExtractionJob,
  getRecipeExtractionJobById,
} from '../lib/recipe-extraction-jobs.js'
import { createRecipeExtractionWorker } from '../lib/recipe-extraction-worker.js'

describe('recipe extraction worker lifecycle', () => {
  let db
  let worker

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    worker = createRecipeExtractionWorker({
      db,
      logger: {
        info() {},
        warn() {},
        error() {},
      },
    })
  })

  afterEach(() => {
    worker.stop()
    db.close()
  })

  it('claims one queued job and marks it running with lifecycle fields', async () => {
    const queued = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/one',
      sourceType: 'website',
      persist: true,
      agent: 'mira',
    })

    const claimed = await worker.runOnce()

    expect(claimed).toMatchObject({
      id: queued.id,
      status: 'running',
      stage: 'duplicate_check',
      progress: 5,
      attempts: 1,
      agent: 'mira',
    })

    const stored = getRecipeExtractionJobById(db, queued.id)
    expect(stored).toMatchObject({
      id: queued.id,
      status: 'running',
      stage: 'duplicate_check',
      progress: 5,
      attempts: 1,
    })
    expect(stored.startedAt).toEqual(expect.any(String))
    expect(stored.updatedAt).toEqual(expect.any(String))
  })

  it('does not claim the same running job twice', async () => {
    const first = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/first',
      sourceType: 'website',
      persist: true,
    })
    const second = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/second',
      sourceType: 'website',
      persist: true,
    })

    const firstClaim = await worker.runOnce()
    const secondClaim = await worker.runOnce()

    expect(firstClaim.id).toBe(first.id)
    expect(secondClaim.id).toBe(second.id)
    expect(secondClaim.id).not.toBe(firstClaim.id)
  })

  it('returns null when there are no queued jobs to claim', async () => {
    const claimed = await worker.runOnce()
    expect(claimed).toBeNull()
  })

  it('can claim and process a job when a processor callback is configured', async () => {
    worker = createRecipeExtractionWorker({
      db,
      logger: {
        info() {},
        warn() {},
        error() {},
      },
      async processClaimedJob(claimedJob) {
        db.prepare(`
          UPDATE recipe_extraction_jobs
          SET status = 'finished',
              stage = 'finished',
              progress = 100,
              updated_at = ?,
              finished_at = ?
          WHERE id = ?
        `).run(new Date().toISOString(), new Date().toISOString(), claimedJob.id)
        return getRecipeExtractionJobById(db, claimedJob.id)
      },
    })

    const queued = createQueuedRecipeExtractionJob(db, {
      url: 'https://example.com/processed',
      sourceType: 'website',
      persist: true,
    })

    const processed = await worker.drainOnce()

    expect(processed).toMatchObject({
      id: queued.id,
      status: 'finished',
      stage: 'finished',
      progress: 100,
    })
  })
})
