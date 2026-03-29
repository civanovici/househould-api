import { logExtractEvent, summarizeDraft, summarizeError } from './extract-logging.js'

function normalizeText(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim()
}

function stripHtmlTags(html) {
  return normalizeText((html ?? '').replace(/<[^>]+>/g, ' '))
}

function isRecipeNode(node) {
  const t = node?.['@type']
  if (Array.isArray(t)) return t.includes('Recipe')
  return t === 'Recipe'
}

function parseJsonLdRecipes(html) {
  const matches = [...(html ?? '').matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
  const recipes = []
  for (const m of matches) {
    const raw = m[1]?.trim()
    if (!raw) continue
    let parsed
    try { parsed = JSON.parse(raw) } catch { continue }
    const arr = Array.isArray(parsed) ? parsed : [parsed]
    for (const node of arr) {
      if (!node || typeof node !== 'object') continue
      if (node['@graph'] && Array.isArray(node['@graph'])) {
        for (const g of node['@graph']) {
          if (isRecipeNode(g)) recipes.push(g)
        }
      }
      if (isRecipeNode(node)) recipes.push(node)
    }
  }
  return recipes
}

function stepsFromSchema(recipe) {
  const instructions = recipe?.recipeInstructions
  if (!instructions) return []
  if (typeof instructions === 'string') {
    return instructions.split(/\n+|\.(?=\s+[A-Z0-9])/).map(normalizeText).filter(Boolean)
  }
  if (Array.isArray(instructions)) {
    return instructions
      .map(x => {
        if (!x) return null
        if (typeof x === 'string') return normalizeText(x)
        if (typeof x === 'object') return normalizeText(x.text || x.name || '')
        return null
      })
      .filter(Boolean)
  }
  return []
}

function buildDraft({ title, ingredients, steps, sourceUrl }) {
  const normalized = normalizeText(title)
  const normalizedIngredients = (ingredients || []).map(normalizeText).filter(Boolean)
  return {
    title: normalized,
    titlu: normalized,
    ingredients: normalizedIngredients,
    ingrediente: normalizedIngredients,
    steps: (steps || []).map(normalizeText).filter(Boolean),
    metadata: {
      sourceType: 'website',
      sourceUrl,
      extractor: 'website-v1',
      extractedAt: new Date().toISOString(),
    },
    review: { status: 'accepted', confidence: 'medium', lowConfidenceFields: [] },
  }
}

function validateDraft(draft) {
  const missing = []
  if (!draft?.title) missing.push('title')
  if (!draft?.titlu) missing.push('titlu')
  if (!Array.isArray(draft?.ingredients) || draft.ingredients.length < 1) missing.push('ingredients')
  if (!Array.isArray(draft?.ingrediente) || draft.ingrediente.length < 1) missing.push('ingrediente')
  if (!Array.isArray(draft?.steps) || draft.steps.length < 1) missing.push('steps')
  if (!draft?.metadata?.sourceUrl) missing.push('metadata.sourceUrl')

  if (missing.length) {
    return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Required recipe fields missing', missing } }
  }
  return { ok: true, draft }
}

function extractViaJsonLd(html, sourceUrl) {
  const recipes = parseJsonLdRecipes(html)
  if (!recipes.length) return null
  const r = recipes[0]
  const title = normalizeText(r.name || '')
  const ingredients = Array.isArray(r.recipeIngredient)
    ? r.recipeIngredient.map(normalizeText).filter(Boolean)
    : []
  const steps = stepsFromSchema(r)
  return buildDraft({ title, ingredients, steps, sourceUrl })
}

function sanitizeForFallback(html) {
  return (html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/cookie[^<]{0,200}/gi, ' ')
    .replace(/advertisement|sponsored|newsletter/gim, ' ')
}

function extractArticleHtml(html) {
  const m = (html || '').match(/<article[^>]*>([\s\S]*?)<\/article>/i)
  return m?.[1] || html
}

function pickSection(html, patterns) {
  for (const re of patterns) {
    const m = (html || '').match(re)
    if (!m) continue
    const candidates = m.slice(1).filter(x => typeof x === 'string' && x.length > 0)
    const content = candidates.find(x => /<li|<p|<ol|<ul/i.test(x)) || candidates[candidates.length - 1]
    if (content) return content
  }
  return ''
}

function extractListItems(sectionHtml) {
  return [...(sectionHtml || '').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)]
    .map(m => stripHtmlTags(m[1]))
    .map(normalizeText)
    .filter(Boolean)
}

