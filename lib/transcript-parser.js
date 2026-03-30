// ---------------------------------------------------------------------------
// Unit keywords used for ingredient scoring
// ---------------------------------------------------------------------------

const UNIT_PATTERN = /\b(g|kg|ml|l|cup|cups|tbsp|tsp|pcs|clove|cloves|slice|slices|pinch|handful)\b/i

const NUMBER_OR_FRACTION = /^(\d+([/.]\d+)?|\d+\s+\d+\/\d+)/
const TITLE_PREFIX_RE = /^(let me show you how to make|how to make|make)\s+(an?\s+|the\s+)?/i
const TITLE_SUFFIX_RE = /[.!?]+$/
const SPLIT_INGREDIENT_RE = /\s*,\s*/i
const STOPWORDS = new Set(['and', 'or', 'with', 'the', 'a', 'an', 'to', 'your', 'good'])

// Cooking verbs for step scoring (English + Romanian)
const COOKING_VERBS = /\b(mix|cook|boil|add|stir|bake|fry|heat|pour|chop|dice|season|simmer|grill|roast|steam|blend|mince|peel|slice|drain|rinse|combine|place|put|remove|serve|assemble|prepare|spread|cover|let|rest|whisk|beat|fold|sauté|saute|toss|coat|transfer|reduce|cool|reheat|amesteca|fierbe|adauga|coace|toca|prajeste|prajesti|gateste|gatesti|fierbere|taiati|taie|incalzeste|incalzesti|umple|umpleti)\b/i

// ---------------------------------------------------------------------------
// Line classifiers
// ---------------------------------------------------------------------------

function isIngredient(line) {
  // Has number/fraction AND a measurement unit
  if (/\d/.test(line) && UNIT_PATTERN.test(line)) return true
  // Starts with a number or fraction (quantity without explicit unit, e.g. "2 eggs", "1 lemon")
  // but NOT a numbered step format like "1. Do something" or "1) Do something"
  if (NUMBER_OR_FRACTION.test(line.trim()) && !/^\d+[.)]\s/.test(line.trim())) return true
  return false
}

function isStep(line) {
  // Numbered step: starts with digit followed by . or )
  if (/^\d+[.)]\s/.test(line.trim())) return true
  return COOKING_VERBS.test(line)
}

function normalizeWhitespace(line) {
  return line.replace(/\s+/g, ' ').trim()
}

function titleCase(text) {
  return text
    .split(/\s+/)
    .map((part) => part ? `${part[0].toUpperCase()}${part.slice(1)}` : part)
    .join(' ')
}

function extractTitleCandidate(lines) {
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const withoutPrefix = trimmed.replace(TITLE_PREFIX_RE, '').trim()
    const conversational = withoutPrefix.replace(TITLE_SUFFIX_RE, '').trim()
    if (conversational && withoutPrefix !== trimmed) {
      return titleCase(conversational)
    }
    if (!isIngredient(trimmed) && !isStep(trimmed) && trimmed.length < 80) {
      return trimmed
    }
  }
  return null
}

function cleanIngredientToken(token) {
  return normalizeWhitespace(token)
    .replace(/^(and|with)\s+/i, '')
    .replace(/^[,.-]+|[,.-]+$/g, '')
}

function looksLikeIngredientToken(token) {
  if (!token) return false
  if (STOPWORDS.has(token.toLowerCase())) return false
  if (COOKING_VERBS.test(token)) return false
  return /[a-z]/i.test(token)
}

function extractIngredientsFromNarration(lines) {
  const ingredients = []

  for (const line of lines) {
    if (isIngredient(line)) continue
    if (isStep(line) && !/,/.test(line)) continue
    if (!/,/.test(line)) continue

    const tokens = line
      .split(SPLIT_INGREDIENT_RE)
      .map(cleanIngredientToken)
      .filter(looksLikeIngredientToken)

    if (tokens.length >= 3) {
      ingredients.push(...tokens)
    }
  }

  return [...new Set(ingredients)]
}

function quantifySignals(ingredients) {
  return ingredients.filter((line) => /\d/.test(line)).length
}

