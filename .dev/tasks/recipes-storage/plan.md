# Plan: recipes-storage
**Feature:** Food Recipes API — storage, CRUD, and search
**Goal:** Create the recipes Fastify plugin, SQLite schema, and all read/write endpoints except extraction and meal planning.
**Branch:** feature/recipes-storage
**Stack:** Node.js 22 ESM, Fastify 5, better-sqlite3, Vitest

---

## Approach

Create a new Fastify plugin at `routes/recipes.js` that owns the `recipes` table lifecycle and exposes four endpoints. Extract reusable logic (`slugify`, `saveRecipe`, `rowToRecipe`) into `lib/recipes-utils.js` so that the upcoming `recipes-extract` task can import them without touching route code. All SQL is pre-compiled via `db.prepare()` at plugin init time — never inside handlers — following the exact pattern established in `routes/shopping.js`. The `by-ingredients` route must be registered before `/:id` to prevent Fastify from treating the literal string `by-ingredients` as an ID param.

---

## Files to Create / Modify

| File | Change Type | Reason |
|---|---|---|
| `lib/recipes-utils.js` | Create | `slugify`, `saveRecipe`, `rowToRecipe` shared utilities |
| `routes/recipes.js` | Create | Fastify plugin: table init, prepared statements, 4 endpoints |
| `tests/recipes.test.js` | Create | Full Vitest coverage |
| `index.js` | Modify | Import and register `routes/recipes.js`; add `recipes` Swagger tag |

---

## Interface Contracts

These are the exact signatures the implementer must produce in `lib/recipes-utils.js`. The test-writer agent can depend on these without reading the implementation.

```js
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
export function slugify(title) { … }

/**
 * Validate and persist a recipe payload to the `recipes` table.
 * Derives `id` via slugify(title).
 * Sets `created_at` and `updated_at` to current ISO timestamp.
 * On duplicate `id` (PRIMARY KEY conflict) throws — callers must handle.
 *
 * Required fields in payload (throws / returns error object otherwise):
 *   title, titlu, ingredients (array >=1), ingrediente (array >=1),
 *   steps (array >=1), metadata (object with sourceType)
 *
 * @param {import('better-sqlite3').Database} db
 * @param {object} payload
 * @returns {{ id, title, titlu, ingredients, ingrediente, steps, metadata, review, timestamps }}
 * @throws {{ code: 'VALIDATION_ERROR', fields: string[] }} when validation fails
 */
export function saveRecipe(db, payload) { … }

/**
 * Deserialize a raw SQLite row from the `recipes` table into the canonical
 * response object shape expected by all API endpoints.
 *
 * @param {object} row  — raw row from better-sqlite3
 * @returns {{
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
export function rowToRecipe(row) { … }
```

---

## Implementation Tasks

---

### Task 1: Plugin scaffold and `recipes` table creation

**RED — test first**

File: `tests/recipes.test.js`

```js
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'
import recipesRoutes from '../routes/recipes.js'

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

let app, db
beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  app = await buildApp(db)
})
afterEach(async () => { await app.close(); db.close() })
```

Describe block: `'setup'`

- `it('plugin registers without error')`  — `await expect(app.ready()).resolves.not.toThrow()`
- `it('creates the recipes table')` — query `sqlite_master` for `name = 'recipes'`, expect row defined
- `it('recipes table has all expected columns')` — `PRAGMA table_info(recipes)`, assert presence of: `id`, `title`, `titlu`, `ingredients_json`, `ingrediente_json`, `steps_json`, `metadata_json`, `review_json`, `created_at`, `updated_at`

Expected failure: `Cannot find module '../routes/recipes.js'`

**GREEN — implement**

File: `routes/recipes.js`

- Export `default async function recipes(app, opts)` (ESM)
- Inside: `const db = opts.db`
- Run `db.exec(...)` with `CREATE TABLE IF NOT EXISTS recipes (...)` matching the spec's column list exactly
- No prepared statements yet (add in later tasks)

**Verify:** `npx vitest run tests/recipes.test.js`

**Commit:** `feat: scaffold recipes plugin with table creation`

---

### Task 2: `slugify` utility

**RED**

File: `tests/recipes.test.js`

