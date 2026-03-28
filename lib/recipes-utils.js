/**
 * Convert a title string to a URL-safe slug used as the recipe's primary key.
 *   - lowercased
 *   - Unicode diacritics stripped (NFKD normalise + strip combining chars)
 *   - whitespace runs → single hyphen
 *   - non-alphanumeric (except hyphens) stripped
 *   - leading/trailing hyphens stripped
 *   - capped at 80 characters
 *   - falls back to 'recipe' if result is empty
 *
 * @param {string} title
 * @returns {string}
 */
export function slugify(title) {
  const s = String(title ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return s || 'recipe'
}

/**
 * Safely parse a JSON column value from a DB row.
 * Throws a descriptive error instead of a raw SyntaxError so internal column
 * names and corrupt data don't surface unfiltered in API error responses.
 *
 * @param {string} json
 * @param {string} column  — column name used in the error message
 * @returns {*}
 */
function parseColumn(json, column) {
  try {
    return JSON.parse(json)
  } catch {
    throw new Error(`recipes: failed to parse column "${column}" — stored value is not valid JSON`)
  }
}

/**
 * Deserialize a raw SQLite row from the `recipes` table into the canonical
 * response object shape expected by all API endpoints.
 *
 * @param {object} row  — raw row from better-sqlite3
 * @returns {{
 *   schemaVersion: string,
 *   id: string,
 *   title: string,
 *   titlu: string,
 *   ingredients: string[],
 *   ingrediente: string[],
 *   steps: string[],
 *   metadata: object,
 *   review: object,
 *   timestamps: { createdAt: string, updatedAt: string }
 * }}
 */
export function rowToRecipe(row) {
  return {
    schemaVersion: '1.0.0',
    id:          row.id,
    title:       row.title,
    titlu:       row.titlu,
    ingredients: parseColumn(row.ingredients_json, 'ingredients_json'),
    ingrediente: parseColumn(row.ingrediente_json, 'ingrediente_json'),
    steps:       parseColumn(row.steps_json, 'steps_json'),
    metadata:    parseColumn(row.metadata_json, 'metadata_json'),
    review:      parseColumn(row.review_json, 'review_json'),
    timestamps: {
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
  }
}

/**
 * Score and filter a list of DB rows by ingredient term matching.
 *
 * Matching is case-insensitive substring: a stored ingredient "chicken breast"
 * matches a search term "chicken".
 *
 * @param {object[]} rows       — raw DB rows (must have `ingredients_json`)
 * @param {string[]} terms      — lowercase search terms
 * @param {'any'|'all'} mode    — 'any': at least one match; 'all': every term matched
 * @returns {{ id, title, matchedIngredients, matchCount }[]}  sorted by matchCount desc
 */
export function scoreRecipesByIngredients(rows, terms, mode) {
  return rows
    .flatMap(row => {
      const stored = parseColumn(row.ingredients_json, 'ingredients_json').map(s => s.toLowerCase())
      const matched = terms.filter(t => stored.some(s => s.includes(t)))
      if (mode === 'all' && matched.length < terms.length) return []
      if (mode === 'any' && matched.length === 0) return []
      return [{ row, matched }]
    })
    .sort((a, b) => b.matched.length - a.matched.length)
    .map(({ row, matched }) => ({
      id:                 row.id,
      title:              row.title,
      matchedIngredients: matched,
      matchCount:         matched.length,
    }))
}

// ---------------------------------------------------------------------------
// Prepared statement cache — avoids re-compiling SQL on every saveRecipe call.
// Keyed by db instance so in-memory test databases each get their own cache.
// ---------------------------------------------------------------------------

const dbStmtCache = new WeakMap()

function getSaveStmts(db) {
  if (!dbStmtCache.has(db)) {
    dbStmtCache.set(db, {
      insert: db.prepare(`
        INSERT INTO recipes
          (id, title, titlu, ingredients_json, ingrediente_json, steps_json,
           metadata_json, review_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getById: db.prepare('SELECT * FROM recipes WHERE id = ?'),
    })
  }
  return dbStmtCache.get(db)
}

/**
 * Validate and persist a recipe payload to the `recipes` table.
 * Derives `id` via slugify(title).
 * Sets `created_at` and `updated_at` to current ISO timestamp.
 *
 * Required fields: title, titlu, ingredients (non-empty), ingrediente (non-empty),
 * steps (non-empty), metadata.sourceUrl.
 *
 * Defaults:
 *   review.status      → 'draft'
 *   review.confidence  → 'low'
 *   review.lowConfidenceFields → []
 *
 * @param {import('better-sqlite3').Database} db
 * @param {object} payload
 * @returns {{ schemaVersion, id, title, titlu, ingredients, ingrediente, steps, metadata, review, timestamps }}
 * @throws {{ code: 'VALIDATION_ERROR', fields: string[] }} when required fields are missing/invalid
 * @throws {Error} with `.message` matching /UNIQUE constraint failed: recipes.id/ when a
 *   recipe with the same slug already exists — callers must catch this and return 409.
 */
export function saveRecipe(db, payload) {
  const missing = []
  if (!payload?.title)                                                           missing.push('title')
  if (!payload?.titlu)                                                           missing.push('titlu')
  if (!Array.isArray(payload?.ingredients) || payload.ingredients.length === 0) missing.push('ingredients')
  if (!Array.isArray(payload?.ingrediente) || payload.ingrediente.length === 0) missing.push('ingrediente')
  if (!Array.isArray(payload?.steps)       || payload.steps.length === 0)       missing.push('steps')
  if (!payload?.metadata)                                                        missing.push('metadata')
  if (!payload?.metadata?.sourceUrl)                                             missing.push('metadata.sourceUrl')

  if (missing.length) {
    const err = new Error('Recipe validation failed')
    err.code = 'VALIDATION_ERROR'
    err.fields = missing
    throw err
  }

  const id  = slugify(payload.title)
  const now = new Date().toISOString()

  const review = {
    status:             payload.review?.status             ?? 'draft',
    confidence:         payload.review?.confidence         ?? 'low',
    lowConfidenceFields: payload.review?.lowConfidenceFields ?? [],
  }

  const stmts = getSaveStmts(db)
  stmts.insert.run(
    id,
    payload.title,
    payload.titlu,
    JSON.stringify(payload.ingredients),
    JSON.stringify(payload.ingrediente),
    JSON.stringify(payload.steps),
    JSON.stringify(payload.metadata),
    JSON.stringify(review),
    now,
    now,
  )

  return rowToRecipe(stmts.getById.get(id))
}
