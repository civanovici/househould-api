# Task: recipes-storage
**Feature:** Food Recipes API — storage, CRUD, and search
**Goal:** Create the recipes Fastify plugin, SQLite schema, and all read/write endpoints except extraction and meal planning.
**Branch:** feature/recipes-storage

## Context

The food-recipes skill needs a backend to persist and query recipes. This task builds the foundation: the DB table, a shared save/slug utility, and the four endpoints that don't require external I/O. The extraction task (`recipes-extract`) and meal-plan task (`recipes-meal-plan`) both depend on this task being done first.

## Acceptance Criteria

### DB schema
- [ ] A `recipes` table is created on plugin init (if not exists) with columns: `id TEXT PRIMARY KEY`, `title TEXT NOT NULL`, `titlu TEXT NOT NULL`, `ingredients_json TEXT NOT NULL` (JSON array of EN strings), `ingrediente_json TEXT NOT NULL` (JSON array of RO strings), `steps_json TEXT NOT NULL` (JSON array), `metadata_json TEXT NOT NULL`, `review_json TEXT NOT NULL`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`
- [ ] All prepared statements are declared at module top-level

### Shared utility (`lib/recipes-utils.js`)
- [ ] `slugify(title)` — returns a URL-safe lowercase slug (spaces → hyphens, strip non-alphanumeric except hyphens)
- [ ] `saveRecipe(db, payload)` — validates required fields (`title`, `titlu`, `ingredients`, `ingrediente`, `steps`, `metadata`), writes to DB, returns the full stored record
- [ ] `rowToRecipe(row)` — deserializes a DB row into the canonical response shape

### GET /recipes
- [ ] Accepts query params: `q` (string, optional), `limit` (integer, default 20, max 100), `offset` (integer, default 0)
- [ ] When `q` is provided, matches case-insensitively against `title`, `titlu`, and ingredients (any ingredient string contains the term)
- [ ] Returns `{ total, results[] }` where each result has `{ id, title, titlu, metadata: { sourceType } }`
- [ ] `total` reflects the filtered count, not just the page count
- [ ] Has a Fastify schema

### GET /recipes/by-ingredients
- [ ] Accepts query params: `ingredients` (comma-separated string, required), `match` (`any`|`all`, default `any`), `limit` (integer, default 10)
- [ ] Returns `{ results[] }` where each result has `{ id, title, matchedIngredients[], matchCount }`
- [ ] Results ordered by `matchCount` descending
- [ ] `match=all` returns only recipes containing every requested ingredient; `match=any` returns recipes containing at least one
- [ ] Matching is case-insensitive substring match against stored `ingredients` strings
- [ ] Returns `400` with `{ error: "invalid_request" }` if `ingredients` param is missing
- [ ] **Must be registered before `GET /recipes/:id`** in route order to avoid Fastify treating `by-ingredients` as a recipe ID
- [ ] Has a Fastify schema

### GET /recipes/:id
- [ ] Returns `200` with the full recipe object (all fields: `id`, `title`, `titlu`, `ingredients`, `ingrediente`, `steps`, `metadata`, `review`, `timestamps`)
- [ ] Returns `404` with `{ error: "not_found" }` for unknown IDs
- [ ] Has a Fastify schema

### DELETE /recipes/:id
- [ ] Returns `204` with no body on success
- [ ] Returns `404` with `{ error: "not_found" }` for unknown IDs
- [ ] Has a Fastify schema

### Route registration
- [ ] `routes/recipes.js` is registered in `index.js` with prefix `/` (consistent with shopping)
- [ ] A `recipes` Swagger tag is added

### Tests (`tests/recipes.test.js`)
- [ ] Uses in-memory SQLite (`:memory:`) — no mocks
- [ ] Covers `GET /recipes` — empty, with results, with `q` filter, with pagination
- [ ] Covers `GET /recipes/by-ingredients` — `match=any`, `match=all`, missing param
- [ ] Covers `GET /recipes/:id` — found, not found
- [ ] Covers `DELETE /recipes/:id` — success, not found
- [ ] Auth: requests without a valid token return `401`

## Scope

**In scope:**
- `routes/recipes.js` (plugin scaffold + 4 endpoints)
- `lib/recipes-utils.js` (`slugify`, `saveRecipe`, `rowToRecipe`)
- `tests/recipes.test.js`
- DB table creation in plugin init
- Registration in `index.js`

**Out of scope:**
- `POST /recipes/extract` (recipes-extract task)
- `POST /recipes/meal-plan` (recipes-meal-plan task)
- Full-text search index (plain LIKE/INSTR is sufficient for now)
- Bilingual search across `ingrediente` (only `ingredients` EN strings are searched by-ingredients)

## Dependencies

- Depends on: none
- Blocks: `recipes-extract`, `recipes-meal-plan`

## Notes

- The `id` is a slug derived from `title` via `slugify()`. Uniqueness must be enforced at the DB level (`PRIMARY KEY`).
- Recipe full object shape (for `GET /recipes/:id` response):
  ```json
  {
    "id": "ciorba-de-burta",
    "title": "Ciorba de burta",
    "titlu": "Ciorba de burta — reteta traditionala",
    "ingredients": ["tripe", "sour cream", "garlic"],
    "ingrediente": ["burta de vita", "smantana", "usturoi"],
    "steps": ["Boil tripe for 2 hours.", "..."],
    "metadata": { "sourceType": "website", "sourceUrl": "...", "extractor": "website-v1", "extractedAt": "..." },
    "review": { "status": "accepted", "lowConfidenceFields": [] },
    "timestamps": { "createdAt": "2026-03-28T10:00:00Z", "updatedAt": "2026-03-28T10:00:00Z" }
  }
  ```
- Auth is enforced via the existing `onRequest` hook pattern used in `routes/shopping.js` — do not inline auth checks in handlers.
