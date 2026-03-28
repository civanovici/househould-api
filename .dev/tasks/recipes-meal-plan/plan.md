# Plan: recipes-meal-plan
**Feature:** Food Recipes API — meal plan generation
**Goal:** Add `POST /recipes/meal-plan` to `routes/recipes.js` that selects and scores stored recipes to fill a day-by-day meal plan.
**Branch:** feature/recipes-meal-plan
**Stack:** Node.js 22 ESM, Fastify 5.8, better-sqlite3, Vitest

---

## Approach

The new route is added directly to the existing `routes/recipes.js` Fastify plugin, following the same pattern as the other sub-routes (`/recipes/by-ingredients`, `/recipes/extract`) that must be registered before `/:id` to avoid Fastify's parametric route capture. All selection logic lives inline in the handler — a private Fisher-Yates shuffle helper and a scoring loop, no new lib file. A single new prepared statement `listAllForMealPlan` (reusing the existing `listAllForIngredients` statement is fine — they are identical `SELECT *` queries, but the plan uses the existing one rather than adding a duplicate) fetches the full recipe pool. Tests live in a dedicated file mirroring the structure of `tests/recipes.test.js`.

---

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `/home/orin/household-api/tests/recipes-meal-plan.test.js` | Create | All tests for the new endpoint |
| `/home/orin/household-api/routes/recipes.js` | Modify | Add `POST /recipes/meal-plan` route (schema + handler) |

No new lib files. No changes to `index.js` (auth hook already covers all routes in the plugin).

---

## Key Observations from Codebase Exploration

- `POST /recipes/meal-plan` must be registered **before** `GET /recipes/:id` inside the plugin. The existing static sub-routes (`/by-ingredients`, `/extract`) already follow this — add meal-plan in the same block.
- The existing `stmts.listAllForIngredients` prepared statement (`SELECT * FROM recipes`) is exactly what the handler needs. The implementer should **reuse it** rather than declare a duplicate statement. If a dedicated statement is preferred for clarity, add `listAllForMealPlan: db.prepare('SELECT * FROM recipes')` to the `stmts` object — both patterns are valid; the plan mandates reuse to avoid duplication.
- `rowToRecipe` already handles JSON column parsing; but for the meal-plan handler we only need `id`, `title`, and `ingredients` — it is fine to parse `ingredients_json` inline (`JSON.parse(row.ingredients_json)`) and skip the full `rowToRecipe` deserialization for the pool-scoring step, which avoids unnecessary allocations.
- Auth is handled by the `onRequest` hook registered in `index.js` — the handler itself does nothing for auth, and tests must use `buildAppWithAuth` to verify 401 coverage.
- Vitest env injects `HOUSEHOLD_TOKEN_MIRA=test-token-mira` and `HOUSEHOLD_TOKEN_ORI=test-token-ori` automatically from `vitest.config.js`.
- No `fetch` calls in this endpoint — the `vi.stubGlobal`/`vi.unstubAllGlobals` pattern is not needed here.
- Fastify 5 schema validation returns `400` automatically when a body field fails a `minimum`/`maximum` constraint — the handler only needs to validate range manually if the schema uses `default` without `minimum`/`maximum`. The plan uses both in the schema so Fastify rejects out-of-range values before the handler runs. The manual `400` path in the spec (`"Returns 400 if days or mealsPerDay is out of range"`) is therefore covered by Fastify schema validation, not handler code. Tests should send values outside the schema range and expect `400`.

---

## Interfaces and Contracts

### Request body (all fields optional)
```js
{
  days: integer, minimum: 1, maximum: 14, default: 7,
  mealsPerDay: integer, minimum: 1, maximum: 3, default: 1,
  constraints: {
    dietary: array of strings, default: [],
    excludeIds: array of strings, default: [],
    preferIngredients: array of strings, default: [],
  }
}
```

### Response 200
```js
{
  plan: [
    { day: 1, meals: [{ id: string, title: string }] },
    // ... one entry per day, meals.length === mealsPerDay
  ]
}
```

### Selection algorithm (must match exactly)
1. Fetch all rows: `stmts.listAllForIngredients.all()`
2. Filter: drop any row where `row.id` is in `constraints.excludeIds`
3. Score each remaining row: count how many `constraints.preferIngredients` terms appear (case-insensitive substring) in any element of `JSON.parse(row.ingredients_json)`
4. Group by score, Fisher-Yates shuffle within each score group, then concatenate groups highest-score-first
5. Build a flat `pool` array from the shuffled sorted list
6. Fill `days × mealsPerDay` slots by cycling through `pool` with modulo (allows repeats when pool is smaller than slots needed)
7. Slice into day-shaped chunks of `mealsPerDay` length, attach 1-based `day` index

### Fisher-Yates shuffle (private, not exported)
```js
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}
```

### Empty pool edge case
When zero recipes remain after filtering, return `plan` where every day's `meals` array is empty (`[]`). Do NOT attempt modulo on an empty array.

---

