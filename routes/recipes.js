import { rowToRecipe, scoreRecipesByIngredients, saveRecipe, slugify } from '../lib/recipes-utils.js'
import { extractFromUrl } from '../lib/recipe-extractor.js'
import { extractFromVideo } from '../lib/video-extractor.js'
import { logExtractEvent, summarizeDraft, summarizeError } from '../lib/extract-logging.js'
import { processClaimedRecipeExtractionJob } from '../lib/recipe-extraction-executor.js'
import {
  createQueuedRecipeExtractionJob,
  getRecipeExtractionJobById,
  getRecipeExtractionJobStmts,
  listRecipeExtractionJobs,
  resumePausedRecipeExtractionJobs,
} from '../lib/recipe-extraction-jobs.js'
import { createRecipeExtractionWorker } from '../lib/recipe-extraction-worker.js'

const VIDEO_HOSTS = new Set([
  'youtube.com', 'youtu.be',
  'x.com', 'twitter.com',
  'tiktok.com', 'instagram.com',
  'vimeo.com', 'dailymotion.com',
])

// ---------------------------------------------------------------------------
// Shared schema shapes
// ---------------------------------------------------------------------------

const RecipeSummary = {
  type: 'object',
  properties: {
    id:     { type: 'string' },
    title:  { type: 'string' },
    titlu:  { type: 'string' },
    metadata: {
      type: 'object',
      properties: {
        sourceType: { type: 'string' },
      },
    },
  },
}

