import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'
import recipesRoutes from '../routes/recipes.js'
import { slugify } from '../lib/recipes-utils.js'
import { rowToRecipe } from '../lib/recipes-utils.js'
import { saveRecipe } from '../lib/recipes-utils.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

async function buildAppWithAuth(database) {
  const TOKENS = {
    [process.env.HOUSEHOLD_TOKEN_MIRA]: 'mira',
    [process.env.HOUSEHOLD_TOKEN_ORI]: 'ori',
  }
  const instance = Fastify()
  instance.addHook('onRequest', (req, reply, done) => {
    const token = (req.headers['authorization'] ?? '').replace('Bearer ', '')
    if (!TOKENS[token]) {
      reply.code(401).send({ error: 'Unauthorized' })
      return
    }
    req.agent = TOKENS[token]
    done()
  })
  await instance.register(recipesRoutes, { db: database })
  await instance.ready()
  return instance
}

const validPayload = {
  title: 'Test Soup',
  titlu: 'Supa de test',
  ingredients: ['water', 'salt'],
  ingrediente: ['apa', 'sare'],
  steps: ['Boil water.'],
  metadata: {
    sourceType: 'manual',
    sourceUrl: 'http://example.com',
    extractor: 'manual',
    extractedAt: new Date().toISOString(),
  },
  review: { status: 'accepted', lowConfidenceFields: [] },
}

function makePayload(overrides = {}) {
  return { ...validPayload, ...overrides }
}

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

let app, db

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  app = await buildApp(db)
})

afterEach(async () => {
  await app.close()
  db.close()
})

// ---------------------------------------------------------------------------
// setup
// ---------------------------------------------------------------------------

describe('setup', () => {
  it('plugin registers without error', async () => {
    await expect(app.ready()).resolves.not.toThrow()
  })

  it('creates the recipes table', () => {
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='recipes'")
      .get()
    expect(row).toBeDefined()
    expect(row.name).toBe('recipes')
  })

  it('recipes table has all expected columns', () => {
    const cols = db.prepare('PRAGMA table_info(recipes)').all()
    const names = cols.map((c) => c.name)
    expect(names).toContain('id')
    expect(names).toContain('title')
    expect(names).toContain('titlu')
    expect(names).toContain('ingredients_json')
    expect(names).toContain('ingrediente_json')
    expect(names).toContain('steps_json')
    expect(names).toContain('metadata_json')
    expect(names).toContain('review_json')
    expect(names).toContain('created_at')
    expect(names).toContain('updated_at')
  })
})

// ---------------------------------------------------------------------------
// slugify
// ---------------------------------------------------------------------------

describe('slugify', () => {
  it('lowercases and replaces spaces with hyphens', () => {
    expect(slugify('Chicken Soup')).toBe('chicken-soup')
  })

  it('strips diacritics', () => {
    expect(slugify('Ciorbă de burtă')).toBe('ciorba-de-burta')
  })

  it('strips non-alphanumeric characters except hyphens', () => {
    expect(slugify('Mămăligă & Brânză!')).toBe('mamaliga-branza')
  })

  it('trims leading and trailing hyphens', () => {
    expect(slugify('  --hello--  ')).toBe('hello')
  })

  it('caps at 80 characters', () => {
    const longTitle = 'abcdefghij'.repeat(10) // 100 chars
    const result = slugify(longTitle)
    expect(result.length).toBeLessThanOrEqual(80)
  })

  it('falls back to recipe for empty input', () => {
    expect(slugify('')).toBe('recipe')
  })

  it('falls back to recipe for whitespace-only input', () => {
    expect(slugify('   ')).toBe('recipe')
  })
})

// ---------------------------------------------------------------------------
// rowToRecipe
// ---------------------------------------------------------------------------