Add at top: `import { slugify } from '../lib/recipes-utils.js'`

Describe block: `'slugify'`

- `it('lowercases and replaces spaces with hyphens')` — `slugify('Chicken Soup')` → `'chicken-soup'`
- `it('strips diacritics')` — `slugify('Ciorbă de burtă')` → `'ciorba-de-burta'`
- `it('strips non-alphanumeric characters except hyphens')` — `slugify('Mămăligă & Brânză!')` → `'mamaliga-branza'`
- `it('trims leading and trailing hyphens')` — `slugify('  --hello--  ')` → `'hello'`
- `it('caps at 80 characters')` — pass a 100-char title, result length `<= 80`
- `it('falls back to recipe for empty/whitespace input')` — `slugify('')` → `'recipe'`; `slugify('   ')` → `'recipe'`

Expected failure: `Cannot find module '../lib/recipes-utils.js'`

**GREEN**

File: `lib/recipes-utils.js`

Create the file. Implement only `slugify` for now:

```js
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
```

**Verify:** `npx vitest run tests/recipes.test.js`

**Commit:** `feat: add slugify utility in lib/recipes-utils.js`

---

### Task 3: `rowToRecipe` utility

**RED**

Describe block: `'rowToRecipe'`

Add import: `import { rowToRecipe } from '../lib/recipes-utils.js'`

- `it('deserializes a DB row to canonical shape')` — construct a raw row object with all `_json` columns as JSON strings plus `created_at`/`updated_at`, call `rowToRecipe(row)`, assert:
  - `result.ingredients` is an array (parsed from `ingredients_json`)
  - `result.ingrediente` is an array
  - `result.steps` is an array
  - `result.metadata` is an object
  - `result.review` is an object
  - `result.timestamps.createdAt` equals `row.created_at`
  - `result.timestamps.updatedAt` equals `row.updated_at`
  - No `_json` keys present on result

Expected failure: `rowToRecipe is not a function`

**GREEN**

File: `lib/recipes-utils.js` — add `rowToRecipe`:

```js
export function rowToRecipe(row) {
  return {
    id:          row.id,
    title:       row.title,
    titlu:       row.titlu,
    ingredients: JSON.parse(row.ingredients_json),
    ingrediente: JSON.parse(row.ingrediente_json),
    steps:       JSON.parse(row.steps_json),
    metadata:    JSON.parse(row.metadata_json),
    review:      JSON.parse(row.review_json),
    timestamps: {
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
  }
}
```

**Verify:** `npx vitest run tests/recipes.test.js`

**Commit:** `feat: add rowToRecipe utility`

---

### Task 4: `saveRecipe` utility

**RED**

Describe block: `'saveRecipe'`

Add import: `import { saveRecipe } from '../lib/recipes-utils.js'`

Helper inside the describe: create an in-memory db, register the recipes plugin to ensure the table exists, then use `db` directly.

- `it('saves a valid recipe and returns the canonical shape')` — call `saveRecipe(db, validPayload)`, assert result has `id`, `title`, `ingredients` (array), `timestamps.createdAt`, and that a row now exists in `db.prepare('SELECT * FROM recipes WHERE id = ?').get(result.id)`
- `it('derives id via slugify(title)')` — `saveRecipe(db, { title: 'My Soup', … }).id` === `'my-soup'`
- `it('throws VALIDATION_ERROR if title is missing')` — expect `saveRecipe(db, { …, title: undefined })` to throw with `.code === 'VALIDATION_ERROR'`
- `it('throws VALIDATION_ERROR if ingredients array is empty')` — same pattern
- `it('throws VALIDATION_ERROR if steps array is empty')` — same pattern
- `it('throws VALIDATION_ERROR if metadata is missing')` — same pattern

Minimum valid payload for tests:
```js
const validPayload = {
  title: 'Test Soup',
  titlu: 'Supa de test',
  ingredients: ['water', 'salt'],
  ingrediente: ['apa', 'sare'],
  steps: ['Boil water.'],
  metadata: { sourceType: 'manual', sourceUrl: 'http://example.com', extractor: 'manual', extractedAt: new Date().toISOString() },
  review: { status: 'accepted', lowConfidenceFields: [] },
}
```

