// ---------------------------------------------------------------------------
// Unit keywords used for ingredient scoring
// ---------------------------------------------------------------------------

const UNIT_PATTERN = /\b(g|kg|ml|l|cup|cups|tbsp|tsp|pcs|clove|cloves|slice|slices|pinch|handful)\b/i

const NUMBER_OR_FRACTION = /^(\d+([/.]\d+)?|\d+\s+\d+\/\d+)/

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
  if (!text || !text.trim()) return { ok: false }

  // Split into non-empty lines, normalize whitespace
  const lines = text
    .split('\n')
    .map(l => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

  if (lines.length === 0) return { ok: false }

  const ingredients = []
  const steps = []
  let title = null

  for (const line of lines) {
    const ingredient = isIngredient(line)
    const step = isStep(line)

    if (ingredient) {
      ingredients.push(line)
    } else if (step) {
      steps.push(line)
    } else {
      // Title candidate: short line, not ingredient/step, near top of text
      if (title === null && line.length < 80) {
        title = line
      }
    }
  }

  if (!title || ingredients.length < 1 || steps.length < 1) {
    return { ok: false }
  }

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
      confidence: 'low',
      lowConfidenceFields: [],
    },
  }

  return { ok: true, draft }
}