const RecipeFull = {
  type: 'object',
  properties: {
    schemaVersion: { type: 'string' },
    id:          { type: 'string' },
    title:       { type: 'string' },
    titlu:       { type: 'string' },
    ingredients: { type: 'array', items: { type: 'string' } },
    ingrediente: { type: 'array', items: { type: 'string' } },
    steps:       { type: 'array', items: { type: 'string' } },
    metadata:    { type: 'object', additionalProperties: true },
    review: {
      type: 'object',
      properties: {
        status:              { type: 'string' },
        confidence:          { type: 'string' },
        lowConfidenceFields: { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: true,
    },
    timestamps: {
      type: 'object',
      properties: {
        createdAt: { type: 'string' },
        updatedAt: { type: 'string' },
      },
    },
  },
}

const ErrorSchema = {
  type: 'object',
  properties: {
    error:   { type: 'string' },
    message: { type: 'string' },
  },
}

const RecipeExtractionJob = {
  type: 'object',
  properties: {
    id:            { type: 'string' },
    url:           { type: 'string' },
    normalizedUrl: { type: 'string' },
    sourceType:    { type: 'string' },
    persist:       { type: 'boolean' },
    agent:         { type: ['string', 'null'] },
    status:        { type: 'string' },
    stage:         { type: 'string' },
    progress:      { type: 'integer' },
    attempts:      { type: 'integer' },
    recipeId:      { type: ['string', 'null'] },
    result:        { type: ['object', 'null'], additionalProperties: true },
    error:         { type: ['object', 'null'], additionalProperties: true },
    events:        { type: 'array', items: { type: 'object', additionalProperties: true } },
    pauseReason:   { type: ['string', 'null'] },
    createdAt:     { type: 'string' },
    startedAt:     { type: ['string', 'null'] },
    updatedAt:     { type: 'string' },
    finishedAt:    { type: ['string', 'null'] },
  },
}

function serializeRecipeExtractionJob(job) {
  return {
    id: job.id,
    url: job.originalUrl,
    normalizedUrl: job.normalizedUrl,
    sourceType: job.sourceType,
    persist: job.persist,
    agent: job.agent,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    attempts: job.attempts,
    recipeId: job.recipeId,
    result: job.result,
    error: job.error,
    events: job.events,
    pauseReason: job.pauseReason,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
  }
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export default async function recipes(app, opts) {
  const db = opts.db
  const shouldStartExtractionWorker = opts.startExtractionWorker === true
  const extractionWorkerPollIntervalMs = opts.extractionWorkerPollIntervalMs ?? 1000

  // --- Table ---

  db.exec(`
    CREATE TABLE IF NOT EXISTS recipes (
      id               TEXT PRIMARY KEY,
      title            TEXT NOT NULL,
      titlu            TEXT NOT NULL,
      ingredients_json TEXT NOT NULL,
      ingrediente_json TEXT NOT NULL,
      steps_json       TEXT NOT NULL,
      metadata_json    TEXT NOT NULL,
      review_json      TEXT NOT NULL,
      created_at       TEXT NOT NULL,
      updated_at       TEXT NOT NULL
    )
  `)

  getRecipeExtractionJobStmts(db)

  // --- Prepared statements (module-top-level of this plugin) ---

  const stmts = {
    getById:    db.prepare('SELECT * FROM recipes WHERE id = ?'),
    deleteById: db.prepare('DELETE FROM recipes WHERE id = ?'),

    listAll:   db.prepare('SELECT * FROM recipes ORDER BY created_at DESC LIMIT ? OFFSET ?'),
    countAll:  db.prepare('SELECT COUNT(*) as total FROM recipes'),

    search: db.prepare(`
      SELECT * FROM recipes
      WHERE  lower(title)            LIKE lower(?)
          OR lower(titlu)            LIKE lower(?)
          OR lower(ingredients_json) LIKE lower(?)
          OR lower(ingrediente_json) LIKE lower(?)
          OR lower(steps_json)       LIKE lower(?)
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `),
    searchCount: db.prepare(`
      SELECT COUNT(*) as total FROM recipes
      WHERE  lower(title)            LIKE lower(?)
          OR lower(titlu)            LIKE lower(?)
          OR lower(ingredients_json) LIKE lower(?)
          OR lower(ingrediente_json) LIKE lower(?)
          OR lower(steps_json)       LIKE lower(?)
    `),

    listAllForIngredients: db.prepare('SELECT * FROM recipes'),

    // Selects only the columns needed by the meal-plan handler; capped at 500
    // to bound memory/CPU cost per request regardless of table size.
    listAllForMealPlan: db.prepare(
      'SELECT id, title, ingredients_json FROM recipes ORDER BY created_at DESC LIMIT 500'
    ),

    findBySourceUrl: db.prepare(
      "SELECT id FROM recipes WHERE lower(json_extract(metadata_json, '$.sourceUrl')) = lower(?)"
    ),
  }

  // Rewrite Fastify's schema validation errors to the API's standard error shape.
  app.setErrorHandler((err, req, reply) => {
    if (err.validation) {
      return reply.code(400).send({ error: 'invalid_request', message: err.message })
    }
    reply.send(err)
  })

  if (shouldStartExtractionWorker) {
    const extractionWorker = createRecipeExtractionWorker({
      db,
      logger: app.log,
      pollIntervalMs: extractionWorkerPollIntervalMs,
      processClaimedJob(claimedJob) {
        return processClaimedRecipeExtractionJob(db, claimedJob, { logger: app.log })
      },
    })
    extractionWorker.start()
    app.decorate('recipeExtractionWorker', extractionWorker)
    app.addHook('onClose', async () => {
      extractionWorker.stop()
    })
  }

  // ---------------------------------------------------------------------------
  // GET /recipes
  // ---------------------------------------------------------------------------

  app.get('/recipes', {
    schema: {
      tags: ['recipes'],
      summary: 'List or search recipes',
      querystring: {
        type: 'object',
        properties: {
          q:      { type: 'string', maxLength: 200 },
          limit:  { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          offset: { type: 'integer', minimum: 0, default: 0 },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            total:   { type: 'integer' },
            results: { type: 'array', items: RecipeSummary },
          },
        },
      },
    },
  }, async (req) => {
    const { q, limit = 20, offset = 0 } = req.query

    let rows, total

    if (q) {
      const pattern = `%${q}%`
      rows  = stmts.search.all(pattern, pattern, pattern, pattern, pattern, limit, offset)
      total = stmts.searchCount.get(pattern, pattern, pattern, pattern, pattern).total
    } else {
      rows  = stmts.listAll.all(limit, offset)
      total = stmts.countAll.get().total
    }

    const results = rows.map(row => {
      const meta = JSON.parse(row.metadata_json)
      return {
        id:    row.id,
        title: row.title,
        titlu: row.titlu,
        metadata: { sourceType: meta.sourceType },
      }
    })

    return { total, results }
  })

  // ---------------------------------------------------------------------------
  // GET /recipes/by-ingredients   ← MUST be before /:id
  // ---------------------------------------------------------------------------

  app.get('/recipes/by-ingredients', {
    schema: {
      tags: ['recipes'],
      summary: 'Find recipes by ingredients',
      querystring: {
        type: 'object',
        properties: {
          ingredients: { type: 'string' },
          match:       { type: 'string', enum: ['any', 'all'], default: 'any' },
          limit:       { type: 'integer', minimum: 1, default: 10 },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            results: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id:                 { type: 'string' },
                  title:              { type: 'string' },
                  matchedIngredients: { type: 'array', items: { type: 'string' } },
                  matchCount:         { type: 'integer' },
                },
              },
            },
          },
        },
        400: ErrorSchema,
      },
    },
  }, async (req, reply) => {
    const { ingredients: raw, match = 'any', limit = 10 } = req.query

    if (!raw) {
      return reply.code(400).send({ error: 'invalid_request', message: 'ingredients param is required' })
    }

    const terms = raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
    const allRows = stmts.listAllForIngredients.all()
    const results = scoreRecipesByIngredients(allRows, terms, match).slice(0, limit)
    return { results }
  })

  // ---------------------------------------------------------------------------
  // POST /recipes/extract   ← MUST be before /:id
  // ---------------------------------------------------------------------------

  app.post('/recipes/extract', {
    schema: {
      tags: ['recipes'],
      summary: 'Queue recipe extraction from a URL',
      description: 'Creates or reuses a durable extraction job. Poll the job endpoints for progress and final output.',
      body: {
        type: 'object',
        required: ['url'],
        properties: {
          url:        { type: 'string' },
          sourceType: { type: 'string', enum: ['website', 'video'] },
          persist:    { type: 'boolean', default: true },
        },
      },
      response: {
        202: {
          type: 'object',
          properties: {
            jobId:      { type: 'string' },
            status:     { type: 'string' },
            stage:      { type: 'string' },
            progress:   { type: 'integer' },
            url:        { type: 'string' },
            sourceType: { type: 'string' },
            persist:    { type: 'boolean' },
          },
        },
        400: ErrorSchema,
      },
    },
  }, async (req, reply) => {
    const { url, sourceType: explicitType, persist = true } = req.body ?? {}

    // Validate URL presence and format
    if (!url) {
      return reply.code(400).send({ error: 'invalid_request', message: 'url is required' })
    }
    let parsedUrl
    try { parsedUrl = new URL(url) } catch {
      return reply.code(400).send({ error: 'invalid_request', message: 'url must be a valid URL' })
    }
    // SSRF guard: only allow http/https
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return reply.code(400).send({ error: 'invalid_request', message: 'url must use http or https' })
    }

    // Detect source type
    const hostname = parsedUrl.hostname.replace(/^www\./, '')
    const sourceType = explicitType ??
      (VIDEO_HOSTS.has(hostname) ? 'video' : 'website')

    logExtractEvent(req.log, 'info', 'recipes.extract.start', {
      url,
      hostname,
      explicitSourceType: explicitType ?? null,
      persist,
      agent: req.agent ?? null,
    }, 'recipe extraction started')
    logExtractEvent(req.log, 'info', 'recipes.extract.source_detected', {
      url,
      hostname,
      sourceType,
      persist,
    }, 'recipe extraction source detected')

    const job = createQueuedRecipeExtractionJob(db, {
      url,
      sourceType,
      persist,
      agent: req.agent ?? null,
    })

    logExtractEvent(req.log, 'info', 'recipes.extract.job.enqueued', {
      jobId: job.id,
      sourceType,
      url,
      persist,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
    }, 'recipe extraction job queued')

    return reply.code(202).send({
      jobId: job.id,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
      url: job.originalUrl,
      sourceType: job.sourceType,
      persist: job.persist,
    })
  })

  app.get('/recipes/extract-jobs/:id', {
    schema: {
      tags: ['recipes'],
      summary: 'Get recipe extraction job status',
      description: 'Returns the current durable state, progress, result, and error details for one extraction job.',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
        },
      },
      response: {
        200: RecipeExtractionJob,
        404: ErrorSchema,
      },
    },
  }, async (req, reply) => {
    const job = getRecipeExtractionJobById(db, req.params.id)
    if (!job) {
      return reply.code(404).send({ error: 'not_found', message: 'Recipe extraction job not found' })
    }

    return serializeRecipeExtractionJob(job)
  })

  app.get('/recipes/extract-jobs', {
    schema: {
      tags: ['recipes'],
      summary: 'List recipe extraction jobs',
      description: 'Lists extraction jobs for polling and operator visibility, with filters for status, source type, and agent.',
      querystring: {
        type: 'object',
        properties: {
          status:     { type: 'string' },
          sourceType: { type: 'string', enum: ['website', 'video'] },
          agent:      { type: 'string' },
          limit:      { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          offset:     { type: 'integer', minimum: 0, default: 0 },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            total:   { type: 'integer' },
            results: { type: 'array', items: RecipeExtractionJob },
          },
        },
      },
    },
  }, async (req) => {
    const { status = null, sourceType = null, agent = null, limit = 20, offset = 0 } = req.query
    const jobs = listRecipeExtractionJobs(db, { status, sourceType, agent, limit, offset })
    return {
      total: jobs.total,
      results: jobs.results.map(serializeRecipeExtractionJob),
    }
  })

  app.post('/recipes/extract-jobs/resume-paused', {
    schema: {
      tags: ['recipes'],
      summary: 'Resume paused recipe extraction jobs',
      description: 'Requeues paused extraction jobs so the background worker can try them again when dependencies are healthy.',
      response: {
        200: {
          type: 'object',
          properties: {
            resumed: { type: 'integer' },
          },
        },
      },
    },
  }, async () => {
    const resumed = resumePausedRecipeExtractionJobs(db)
    return { resumed }
  })

  // ---------------------------------------------------------------------------
  // POST /recipes/meal-plan   ← MUST be before /:id
  // ---------------------------------------------------------------------------

  function shuffle(arr) {
    const a = arr.slice()
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }

  app.post('/recipes/meal-plan', {
    schema: {
      tags: ['recipes'],
      summary: 'Generate a meal plan from stored recipes',
      body: {
        type: ['object', 'null'],
        properties: {
          days:       { type: 'integer', minimum: 1, maximum: 14, default: 7 },
          mealsPerDay: { type: 'integer', minimum: 1, maximum: 3,  default: 1 },
          constraints: {
            type: 'object',
            properties: {
              dietary:           { type: 'array', items: { type: 'string' }, default: [] },
              excludeIds:        { type: 'array', items: { type: 'string' }, default: [] },
              preferIngredients: { type: 'array', items: { type: 'string' }, default: [] },
            },
            default: {},
          },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            plan: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  day:   { type: 'integer' },
                  meals: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        id:    { type: 'string' },
                        title: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        400: ErrorSchema,
      },
    },
  }, async (req) => {
    const days        = req.body?.days        ?? 7
    const mealsPerDay = req.body?.mealsPerDay ?? 1
    const constraints = req.body?.constraints ?? {}
    const excludeIds        = constraints.excludeIds        ?? []
    const preferIngredients = constraints.preferIngredients ?? []

    // 1. Load rows (capped at 500 to bound memory/CPU cost)
    const allRows = stmts.listAllForMealPlan.all()

    // 2. Filter excluded ids
    const excludeSet = new Set(excludeIds)
    const filtered = allRows.filter(row => !excludeSet.has(row.id))

    // 3. Empty pool edge case
    if (filtered.length === 0) {
      const plan = Array.from({ length: days }, (_, i) => ({ day: i + 1, meals: [] }))
      return { plan }
    }

    // 4. Score each recipe by preferIngredients
    const lowerTerms = preferIngredients.map(t => t.toLowerCase())
    const scored = filtered.map(row => {
      const stored = JSON.parse(row.ingredients_json).map(s => s.toLowerCase())
      const matchCount = lowerTerms.filter(t => stored.some(s => s.includes(t))).length
      return { row, matchCount }
    })

    // 5. Group by score, shuffle within group, concatenate highest-first
    const groups = new Map()
    for (const item of scored) {
      const key = item.matchCount
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(item)
    }
    const sortedKeys = [...groups.keys()].sort((a, b) => b - a)
    const pool = sortedKeys.flatMap(key => shuffle(groups.get(key)).map(item => ({
      id:    item.row.id,
      title: item.row.title,
    })))

    // 6. Fill slots with cycling (repeats allowed)
    const totalSlots = days * mealsPerDay
    const slots = Array.from({ length: totalSlots }, (_, i) => pool[i % pool.length])

    // 7. Chunk into days
    const plan = Array.from({ length: days }, (_, d) => ({
      day:   d + 1,
      meals: slots.slice(d * mealsPerDay, d * mealsPerDay + mealsPerDay),
    }))

    return { plan }
  })

  // ---------------------------------------------------------------------------
  // GET /recipes/:id
  // ---------------------------------------------------------------------------

  app.get('/recipes/:id', {
    schema: {
      tags: ['recipes'],
      summary: 'Get a recipe by ID',
      params: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
      response: {
        200: RecipeFull,
        404: ErrorSchema,
      },
    },
  }, async (req, reply) => {
    const row = stmts.getById.get(req.params.id)
    if (!row) return reply.code(404).send({ error: 'not_found' })
    return rowToRecipe(row)
  })

  // ---------------------------------------------------------------------------
  // DELETE /recipes/:id
  // ---------------------------------------------------------------------------

  app.delete('/recipes/:id', {
    schema: {
      tags: ['recipes'],
      summary: 'Delete a recipe by ID',
      params: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
      response: {
        204: { type: 'null' },
        404: ErrorSchema,
      },
    },
  }, async (req, reply) => {
    const row = stmts.getById.get(req.params.id)
    if (!row) return reply.code(404).send({ error: 'not_found' })
    stmts.deleteById.run(req.params.id)
    return reply.code(204).send()
  })
}