Expected failure: `saveRecipe is not a function`

**GREEN**

File: `lib/recipes-utils.js` — add `saveRecipe`.

Prepared statements for `saveRecipe` cannot be pre-compiled at module level (no `db` reference at import time). The function receives `db` per call so compile the statement inside the function (this is acceptable — `saveRecipe` is not a route handler; the constraint on top-level prepared statements applies to the Fastify plugin module only).

```js
export function saveRecipe(db, payload) {
  const required = []
  if (!payload?.title)                       required.push('title')
  if (!payload?.titlu)                       required.push('titlu')
  if (!Array.isArray(payload?.ingredients) || payload.ingredients.length === 0) required.push('ingredients')
  if (!Array.isArray(payload?.ingrediente)  || payload.ingrediente.length === 0) required.push('ingrediente')
  if (!Array.isArray(payload?.steps)        || payload.steps.length === 0)       required.push('steps')
  if (!payload?.metadata)                    required.push('metadata')
  if (required.length) {
    const err = new Error('Recipe validation failed')
    err.code = 'VALIDATION_ERROR'
    err.fields = required
    throw err
  }

  const id  = slugify(payload.title)
  const now = new Date().toISOString()

  db.prepare(`
    INSERT INTO recipes
      (id, title, titlu, ingredients_json, ingrediente_json, steps_json,
       metadata_json, review_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    payload.title,
    payload.titlu,
    JSON.stringify(payload.ingredients),
    JSON.stringify(payload.ingrediente),
    JSON.stringify(payload.steps),
    JSON.stringify(payload.metadata),
    JSON.stringify(payload.review ?? { status: 'draft', lowConfidenceFields: [] }),
    now,
    now,
  )

  return rowToRecipe(db.prepare('SELECT * FROM recipes WHERE id = ?').get(id))
}
```

**Verify:** `npx vitest run tests/recipes.test.js`

**Commit:** `feat: add saveRecipe utility`

---

### Task 5: `GET /recipes/:id` and `DELETE /recipes/:id`

**RED**

Describe block: `'GET /recipes/:id'`

Use the `buildApp` helper from Task 1. Seed one recipe directly via `saveRecipe(db, validPayload)` inside the test (after `app` is built, since `saveRecipe` needs the table to exist).

- `it('returns 401 if no auth token')` — inject without Authorization header, expect `401`
- `it('returns 200 with full recipe for a known id')` — inject `GET /recipes/test-soup` with `Authorization: Bearer test`, expect `200`, body has `id`, `title`, `titlu`, `ingredients` (array), `ingrediente`, `steps`, `metadata`, `review`, `timestamps`
- `it('returns 404 for an unknown id')` — inject `GET /recipes/does-not-exist`, expect `404`, `body.error === 'not_found'`

Note on auth in tests: the `buildApp` helper sets `req.agent = 'test-agent'` unconditionally on every request (bypassing real token check). To test the `401` path you need a second `buildApp` variant that does NOT set `req.agent` and instead uses real token validation. The simplest approach consistent with the shopping test pattern: add a `buildAppNoAuth` helper that registers the hook exactly as `index.js` does. Alternatively, test `401` behavior in a separate describe block using the real `onRequest` hook. Either approach is acceptable; pick the one that is cleaner to read.

Describe block: `'DELETE /recipes/:id'`

- `it('returns 204 and no body on success')` — seed a recipe, inject `DELETE /recipes/test-soup`, expect `204`
- `it('returns 404 for unknown id')` — inject `DELETE /recipes/no-such-thing`, expect `404`, `body.error === 'not_found'`

Expected failure: routes not yet registered, `404` from Fastify on all inject calls.

**GREEN**

File: `routes/recipes.js`

At the top of the plugin function, after `CREATE TABLE IF NOT EXISTS`, declare all prepared statements:

```js
const stmts = {}
stmts.getById     = db.prepare('SELECT * FROM recipes WHERE id = ?')
stmts.deleteById  = db.prepare('DELETE FROM recipes WHERE id = ?')
// (more added in later tasks)
```

Register `GET /recipes/:id`:
- Schema: tags `['recipes']`, summary, params `{ id: string }`, response `200` (full recipe shape object), `404` (`{ error: string }`)
- Handler: `stmts.getById.get(req.params.id)` → if null → `reply.code(404).send({ error: 'not_found' })` → else `rowToRecipe(row)`

Register `DELETE /recipes/:id`:
- Schema: tags `['recipes']`, summary, params `{ id: string }`, response `204` (empty), `404`
- Handler: `stmts.getById.get(id)` to check existence first; if null → `404`; else `stmts.deleteById.run(id)` → `reply.code(204).send()`

Import `rowToRecipe` from `'../lib/recipes-utils.js'`.

**Verify:** `npx vitest run tests/recipes.test.js`

**Commit:** `feat: add GET and DELETE /recipes/:id endpoints`

---

### Task 6: `GET /recipes` (list + search)

**RED**

Describe block: `'GET /recipes'`

Seed 3 recipes via `saveRecipe` in a `beforeEach` or at test start (use distinct titles so slugs differ).

- `it('returns empty results when no recipes exist')` — fresh db, inject `GET /recipes`, expect `200`, `{ total: 0, results: [] }`
- `it('returns all recipes with summary shape')` — after seeding, inject `GET /recipes`, expect `total === 3`, each result has `{ id, title, titlu, metadata: { sourceType } }` and NO `ingredients` / `steps` (those are excluded from the list summary)
- `it('filters by q against title case-insensitively')` — seed recipes with distinct titles; query `GET /recipes?q=soup`, only matching recipes returned, `total` reflects filtered count
- `it('filters by q against titlu')` — query term that matches `titlu` only
- `it('filters by q against any ingredient string')` — query term that matches a value in `ingredients`
- `it('respects limit and offset for pagination')` — seed 5 recipes, `GET /recipes?limit=2&offset=2`, expect `results.length === 2`, `total === 5`
- `it('defaults limit to 20')` — seed 25 recipes, `GET /recipes`, `results.length === 20`, `total === 25`
- `it('caps limit at 100')` — `GET /recipes?limit=200`, Fastify schema validation should reject with `400` (the schema declares `maximum: 100`)

Expected failure: `404` on `GET /recipes` (route not yet registered).

**GREEN**

File: `routes/recipes.js` — register `GET /recipes` BEFORE `by-ingredients` and `/:id`.

Add prepared statements:
```js
stmts.listAll   = db.prepare('SELECT * FROM recipes ORDER BY created_at DESC LIMIT ? OFFSET ?')
stmts.countAll  = db.prepare('SELECT COUNT(*) as total FROM recipes')
stmts.search    = db.prepare(`
  SELECT * FROM recipes
  WHERE  lower(title) LIKE lower(?)
      OR lower(titlu) LIKE lower(?)
      OR lower(ingredients_json) LIKE lower(?)
  ORDER BY created_at DESC
  LIMIT ? OFFSET ?
`)
stmts.searchCount = db.prepare(`
  SELECT COUNT(*) as total FROM recipes
  WHERE  lower(title) LIKE lower(?)
      OR lower(titlu) LIKE lower(?)
      OR lower(ingredients_json) LIKE lower(?)
`)
```

The `%term%` wrapping happens in the handler, not in SQL (use `%${q}%` as the bound param value).

Schema: querystring with `q` (string, optional), `limit` (integer, minimum 1, maximum 100, default 20), `offset` (integer, minimum 0, default 0).

Response shape for each result item: `{ id, title, titlu, metadata: { sourceType } }` — parse `metadata_json` and pluck only `sourceType`.

**Verify:** `npx vitest run tests/recipes.test.js`

**Commit:** `feat: add GET /recipes list and search endpoint`

---

### Task 7: `GET /recipes/by-ingredients`

**IMPORTANT ORDERING CONSTRAINT:** This route must be registered in `routes/recipes.js` BEFORE `GET /recipes/:id`. If `:id` is registered first, Fastify will match `GET /recipes/by-ingredients` and bind `"by-ingredients"` as the `id` param.

**RED**

Describe block: `'GET /recipes/by-ingredients'`

Seed recipes with distinct ingredient lists:
- Recipe A: `ingredients: ['chicken', 'garlic', 'lemon']`
- Recipe B: `ingredients: ['beef', 'garlic', 'tomato']`
- Recipe C: `ingredients: ['spinach', 'feta']`

- `it('returns 400 if ingredients param is missing')` — inject `GET /recipes/by-ingredients`, expect `400`, `body.error === 'invalid_request'`
- `it('match=any returns recipes containing at least one ingredient')` — `GET /recipes/by-ingredients?ingredients=garlic`, expect recipes A and B in results, not C
- `it('match=all returns only recipes containing all ingredients')` — `GET /recipes/by-ingredients?ingredients=garlic,chicken&match=all`, expect only recipe A
- `it('results include id, title, matchedIngredients[], matchCount')` — verify result shape
- `it('results are ordered by matchCount descending')` — query `ingredients=garlic,chicken`, recipe A (2 matches) comes before recipe B (1 match)
- `it('matching is case-insensitive')` — `GET /recipes/by-ingredients?ingredients=GARLIC`, still returns A and B
- `it('returns empty results array when nothing matches')` — `GET /recipes/by-ingredients?ingredients=truffle`, `{ results: [] }`

Expected failure: route not registered.

**GREEN**

File: `routes/recipes.js` — register `GET /recipes/by-ingredients` IMMEDIATELY BEFORE `GET /recipes/:id`.

Add prepared statement:
```js
stmts.listAllForByIngredients = db.prepare('SELECT * FROM recipes')
```

Handler logic (no SQL-level ingredient matching — do it in JS to avoid LIKE-chain complexity):

```js
const { ingredients: raw, match = 'any', limit = 10 } = req.query
if (!raw) return reply.code(400).send({ error: 'invalid_request' })