const MAX_STEP_BODY_CHARS = 700
const MAX_HEURISTIC_STEPS = 20

function extractIngredients(cleanHtml) {
  // Strategy 1: EasyRecipe-style itemprop
  const byItemprop = [...cleanHtml.matchAll(/<li[^>]*itemprop\s*=\s*["']?ingredients["']?[^>]*>([\s\S]*?)(?=<li|<\/ul)/gi)]
    .map(m => normalizeText(stripHtmlTags(m[1]))).filter(Boolean)
  if (byItemprop.length) return byItemprop

  // Strategy 2: section/h2 with ingredient-related class or heading
  const section = pickSection(cleanHtml, [
    /<(section|div)[^>]*class=["'][^"']*(ingredient|ingrediente)[^"']*["'][^>]*>([\s\S]*?)<\/(section|div)>/i,
    /<h2[^>]*>[\s\S]*?(Ingredients|Ingrediente)[\s\S]*?<\/h2>([\s\S]*?)(<h2|$)/i,
  ])
  const bySection = extractListItems(section)
  if (bySection.length) return bySection

  // Strategy 3: heuristic — list items containing measurement keywords
  return [...cleanHtml.matchAll(/<li[^>]*>([^<]{2,120}(g|kg|ml|l|tbsp|tsp|pcs|cup|lingura|gram)[^<]*)<\/li>/gi)]
    .map(m => normalizeText(stripHtmlTags(m[1])))
}

function extractSteps(cleanHtml) {
  // Strategy 1: RO recipe blog Pasul headings
  const byPasul = [...cleanHtml.matchAll(/<h[23][^>]*>[^<]*(Pasul\s*\d+[^<]*)<\/h[23]>([\s\S]*?)(?=<h[23]|$)/gi)]
    .map(m => {
      const heading = normalizeText(stripHtmlTags(m[1] || ''))
      const body = normalizeText(stripHtmlTags((m[2] || '').slice(0, MAX_STEP_BODY_CHARS)))
      return normalizeText(`${heading}${body ? ' - ' + body : ''}`)
    })
    .filter(Boolean)
  if (byPasul.length) return byPasul

  // Strategy 2: section/h2 with instruction-related class or heading
  const section = pickSection(cleanHtml, [
    /<(section|div)[^>]*class=["'][^"']*(instruction|method|preparare|steps)[^"']*["'][^>]*>([\s\S]*?)<\/(section|div)>/i,
    /<h2[^>]*>[\s\S]*?(Instructions|Method|Mod de preparare|Preparation|Preparare)[\s\S]*?<\/h2>([\s\S]*?)(<h2|$)/i,
  ])
  const bySection = extractListItems(section)
  if (bySection.length) return bySection

  // Strategy 3: heuristic — prose/list blocks containing cooking verbs
  return [...cleanHtml.matchAll(/<(p|li)[^>]*>([^<]{20,320})<\/(p|li)>/gi)]
    .map(m => normalizeText(stripHtmlTags(m[2])))
    .filter(x => /mix|cook|boil|add|stir|bake|fry|saute|toc|fierbe|adauga|gateste|coace|pasul/i.test(x))
    .slice(0, MAX_HEURISTIC_STEPS)
}

function extractViaHtmlFallback(html, sourceUrl) {
  const articleHtml = extractArticleHtml(html)
  const clean = sanitizeForFallback(articleHtml)
  const titleMatch = clean.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || (html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const title = normalizeText(stripHtmlTags(titleMatch?.[1] || ''))
  return buildDraft({ title, ingredients: extractIngredients(clean), steps: extractSteps(clean), sourceUrl })
}

/**
 * Parse a recipe from raw HTML. Tries JSON-LD first, falls back to HTML heuristics.
 * Pure function — no network calls.
 *
 * @param {string} html        Raw HTML string.
 * @param {string} sourceUrl   The URL the HTML was fetched from (stored in metadata).
 * @returns {{ ok: true, draft: object } | { ok: false, error: { code: string, message: string, missing?: string[] } }}
 */
export function parseRecipeFromHtml(html, sourceUrl, options = {}) {
  const logger = options.logger
  const schema = extractViaJsonLd(html, sourceUrl)
  logExtractEvent(logger, 'info', 'recipes.extract.website.parse_jsonld', {
    found: Boolean(schema),
  }, schema ? 'website json-ld candidate found' : 'website json-ld candidate missing')
  if (schema) {
    const result = validateDraft(schema)
    if (result.ok) {
      logExtractEvent(logger, 'info', 'recipes.extract.website.draft_ok', {
        path: 'jsonld',
        ...summarizeDraft(result.draft),
      }, 'website draft accepted from json-ld')
      return result
    }
    logExtractEvent(logger, 'warn', 'recipes.extract.website.validation_failed', {
      path: 'jsonld',
      ...summarizeError(result.error),
      missing: result.error?.missing ?? [],
    }, 'website json-ld draft validation failed')
  }
  logExtractEvent(logger, 'info', 'recipes.extract.website.parse_fallback', {}, 'website fallback parser selected')
  const fallback = extractViaHtmlFallback(html, sourceUrl)
  const result = validateDraft(fallback)
  if (result.ok) {
    logExtractEvent(logger, 'info', 'recipes.extract.website.draft_ok', {
      path: 'fallback',
      ...summarizeDraft(result.draft),
    }, 'website draft accepted from fallback parser')
  } else {
    logExtractEvent(logger, 'warn', 'recipes.extract.website.validation_failed', {
      path: 'fallback',
      ...summarizeError(result.error),
      missing: result.error?.missing ?? [],
    }, 'website fallback draft validation failed')
  }
  return result
}

/**
 * Fetch a URL and extract a recipe from the HTML response.
 * Uses the Node 22 global `fetch` with a 10-second AbortController timeout.
 *
 * @param {string} url
 * @returns {Promise<{ ok: true, draft: object } | { ok: false, error: object }>}
 */
const MAX_HTML_BYTES = 5 * 1024 * 1024 // 5 MB

export async function extractFromUrl(url, options = {}) {
  const logger = options.logger
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)
  try {
    logExtractEvent(logger, 'info', 'recipes.extract.website.fetch_start', {
      url,
    }, 'website fetch started')
    const res = await fetch(url, { signal: controller.signal })
    const contentLength = parseInt(res.headers?.get?.('content-length') || '0', 10)
    logExtractEvent(logger, 'info', 'recipes.extract.website.fetch_done', {
      url,
      status: res.status,
      contentType: res.headers?.get?.('content-type') ?? null,
      contentLength,
    }, 'website fetch completed')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    if (contentLength > MAX_HTML_BYTES) throw new Error('Response too large')
    const html = await res.text()
    if (html.length > MAX_HTML_BYTES) throw new Error('Response too large')
    return parseRecipeFromHtml(html, url, { logger })
  } catch (err) {
    logExtractEvent(logger, 'warn', 'recipes.extract.website.fetch_failed', {
      url,
      ...summarizeError(err),
    }, 'website fetch failed')
    return { ok: false, error: { code: 'FETCH_ERROR', message: String(err.message || err) } }
  } finally {
    clearTimeout(timeout)
  }
}
