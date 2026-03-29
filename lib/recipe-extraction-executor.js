import { extractFromUrl } from './recipe-extractor.js'
import { rowToRecipe, saveRecipe } from './recipes-utils.js'
import {
  failRecipeExtractionJob,
  finishRecipeExtractionJob,
  normalizeRecipeSourceUrl,
  updateRecipeExtractionJobStage,
} from './recipe-extraction-jobs.js'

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
    return finishRecipeExtractionJob(db, {
      id: job.id,
      recipeId: existingRecipe.id,
      result: {
        draft: null,
        recipe: existingRecipe,
        duplicate: true,
      },
    })
  }

  updateRecipeExtractionJobStage(db, {
    id: job.id,
    stage: 'website.fetch',
    progress: 20,
  })

  const extraction = await extractFromUrl(job.originalUrl, { logger })
  if (!extraction.ok) {
    return failRecipeExtractionJob(db, {
      id: job.id,
      progress: 20,
      error: makeStageError('website.fetch', extraction.error, 'Website extraction failed'),
    })
  }

  if (!job.persist) {
    return finishRecipeExtractionJob(db, {
      id: job.id,
      recipeId: null,
      result: {
        draft: extraction.draft,
        recipe: null,
      },
    })
  }

  updateRecipeExtractionJobStage(db, {
    id: job.id,
    stage: 'save',
    progress: 90,
  })

  try {
    const saved = saveRecipe(db, extraction.draft)
    return finishRecipeExtractionJob(db, {
      id: job.id,
      recipeId: saved.id,
      result: {
        draft: extraction.draft,
        recipe: saved,
      },
    })
  } catch (error) {
    return failRecipeExtractionJob(db, {
      id: job.id,
      progress: 90,
      error: makeStageError('save', error, 'Recipe save failed'),
    })
  }
}