function confidenceFromScore(score) {
  if (score >= 0.8) return 'high'
  if (score >= 0.65) return 'medium'
  return 'low'
}

export function evaluateTranscriptToRecipeDraft(text, sourceUrl, extractor) {
  if (!text || !text.trim()) {
    return {
      ok: false,
      accepted: false,
      salvageable: false,
      score: 0,
      draft: null,
      signals: {
        titleFound: false,
        ingredientCount: 0,
        quantifiedIngredients: 0,
        stepCount: 0,
        proseIngredients: 0,
      },
      rejectReasons: ['empty_text'],
    }
  }

  const lines = text
    .split('\n')
    .map(normalizeWhitespace)
    .filter(Boolean)

  if (lines.length === 0) {
    return {
      ok: false,
      accepted: false,
      salvageable: false,
      score: 0,
      draft: null,
      signals: {
        titleFound: false,
        ingredientCount: 0,
        quantifiedIngredients: 0,
        stepCount: 0,
        proseIngredients: 0,
      },
      rejectReasons: ['empty_text'],
    }
  }

  const title = extractTitleCandidate(lines)
  const explicitIngredients = []
  const steps = []

  for (const line of lines) {
    const ingredient = isIngredient(line)
    const step = isStep(line)

    if (ingredient) {
      explicitIngredients.push(line)
    } else if (step) {
      steps.push(line)
    }
  }

  const proseIngredients = extractIngredientsFromNarration(lines)
  const ingredients = explicitIngredients.length ? explicitIngredients : proseIngredients
  const quantifiedIngredients = quantifySignals(explicitIngredients)

  const signals = {
    titleFound: Boolean(title),
    ingredientCount: ingredients.length,
    quantifiedIngredients,
    stepCount: steps.length,
    proseIngredients: proseIngredients.length,
  }

  const rejectReasons = []
  if (!title) rejectReasons.push('missing_title')
  if (ingredients.length < 1) rejectReasons.push('missing_ingredients')
  if (steps.length < 1) rejectReasons.push('missing_steps')

  const accepted = Boolean(title) && ingredients.length >= 1 && steps.length >= 1
  const salvageable = Boolean(title) || steps.length > 0 || ingredients.length > 0
  const score = Math.min(1, (
    (title ? 0.25 : 0) +
    Math.min(0.35, ingredients.length * 0.05) +
    Math.min(0.25, steps.length * 0.08) +
    (quantifiedIngredients > 0 ? 0.15 : 0)
  ))

  if (!accepted) {
    return {
      ok: false,
      accepted: false,
      salvageable,
      score,
      draft: null,
      signals,
      rejectReasons,
    }
  }

  const lowConfidenceFields = []
  if (quantifiedIngredients === 0) lowConfidenceFields.push('ingredients')

  const draft = {
    title,
    titlu: title,
    ingredients,
    ingrediente: ingredients,
    steps,
    metadata: {
      sourceType: 'video',
      sourceUrl,
      extractor,
      extractedAt: new Date().toISOString(),
    },
    review: {
      status: 'accepted',
      confidence: lowConfidenceFields.length ? 'low' : confidenceFromScore(score),
      lowConfidenceFields,
    },
  }

  return {
    ok: true,
    accepted: true,
    salvageable: true,
    score,
    draft,
    signals,
    rejectReasons: lowConfidenceFields.length ? ['missing_quantities'] : [],
    evaluation: {
      accepted: true,
      score,
      signals,
      rejectReasons: lowConfidenceFields.length ? ['missing_quantities'] : [],
    },
  }
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

/**
 * Convert transcript text to a recipe draft.
 *
 * @param {string} text       - raw transcript text
 * @param {string} sourceUrl  - original video URL
 * @param {string} extractor  - extractor identifier string
 * @returns {{ ok: true, draft: object } | { ok: false }}
 */
export function transcriptToRecipeDraft(text, sourceUrl, extractor) {
  return evaluateTranscriptToRecipeDraft(text, sourceUrl, extractor)
}
