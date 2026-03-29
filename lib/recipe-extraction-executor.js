import { extractFromUrl } from './recipe-extractor.js'
import { rowToRecipe, saveRecipe } from './recipes-utils.js'
import { logRecipeExtractionJobEvent } from './recipe-extraction-job-logging.js'
import {
  failRecipeExtractionJob,
  finishRecipeExtractionJob,
  normalizeRecipeSourceUrl,
  pauseRecipeExtractionJob,
  updateRecipeExtractionJobStage,
} from './recipe-extraction-jobs.js'
import { extractFromVideo } from './video-extractor.js'

function makeStageError(stage, error, fallbackMessage) {
  return {
    code: error?.code ?? 'EXTRACTION_ERROR',
    message: error?.message ?? fallbackMessage,
    stage,
  }
}

function findExistingRecipeByNormalizedSourceUrl(db, normalizedUrl) {
  const rows = db.prepare('SELECT * FROM recipes').all()
  for (const row of rows) {
    const metadata = JSON.parse(row.metadata_json)
    if (!metadata?.sourceUrl) continue
    if (normalizeRecipeSourceUrl(metadata.sourceUrl) === normalizedUrl) {
      return rowToRecipe(row)
    }
  }
  return null
}

export async function processClaimedRecipeExtractionJob(db, job, { logger = console } = {}) {
  if (!job) return null

  if (job.sourceType === 'video') {
    updateRecipeExtractionJobStage(db, {
      id: job.id,
      stage: 'video.captions',
      progress: 20,
    })
    logRecipeExtractionJobEvent({
      db,
      logger,
      jobId: job.id,
      event: 'recipes.extract.job.stage',
      stage: 'video.captions',
      progress: 20,
      message: 'recipe extraction job entered video.captions',
      persist: false,
    })

    const extraction = await extractFromVideo(job.originalUrl, { logger })
    if (extraction.pause) {
      const paused = pauseRecipeExtractionJob(db, {
        id: job.id,
        stage: extraction.error?.stage ?? 'video.whisper',
        progress: 45,
        pauseReason: 'whisper_unavailable',
        error: extraction.error,
      })
      logRecipeExtractionJobEvent({
        db,
        logger,
        jobId: job.id,
        level: 'warn',
        event: 'recipes.extract.job.paused',
        stage: paused.stage,
        progress: paused.progress,
        message: 'recipe extraction job paused for Whisper availability',
        fields: { pauseReason: paused.pauseReason, error: paused.error },
        persist: false,
      })
      return paused
    }

    if (!extraction.ok) {
      const failed = failRecipeExtractionJob(db, {
        id: job.id,
        progress: 45,
        error: {
          code: extraction.error?.code ?? 'EXTRACTION_FAILED',
          message: extraction.error?.message ?? 'Video extraction failed',
          stage: extraction.error?.stage ?? 'video',
        },
      })
      logRecipeExtractionJobEvent({
        db,
        logger,
        jobId: job.id,
        level: 'warn',
        event: 'recipes.extract.job.failed',
        stage: 'failed',
        progress: failed.progress,
        message: 'recipe extraction job failed during video extraction',
        fields: { error: failed.error },
        persist: false,
      })
      return failed
    }

    if (!job.persist) {
      const finished = finishRecipeExtractionJob(db, {
        id: job.id,
        recipeId: null,
        result: {
          draft: extraction.draft,
          recipe: null,
        },
      })
      logRecipeExtractionJobEvent({
        db,
        logger,
        jobId: job.id,
        event: 'recipes.extract.job.finished',
        stage: 'finished',
        progress: 100,
        message: 'recipe extraction video job finished without saving',
        persist: false,
      })
      return finished
    }

    updateRecipeExtractionJobStage(db, {
      id: job.id,
      stage: 'save',
      progress: 90,
    })
    logRecipeExtractionJobEvent({
      db,
      logger,
      jobId: job.id,
      event: 'recipes.extract.job.stage',
      stage: 'save',
      progress: 90,
      message: 'recipe extraction video job entered save',
      persist: false,
    })

    try {
      const saved = saveRecipe(db, extraction.draft)
      const finished = finishRecipeExtractionJob(db, {
        id: job.id,
        recipeId: saved.id,
        result: {
          draft: extraction.draft,
          recipe: saved,
        },
      })
      logRecipeExtractionJobEvent({
        db,
        logger,
        jobId: job.id,
        event: 'recipes.extract.job.finished',
        stage: 'finished',
        progress: 100,
        message: 'recipe extraction video job finished successfully',
        fields: { recipeId: saved.id },
        persist: false,
      })
      return finished
    } catch (error) {
      const failed = failRecipeExtractionJob(db, {
        id: job.id,
        progress: 90,
        error: makeStageError('save', error, 'Recipe save failed'),
      })
      logRecipeExtractionJobEvent({
        db,
        logger,
        jobId: job.id,
        level: 'warn',
        event: 'recipes.extract.job.failed',
        stage: 'failed',
        progress: failed.progress,
        message: 'recipe extraction video job failed during save',
        fields: { error: failed.error },
        persist: false,
      })
      return failed
    }
  }

  if (job.sourceType !== 'website') {
    return failRecipeExtractionJob(db, {
      id: job.id,
      progress: job.progress,
      error: {
        code: 'UNSUPPORTED_SOURCE_TYPE',
        message: `Unsupported source type: ${job.sourceType}`,
        stage: 'duplicate_check',
      },
    })
  }

  const existingRecipe = findExistingRecipeByNormalizedSourceUrl(db, job.normalizedUrl)
  if (existingRecipe) {
    const finished = finishRecipeExtractionJob(db, {
      id: job.id,
      recipeId: existingRecipe.id,
      result: {
        draft: null,
        recipe: existingRecipe,
        duplicate: true,
      },
    })
    logRecipeExtractionJobEvent({
      db,
      logger,
      jobId: job.id,
      event: 'recipes.extract.job.finished',
      stage: 'finished',
      progress: 100,
      message: 'recipe extraction job finished from duplicate check',
      fields: { recipeId: existingRecipe.id, duplicate: true },
      persist: false,
    })
    return finished
  }

  updateRecipeExtractionJobStage(db, {
    id: job.id,
    stage: 'website.fetch',
    progress: 20,
  })
  logRecipeExtractionJobEvent({
    db,
    logger,
    jobId: job.id,
    event: 'recipes.extract.job.stage',
    stage: 'website.fetch',
    progress: 20,
    message: 'recipe extraction job entered website.fetch',
    persist: false,
  })

  const extraction = await extractFromUrl(job.originalUrl, { logger })
  if (!extraction.ok) {
    const failed = failRecipeExtractionJob(db, {
      id: job.id,
      progress: 20,
      error: makeStageError('website.fetch', extraction.error, 'Website extraction failed'),
    })
    logRecipeExtractionJobEvent({
      db,
      logger,
      jobId: job.id,
      level: 'warn',
      event: 'recipes.extract.job.failed',
      stage: 'failed',
      progress: 20,
      message: 'recipe extraction job failed during website.fetch',
      fields: { error: failed.error },
      persist: false,
    })
    return failed
  }

  if (!job.persist) {
    const finished = finishRecipeExtractionJob(db, {
      id: job.id,
      recipeId: null,
      result: {
        draft: extraction.draft,
        recipe: null,
      },
    })
    logRecipeExtractionJobEvent({
      db,
      logger,
      jobId: job.id,
      event: 'recipes.extract.job.finished',
      stage: 'finished',
      progress: 100,
      message: 'recipe extraction job finished without saving',
      persist: false,
    })
    return finished
  }

  updateRecipeExtractionJobStage(db, {
    id: job.id,
    stage: 'save',
    progress: 90,
  })
  logRecipeExtractionJobEvent({
    db,
    logger,
    jobId: job.id,
    event: 'recipes.extract.job.stage',
    stage: 'save',
    progress: 90,
    message: 'recipe extraction job entered save',
    persist: false,
  })

  try {
    const saved = saveRecipe(db, extraction.draft)
    const finished = finishRecipeExtractionJob(db, {
      id: job.id,
      recipeId: saved.id,
      result: {
        draft: extraction.draft,
        recipe: saved,
      },
    })
    logRecipeExtractionJobEvent({
      db,
      logger,
      jobId: job.id,
      event: 'recipes.extract.job.finished',
      stage: 'finished',
      progress: 100,
      message: 'recipe extraction job finished successfully',
      fields: { recipeId: saved.id },
      persist: false,
    })
    return finished
  } catch (error) {
    const failed = failRecipeExtractionJob(db, {
      id: job.id,
      progress: 90,
      error: makeStageError('save', error, 'Recipe save failed'),
    })
    logRecipeExtractionJobEvent({
      db,
      logger,
      jobId: job.id,
      level: 'warn',
      event: 'recipes.extract.job.failed',
      stage: 'failed',
      progress: 90,
      message: 'recipe extraction job failed during save',
      fields: { error: failed.error },
      persist: false,
    })
    return failed
  }
}
