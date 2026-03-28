# Plan: recipes-extract
**Feature:** Food Recipes API — URL extraction pipeline
**Goal:** Implement `POST /recipes/extract` — detect source type, extract recipe from website or YouTube URL, deduplicate, and save.
**Branch:** feature/recipes-extract
**Stack:** Node.js 22 ESM, Fastify 5, better-sqlite3, Vitest

---

## Approach

Port the logic from `references/food-recipes/scripts/extract-website.js` into a new ESM module `lib/recipe-extractor.js`, keeping parsing functions pure and side-effect-free so they can be unit-tested with inline HTML strings and a stubbed `fetch`. The route handler in `routes/recipes.js` does the orchestration: validate input, detect source type, check for duplicates via a prepared statement on `metadata_json`, call the extractor, and persist with `saveRecipe`. All tests go in a new file `tests/recipes-extract.test.js` that uses an in-memory SQLite database for route tests and `vi.stubGlobal('fetch', ...)` for network isolation.

Key decisions:
- The reference script is CommonJS with `require()` — rewrite as ESM exports with named exports, same logic, no new npm deps.
- The spec says `extractor = "website-v1"` (not `"schema-org"` or `"html-fallback"`). The extractor field in the saved metadata must be `"website-v1"` regardless of which internal path succeeded.
- Duplicate detection uses `lower(metadata_json) LIKE lower(?)` with a JSON snippet pattern, which is the safest approach for SQLite JSON string columns without the `json_extract` extension guarantee. A better alternative that avoids false positives: use `json_extract(metadata_json, '$.sourceUrl')` — SQLite 3.38+ (Node 22 bundles SQLite 3.45+) supports this. Use `json_extract`.
- `parseRecipeFromHtml` returns `{ ok: true, draft }` or `{ ok: false, error }` — same contract as the reference. The route treats `ok: false` as a 422.
- `extractFromUrl` is `async` and must not be called for YouTube URLs (the route short-circuits first).

---

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `lib/recipe-extractor.js` | Create | Pure parsing + fetch logic, unit-testable |
| `routes/recipes.js` | Modify | Add `POST /recipes/extract` route + duplicate-check prepared statement |
| `tests/recipes-extract.test.js` | Create | All tests for this feature |

---

## Interface Contracts

### `lib/recipe-extractor.js` — named exports

```js
/**
 * Parse a recipe from raw HTML. Tries JSON-LD first, falls back to HTML heuristics.
 * Pure function — no network calls.
 *
 * @param {string} html        Raw HTML string.
 * @param {string} sourceUrl   The URL the HTML was fetched from (stored in metadata).
 * @returns {{ ok: true, draft: RecipeDraft } | { ok: false, error: { code: string, message: string, missing?: string[] } }}
 */
export function parseRecipeFromHtml(html, sourceUrl) { ... }

/**
 * Fetch a URL and extract a recipe from the HTML response.
 * Uses the Node 22 global `fetch` with a 10-second AbortController timeout.
 * Returns { ok: false, error: { code: 'FETCH_ERROR', message: string } } on any network/HTTP failure.
 *
 * @param {string} url
 * @returns {Promise<{ ok: true, draft: RecipeDraft } | { ok: false, error: object }>}
 */
export async function extractFromUrl(url) { ... }
```

**RecipeDraft shape** (the `draft` object inside `{ ok: true, draft }`):
```js
{
  title: string,           // normalized source title
  titlu: string,           // same as title (bilingual translation out of scope)
  ingredients: string[],   // normalized ingredient strings
  ingrediente: string[],   // same as ingredients (bilingual out of scope)
  steps: string[],
  metadata: {
    sourceType: 'website',
    sourceUrl: string,
    extractor: 'website-v1',
    extractedAt: string,   // ISO 8601 UTC
  },
  review: {
    status: 'accepted',
    lowConfidenceFields: [],
  }
}
```

Note: `extractor` in the draft is always `"website-v1"`, not `"schema-org"` or `"html-fallback"`. The internal path taken is an implementation detail.