describe('rowToRecipe', () => {
  it('deserializes a DB row to canonical shape', () => {
    const now = new Date().toISOString()
    const row = {
      id: 'test-soup',
      title: 'Test Soup',
      titlu: 'Supa de test',
      ingredients_json: JSON.stringify(['water', 'salt']),
      ingrediente_json: JSON.stringify(['apa', 'sare']),
      steps_json: JSON.stringify(['Boil water.']),
      metadata_json: JSON.stringify({ sourceType: 'manual' }),
      review_json: JSON.stringify({ status: 'accepted', lowConfidenceFields: [] }),
      created_at: now,
      updated_at: now,
    }

    const result = rowToRecipe(row)

    expect(Array.isArray(result.ingredients)).toBe(true)
    expect(Array.isArray(result.ingrediente)).toBe(true)
    expect(Array.isArray(result.steps)).toBe(true)
    expect(typeof result.metadata).toBe('object')
    expect(typeof result.review).toBe('object')
    expect(result.timestamps.createdAt).toBe(now)
    expect(result.timestamps.updatedAt).toBe(now)
    expect(result).not.toHaveProperty('ingredients_json')
    expect(result).not.toHaveProperty('ingrediente_json')
    expect(result).not.toHaveProperty('steps_json')
    expect(result).not.toHaveProperty('metadata_json')
    expect(result).not.toHaveProperty('review_json')
    expect(result).not.toHaveProperty('created_at')
    expect(result).not.toHaveProperty('updated_at')
  })

  it('preserves id, title, and titlu', () => {
    const now = new Date().toISOString()
    const row = {
      id: 'my-id',
      title: 'My Title',
      titlu: 'Al meu titlu',
      ingredients_json: '["x"]',
      ingrediente_json: '["y"]',
      steps_json: '["step"]',
      metadata_json: '{"sourceType":"manual"}',
      review_json: '{"status":"draft","lowConfidenceFields":[]}',
      created_at: now,
      updated_at: now,
    }
    const result = rowToRecipe(row)
    expect(result.id).toBe('my-id')
    expect(result.title).toBe('My Title')
    expect(result.titlu).toBe('Al meu titlu')
  })
})

// ---------------------------------------------------------------------------
// saveRecipe
// ---------------------------------------------------------------------------

describe('saveRecipe', () => {
  it('saves a valid recipe and returns the canonical shape', () => {
    const result = saveRecipe(db, validPayload)

    expect(result).toHaveProperty('id')
    expect(result).toHaveProperty('title', validPayload.title)
    expect(Array.isArray(result.ingredients)).toBe(true)
    expect(result).toHaveProperty('timestamps')
    expect(typeof result.timestamps.createdAt).toBe('string')

    const storedRow = db.prepare('SELECT * FROM recipes WHERE id = ?').get(result.id)
    expect(storedRow).toBeDefined()
  })

  it('derives id via slugify(title)', () => {
    const result = saveRecipe(db, makePayload({ title: 'My Soup' }))
    expect(result.id).toBe('my-soup')
  })

  it('throws VALIDATION_ERROR if title is missing', () => {
    expect(() => saveRecipe(db, makePayload({ title: undefined }))).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' })
    )
  })

  it('throws VALIDATION_ERROR if titlu is missing', () => {
    expect(() => saveRecipe(db, makePayload({ titlu: undefined }))).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' })
    )
  })

  it('throws VALIDATION_ERROR if ingredients array is empty', () => {
    expect(() => saveRecipe(db, makePayload({ ingredients: [] }))).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' })
    )
  })

  it('throws VALIDATION_ERROR if ingredients is not an array', () => {
    expect(() => saveRecipe(db, makePayload({ ingredients: 'water' }))).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' })
    )
  })

  it('throws VALIDATION_ERROR if ingrediente array is empty', () => {
    expect(() => saveRecipe(db, makePayload({ ingrediente: [] }))).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' })
    )
  })

  it('throws VALIDATION_ERROR if steps array is empty', () => {
    expect(() => saveRecipe(db, makePayload({ steps: [] }))).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' })
    )
  })

  it('throws VALIDATION_ERROR if metadata is missing', () => {
    expect(() => saveRecipe(db, makePayload({ metadata: undefined }))).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' })
    )
  })

  it('throws VALIDATION_ERROR if entire payload is null', () => {
    expect(() => saveRecipe(db, null)).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' })
    )
  })

  it('error includes the names of failing fields', () => {
    let thrown
    try {
      saveRecipe(db, makePayload({ title: undefined, steps: [] }))
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeDefined()
    expect(thrown.code).toBe('VALIDATION_ERROR')
    expect(Array.isArray(thrown.fields)).toBe(true)
    expect(thrown.fields).toContain('title')
    expect(thrown.fields).toContain('steps')
  })

  it('throws on duplicate id (PRIMARY KEY conflict)', () => {
    saveRecipe(db, makePayload({ title: 'Unique Recipe' }))
    expect(() => saveRecipe(db, makePayload({ title: 'Unique Recipe' }))).toThrow()
  })

  it('defaults review to draft when omitted', () => {
    const payload = { ...validPayload }
    delete payload.review
    const result = saveRecipe(db, payload)
    expect(result.review).toBeDefined()
    expect(result.review.status).toBe('draft')
  })
})