## Implementation Tasks

### Task 1: Write failing tests (RED)

**Test first:**
- File: `/home/orin/household-api/tests/recipes-meal-plan.test.js`
- Write all test cases listed below. Every test will fail with `404` (route not registered yet).

**Test file structure to implement:**

```js
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'
import recipesRoutes from '../routes/recipes.js'
import { saveRecipe } from '../lib/recipes-utils.js'
```

**Helper: `buildApp(database)`** — identical pattern to `recipes.test.js`:
```js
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
```

**Helper: `buildAppWithAuth(database)`** — identical to the one in `recipes.test.js`, reading from `process.env.HOUSEHOLD_TOKEN_MIRA` / `process.env.HOUSEHOLD_TOKEN_ORI`.

**Helper: `makeRecipe(overrides)`** — builds a valid `saveRecipe`-compatible payload:
```js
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
```

**Module-level state pattern:**
```js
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
```

**Test cases to write (all in a single `describe('POST /recipes/meal-plan', ...)` block):**

1. **`returns 200 with correct plan structure`**
   - Seed 3 recipes with `saveRecipe`
   - POST with no body
   - Expect `statusCode === 200`
   - Expect `body.plan` to be an array of length `7` (default days)
   - Expect each entry to have `day` (integer) and `meals` (array)
   - Expect `body.plan[0].day === 1`, `body.plan[6].day === 7`

2. **`plan has days entries each with mealsPerDay meals`**
   - Seed 5 recipes
   - POST `{ days: 3, mealsPerDay: 2 }`
   - Expect `body.plan.length === 3`
   - Expect every `body.plan[i].meals.length === 2`

3. **`each meal entry has id and title`**
   - Seed 2 recipes
   - POST `{ days: 1, mealsPerDay: 1 }`
   - Expect `body.plan[0].meals[0]` to have string `id` and string `title`
   - Expect `body.plan[0].meals[0]` NOT to have `ingredients`, `steps`, `metadata`, `review`

4. **`excludeIds removes recipes from the pool`**
   - Seed recipes with titles `'Alpha'`, `'Beta'`, `'Gamma'` (ids will be `'alpha'`, `'beta'`, `'gamma'` via slugify)
   - POST `{ days: 3, mealsPerDay: 1, constraints: { excludeIds: ['alpha'] } }`
   - Expect none of the returned meal ids to equal `'alpha'`

5. **`preferIngredients places matching recipes earlier`**
   - Seed recipe `'Plain Dish'` with `ingredients: ['rice', 'water']`
   - Seed recipe `'Chicken Dish'` with `ingredients: ['chicken', 'garlic']`
   - POST `{ days: 2, mealsPerDay: 1, constraints: { preferIngredients: ['chicken'] } }`
   - Expect `body.plan[0].meals[0].id === 'chicken-dish'` (higher scored recipe appears first)

6. **`empty recipe collection returns 200 with empty meals arrays`**
   - Do NOT seed any recipes
   - POST `{ days: 3, mealsPerDay: 2 }`
   - Expect `statusCode === 200`
   - Expect `body.plan.length === 3`
   - Expect every `body.plan[i].meals` to deep-equal `[]`

7. **`fewer recipes than slots fills with repeats`**
   - Seed exactly 2 recipes
   - POST `{ days: 3, mealsPerDay: 2 }` (needs 6 slots, only 2 recipes)
   - Expect `statusCode === 200`
   - Expect `body.plan.length === 3`
   - Expect every `body.plan[i].meals.length === 2`
   - Expect total meal ids returned to be 6 (some ids will repeat)

8. **`days out of range returns 400`**
   - POST `{ days: 15 }` (max is 14)
   - Expect `statusCode === 400`

9. **`days: 0 returns 400`**
   - POST `{ days: 0 }` (minimum is 1)
   - Expect `statusCode === 400`

10. **`mealsPerDay out of range returns 400`**
    - POST `{ mealsPerDay: 4 }` (max is 3)
    - Expect `statusCode === 400`

11. **`constraints defaults when omitted`**
    - Seed 1 recipe
    - POST `{ days: 1, mealsPerDay: 1 }` (no constraints field)
    - Expect `statusCode === 200` (no crash from missing constraints)

12. **`dietary field is accepted without error`**
    - Seed 1 recipe
    - POST `{ days: 1, mealsPerDay: 1, constraints: { dietary: ['vegetarian'] } }`
    - Expect `statusCode === 200` (not enforced, just accepted)

13. **`auth: returns 401 without valid token`**
    - This test uses a separate `describe('auth', ...)` block with its own `beforeEach`/`afterEach` that builds `buildAppWithAuth`
    - POST `/recipes/meal-plan` without Authorization header
    - Expect `statusCode === 401`

**Verify (RED state):**
- Run: `npx vitest run tests/recipes-meal-plan.test.js`
- Expected: all tests fail — most with `statusCode 404` (route not yet registered). The `400` tests may pass coincidentally only if Fastify returns 404 which it won't be 400, so all should fail.