---

## Implementation Tasks

### Task 1: `parseRecipeFromHtml` — JSON-LD extraction path

**Test first:**
- File: `tests/recipes-extract.test.js`
- Describe block: `parseRecipeFromHtml — JSON-LD`
- Tests to write:
  - `'extracts title, ingredients, and steps from a valid schema.org Recipe JSON-LD block'`
    - HTML fixture: a minimal page with one `<script type="application/ld+json">` containing `{"@type":"Recipe","name":"Garlic Pasta","recipeIngredient":["200 g pasta","2 cloves garlic"],"recipeInstructions":[{"@type":"HowToStep","text":"Boil pasta."},{"@type":"HowToStep","text":"Saute garlic."}]}`
    - Assert `result.ok === true`
    - Assert `result.draft.title === 'Garlic Pasta'`
    - Assert `result.draft.titlu === 'Garlic Pasta'` (same as title)
    - Assert `result.draft.ingredients` deep equals `['200 g pasta', '2 cloves garlic']`
    - Assert `result.draft.ingrediente` deep equals `['200 g pasta', '2 cloves garlic']` (same)
    - Assert `result.draft.steps` deep equals `['Boil pasta.', 'Saute garlic.']`
    - Assert `result.draft.metadata.sourceType === 'website'`
    - Assert `result.draft.metadata.sourceUrl === 'https://example.com/test'`
    - Assert `result.draft.metadata.extractor === 'website-v1'`
    - Assert `typeof result.draft.metadata.extractedAt === 'string'`
    - Assert `result.draft.review.status === 'accepted'`
    - Assert `result.draft.review.lowConfidenceFields` deep equals `[]`
  - `'handles JSON-LD embedded inside @graph array'`
    - HTML fixture: `{"@context":"https://schema.org","@graph":[{"@type":"Recipe","name":"Soup","recipeIngredient":["water"],"recipeInstructions":"Boil water."}]}`
    - Assert `result.ok === true`, `result.draft.title === 'Soup'`
  - `'handles recipeInstructions as plain string (splits on newlines/sentences)'`
    - `recipeInstructions: "Step one.\nStep two."`
    - Assert steps array has length >= 2
  - `'handles @type as an array containing Recipe'`
    - `"@type": ["Thing", "Recipe"]`
    - Assert `result.ok === true`
  - `'trims whitespace from extracted strings'`
    - Ingredient `"  200 g pasta  "` → stored as `"200 g pasta"`
- Expected failure (before implementation): `ReferenceError: parseRecipeFromHtml is not defined` (module does not exist yet)

**Implement:**
- File: `lib/recipe-extractor.js`
- Create the file with the following internal functions (all unexported) and the exported `parseRecipeFromHtml`:
  - `normalizeText(s)` — collapse whitespace, trim
  - `stripHtmlTags(html)` — remove `<...>` tags, normalize whitespace
  - `isRecipeNode(node)` — checks `node['@type'] === 'Recipe'` or array includes `'Recipe'`
  - `parseJsonLdRecipes(html)` — finds all `<script type="application/ld+json">` blocks, parses JSON, extracts nodes where `isRecipeNode`, also traverses `@graph` arrays; returns array of raw recipe nodes
  - `stepsFromSchema(recipe)` — handles `recipeInstructions` as string (split on `\n+` or `. ` before uppercase), as array of strings, or array of objects with `.text` or `.name`
  - `extractViaJsonLd(html, sourceUrl)` — calls `parseJsonLdRecipes`, returns `null` if no recipes found, otherwise builds draft from first recipe using `buildDraft(..., 'website-v1')`
  - `buildDraft({ title, ingredients, steps, sourceUrl })` — constructs the full RecipeDraft with `review: { status: 'accepted', lowConfidenceFields: [] }` and `metadata: { sourceType: 'website', sourceUrl, extractor: 'website-v1', extractedAt: new Date().toISOString() }`; sets both `title`/`titlu` and `ingredients`/`ingrediente` to the same value (no translation)
  - `validateDraft(draft)` — checks required fields (`title`, `titlu`, `ingredients` non-empty array, `ingrediente` non-empty array, `steps` non-empty array, `metadata.sourceUrl`); returns `{ ok: true, draft }` or `{ ok: false, error: { code: 'VALIDATION_ERROR', message, missing } }`
  - Exported `parseRecipeFromHtml(html, sourceUrl)`:
    ```js
    export function parseRecipeFromHtml(html, sourceUrl) {
      const schema = extractViaJsonLd(html, sourceUrl)
      if (schema) {
        const result = validateDraft(schema)
        if (result.ok) return result
      }
      const fallback = extractViaHtmlFallback(html, sourceUrl)  // implemented in Task 2
      return validateDraft(fallback)
    }
    ```
    For Task 1, `extractViaHtmlFallback` can be a stub that returns an empty object — the JSON-LD tests do not need it.

