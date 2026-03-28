import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'
import recipesRoutes from '../routes/recipes.js'
import { saveRecipe } from '../lib/recipes-utils.js'

// Dynamic import so unit-test describe blocks fail meaningfully per test
// rather than preventing the entire module from loading.
let parseRecipeFromHtml, extractFromUrl
try {
  const mod = await import('../lib/recipe-extractor.js')
  parseRecipeFromHtml = mod.parseRecipeFromHtml
  extractFromUrl = mod.extractFromUrl
} catch {
  // Module does not exist yet — unit tests will throw when calling undefined
  parseRecipeFromHtml = undefined
  extractFromUrl = undefined
}

// ---------------------------------------------------------------------------
// HTML Fixtures
// ---------------------------------------------------------------------------

const schemaHtml = `
<html><head></head><body>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Recipe",
  "name": "Garlic Pasta",
  "recipeIngredient": ["200 g pasta", "2 cloves garlic"],
  "recipeInstructions": [
    { "@type": "HowToStep", "text": "Boil pasta." },
    { "@type": "HowToStep", "text": "Saute garlic." }
  ]
}
</script>
</body></html>
`

const schemaHtmlWithGraph = `
<html><head></head><body>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebPage", "name": "My Site" },
    {
      "@type": "Recipe",
      "name": "Soup",
      "recipeIngredient": ["water"],
      "recipeInstructions": "Boil water."
    }
  ]
}
</script>
</body></html>
`

const schemaHtmlInstructionsString = `
<html><head></head><body>
<script type="application/ld+json">
{
  "@type": "Recipe",
  "name": "Simple Dish",
  "recipeIngredient": ["flour", "water"],
  "recipeInstructions": "Step one.\\nStep two."
}
</script>
</body></html>
`

const schemaHtmlTypeArray = `
<html><head></head><body>
<script type="application/ld+json">
{
  "@type": ["Thing", "Recipe"],
  "name": "Multi-Type Dish",
  "recipeIngredient": ["salt"],
  "recipeInstructions": [{ "@type": "HowToStep", "text": "Add salt." }]
}
</script>
</body></html>
`

const schemaHtmlWhitespacePadded = `
<html><head></head><body>
<script type="application/ld+json">
{
  "@type": "Recipe",
  "name": "  Padded Dish  ",
  "recipeIngredient": ["  200 g pasta  ", "  2 cloves garlic  "],
  "recipeInstructions": [{ "@type": "HowToStep", "text": "  Boil pasta.  " }]
}
</script>
</body></html>
`

const fallbackHtml = `
<html><head><title>Tomato Pasta</title></head><body>
<h1>Tomato Pasta</h1>
<section class="ingredients">
  <ul>
    <li>200 g pasta</li>
    <li>2 tomatoes</li>
  </ul>
</section>
<section class="instructions">
  <ol>
    <li>Boil pasta</li>
    <li>Add tomatoes</li>
  </ol>
</section>
</body></html>
`

const fallbackHtmlWithNoise = `
<html><head><title>Clean Recipe</title></head><body>
<nav>Subscribe now! ads advertisements</nav>
<footer>Newsletter signup footer content</footer>
<script>var x = 1;</script>
<style>.foo { color: red; }</style>
<h1>Clean Recipe</h1>
<section class="ingredients">
  <ul>
    <li>300 g rice</li>
    <li>1 onion</li>
  </ul>
</section>
<section class="instructions">
  <ol>
    <li>Cook rice.</li>
    <li>Fry onion.</li>
  </ol>
</section>
</body></html>
`

const fallbackHtmlItemprop = `
<html><head><title>Beef Stew</title></head><body>
<h1>Beef Stew</h1>
<ul>
  <li itemprop="ingredients">350 g beef</li>
  <li itemprop="ingredients">1 onion</li>
</ul>
<section class="instructions">
  <ol>
    <li>Brown the beef.</li>
    <li>Add onion and cook.</li>
  </ol>
</section>
</body></html>
`

const fallbackHtmlPasulSteps = `
<html><head><title>Romanian Dish</title></head><body>
<h1>Romanian Dish</h1>
<section class="ingredients">
  <ul>
    <li>500 g pork</li>
    <li>2 carrots</li>
  </ul>
</section>
<h3>Pasul 1 - tocarea carnii</h3>
<p>Tocati carnea fin.</p>
<h3>Pasul 2</h3>
<p>Adaugati legumele.</p>
</body></html>
`

const fallbackHtmlUnitMeasure = `
<html><head><title>Heuristic Dish</title></head><body>
<h1>Heuristic Dish</h1>
<ul>
  <li>200 g chicken breast</li>
</ul>
<section class="instructions">
  <ol>
    <li>Cook the chicken.</li>
  </ol>
</section>
</body></html>
`

