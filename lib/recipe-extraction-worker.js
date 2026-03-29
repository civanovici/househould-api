import { claimNextRecipeExtractionJob } from './recipe-extraction-jobs.js'

export function createRecipeExtractionWorker({
  db,
  logger = console,
  pollIntervalMs = 1000,
} = {}) {
  if (!db) {
    throw new Error('createRecipeExtractionWorker requires a db instance')
  }

  let timer = null
  let running = false

  async function runOnce() {
    const claimed = claimNextRecipeExtractionJob(db)
    if (claimed) {
      logger.info?.({
        event: 'recipes.extract.job.claimed',
        jobId: claimed.id,
        stage: claimed.stage,
        progress: claimed.progress,
      }, 'recipe extraction job claimed')
    }
    return claimed
  }

  async function tick() {
    if (running) return
    running = true
    try {
      await runOnce()
    } catch (error) {
      logger.error?.({ err: error }, 'recipe extraction worker tick failed')
    } finally {
      running = false
    }
  }

  return {
    start() {
      if (timer) return
      void tick()
      timer = setInterval(() => {
        void tick()
      }, pollIntervalMs)
      timer.unref?.()
    },
    stop() {
      if (!timer) return
      clearInterval(timer)
      timer = null
    },
    async runOnce() {
      return runOnce()
    },
  }
}