**Verify:**
- Run: `npx vitest run tests/recipes-extract.test.js`
- Expected: all `parseRecipeFromHtml — JSON-LD` tests pass, no others yet

**Commit:** `feat: add parseRecipeFromHtml JSON-LD extraction path`

---

### Task 2: `parseRecipeFromHtml` — HTML fallback extraction path

**Test first:**
- File: `tests/recipes-extract.test.js`
- Describe block: `parseRecipeFromHtml — HTML fallback`
- Tests to write:
  - `'falls back to HTML heuristics when no JSON-LD block is present'`
    - Fixture: HTML with `<h1>Tomato Pasta</h1>`, `<section class="ingredients"><ul><li>200 g pasta</li><li>2 tomatoes</li></ul></section>`, `<section class="instructions"><ol><li>Boil pasta</li><li>Add tomatoes</li></ol></section>`
    - Assert `result.ok === true`, title, 2 ingredients, 2 steps, `extractor === 'website-v1'`
  - `'strips script, style, nav, footer noise before extracting'`
    - Fixture: HTML with `<nav>ads</nav>`, `<footer>subscribe</footer>`, script tags, and a recipe section
    - Assert nav/footer text does not appear in any extracted field
  - `'extracts ingredients using itemprop=ingredients (EasyRecipe-style)'`
    - `<li itemprop="ingredients">350 g beef</li><li itemprop="ingredients">1 onion</li>`
    - Assert at least 2 ingredients extracted
  - `'extracts steps from Pasul headings (Romanian recipe blog pattern)'`
    - `<h3>Pasul 1 - tocarea carnii</h3><p>Tocati carnea fin.</p><h3>Pasul 2</h3><p>Adaugati legumele.</p>`
    - Assert steps array has 2 entries, first matches `/Pasul 1/i`
  - `'falls back to unit-measure heuristic for ingredients'`
    - Page with `<li>200 g chicken breast</li>` but no ingredient class/itemprop
    - Assert at least 1 ingredient extracted containing `'g'`
  - `'returns ok=false with VALIDATION_ERROR when no recipe structure found'`
    - Fixture: `<html><body><h1>Just a blog</h1><p>No recipe</p></body></html>`
    - Assert `result.ok === false`, `result.error.code === 'VALIDATION_ERROR'`
    - Assert `result.error.missing` contains `'ingredients'` and `'steps'`
- Expected failure: test fails until `extractViaHtmlFallback` is implemented