const noRecipeHtml = `
<html><body>
<h1>Just a blog</h1>
<p>No recipe here, just some text content.</p>
</body></html>
`

// ---------------------------------------------------------------------------
// App helpers (mirrored from recipes.test.js)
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

const extractionValidPayload = {
  title: 'Garlic Pasta',
  titlu: 'Garlic Pasta',
  ingredients: ['200 g pasta', '2 cloves garlic'],
  ingrediente: ['200 g pasta', '2 cloves garlic'],
  steps: ['Boil pasta.', 'Saute garlic.'],
  metadata: {
    sourceType: 'website',
    sourceUrl: 'https://example.com/garlic-pasta',
    extractor: 'website-v1',
    extractedAt: new Date().toISOString(),
  },
  review: { status: 'accepted', lowConfidenceFields: [] },
}

// ---------------------------------------------------------------------------
// Module-level state for route tests
// ---------------------------------------------------------------------------

let app, db

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  app = await buildApp(db)
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await app.close()
  db.close()
})

// ---------------------------------------------------------------------------
// parseRecipeFromHtml — JSON-LD
// ---------------------------------------------------------------------------

describe('parseRecipeFromHtml — JSON-LD', () => {
  it('extracts title, ingredients, and steps from a valid schema.org Recipe JSON-LD block', () => {
    const result = parseRecipeFromHtml(schemaHtml, 'https://example.com/test')

    expect(result.ok).toBe(true)
    expect(result.draft.title).toBe('Garlic Pasta')
    expect(result.draft.titlu).toBe('Garlic Pasta')
    expect(result.draft.ingredients).toEqual(['200 g pasta', '2 cloves garlic'])
    expect(result.draft.ingrediente).toEqual(['200 g pasta', '2 cloves garlic'])
    expect(result.draft.steps).toEqual(['Boil pasta.', 'Saute garlic.'])
    expect(result.draft.metadata.sourceType).toBe('website')
    expect(result.draft.metadata.sourceUrl).toBe('https://example.com/test')
    expect(result.draft.metadata.extractor).toBe('website-v1')
    expect(typeof result.draft.metadata.extractedAt).toBe('string')
    expect(result.draft.review.status).toBe('accepted')
    expect(result.draft.review.lowConfidenceFields).toEqual([])
  })

  it('handles JSON-LD embedded inside @graph array', () => {
    const result = parseRecipeFromHtml(schemaHtmlWithGraph, 'https://example.com/soup')

    expect(result.ok).toBe(true)
    expect(result.draft.title).toBe('Soup')
  })

  it('handles recipeInstructions as plain string (splits on newlines/sentences)', () => {
    const result = parseRecipeFromHtml(schemaHtmlInstructionsString, 'https://example.com/simple')

    expect(result.ok).toBe(true)
    expect(Array.isArray(result.draft.steps)).toBe(true)
    expect(result.draft.steps.length).toBeGreaterThanOrEqual(2)
  })

  it('handles @type as an array containing Recipe', () => {
    const result = parseRecipeFromHtml(schemaHtmlTypeArray, 'https://example.com/multi-type')

    expect(result.ok).toBe(true)
    expect(result.draft.title).toBe('Multi-Type Dish')
  })

  it('trims whitespace from extracted strings', () => {
    const result = parseRecipeFromHtml(schemaHtmlWhitespacePadded, 'https://example.com/padded')

    expect(result.ok).toBe(true)
    expect(result.draft.ingredients[0]).toBe('200 g pasta')
    expect(result.draft.ingredients[1]).toBe('2 cloves garlic')
    expect(result.draft.title).toBe('Padded Dish')
  })
})

// ---------------------------------------------------------------------------
// parseRecipeFromHtml — HTML fallback
// ---------------------------------------------------------------------------