// ---------------------------------------------------------------------------
// GET /recipes/:id
// ---------------------------------------------------------------------------

describe('GET /recipes/:id', () => {
  beforeEach(() => {
    saveRecipe(db, validPayload)
  })

  it('returns 200 with full recipe for a known id', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/test-soup',
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body).toHaveProperty('id', 'test-soup')
    expect(body).toHaveProperty('title')
    expect(body).toHaveProperty('titlu')
    expect(Array.isArray(body.ingredients)).toBe(true)
    expect(Array.isArray(body.ingrediente)).toBe(true)
    expect(Array.isArray(body.steps)).toBe(true)
    expect(typeof body.metadata).toBe('object')
    expect(typeof body.review).toBe('object')
    expect(body).toHaveProperty('timestamps')
    expect(body.timestamps).toHaveProperty('createdAt')
    expect(body.timestamps).toHaveProperty('updatedAt')
  })

  it('returns 404 with error=not_found for an unknown id', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/does-not-exist',
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error).toBe('not_found')
  })
})

// ---------------------------------------------------------------------------
// DELETE /recipes/:id
// ---------------------------------------------------------------------------

describe('DELETE /recipes/:id', () => {
  beforeEach(() => {
    saveRecipe(db, validPayload)
  })

  it('returns 204 and no body on success', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/recipes/test-soup',
    })
    expect(res.statusCode).toBe(204)
    expect(res.body).toBe('')
  })

  it('actually removes the recipe from the DB', async () => {
    await app.inject({ method: 'DELETE', url: '/recipes/test-soup' })
    const row = db.prepare('SELECT * FROM recipes WHERE id = ?').get('test-soup')
    expect(row).toBeUndefined()
  })

  it('returns 404 with error=not_found for unknown id', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/recipes/no-such-thing',
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error).toBe('not_found')
  })

  it('returns 404 on second delete of the same recipe', async () => {
    await app.inject({ method: 'DELETE', url: '/recipes/test-soup' })
    const res2 = await app.inject({ method: 'DELETE', url: '/recipes/test-soup' })
    expect(res2.statusCode).toBe(404)
  })
})

// ---------------------------------------------------------------------------
// GET /recipes
// ---------------------------------------------------------------------------

