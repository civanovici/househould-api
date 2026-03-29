import { randomUUID } from 'crypto'

const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'ref',
  'si',
  'spm',
  'utm_campaign',
  'utm_content',
  'utm_id',
  'utm_medium',
  'utm_name',
  'utm_source',
  'utm_term',
])

const stmtCache = new WeakMap()

function normalizePathname(pathname) {
  if (!pathname || pathname === '/') return '/'
  const normalized = pathname.replace(/\/+$/, '')
  return normalized || '/'
}

export function normalizeRecipeSourceUrl(input) {
  const url = new URL(input)

  url.protocol = url.protocol.toLowerCase()
  url.hostname = url.hostname.toLowerCase()

  if ((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443')) {
    url.port = ''
  }

  url.hash = ''
  url.pathname = normalizePathname(url.pathname)

  const kept = []
  for (const [key, value] of url.searchParams.entries()) {
    if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) continue
    kept.push([key, value])
  }

  kept.sort(([aKey, aValue], [bKey, bValue]) => {
    if (aKey === bKey) return aValue.localeCompare(bValue)
    return aKey.localeCompare(bKey)
  })

  url.search = ''
  for (const [key, value] of kept) {
    url.searchParams.append(key, value)
  }

  return url.toString()
}

export function getRecipeExtractionJobStmts(db) {
  if (!stmtCache.has(db)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS recipe_extraction_jobs (
        id             TEXT PRIMARY KEY,
        normalized_url TEXT NOT NULL,
        original_url   TEXT NOT NULL,
        source_type    TEXT NOT NULL,
        persist        INTEGER NOT NULL,
        agent          TEXT,
        status         TEXT NOT NULL,
        stage          TEXT NOT NULL,
        progress       INTEGER NOT NULL,
        attempts       INTEGER NOT NULL DEFAULT 0,
        recipe_id      TEXT,
        result_json    TEXT,
        error_json     TEXT,
        events_json    TEXT NOT NULL,
        pause_reason   TEXT,
        created_at     TEXT NOT NULL,
        started_at     TEXT,
        updated_at     TEXT NOT NULL,
        finished_at    TEXT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS recipe_extraction_jobs_dedupe_idx
        ON recipe_extraction_jobs (normalized_url, persist);
    `)

    stmtCache.set(db, {
      insert: db.prepare(`
        INSERT INTO recipe_extraction_jobs (
          id,
          normalized_url,
          original_url,
          source_type,
          persist,
          agent,
          status,
          stage,
          progress,
          attempts,
          recipe_id,
          result_json,
          error_json,
          events_json,
          pause_reason,
          created_at,
          started_at,
          updated_at,
          finished_at
        ) VALUES (
          @id,
          @normalized_url,
          @original_url,
          @source_type,
          @persist,
          @agent,
          @status,
          @stage,
          @progress,
          @attempts,
          @recipe_id,
          @result_json,
          @error_json,
          @events_json,
          @pause_reason,
          @created_at,
          @started_at,
          @updated_at,
          @finished_at
        )
      `),
      findByNormalizedUrl: db.prepare(`
        SELECT *
        FROM recipe_extraction_jobs
        WHERE normalized_url = ? AND persist = ?
      `),
      getById: db.prepare(`
        SELECT *
        FROM recipe_extraction_jobs
        WHERE id = ?
      `),
      getNextQueued: db.prepare(`
        SELECT rowid AS _rowid, *
        FROM recipe_extraction_jobs
        WHERE status = 'queued'
        ORDER BY created_at ASC, _rowid ASC
        LIMIT 1
      `),
      markRunning: db.prepare(`
        UPDATE recipe_extraction_jobs
        SET status = @status,
            stage = @stage,
            progress = @progress,
            attempts = attempts + 1,
            started_at = COALESCE(started_at, @started_at),
            updated_at = @updated_at
        WHERE id = @id AND status = 'queued'
      `),
      markStage: db.prepare(`
        UPDATE recipe_extraction_jobs
        SET stage = @stage,
            progress = @progress,
            updated_at = @updated_at
        WHERE id = @id
      `),
      markFinished: db.prepare(`
        UPDATE recipe_extraction_jobs
        SET status = 'finished',
            stage = 'finished',
            progress = 100,
            recipe_id = @recipe_id,
            result_json = @result_json,
            error_json = NULL,
            pause_reason = NULL,
            updated_at = @updated_at,
            finished_at = @finished_at
        WHERE id = @id
      `),
      markFailed: db.prepare(`
        UPDATE recipe_extraction_jobs
        SET status = 'failed',
            stage = 'failed',
            progress = @progress,
            error_json = @error_json,
            updated_at = @updated_at,
            finished_at = @finished_at
        WHERE id = @id
      `),
      markPaused: db.prepare(`
        UPDATE recipe_extraction_jobs
        SET status = 'paused',
            stage = @stage,
            progress = @progress,
            pause_reason = @pause_reason,
            error_json = @error_json,
            updated_at = @updated_at
        WHERE id = @id
      `),
      resumePaused: db.prepare(`
        UPDATE recipe_extraction_jobs
        SET status = 'queued',
            stage = 'queued',
            progress = 0,
            pause_reason = NULL,
            error_json = NULL,
            updated_at = @updated_at,
            finished_at = NULL
        WHERE status = 'paused'
      `),
      updateEvents: db.prepare(`
        UPDATE recipe_extraction_jobs
        SET events_json = @events_json,
            updated_at = @updated_at
        WHERE id = @id
      `),
      list: db.prepare(`
        SELECT rowid AS _rowid, *
        FROM recipe_extraction_jobs
        WHERE (@status IS NULL OR status = @status)
          AND (@source_type IS NULL OR source_type = @source_type)
          AND (@agent IS NULL OR agent = @agent)
        ORDER BY created_at DESC, _rowid DESC
        LIMIT @limit OFFSET @offset
      `),
      count: db.prepare(`
        SELECT COUNT(*) AS total
        FROM recipe_extraction_jobs
        WHERE (@status IS NULL OR status = @status)
          AND (@source_type IS NULL OR source_type = @source_type)
          AND (@agent IS NULL OR agent = @agent)
      `),
    })
  }

  return stmtCache.get(db)
}

export function rowToRecipeExtractionJob(row) {
  return {
    id: row.id,
    normalizedUrl: row.normalized_url,
    originalUrl: row.original_url,
    sourceType: row.source_type,
    persist: Boolean(row.persist),
    agent: row.agent,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    attempts: row.attempts,
    recipeId: row.recipe_id,
    result: row.result_json ? JSON.parse(row.result_json) : null,
    error: row.error_json ? JSON.parse(row.error_json) : null,
    events: row.events_json ? JSON.parse(row.events_json) : [],
    pauseReason: row.pause_reason,
    createdAt: row.created_at,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  }
}

export function createQueuedRecipeExtractionJob(db, { url, sourceType, persist = true, agent = null }) {
  const normalizedUrl = normalizeRecipeSourceUrl(url)
  const stmts = getRecipeExtractionJobStmts(db)
  const persistFlag = persist ? 1 : 0
  const existing = stmts.findByNormalizedUrl.get(normalizedUrl, persistFlag)
  if (existing) return rowToRecipeExtractionJob(existing)

  const now = new Date().toISOString()
  const row = {
    id: randomUUID(),
    normalized_url: normalizedUrl,
    original_url: url,
    source_type: sourceType,
    persist: persistFlag,
    agent,
    status: 'queued',
    stage: 'queued',
    progress: 0,
    attempts: 0,
    recipe_id: null,
    result_json: null,
    error_json: null,
    events_json: '[]',
    pause_reason: null,
    created_at: now,
    started_at: null,
    updated_at: now,
    finished_at: null,
  }

  try {
    stmts.insert.run(row)
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE' || error.code === 'SQLITE_CONSTRAINT') {
      const duplicate = stmts.findByNormalizedUrl.get(normalizedUrl, persistFlag)
      if (duplicate) return rowToRecipeExtractionJob(duplicate)
    }
    throw error
  }
  appendRecipeExtractionJobEvent(db, {
    id: row.id,
    level: 'info',
    event: 'recipes.extract.job.queued',
    stage: 'queued',
    progress: 0,
    sourceType,
    persist,
  })
  return rowToRecipeExtractionJob(row)
}

export function getRecipeExtractionJobById(db, id) {
  const row = getRecipeExtractionJobStmts(db).getById.get(id)
  return row ? rowToRecipeExtractionJob(row) : null
}

export function claimNextRecipeExtractionJob(db) {
  const stmts = getRecipeExtractionJobStmts(db)
  const claim = db.transaction(() => {
    const next = stmts.getNextQueued.get()
    if (!next) return null

    const now = new Date().toISOString()
    const result = stmts.markRunning.run({
      id: next.id,
      status: 'running',
      stage: 'duplicate_check',
      progress: 5,
      started_at: now,
      updated_at: now,
    })

    if (result.changes === 0) return null
    appendRecipeExtractionJobEvent(db, {
      id: next.id,
      level: 'info',
      event: 'recipes.extract.job.claimed',
      stage: 'duplicate_check',
      progress: 5,
    })
    return rowToRecipeExtractionJob(stmts.getById.get(next.id))
  })

  return claim()
}

export function listRecipeExtractionJobs(db, {
  status = null,
  sourceType = null,
  agent = null,
  limit = 20,
  offset = 0,
} = {}) {
  const stmts = getRecipeExtractionJobStmts(db)
  const params = {
    status,
    source_type: sourceType,
    agent,
    limit,
    offset,
  }
  const rows = stmts.list.all(params).map(rowToRecipeExtractionJob)
  const total = stmts.count.get(params).total
  return { total, results: rows }
}

export function updateRecipeExtractionJobStage(db, { id, stage, progress }) {
  const stmts = getRecipeExtractionJobStmts(db)
  stmts.markStage.run({
    id,
    stage,
    progress,
    updated_at: new Date().toISOString(),
  })
  appendRecipeExtractionJobEvent(db, {
    id,
    level: 'info',
    event: 'recipes.extract.job.stage',
    stage,
    progress,
  })
  return getRecipeExtractionJobById(db, id)
}

export function finishRecipeExtractionJob(db, { id, recipeId = null, result = null }) {
  const stmts = getRecipeExtractionJobStmts(db)
  const now = new Date().toISOString()
  stmts.markFinished.run({
    id,
    recipe_id: recipeId,
    result_json: result ? JSON.stringify(result) : null,
    updated_at: now,
    finished_at: now,
  })
  appendRecipeExtractionJobEvent(db, {
    id,
    level: 'info',
    event: 'recipes.extract.job.finished',
    stage: 'finished',
    progress: 100,
    recipeId,
  })
  return getRecipeExtractionJobById(db, id)
}

export function failRecipeExtractionJob(db, { id, progress, error }) {
  const stmts = getRecipeExtractionJobStmts(db)
  const now = new Date().toISOString()
  stmts.markFailed.run({
    id,
    progress,
    error_json: JSON.stringify(error),
    updated_at: now,
    finished_at: now,
  })
  appendRecipeExtractionJobEvent(db, {
    id,
    level: 'warn',
    event: 'recipes.extract.job.failed',
    stage: 'failed',
    progress,
    error,
  })
  return getRecipeExtractionJobById(db, id)
}

export function appendRecipeExtractionJobEvent(db, { id, ...event }) {
  const stmts = getRecipeExtractionJobStmts(db)
  const row = stmts.getById.get(id)
  if (!row) return null

  const events = row.events_json ? JSON.parse(row.events_json) : []
  events.push({
    at: new Date().toISOString(),
    ...event,
  })

  stmts.updateEvents.run({
    id,
    events_json: JSON.stringify(events),
    updated_at: new Date().toISOString(),
  })

  return getRecipeExtractionJobById(db, id)
}

export function pauseRecipeExtractionJob(db, { id, stage, progress, pauseReason, error = null }) {
  const stmts = getRecipeExtractionJobStmts(db)
  const now = new Date().toISOString()
  stmts.markPaused.run({
    id,
    stage,
    progress,
    pause_reason: pauseReason,
    error_json: error ? JSON.stringify(error) : null,
    updated_at: now,
  })
  appendRecipeExtractionJobEvent(db, {
    id,
    level: 'warn',
    event: 'recipes.extract.job.paused',
    stage,
    progress,
    pauseReason,
    error,
  })
  return getRecipeExtractionJobById(db, id)
}

export function resumePausedRecipeExtractionJobs(db) {
  const stmts = getRecipeExtractionJobStmts(db)
  const now = new Date().toISOString()
  const result = stmts.resumePaused.run({ updated_at: now })
  return result.changes
}