describe('parseRecipeFromHtml — HTML fallback', () => {
  it('falls back to HTML heuristics when no JSON-LD block is present', () => {
    const result = parseRecipeFromHtml(fallbackHtml, 'https://example.com/tomato-pasta')

    expect(result.ok).toBe(true)
    expect(result.draft.title).toBeTruthy()
    expect(result.draft.ingredients.length).toBe(2)
    expect(result.draft.steps.length).toBe(2)
    expect(result.draft.metadata.extractor).toBe('website-v1')
  })

  it('strips script, style, nav, footer noise before extracting', () => {
    const result = parseRecipeFromHtml(fallbackHtmlWithNoise, 'https://example.com/clean')

    expect(result.ok).toBe(true)
    const allText = [
      result.draft.title,
      ...result.draft.ingredients,
      ...result.draft.steps,
    ].join(' ')
    expect(allText).not.toMatch(/Subscribe now|Newsletter|advertisements|footer content/)
    expect(allText).not.toMatch(/<nav|<footer|<script|<style/)
  })

  it('extracts ingredients using itemprop=ingredients (EasyRecipe-style)', () => {
    const result = parseRecipeFromHtml(fallbackHtmlItemprop, 'https://example.com/beef-stew')

    expect(result.ok).toBe(true)
    expect(result.draft.ingredients.length).toBeGreaterThanOrEqual(2)
  })

  it('extracts steps from Pasul headings (Romanian recipe blog pattern)', () => {
    const result = parseRecipeFromHtml(fallbackHtmlPasulSteps, 'https://example.com/romanian')

    expect(result.ok).toBe(true)
    expect(result.draft.steps.length).toBe(2)
    expect(result.draft.steps[0]).toMatch(/Pasul 1/i)
  })

  it('falls back to unit-measure heuristic for ingredients', () => {
    const result = parseRecipeFromHtml(fallbackHtmlUnitMeasure, 'https://example.com/heuristic')

    expect(result.ok).toBe(true)
    const matched = result.draft.ingredients.some((ing) => ing.includes('g'))
    expect(matched).toBe(true)
  })

  it('returns ok=false with VALIDATION_ERROR when no recipe structure found', () => {
    const result = parseRecipeFromHtml(noRecipeHtml, 'https://example.com/blog')

    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('VALIDATION_ERROR')
    expect(Array.isArray(result.error.missing)).toBe(true)
    expect(result.error.missing).toContain('ingredients')
    expect(result.error.missing).toContain('steps')
  })
})

// ---------------------------------------------------------------------------
// extractFromUrl
// ---------------------------------------------------------------------------

describe('extractFromUrl', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fetches the URL and returns ok=true with a valid recipe draft', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))

    const result = await extractFromUrl('https://example.com/recipe')

    expect(result.ok).toBe(true)
    expect(typeof result.draft.title).toBe('string')
    expect(result.draft.title.length).toBeGreaterThan(0)
  })

  it('returns ok=false with FETCH_ERROR when fetch throws a network error', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('Network failure')
    })

    const result = await extractFromUrl('https://example.com/recipe')

    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('FETCH_ERROR')
  })

  it('returns ok=false with FETCH_ERROR when response is non-2xx', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: false,
      status: 404,
    }))

    const result = await extractFromUrl('https://example.com/recipe')

    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('FETCH_ERROR')
  })

  it('returns ok=false when page has no recipe structure', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => '<html><body><p>just a blog</p></body></html>',
    }))

    const result = await extractFromUrl('https://example.com/recipe')

    expect(result.ok).toBe(false)
  })

  it('passes a 10-second AbortSignal to fetch', async () => {
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))
    vi.stubGlobal('fetch', fetchSpy)

    await extractFromUrl('https://example.com/recipe')

    expect(fetchSpy).toHaveBeenCalledOnce()
    const [_url, options] = fetchSpy.mock.calls[0]
    expect(options).toBeDefined()
    expect(options.signal).toBeInstanceOf(AbortSignal)
  })
})

// ---------------------------------------------------------------------------
// POST /recipes/extract — YouTube stub
// ---------------------------------------------------------------------------

describe('POST /recipes/extract — YouTube stub', () => {
  it('returns 422 with error=extraction_failed for a youtube.com URL', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://www.youtube.com/watch?v=abc123' },
    })

    expect(res.statusCode).toBe(422)
    const body = res.json()
    expect(body.error).toBe('extraction_failed')
    expect(body.message).toBe('YouTube extraction is not yet supported.')
  })

  it('returns 422 for a youtu.be short URL', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://youtu.be/abc123' },
    })

    expect(res.statusCode).toBe(422)
  })

  it('does not call fetch when sourceType is youtube (auto-detected)', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://www.youtube.com/watch?v=abc123' },
    })

    // Route must exist (not 404) and fetch must not be called
    expect(res.statusCode).not.toBe(404)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns 422 when sourceType is explicitly set to "youtube"', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe', sourceType: 'youtube' },
    })

    expect(res.statusCode).toBe(422)
    expect(res.json().error).toBe('extraction_failed')
    expect(res.json().message).toBe('YouTube extraction is not yet supported.')
  })

  it('returns 400 with error=invalid_request when url is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: {},
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe('invalid_request')
  })

  it('returns 400 with error=invalid_request when url is not a valid URL', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'not-a-url' },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe('invalid_request')
  })
})

// ---------------------------------------------------------------------------
// POST /recipes/extract — duplicate detection
// ---------------------------------------------------------------------------

