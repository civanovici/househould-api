import { appendRecipeExtractionJobEvent } from './recipe-extraction-jobs.js'

export function logRecipeExtractionJobEvent({
  db,
  logger,
  jobId,
  level = 'info',
  event,
  stage,
  progress,
  message,
  fields = {},
  persist = true,
}) {
  if (persist) {
    appendRecipeExtractionJobEvent(db, {
      id: jobId,
      level,
      event,
      stage,
      progress,
      ...fields,
    })
  }

  logger?.[level]?.({
    event,
    jobId,
    stage,
    progress,
    ...fields,
  }, message)
}