**Implement:**
- File: `lib/recipe-extractor.js`
- Add internal functions (all unexported):
  - `sanitizeForFallback(html)` — strips `<script>`, `<style>`, `<nav>`, `<footer>` tags and cookie/ad/newsletter text via regex
  - `extractArticleHtml(html)` — returns the content of the first `<article>` tag if present, otherwise the whole html
  - `pickSection(html, patterns)` — tries each regex pattern, returns the first captured block containing `<li` or `<p` or `<ol` or `<ul`
  - `extractListItems(sectionHtml)` — collects `<li>...</li>` inner text, strips HTML tags, normalizes whitespace, filters empty
  - `extractViaHtmlFallback(html, sourceUrl)` — full implementation following the reference script:
    1. `sanitizeForFallback(extractArticleHtml(html))`
    2. Title: first `<h1>` in cleaned html, fall back to `<title>` in raw html
    3. Ingredients: try `itemprop="ingredients"` `<li>` first, then section class `ingredient|ingrediente`, then unit-measure heuristic
    4. Steps: try `Pasul \d+` heading pattern first, then section class `instruction|method|preparare|steps`, then action-verb `<p>/<li>` heuristic
    5. Call `buildDraft({ title, ingredients, steps, sourceUrl })` (same `buildDraft` as JSON-LD path — `extractor` will be `'website-v1'`)
- Replace the stub `extractViaHtmlFallback` in `parseRecipeFromHtml` with the real implementation

**Verify:**
- Run: `npx vitest run tests/recipes-extract.test.js`
- Expected: all `parseRecipeFromHtml — JSON-LD` and `parseRecipeFromHtml — HTML fallback` tests pass

**Commit:** `feat: add HTML fallback extraction path to parseRecipeFromHtml`

---

### Task 3: `extractFromUrl` — fetch, timeout, and auto-detect sourceType

**Test first:**
- File: `tests/recipes-extract.test.js`
- Describe block: `extractFromUrl`
- Tests to write (all mock `fetch` using `vi.stubGlobal` — see Gotchas section):
  - `'fetches the URL and returns ok=true with a valid recipe draft'`
    - Stub `fetch` to return `{ ok: true, text: async () => schemaHtml }` (use the JSON-LD fixture from Task 1)
    - Call `await extractFromUrl('https://example.com/recipe')`
    - Assert `result.ok === true`, `result.draft.title` is a non-empty string
  - `'returns ok=false with FETCH_ERROR when fetch throws a network error'`
    - Stub `fetch` to `async () => { throw new Error('Network failure') }`
    - Assert `result.ok === false`, `result.error.code === 'FETCH_ERROR'`
  - `'returns ok=false with FETCH_ERROR when response is non-2xx'`
    - Stub `fetch` to return `{ ok: false, status: 404 }`
    - Assert `result.ok === false`, `result.error.code === 'FETCH_ERROR'`
  - `'returns ok=false when page has no recipe structure'`
    - Stub `fetch` to return `{ ok: true, text: async () => '<html><body><p>just a blog</p></body></html>' }`
    - Assert `result.ok === false`
  - `'passes a 10-second AbortSignal to fetch'`
    - Spy on `fetch` stub, verify it is called with a second argument `{ signal: expect.any(AbortSignal) }`
- Expected failure: module does not export `extractFromUrl` yet

**Implement:**
- File: `lib/recipe-extractor.js`
- Add exported `extractFromUrl`:
  ```js
  export async function extractFromUrl(url) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10_000)
    try {
      const res = await fetch(url, { signal: controller.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const html = await res.text()
      return parseRecipeFromHtml(html, url)
    } catch (err) {
      return { ok: false, error: { code: 'FETCH_ERROR', message: String(err.message || err) } }
    } finally {
      clearTimeout(timeout)
    }
  }
  ```

**Verify:**
- Run: `npx vitest run tests/recipes-extract.test.js`
- Expected: all extractor tests pass

**Commit:** `feat: add extractFromUrl with 10s timeout to recipe-extractor`

---

### Task 4: `POST /recipes/extract` — YouTube stub (immediate 422)