const terms = raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
const allRows = stmts.listAllForByIngredients.all()

const scored = allRows.flatMap(row => {
  const stored = JSON.parse(row.ingredients_json).map(s => s.toLowerCase())
  const matched = terms.filter(t => stored.some(s => s.includes(t)))
  if (match === 'all' && matched.length < terms.length) return []
  if (match === 'any' && matched.length === 0) return []
  return [{ row, matched }]
})
.sort((a, b) => b.matched.length - a.matched.length)
.slice(0, limit)
.map(({ row, matched }) => ({
  id:                row.id,
  title:             row.title,
  matchedIngredients: matched,
  matchCount:        matched.length,
}))

return { results: scored }
```

Schema: querystring `ingredients` (string, optional — validated manually because Fastify would reject missing required strings before the handler runs; use optional in schema and check in handler), `match` (string enum `['any', 'all']`, default `'any'`), `limit` (integer, default 10).

Note on `400` validation: declare `ingredients` as optional in the Fastify schema and do the presence check manually in the handler (return `reply.code(400).send({ error: 'invalid_request' })`). If declared required in the schema, Fastify returns `400` with a different body shape that won't match `{ error: 'invalid_request' }`.

**Verify:** `npx vitest run tests/recipes.test.js`

**Commit:** `feat: add GET /recipes/by-ingredients endpoint`

---

### Task 8: Auth `401` coverage

**RED**

Describe block: `'auth'`

Add a second `buildAppWithAuth` helper that wires the real auth hook from `index.js` (check `Authorization: Bearer` header against `HOUSEHOLD_TOKEN_MIRA` / `HOUSEHOLD_TOKEN_ORI` env vars, reply `401` if not matched) rather than the permissive test hook.

```js
async function buildAppWithAuth(database) {
  const TOKENS = {
    [process.env.HOUSEHOLD_TOKEN_MIRA]: 'mira',
    [process.env.HOUSEHOLD_TOKEN_ORI]:  'ori',
  }
  const instance = Fastify()
  instance.addHook('onRequest', (req, reply, done) => {
    const token = (req.headers['authorization'] ?? '').replace('Bearer ', '')
    if (!TOKENS[token]) { reply.code(401).send({ error: 'Unauthorized' }); return }
    req.agent = TOKENS[token]
    done()
  })
  await instance.register(recipesRoutes, { db: database })
  await instance.ready()
  return instance
}
```

- `it('GET /recipes returns 401 without token')` — inject with no header, expect `401`
- `it('GET /recipes/:id returns 401 without token')`
- `it('DELETE /recipes/:id returns 401 without token')`
- `it('GET /recipes/by-ingredients returns 401 without token')`

Expected failure: tests use `buildAppWithAuth` which properly rejects unauthenticated requests — will pass once routes exist, but failing until this task is written.

**GREEN**

No production code changes needed. The auth hook lives in `index.js` (already exists). These tests verify that the routes do NOT bypass the auth hook — which they won't, because they don't set `security: []` in their schema. The tests just document the behaviour.

**Verify:** `npx vitest run tests/recipes.test.js`

**Commit:** `test: add 401 auth coverage for recipes endpoints`

---

### Task 9: Register routes/recipes.js in index.js

**RED**

There is no automated test for index.js bootstrapping (it involves real files and real env vars). The acceptance criterion is manual: `PORT=8400 node index.js` starts without error and Swagger at `/docs` shows a `recipes` tag.

However, add one integration-adjacent test to `tests/recipes.test.js` to check that `GET /recipes` is accessible (not a 404) — this test already exists from Task 6, so no new test needed here.

**GREEN**

File: `index.js`

1. Add import at top:
   ```js
   import recipes from './routes/recipes.js'
   ```

2. Add `recipes` tag to the Swagger `tags` array:
   ```js
   { name: 'recipes', description: 'Food recipes — storage and search' },
   ```

3. Register the plugin after `shopping`:
   ```js
   await app.register(recipes, { db })
   ```

**Verify:** `npm test` (full suite passes, no regressions in shopping tests)

**Commit:** `feat: register recipes plugin in index.js`

---

### Task 10: Full suite green

**Verify:** `npm test`

All tests pass. Review output for any skipped or failing tests and resolve.

**Commit:** `chore: all tests green for recipes-storage`

---

## Notes for Implementer

**ESM file extensions:** All imports must use explicit `.js` extensions: `import { slugify } from '../lib/recipes-utils.js'`. No bare imports within this project.

**`lib/` directory does not exist yet.** Create it: `mkdir -p lib` before creating `lib/recipes-utils.js`.

**Prepared statement placement:** Per CLAUDE.md, prepared statements must be at module top-level — meaning inside the plugin function but outside handler closures. The `stmts` object pattern (see shopping.js lines 317+) is the approved approach. `saveRecipe` in `lib/recipes-utils.js` is a utility function, not a handler, so compiling statements inside it is acceptable.

**`db.exec` vs `db.prepare`:** Use `db.exec()` only for DDL (CREATE TABLE). All parameterised DML uses `db.prepare().run()` or `.get()`.

**Slug as PRIMARY KEY:** If a recipe with the same title (same slug) is saved twice, the DB will throw a `UNIQUE constraint failed` error. The route using `saveRecipe` (in `recipes-extract`, out of scope here) will handle that; `saveRecipe` itself does not need to retry or auto-suffix.

**`GET /recipes` summary shape:** The list endpoint intentionally omits `ingredients`, `ingrediente`, `steps`, and `review` to keep the payload small. Only `{ id, title, titlu, metadata: { sourceType } }` per result. Parse `metadata_json` in the handler/query and pluck `sourceType` only.

**`by-ingredients` JS-side matching:** The spec says "case-insensitive substring match against stored `ingredients` strings". This means if the stored ingredient is `"chicken breast"` and the query term is `"chicken"`, it is a match. Use `storedIngredient.toLowerCase().includes(term.toLowerCase())`.

**Route registration order in `routes/recipes.js`:** Register in this exact order to avoid param collision:
1. `GET /recipes` (list)
2. `GET /recipes/by-ingredients` (must precede `:id`)
3. `GET /recipes/:id`
4. `DELETE /recipes/:id`

**`review` field defaults:** If `payload.review` is omitted in `saveRecipe`, default to `{ status: 'draft', lowConfidenceFields: [] }`. The spec's acceptance gate is enforced by the extraction task, not by this storage layer.

**Swagger tag in index.js:** The `tags` array in the swagger registration in `index.js` must include `{ name: 'recipes', description: '...' }` for the tag to render in Swagger UI. Route schemas reference `tags: ['recipes']` — if the tag isn't declared at the top level Swagger still works but the tag description is blank.
