import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'
import recipesRoutes from '../routes/recipes.js'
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

function makeRecipe(overrides = {}) {
  return {
    title: overrides.title ?? 'Default Recipe',
    titlu: overrides.titlu ?? 'Reteta implicita',
    ingredients: overrides.ingredients ?? ['water', 'salt'],
    ingrediente: overrides.ingrediente ?? ['apa', 'sare'],
    steps: overrides.steps ?? ['Cook it.'],
    metadata: overrides.metadata ?? {
      sourceType: 'manual',
      sourceUrl: 'http://example.com',
      extractor: 'manual',
      extractedAt: new Date().toISOString(),
    },
    review: overrides.review ?? { status: 'accepted', lowConfidenceFields: [] },
  }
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
// POST /recipes/meal-plan
// ---------------------------------------------------------------------------

describe('POST /recipes/meal-plan', () => {
  it('returns 200 with correct plan structure', async () => {
    saveRecipe(db, makeRecipe({ title: 'Recipe One' }))
    saveRecipe(db, makeRecipe({ title: 'Recipe Two' }))
    saveRecipe(db, makeRecipe({ title: 'Recipe Three' }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(Array.isArray(body.plan)).toBe(true)
    expect(body.plan.length).toBe(7)
    for (const entry of body.plan) {
      expect(typeof entry.day).toBe('number')
      expect(Number.isInteger(entry.day)).toBe(true)
      expect(Array.isArray(entry.meals)).toBe(true)
    }
    expect(body.plan[0].day).toBe(1)
    expect(body.plan[6].day).toBe(7)
  })

  it('plan has days entries each with mealsPerDay meals', async () => {
    saveRecipe(db, makeRecipe({ title: 'Recipe One' }))
    saveRecipe(db, makeRecipe({ title: 'Recipe Two' }))
    saveRecipe(db, makeRecipe({ title: 'Recipe Three' }))
    saveRecipe(db, makeRecipe({ title: 'Recipe Four' }))
    saveRecipe(db, makeRecipe({ title: 'Recipe Five' }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: { days: 3, mealsPerDay: 2 },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.plan.length).toBe(3)
    for (const entry of body.plan) {
      expect(entry.meals.length).toBe(2)
    }
  })

  it('each meal entry has id and title but not full recipe fields', async () => {
    saveRecipe(db, makeRecipe({ title: 'Minimal Recipe' }))
    saveRecipe(db, makeRecipe({ title: 'Another Recipe' }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: { days: 1, mealsPerDay: 1 },
    })

    expect(res.statusCode).toBe(200)
    const meal = res.json().plan[0].meals[0]
    expect(typeof meal.id).toBe('string')
    expect(typeof meal.title).toBe('string')
    expect(meal).not.toHaveProperty('ingredients')
    expect(meal).not.toHaveProperty('steps')
    expect(meal).not.toHaveProperty('metadata')
    expect(meal).not.toHaveProperty('review')
  })

  it('excludeIds removes recipes from the pool', async () => {
    saveRecipe(db, makeRecipe({ title: 'Alpha' }))
    saveRecipe(db, makeRecipe({ title: 'Beta' }))
    saveRecipe(db, makeRecipe({ title: 'Gamma' }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: {
        days: 3,
        mealsPerDay: 1,
        constraints: { excludeIds: ['alpha'] },
      },
    })

    expect(res.statusCode).toBe(200)
    const allMealIds = res.json().plan.flatMap((entry) => entry.meals.map((m) => m.id))
    expect(allMealIds).not.toContain('alpha')
  })

  it('preferIngredients places matching recipes earlier in the plan', async () => {
    saveRecipe(
      db,
      makeRecipe({
        title: 'Plain Dish',
        ingredients: ['rice', 'water'],
        ingrediente: ['orez', 'apa'],
      })
    )
    saveRecipe(
      db,
      makeRecipe({
        title: 'Chicken Dish',
        ingredients: ['chicken', 'garlic'],
        ingrediente: ['pui', 'usturoi'],
      })
    )

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: {
        days: 2,
        mealsPerDay: 1,
        constraints: { preferIngredients: ['chicken'] },
      },
    })

    expect(res.statusCode).toBe(200)
    const firstMealId = res.json().plan[0].meals[0].id
    expect(firstMealId).toBe('chicken-dish')
  })

  it('empty recipe collection returns 200 with empty meals arrays', async () => {
    // No recipes seeded

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: { days: 3, mealsPerDay: 2 },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.plan.length).toBe(3)
    for (const entry of body.plan) {
      expect(entry.meals).toEqual([])
    }
  })

  it('fewer recipes than slots fills plan with repeats', async () => {
    saveRecipe(db, makeRecipe({ title: 'Recipe One' }))
    saveRecipe(db, makeRecipe({ title: 'Recipe Two' }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: { days: 3, mealsPerDay: 2 },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.plan.length).toBe(3)
    for (const entry of body.plan) {
      expect(entry.meals.length).toBe(2)
    }
    const totalMeals = body.plan.flatMap((entry) => entry.meals)
    expect(totalMeals.length).toBe(6)
  })

  it('days out of range (15) returns 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: { days: 15 },
    })

    expect(res.statusCode).toBe(400)
  })

  it('days: 0 returns 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: { days: 0 },
    })

    expect(res.statusCode).toBe(400)
  })

  it('mealsPerDay out of range (4) returns 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: { mealsPerDay: 4 },
    })

    expect(res.statusCode).toBe(400)
  })

  it('constraints defaults when omitted does not crash', async () => {
    saveRecipe(db, makeRecipe({ title: 'Solo Recipe' }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: { days: 1, mealsPerDay: 1 },
    })

    expect(res.statusCode).toBe(200)
  })

  it('dietary field is accepted without error', async () => {
    saveRecipe(db, makeRecipe({ title: 'Veggie Dish' }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: {
        days: 1,
        mealsPerDay: 1,
        constraints: { dietary: ['vegetarian'] },
      },
    })

    expect(res.statusCode).toBe(200)
  })
})

// ---------------------------------------------------------------------------
// auth — 401 coverage for POST /recipes/meal-plan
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

  it('POST /recipes/meal-plan returns 401 without valid token', async () => {
    const res = await authApp.inject({
      method: 'POST',
      url: '/recipes/meal-plan',
      payload: { days: 1, mealsPerDay: 1 },
    })

    expect(res.statusCode).toBe(401)
  })
})