**Test first:**
- File: `tests/recipes-extract.test.js`
- Describe block: `POST /recipes/extract — YouTube stub`
- Tests to write:
  - `'returns 422 with error=extraction_failed for a youtube.com URL'`
    - POST `{ url: 'https://www.youtube.com/watch?v=abc123' }`
    - Assert status 422
    - Assert body `{ error: 'extraction_failed', message: 'YouTube extraction is not yet supported.' }`
  - `'returns 422 for a youtu.be short URL'`
    - POST `{ url: 'https://youtu.be/abc123' }`
    - Assert status 422
  - `'does not call fetch when sourceType is youtube'`
    - Spy via `vi.stubGlobal` — assert `fetch` was not called
  - `'returns 422 when sourceType is explicitly set to "youtube"'`
    - POST `{ url: 'https://example.com/recipe', sourceType: 'youtube' }`
    - Assert status 422 with same message
  - `'returns 400 with error=invalid_request when url is missing'`
    - POST `{}`
    - Assert status 400, `body.error === 'invalid_request'`
  - `'returns 400 with error=invalid_request when url is not a valid URL'`
    - POST `{ url: 'not-a-url' }`
    - Assert status 400
- Expected failure: route does not exist yet → 404

**Implement:**
- File: `routes/recipes.js`
- Add new prepared statement to `stmts`:
  ```js
  findBySourceUrl: db.prepare(
    "SELECT id FROM recipes WHERE lower(json_extract(metadata_json, '$.sourceUrl')) = lower(?)"
  )
  ```
- Add `POST /recipes/extract` route before `GET /recipes/:id`:
  ```js
  app.post('/recipes/extract', {
    schema: {
      tags: ['recipes'],
      summary: 'Extract and save a recipe from a URL',
      body: {
        type: 'object',
        required: ['url'],
        properties: {
          url:        { type: 'string' },
          sourceType: { type: 'string', enum: ['website', 'youtube'] },
        },
      },
      response: {
        201: { /* see Interface Contracts — 201 response shape */ },
        400: ErrorSchema,
        409: { type: 'object', properties: { error: { type: 'string' }, existingId: { type: 'string' } } },
        422: ErrorSchema,
      },
    },
  }, async (req, reply) => {
    const { url, sourceType: explicitType } = req.body

    // Validate URL
    try { new URL(url) } catch {
      return reply.code(400).send({ error: 'invalid_request', message: 'url must be a valid URL' })
    }

    // Detect source type
    const hostname = new URL(url).hostname.replace(/^www\./, '')
    const sourceType = explicitType ??
      (['youtube.com', 'youtu.be'].includes(hostname) ? 'youtube' : 'website')

    // YouTube stub
    if (sourceType === 'youtube') {
      return reply.code(422).send({ error: 'extraction_failed', message: 'YouTube extraction is not yet supported.' })
    }

    // TODO: duplicate check, extraction, save (Tasks 5-7)
  })
  ```
- Add import at top of `routes/recipes.js`:
  ```js
  import { extractFromUrl } from '../lib/recipe-extractor.js'
  ```

**Verify:**
- Run: `npx vitest run tests/recipes-extract.test.js`
- Expected: YouTube stub and URL validation tests pass; happy path tests still fail (no 201 yet)

**Commit:** `feat: add POST /recipes/extract route stub with YouTube 422 and URL validation`

---

### Task 5: `POST /recipes/extract` — duplicate detection (409)

**Test first:**
- File: `tests/recipes-extract.test.js`
- Describe block: `POST /recipes/extract — duplicate detection`
- Tests to write (these tests use `vi.stubGlobal` to mock fetch so no real network calls):
  - `'returns 409 with error=duplicate and existingId when same URL was already saved'`
    - Pre-seed DB: `saveRecipe(db, { ...validPayload, metadata: { sourceType: 'website', sourceUrl: 'https://example.com/recipe', extractor: 'website-v1', extractedAt: new Date().toISOString() } })`
    - Mock `fetch` (in case duplicate check fails and extraction runs)
    - POST `{ url: 'https://example.com/recipe' }`
    - Assert status 409
    - Assert `body.error === 'duplicate'`
    - Assert `body.existingId === '<the slug of the seeded recipe>'`
  - `'duplicate check is case-insensitive (uppercase URL matches lowercase stored)'`
    - Seed with `sourceUrl: 'https://example.com/recipe'`
    - POST `{ url: 'HTTPS://EXAMPLE.COM/RECIPE' }`
    - Assert 409
  - `'does not return 409 for a different URL on the same domain'`
    - Seed with `sourceUrl: 'https://example.com/recipe-one'`
    - POST `{ url: 'https://example.com/recipe-two' }`
    - Assert status is not 409 (may be 422 if mock fetch returns no-recipe HTML — set up a good mock)