**Commit:** `test: add failing tests for POST /recipes/meal-plan`

---

### Task 2: Implement the route (GREEN)

**Implement:**
- File: `/home/orin/household-api/routes/recipes.js`

**Step 2a — Add the private `shuffle` helper** immediately after the `stmts` object closes (before any route registration):

```js
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}
```

This is a plain function declaration inside the plugin scope — it has access to nothing from the plugin, which is fine. Place it after `stmts` and before the first `app.get(...)` call.

**Step 2b — Register the route.** Add the following block after the `POST /recipes/extract` route registration and **before** `GET /recipes/:id`. The ordering within the file must be:

1. `GET /recipes`
2. `GET /recipes/by-ingredients`
3. `POST /recipes/extract`
4. `POST /recipes/meal-plan`  ← insert here
5. `GET /recipes/:id`
6. `DELETE /recipes/:id`

**Route schema:**

```js
app.post('/recipes/meal-plan', {
  schema: {
    tags: ['recipes'],
    summary: 'Generate a meal plan from stored recipes',
    body: {
      type: 'object',
      properties: {
        days: { type: 'integer', minimum: 1, maximum: 14, default: 7 },
        mealsPerDay: { type: 'integer', minimum: 1, maximum: 3, default: 1 },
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

  // 1. Load all rows
  const allRows = stmts.listAllForIngredients.all()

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
```

**Important Fastify 5 gotcha:** When the request body is `undefined` (no body sent), Fastify 5 sets `req.body` to `null` (not `undefined`) for routes with a body schema. The `??` null-coalescing operators above handle both `null` and `undefined` correctly. Do not use `|| {}` as that would collapse `0` — but since defaults in the schema cover missing fields, this is belt-and-suspenders safety.

**Important schema gotcha:** Fastify applies `default` values from the schema to incoming request data. This means if the client sends `{}` as the body, `req.body.days` will already be `7` after schema coercion. The `?? 7` fallback in the handler is only needed when the body itself is `null`. Both paths produce the same result — this is intentional redundancy for safety.

**Verify (GREEN state):**
- Run: `npx vitest run tests/recipes-meal-plan.test.js`
- Expected: all tests pass

**Commit:** `feat: implement POST /recipes/meal-plan with scoring and repeat-fill`

---

### Task 3: Verify full test suite still passes (no regressions)

**Verify:**
- Run: `npx vitest run`
- Expected: all tests in `tests/recipes.test.js` and `tests/recipes-meal-plan.test.js` pass
- If any existing test fails, diagnose before proceeding — do not suppress

**Commit:** (no commit needed if no code changed — this is a verification step only)

---

## Notes for Implementer

**Route ordering is critical.** Fastify 5 uses a radix-tree router (`find-my-way`). Static segments like `/recipes/meal-plan` must be registered before the parametric route `/recipes/:id`. The existing `by-ingredients` and `extract` routes already establish this pattern — slot `meal-plan` between `extract` and `/:id`.

**`shuffle` is inside the plugin function scope, not exported.** It is a private implementation detail. Do not move it to `lib/recipes-utils.js` — the spec says selection logic stays inline.

**Do not add a new prepared statement if `listAllForIngredients` already exists.** Reusing it avoids redundancy and is consistent with how `by-ingredients` uses the same statement. If the implementer feels a named alias improves readability, they may add `listAllForMealPlan: db.prepare('SELECT * FROM recipes')` to `stmts` — but must not remove `listAllForIngredients` as other routes depend on it.

**The `dietary` constraint is intentionally ignored in the handler.** Accept it in the schema (so the request is valid), but do not filter on it. This matches the spec: "accepted but not enforced in this task".

**Score matching uses substring, not word-boundary.** A `preferIngredients` term `'chick'` will match a stored ingredient `'chicken breast'`. This is consistent with how `scoreRecipesByIngredients` in `recipes-utils.js` works.

**Fisher-Yates shuffle is in-place.** The `groups.get(key)` array is already a temporary — mutating it is safe.

**Modulo fill must guard the empty pool.** The empty-pool branch returns early before the modulo logic to avoid `pool[i % 0]` which is `NaN`-indexed and returns `undefined`. The early return produces `{ plan: [..., { day: N, meals: [] }] }` which satisfies the spec.

**Test token values.** The `vitest.config.js` sets `HOUSEHOLD_TOKEN_MIRA=test-token-mira`. The `buildAppWithAuth` helper in tests reads `process.env.HOUSEHOLD_TOKEN_MIRA` — in Vitest these are available as plain `process.env` values.

**No fetch mocking needed.** This route is purely synchronous DB + in-memory logic. Skip the `vi.stubGlobal`/`vi.unstubAllGlobals` pattern entirely.

**Fastify schema `400` covers range validation.** Do not write manual range checks in the handler body. The schema `minimum: 1, maximum: 14` on `days` causes Fastify to return `400` before the handler executes — tests for out-of-range values confirm this without any handler code.
