import { rowToRecipe, scoreRecipesByIngredients, saveRecipe, slugify } from '../lib/recipes-utils.js'
import { extractFromUrl } from '../lib/recipe-extractor.js'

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

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export default async function recipes(app, opts) {
  const db = opts.db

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
      summary: 'Extract and save a recipe from a URL',
      body: {
        type: 'object',
        properties: {
          url:        { type: 'string' },
          sourceType: { type: 'string', enum: ['website', 'youtube'] },
        },
      },
      response: {
        201: {
          type: 'object',
          properties: {
            id:    { type: 'string' },
            title: { type: 'string' },
            titlu: { type: 'string' },
            review: {
              type: 'object',
              properties: { status: { type: 'string' } },
            },
            metadata: {
              type: 'object',
              properties: {
                sourceType:  { type: 'string' },
                sourceUrl:   { type: 'string' },
                extractor:   { type: 'string' },
                extractedAt: { type: 'string' },
              },
            },
          },
        },
        400: ErrorSchema,
        409: {
          type: 'object',
          properties: {
            error:      { type: 'string' },
            existingId: { type: 'string' },
          },
        },
        422: ErrorSchema,
      },
    },
  }, async (req, reply) => {
    const { url, sourceType: explicitType } = req.body ?? {}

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
      (['youtube.com', 'youtu.be'].includes(hostname) ? 'youtube' : 'website')

    // Duplicate detection — runs before the YouTube stub so a previously
    // saved URL always returns 409 regardless of source type.
    const existing = stmts.findBySourceUrl.get(url)
    if (existing) {
      return reply.code(409).send({ error: 'duplicate', existingId: existing.id })
    }

    // YouTube stub
    if (sourceType === 'youtube') {
      return reply.code(422).send({ error: 'extraction_failed', message: 'YouTube extraction is not yet supported.' })
    }

    // Extract
    const extraction = await extractFromUrl(url)
    if (!extraction.ok) {
      req.log.warn({ extractionError: extraction.error }, 'recipe extraction failed')
      return reply.code(422).send({ error: 'extraction_failed', message: 'Could not extract recipe from this URL.' })
    }

    // Save
    let saved
    try {
      saved = saveRecipe(db, extraction.draft)
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || err.code === 'SQLITE_CONSTRAINT') {
        return reply.code(409).send({ error: 'duplicate', existingId: slugify(extraction.draft.title) })
      }
      throw err
    }

    return reply.code(201).send({
      id:    saved.id,
      title: saved.title,
      titlu: saved.titlu,
      review: { status: saved.review.status },
      metadata: {
        sourceType:  saved.metadata.sourceType,
        sourceUrl:   saved.metadata.sourceUrl,
        extractor:   saved.metadata.extractor,
        extractedAt: saved.metadata.extractedAt,
      },
    })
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