- Expected failure: route handler has no duplicate check yet → will try to extract instead of returning 409

**Implement:**
- File: `routes/recipes.js`
- Add duplicate check block inside the handler, after YouTube stub:
  ```js
  // Duplicate detection
  const normalizedUrl = url.toLowerCase()
  const existing = stmts.findBySourceUrl.get(normalizedUrl)
  if (existing) {
    return reply.code(409).send({ error: 'duplicate', existingId: existing.id })
  }
  ```
- The `findBySourceUrl` statement (added in Task 4) uses `lower()` on both sides:
  ```js
  "SELECT id FROM recipes WHERE lower(json_extract(metadata_json, '$.sourceUrl')) = lower(?)"
  ```
  Pass `url` (not `normalizedUrl`) — SQLite's `lower()` handles it either way, but passing `url` keeps it consistent.

**Verify:**
- Run: `npx vitest run tests/recipes-extract.test.js`
- Expected: all duplicate detection tests pass

**Commit:** `feat: add duplicate detection to POST /recipes/extract`

---

### Task 6: `POST /recipes/extract` — website extraction happy path (201)

**Test first:**
- File: `tests/recipes-extract.test.js`
- Describe block: `POST /recipes/extract — website extraction happy path`
- Tests to write:
  - `'returns 201 with correct shape on successful extraction'`
    - Stub `fetch` to return a valid schema.org JSON-LD HTML page (use `schemaHtml` fixture)
    - POST `{ url: 'https://example.com/garlic-pasta' }`
    - Assert status 201
    - Assert `body.id` is a non-empty string
    - Assert `body.title` is a non-empty string
    - Assert `body.titlu` equals `body.title`
    - Assert `body.review.status === 'accepted'`
    - Assert `body.metadata.sourceType === 'website'`
    - Assert `body.metadata.sourceUrl === 'https://example.com/garlic-pasta'`
    - Assert `body.metadata.extractor === 'website-v1'`
    - Assert `typeof body.metadata.extractedAt === 'string'`
    - Assert response does NOT include `ingredients`, `ingrediente`, `steps`, `timestamps` (the 201 shape is a summary)
  - `'saves the recipe to the database'`
    - After the 201, query DB: `db.prepare('SELECT * FROM recipes WHERE id = ?').get(body.id)` — assert row is defined
  - `'auto-detects website sourceType when not specified'`
    - POST `{ url: 'https://example.com/recipe' }` (no `sourceType`)
    - Assert 201 returned (not 422 for YouTube)
  - `'respects explicit sourceType=website'`
    - POST `{ url: 'https://example.com/recipe', sourceType: 'website' }`
    - Assert 201
- Expected failure: route has no extraction call yet

**Implement:**
- File: `routes/recipes.js`
- Complete the route handler after the duplicate check:
  ```js
  // Extract
  const extraction = await extractFromUrl(url)
  if (!extraction.ok) {
    return reply.code(422).send({ error: 'extraction_failed', message: 'Could not extract recipe from this URL.' })
  }

  // Save
  let saved
  try {
    saved = saveRecipe(db, extraction.draft)
  } catch (err) {
    if (err.message?.includes('UNIQUE constraint failed')) {
      // Slug collision (different URL, same title) — treat as extraction success but return error
      return reply.code(409).send({ error: 'duplicate', existingId: slugify(extraction.draft.title) })
    }
    throw err
  }

  // 201 response — summary shape only
  return reply.code(201).send({
    id:     saved.id,
    title:  saved.title,
    titlu:  saved.titlu,
    review: { status: saved.review.status },
    metadata: {
      sourceType:   saved.metadata.sourceType,
      sourceUrl:    saved.metadata.sourceUrl,
      extractor:    saved.metadata.extractor,
      extractedAt:  saved.metadata.extractedAt,
    },
  })
  ```