describe('GET /recipes', () => {
  it('returns empty results when no recipes exist', async () => {
    const res = await app.inject({ method: 'GET', url: '/recipes' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(0)
    expect(body.results).toEqual([])
  })

  it('returns all recipes with summary shape', async () => {
    saveRecipe(db, makePayload({ title: 'Alpha Dish', titlu: 'Felul alpha' }))
    saveRecipe(db, makePayload({ title: 'Beta Dish', titlu: 'Felul beta' }))
    saveRecipe(db, makePayload({ title: 'Gamma Dish', titlu: 'Felul gamma' }))

    const res = await app.inject({ method: 'GET', url: '/recipes' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(3)
    expect(body.results.length).toBe(3)

    for (const item of body.results) {
      expect(item).toHaveProperty('id')
      expect(item).toHaveProperty('title')
      expect(item).toHaveProperty('titlu')
      expect(item).toHaveProperty('metadata')
      expect(item.metadata).toHaveProperty('sourceType')
      // summary must NOT include these full fields
      expect(item).not.toHaveProperty('ingredients')
      expect(item).not.toHaveProperty('ingrediente')
      expect(item).not.toHaveProperty('steps')
      expect(item).not.toHaveProperty('review')
    }
  })

  it('filters by q against title case-insensitively', async () => {
    saveRecipe(db, makePayload({ title: 'Chicken Soup', titlu: 'Supa de pui' }))
    saveRecipe(db, makePayload({ title: 'Beef Stew', titlu: 'Tocana de vita' }))

    const res = await app.inject({ method: 'GET', url: '/recipes?q=chicken' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(1)
    expect(body.results[0].title).toBe('Chicken Soup')
  })

  it('filters by q case-insensitively with uppercase query', async () => {
    saveRecipe(db, makePayload({ title: 'Chicken Soup', titlu: 'Supa de pui' }))
    saveRecipe(db, makePayload({ title: 'Beef Stew', titlu: 'Tocana de vita' }))

    const res = await app.inject({ method: 'GET', url: '/recipes?q=CHICKEN' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(1)
  })

  it('filters by q against titlu', async () => {
    saveRecipe(db, makePayload({ title: 'Dish One', titlu: 'Traditionala reteta' }))
    saveRecipe(db, makePayload({ title: 'Dish Two', titlu: 'Reteta moderna' }))
    saveRecipe(db, makePayload({ title: 'Dish Three', titlu: 'Gustare rapida' }))

    const res = await app.inject({ method: 'GET', url: '/recipes?q=traditionala' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(1)
    expect(body.results[0].title).toBe('Dish One')
  })

  it('filters by q against any ingredient string', async () => {
    saveRecipe(
      db,
      makePayload({
        title: 'Garlic Pasta',
        titlu: 'Paste cu usturoi',
        ingredients: ['garlic', 'pasta', 'olive oil'],
        ingrediente: ['usturoi', 'paste', 'ulei de masline'],
      })
    )
    saveRecipe(
      db,
      makePayload({
        title: 'Plain Rice',
        titlu: 'Orez simplu',
        ingredients: ['rice', 'water'],
        ingrediente: ['orez', 'apa'],
      })
    )

    const res = await app.inject({ method: 'GET', url: '/recipes?q=garlic' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(1)
    expect(body.results[0].title).toBe('Garlic Pasta')
  })

  it('respects limit and offset for pagination', async () => {
    for (let i = 1; i <= 5; i++) {
      saveRecipe(db, makePayload({ title: `Recipe Number ${i}` }))
    }

    const res = await app.inject({ method: 'GET', url: '/recipes?limit=2&offset=2' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.results.length).toBe(2)
    expect(body.total).toBe(5)
  })

  it('total reflects the filtered count not just page count', async () => {
    for (let i = 1; i <= 5; i++) {
      saveRecipe(db, makePayload({ title: `Soup Number ${i}` }))
    }
    saveRecipe(db, makePayload({ title: 'Salad Alpha' }))

    const res = await app.inject({ method: 'GET', url: '/recipes?q=soup&limit=2&offset=0' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total).toBe(5)
    expect(body.results.length).toBe(2)
  })

  it('defaults limit to 20', async () => {
    for (let i = 1; i <= 25; i++) {
      saveRecipe(db, makePayload({ title: `Paginated Recipe ${i}` }))
    }

    const res = await app.inject({ method: 'GET', url: '/recipes' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.results.length).toBe(20)
    expect(body.total).toBe(25)
  })

  it('caps limit at 100 — returns 400 for limit=200', async () => {
    const res = await app.inject({ method: 'GET', url: '/recipes?limit=200' })
    expect(res.statusCode).toBe(400)
  })

  it('returns 400 for negative offset', async () => {
    const res = await app.inject({ method: 'GET', url: '/recipes?offset=-1' })
    expect(res.statusCode).toBe(400)
  })
})

// ---------------------------------------------------------------------------
// GET /recipes/by-ingredients
// ---------------------------------------------------------------------------

describe('GET /recipes/by-ingredients', () => {
  beforeEach(() => {
    saveRecipe(
      db,
      makePayload({
        title: 'Recipe Alpha',
        titlu: 'Reteta alpha',
        ingredients: ['chicken', 'garlic', 'lemon'],
        ingrediente: ['pui', 'usturoi', 'lamaie'],
      })
    )
    saveRecipe(
      db,
      makePayload({
        title: 'Recipe Beta',
        titlu: 'Reteta beta',
        ingredients: ['beef', 'garlic', 'tomato'],
        ingrediente: ['vita', 'usturoi', 'rosie'],
      })
    )
    saveRecipe(
      db,
      makePayload({
        title: 'Recipe Gamma',
        titlu: 'Reteta gamma',
        ingredients: ['spinach', 'feta'],
        ingrediente: ['spanac', 'branza feta'],
      })
    )
  })

  it('returns 400 with error=invalid_request if ingredients param is missing', async () => {
    const res = await app.inject({ method: 'GET', url: '/recipes/by-ingredients' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe('invalid_request')
  })

  it('match=any returns recipes containing at least one ingredient', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=garlic',
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    const ids = body.results.map((r) => r.id)
    expect(ids).toContain('recipe-alpha')
    expect(ids).toContain('recipe-beta')
    expect(ids).not.toContain('recipe-gamma')
  })

  it('match=all returns only recipes containing all ingredients', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=garlic,chicken&match=all',
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.results.length).toBe(1)
    expect(body.results[0].id).toBe('recipe-alpha')
  })

  it('results include id, title, matchedIngredients, matchCount', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=garlic',
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.results.length).toBeGreaterThan(0)
    for (const item of body.results) {
      expect(item).toHaveProperty('id')
      expect(item).toHaveProperty('title')
      expect(Array.isArray(item.matchedIngredients)).toBe(true)
      expect(typeof item.matchCount).toBe('number')
    }
  })

  it('results are ordered by matchCount descending', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=garlic,chicken',
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    // recipe-alpha matches both garlic and chicken (2), recipe-beta matches only garlic (1)
    expect(body.results[0].id).toBe('recipe-alpha')
    expect(body.results[0].matchCount).toBe(2)
    if (body.results.length > 1) {
      expect(body.results[1].matchCount).toBeLessThanOrEqual(body.results[0].matchCount)
    }
  })

  it('matching is case-insensitive', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=GARLIC',
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    const ids = body.results.map((r) => r.id)
    expect(ids).toContain('recipe-alpha')
    expect(ids).toContain('recipe-beta')
  })

  it('returns empty results array when nothing matches', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=truffle',
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().results).toEqual([])
  })

  it('substring matching — partial term matches stored ingredient', async () => {
    // 'chicken' is stored as-is; searching 'chick' should still match
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=chick',
    })
    expect(res.statusCode).toBe(200)
    const ids = res.json().results.map((r) => r.id)
    expect(ids).toContain('recipe-alpha')
  })

  it('matchedIngredients lists the matching terms', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=garlic,chicken',
    })
    const alpha = res.json().results.find((r) => r.id === 'recipe-alpha')
    expect(alpha).toBeDefined()
    expect(alpha.matchedIngredients).toContain('garlic')
    expect(alpha.matchedIngredients).toContain('chicken')
  })

  it('respects the limit param', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=garlic&limit=1',
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().results.length).toBeLessThanOrEqual(1)
  })

  it('route is reachable (not swallowed by /:id param)', async () => {
    // If by-ingredients is registered after /:id, Fastify binds the literal
    // string "by-ingredients" as the id param and the handler returns 404 (not
    // found) instead of 400 (missing ingredients). Verify we get the right 400.
    const res = await app.inject({ method: 'GET', url: '/recipes/by-ingredients' })
    // Must not be 200 with a by-ingredients=id lookup; must be 400 missing param
    expect(res.statusCode).toBe(400)
  })
})

// ---------------------------------------------------------------------------
// auth — 401 coverage
// ---------------------------------------------------------------------------

describe('auth', () => {
  let authApp, authDb

  beforeEach(async () => {
    authDb = new Database(':memory:')
    authDb.pragma('foreign_keys = ON')
    authApp = await buildAppWithAuth(authDb)
  })

  afterEach(async () => {
    await authApp.close()
    authDb.close()
  })

  it('GET /recipes returns 401 without token', async () => {
    const res = await authApp.inject({ method: 'GET', url: '/recipes' })
    expect(res.statusCode).toBe(401)
  })

  it('GET /recipes/:id returns 401 without token', async () => {
    const res = await authApp.inject({ method: 'GET', url: '/recipes/some-id' })
    expect(res.statusCode).toBe(401)
  })

  it('DELETE /recipes/:id returns 401 without token', async () => {
    const res = await authApp.inject({ method: 'DELETE', url: '/recipes/some-id' })
    expect(res.statusCode).toBe(401)
  })

  it('GET /recipes/by-ingredients returns 401 without token', async () => {
    const res = await authApp.inject({
      method: 'GET',
      url: '/recipes/by-ingredients?ingredients=garlic',
    })
    expect(res.statusCode).toBe(401)
  })
})