describe('POST /recipes/extract — duplicate detection', () => {
  it('returns 409 with error=duplicate and existingId when same URL was already saved', async () => {
    const savedRecipe = saveRecipe(db, {
      ...extractionValidPayload,
      metadata: {
        sourceType: 'website',
        sourceUrl: 'https://example.com/recipe',
        extractor: 'website-v1',
        extractedAt: new Date().toISOString(),
      },
    })

    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe' },
    })

    expect(res.statusCode).toBe(409)
    const body = res.json()
    expect(body.error).toBe('duplicate')
    expect(body.existingId).toBe(savedRecipe.id)
  })

  it('duplicate check is case-insensitive (uppercase URL matches lowercase stored)', async () => {
    saveRecipe(db, {
      ...extractionValidPayload,
      metadata: {
        sourceType: 'website',
        sourceUrl: 'https://example.com/recipe',
        extractor: 'website-v1',
        extractedAt: new Date().toISOString(),
      },
    })

    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'HTTPS://EXAMPLE.COM/RECIPE' },
    })

    expect(res.statusCode).toBe(409)
  })

  it('does not return 409 for a different URL on the same domain', async () => {
    saveRecipe(db, {
      ...extractionValidPayload,
      title: 'Recipe One',
      titlu: 'Recipe One',
      metadata: {
        sourceType: 'website',
        sourceUrl: 'https://example.com/recipe-one',
        extractor: 'website-v1',
        extractedAt: new Date().toISOString(),
      },
    })

    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe-two' },
    })

    // Route must exist (not 404) and must not be a conflict
    expect(res.statusCode).not.toBe(404)
    expect(res.statusCode).not.toBe(409)
  })
})

// ---------------------------------------------------------------------------
// POST /recipes/extract — website extraction happy path
// ---------------------------------------------------------------------------

describe('POST /recipes/extract — website extraction happy path', () => {
  it('returns 201 with correct shape on successful extraction', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/garlic-pasta' },
    })

    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(typeof body.id).toBe('string')
    expect(body.id.length).toBeGreaterThan(0)
    expect(typeof body.title).toBe('string')
    expect(body.title.length).toBeGreaterThan(0)
    expect(body.titlu).toBe(body.title)
    expect(body.review.status).toBe('accepted')
    expect(body.metadata.sourceType).toBe('website')
    expect(body.metadata.sourceUrl).toBe('https://example.com/garlic-pasta')
    expect(body.metadata.extractor).toBe('website-v1')
    expect(typeof body.metadata.extractedAt).toBe('string')
    // Summary shape — must NOT include these fields
    expect(body).not.toHaveProperty('ingredients')
    expect(body).not.toHaveProperty('ingrediente')
    expect(body).not.toHaveProperty('steps')
    expect(body).not.toHaveProperty('timestamps')
  })

  it('saves the recipe to the database', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/garlic-pasta' },
    })

    expect(res.statusCode).toBe(201)
    const { id } = res.json()
    const row = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id)
    expect(row).toBeDefined()
  })

  it('auto-detects website sourceType when not specified', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe' },
    })

    expect(res.statusCode).toBe(201)
  })

  it('respects explicit sourceType=website', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe', sourceType: 'website' },
    })

    expect(res.statusCode).toBe(201)
  })
})

// ---------------------------------------------------------------------------
// POST /recipes/extract — extraction failures
// ---------------------------------------------------------------------------

describe('POST /recipes/extract — extraction failures', () => {
  it('returns 422 when fetch throws a network error', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('ECONNREFUSED')
    })

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe' },
    })

    expect(res.statusCode).toBe(422)
    const body = res.json()
    expect(body.error).toBe('extraction_failed')
    expect(body.message).toBe('Could not extract recipe from this URL.')
  })

  it('returns 422 when server returns non-2xx status', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: false,
      status: 404,
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe' },
    })

    expect(res.statusCode).toBe(422)
    expect(res.json().error).toBe('extraction_failed')
  })

  it('returns 422 when page is fetched but contains no recipe structure', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => '<html><body><p>blog post</p></body></html>',
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe' },
    })

    expect(res.statusCode).toBe(422)
    expect(res.json().error).toBe('extraction_failed')
  })
})

// ---------------------------------------------------------------------------
// POST /recipes/extract — auth
// ---------------------------------------------------------------------------

describe('POST /recipes/extract — auth', () => {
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

  it('returns 401 without a valid token (and 201 with a valid token)', async () => {
    const resNoAuth = await authApp.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe' },
    })
    expect(resNoAuth.statusCode).toBe(401)

    // With a valid token the route must exist and not return 401 or 404.
    // Stub fetch to avoid a real network call during this auth check.
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => schemaHtml,
    }))
    const validToken = process.env.HOUSEHOLD_TOKEN_MIRA || 'test-token-mira'
    const resAuth = await authApp.inject({
      method: 'POST',
      url: '/recipes/extract',
      headers: { authorization: `Bearer ${validToken}` },
      payload: { url: 'https://example.com/recipe-auth' },
    })
    expect(resAuth.statusCode).not.toBe(401)
    expect(resAuth.statusCode).not.toBe(404)
  })
})