- Add import for `saveRecipe` and `slugify` from `../lib/recipes-utils.js` if not already imported (check — `rowToRecipe` is already imported, add `saveRecipe` and `slugify` to the same import statement)

**Verify:**
- Run: `npx vitest run tests/recipes-extract.test.js`
- Expected: happy path tests pass

**Commit:** `feat: complete POST /recipes/extract happy path with save and 201 response`

---

### Task 7: `POST /recipes/extract` — extraction failure paths (422) and auth (401)

**Test first:**
- File: `tests/recipes-extract.test.js`
- Describe block: `POST /recipes/extract — extraction failures`
- Tests to write:
  - `'returns 422 when fetch throws a network error'`
    - `vi.stubGlobal('fetch', async () => { throw new Error('ECONNREFUSED') })`
    - POST `{ url: 'https://example.com/recipe' }`
    - Assert status 422, `body.error === 'extraction_failed'`, `body.message === 'Could not extract recipe from this URL.'`
  - `'returns 422 when server returns non-2xx status'`
    - `vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }))`
    - Assert status 422
  - `'returns 422 when page is fetched but contains no recipe structure'`
    - `vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => '<html><body><p>blog post</p></body></html>' }))`
    - Assert status 422
- Describe block: `POST /recipes/extract — auth`
- Tests to write:
  - `'returns 401 without a valid token'`
    - Use `buildAppWithAuth(db)` (same helper as in `recipes.test.js`)
    - POST to `/recipes/extract` without Authorization header
    - Assert status 401
- Expected failure: route already handles failures after Task 6; auth test may already pass if the hook covers all routes automatically. Run to confirm.

**Implement:**
- No new production code needed for the 422 failure paths — they are handled by the `if (!extraction.ok)` branch added in Task 6.
- For the auth test: no new code needed — the existing `onRequest` hook in `index.js` / `buildAppWithAuth` test helper covers all routes including the new one.
- If Fastify schema rejects `url: 'not-a-url'` automatically via `format: 'uri'`, this overlaps with Task 4's manual `new URL(url)` check. Do NOT add `format: 'uri'` to the schema — Fastify 5 does not enable AJV format validation by default and the spec says return `400` with `error: "invalid_request"`, which requires the manual check.

**Verify:**
- Run: `npx vitest run tests/recipes-extract.test.js`
- Expected: all tests in the file pass
- Run: `npm test`
- Expected: full test suite passes (no regressions in `tests/recipes.test.js`)

**Commit:** `feat: add extraction failure and auth tests for POST /recipes/extract`

---

## Gotchas

### Mocking fetch in Vitest

The project uses Node.js 22's global `fetch`. In Vitest, mock it per-test with:
```js
import { vi, afterEach } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
})

// Inside a test:
vi.stubGlobal('fetch', async () => ({
  ok: true,
  text: async () => schemaHtml,
}))
```
This approach stubs the global before calling `extractFromUrl` and restores it in `afterEach`. Do NOT use `vi.mock('../lib/recipe-extractor.js')` for route tests — the route calls `extractFromUrl` which calls the real `fetch` global, so stubbing `fetch` is the correct level.

For tests that need to assert `fetch` was NOT called, assign the stub to a variable and check `fetchSpy.mock.calls.length === 0`:
```js
const fetchSpy = vi.fn()
vi.stubGlobal('fetch', fetchSpy)
// ... make request ...
expect(fetchSpy).not.toHaveBeenCalled()
```

### ESM import of recipe-extractor in route tests

The test file builds the Fastify app using the real `routes/recipes.js` plugin (which imports `lib/recipe-extractor.js`). The `vi.stubGlobal('fetch', ...)` call must happen BEFORE the route handler runs (i.e., before `app.inject(...)`), not before the module loads.

### `parseRecipeFromHtml` unit tests — import separately

Import the extractor module directly for unit tests:
```js
import { parseRecipeFromHtml, extractFromUrl } from '../lib/recipe-extractor.js'
```
These tests do NOT need a Fastify app or a database.

### `buildAppWithAuth` helper — reuse pattern from recipes.test.js

Copy the `buildApp` and `buildAppWithAuth` helpers verbatim into `tests/recipes-extract.test.js` — they use in-memory SQLite and register `routes/recipes.js`. The `beforeEach`/`afterEach` structure should match.

### `saveRecipe` throws on UNIQUE constraint for duplicate slug (not duplicate URL)

`saveRecipe` uses `slugify(title)` as the primary key. Two different URLs that produce the same slug (e.g., "Garlic Pasta" and "garlic pasta") will conflict. The route handler must catch this error and handle it appropriately. The spec does not define this edge case — the plan treats it as a 409 with the slug as `existingId` (see Task 6 implementation).

### Route registration order in `routes/recipes.js`

`POST /recipes/extract` must be registered BEFORE `GET /recipes/:id` to avoid Fastify matching `extract` as an `:id` param. The existing file already registers `GET /recipes/by-ingredients` before `GET /recipes/:id` for the same reason — follow the same pattern.

### `json_extract` in SQLite

Node 22 ships with SQLite 3.45.x, which supports `json_extract`. The prepared statement:
```js
"SELECT id FROM recipes WHERE lower(json_extract(metadata_json, '$.sourceUrl')) = lower(?)"
```
is safe to use. Do not use `LIKE '%"sourceUrl":"<url>"%'` string matching — it is brittle and can produce false positives.

### The `extractor` field value

The spec says `metadata.extractor = "website-v1"`. The reference script uses `"schema-org"` or `"html-fallback"`. The plan's `buildDraft` always sets `"website-v1"`. This is intentional — the spec overrides the reference.

### `review` field in `saveRecipe`

`saveRecipe` defaults `review` to `{ status: 'draft', lowConfidenceFields: [] }` if not provided. The extraction draft must explicitly set `review: { status: 'accepted', lowConfidenceFields: [] }` so `saveRecipe` persists `accepted`, not `draft`.

### HTML fixture strings in tests

Define fixture HTML as `const` strings at the describe-block level (or at module level), not inline per-test, so they can be reused across multiple test cases in the same describe block.

---

## 201 Response Shape

```json
{
  "id": "garlic-pasta",
  "title": "Garlic Pasta",
  "titlu": "Garlic Pasta",
  "review": { "status": "accepted" },
  "metadata": {
    "sourceType": "website",
    "sourceUrl": "https://example.com/garlic-pasta",
    "extractor": "website-v1",
    "extractedAt": "2026-03-28T10:00:00.000Z"
  }
}
```

The 201 body does NOT include `ingredients`, `ingrediente`, `steps`, or `timestamps`. Add the `201` response schema in the Fastify route schema accordingly.

---

## Notes for Implementer

- All imports must use ESM syntax with explicit `.js` extensions (`import ... from '../lib/recipe-extractor.js'`).
- Define prepared statements at the plugin top level (in the `stmts` object), not inside the handler function. Add `findBySourceUrl` alongside the existing statements.
- The `stmts` object is defined inside the plugin function body (not at module level) because it needs `db` — this is the existing pattern in `routes/recipes.js`.
- Do not add any new npm dependencies. The built-in `AbortController`, `URL`, and `fetch` globals are all available in Node 22.
- The `normalizeText` function in `lib/recipe-extractor.js` is the same as in the reference script: `String(s).replace(/\s+/g, ' ').trim()`.
- `stripHtmlTags` removes all `<...>` tags then normalizes whitespace: `normalizeText(html.replace(/<[^>]+>/g, ' '))`.
- When porting regex patterns from the CommonJS reference script, check that they work with ESM string literals — no changes needed, regex syntax is the same.
- The test file is named `tests/recipes-extract.test.js` — not `tests/recipes.extract.test.js`.
