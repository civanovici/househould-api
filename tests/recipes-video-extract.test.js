import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'
import recipesRoutes from '../routes/recipes.js'
import { saveRecipe } from '../lib/recipes-utils.js'

// ---------------------------------------------------------------------------
// Mock lib/video-extractor.js
//
// vi.mock is hoisted to the top of the module by Vitest. The factory supplies
// a stub so that when routes/recipes.js (after implementation) imports
// extractFromVideo, it gets a controllable spy. The physical file does not
// exist yet — the mock factory makes the module resolvable during tests.
// ---------------------------------------------------------------------------

vi.mock('../lib/video-extractor.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    extractFromVideo: vi.fn(),
  }
})

// ---------------------------------------------------------------------------
// Import transcriptToRecipeDraft from lib/transcript-parser.js
// File does not exist yet → captured as undefined; each test calling it will
// throw "transcriptToRecipeDraft is not a function" (correct RED failure).
// ---------------------------------------------------------------------------

let transcriptToRecipeDraft
try {
  const mod = await import('../lib/transcript-parser.js')
  transcriptToRecipeDraft = mod.transcriptToRecipeDraft
} catch {
  transcriptToRecipeDraft = undefined
}

// ---------------------------------------------------------------------------
// Import parseVttText from lib/video-extractor.js
// The vi.mock factory above only exposes extractFromVideo. The real file
// (once written) must also export parseVttText. Until then the factory stub
// has no parseVttText, so it resolves to undefined → correct RED failure.
//
// We use a separate dynamic import here rather than the top-level vi.mock
// import so that we get whatever the factory currently exports.
// ---------------------------------------------------------------------------

let parseVttText
try {
  // Import the mocked module; factory stub currently has no parseVttText.
  const mod = await import('../lib/video-extractor.js')
  parseVttText = mod.parseVttText
} catch {
  parseVttText = undefined
}

// ---------------------------------------------------------------------------
// Import the mocked extractFromVideo reference for integration test assertions.
// This works because vi.mock is hoisted; the dynamic import returns the stub.
// ---------------------------------------------------------------------------

let extractFromVideo
try {
  const mod = await import('../lib/video-extractor.js')
  extractFromVideo = mod.extractFromVideo
} catch {
  extractFromVideo = undefined
}

// ---------------------------------------------------------------------------
// App helper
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

// ---------------------------------------------------------------------------
// Video draft fixture
// ---------------------------------------------------------------------------

function makeVideoDraft(overrides = {}) {
  return {
    title: overrides.title ?? 'Pasta Carbonara',
    titlu: overrides.titlu ?? 'Pasta Carbonara',
    ingredients: overrides.ingredients ?? ['200 g pasta', '100 g bacon', '2 eggs'],
    ingrediente: overrides.ingrediente ?? ['200 g pasta', '100 g bacon', '2 eggs'],
    steps: overrides.steps ?? ['Boil pasta.', 'Fry bacon.', 'Mix eggs with pasta.'],
    metadata: overrides.metadata ?? {
      sourceType: 'video',
      sourceUrl: 'https://www.youtube.com/watch?v=testid',
      extractor: 'video-captions-v1',
      extractedAt: new Date().toISOString(),
    },
    review: overrides.review ?? { status: 'accepted', confidence: 'low', lowConfidenceFields: [] },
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
  if (extractFromVideo?.mockReset) extractFromVideo.mockReset()
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await app.close()
  db.close()
})

// ===========================================================================
// Unit tests — transcriptToRecipeDraft (lib/transcript-parser.js)
// ===========================================================================

describe('transcriptToRecipeDraft — happy path', () => {
  it('returns ok=true with a valid draft when text contains ingredients and steps', () => {
    const text = [
      'Easy Garlic Chicken',
      '500 g chicken breast',
      '3 cloves garlic',
      '2 tbsp olive oil',
      'Heat the pan over medium heat.',
      'Add garlic and cook for 1 minute.',
      'Add chicken and fry until golden.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://www.youtube.com/watch?v=abc', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(typeof result.draft.title).toBe('string')
    expect(result.draft.title.length).toBeGreaterThan(0)
    expect(Array.isArray(result.draft.ingredients)).toBe(true)
    expect(result.draft.ingredients.length).toBeGreaterThanOrEqual(1)
    expect(Array.isArray(result.draft.steps)).toBe(true)
    expect(result.draft.steps.length).toBeGreaterThanOrEqual(1)
  })

  it('sets titlu equal to title', () => {
    const text = [
      'Lemon Risotto',
      '300 g arborio rice',
      '1 lemon',
      'Cook the rice in broth.',
      'Add lemon juice and stir.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.titlu).toBe(result.draft.title)
  })

  it('sets ingrediente equal to ingredients', () => {
    const text = [
      'Simple Soup',
      '2 cups water',
      '1 tsp salt',
      'Boil water.',
      'Add salt and simmer.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.ingrediente).toEqual(result.draft.ingredients)
  })
})

describe('transcriptToRecipeDraft — title extraction', () => {
  it('extracts the first short non-ingredient non-step line as the title', () => {
    const text = [
      'Creamy Tomato Pasta',
      '200 g pasta',
      '400 g tomatoes',
      'Boil the pasta.',
      'Add tomatoes and cook.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.title).toBe('Creamy Tomato Pasta')
  })

  it('returns ok=false when no title candidate is found', () => {
    // All lines are scored as ingredients or steps — no title candidate
    const text = [
      '500 g flour',
      '200 ml milk',
      '2 eggs',
      'Mix all ingredients.',
      'Bake at 180 degrees.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(false)
  })
})

describe('transcriptToRecipeDraft — metadata fields', () => {
  it('sets extractor field to "video-captions-v1" when that value is passed', () => {
    const text = [
      'Beef Stew',
      '500 g beef',
      '2 carrots',
      'Brown the beef.',
      'Add carrots and simmer.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.metadata.extractor).toBe('video-captions-v1')
  })

  it('sets extractor to "video-whisper-v1" when that value is passed', () => {
    const text = [
      'Chicken Soup',
      '1 whole chicken',
      '2 cups broth',
      'Boil the chicken.',
      'Add broth and season.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-whisper-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.metadata.extractor).toBe('video-whisper-v1')
  })

  it('sets extractor to "video-ocr-v1" when that value is passed', () => {
    const text = [
      'Fish Tacos',
      '300 g fish fillets',
      '1 cup salsa',
      'Grill the fish.',
      'Assemble tacos with salsa.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-ocr-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.metadata.extractor).toBe('video-ocr-v1')
  })

  it('sets metadata.sourceType to "video"', () => {
    const text = [
      'Rice Bowl',
      '1 cup rice',
      '100 g chicken',
      'Cook the rice.',
      'Stir in chicken.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.metadata.sourceType).toBe('video')
  })

  it('sets metadata.sourceUrl to the passed URL', () => {
    const url = 'https://www.youtube.com/watch?v=xyz123'
    const text = [
      'Fried Rice',
      '2 cups cooked rice',
      '2 eggs',
      'Heat oil in pan.',
      'Add rice and fry.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, url, 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.metadata.sourceUrl).toBe(url)
  })

  it('includes extractedAt as an ISO timestamp string in metadata', () => {
    const text = [
      'Omelette',
      '3 eggs',
      '1 tbsp butter',
      'Beat eggs.',
      'Cook in butter.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(typeof result.draft.metadata.extractedAt).toBe('string')
    expect(() => new Date(result.draft.metadata.extractedAt)).not.toThrow()
  })

  it('sets review.status to "accepted"', () => {
    const text = [
      'Pancakes',
      '200 g flour',
      '250 ml milk',
      'Mix flour and milk.',
      'Cook on griddle.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.review.status).toBe('accepted')
  })
})

describe('transcriptToRecipeDraft — ingredient recognition', () => {
  it('recognizes lines with measurement units (g, ml, tsp) as ingredients', () => {
    const text = [
      'Quick Salad',
      '100 g lettuce',
      '50 ml olive oil',
      '1 tsp vinegar',
      'Mix together.',
      'Serve immediately.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    const allIngredients = result.draft.ingredients.join(' ')
    expect(allIngredients).toMatch(/g|ml|tsp/)
  })

  it('recognizes quantities with fractions as ingredient markers', () => {
    const text = [
      'French Toast',
      '1/2 cup milk',
      '2 eggs',
      'Dip bread in egg mixture.',
      'Fry until golden.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.ingredients.length).toBeGreaterThanOrEqual(1)
  })

  it('recognizes cup, tbsp, tsp as ingredient unit markers', () => {
    const text = [
      'Smoothie',
      '1 cup yogurt',
      '2 tbsp honey',
      '1 tsp vanilla',
      'Blend all ingredients.',
      'Pour and serve.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.ingredients.length).toBeGreaterThanOrEqual(1)
  })

  it('accepts spoken ingredient lists without quantities when steps are also present', () => {
    const text = [
      'Mediterranean chopped salad',
      'Extra virgin olive oil, lemon zest and juice, dried oregano, dijon mustard, honey, salt, and pepper.',
      'Whisk it all up.',
      'Then toss in your chickpeas.',
      'Add tomatoes, cucumber, shallot, olives, and feta.',
      'Boil eggs and give it a good toss before serving.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.title).toBe('Mediterranean chopped salad')
    expect(result.draft.ingredients).toContain('Extra virgin olive oil')
    expect(result.draft.ingredients).toContain('lemon zest and juice')
    expect(result.draft.steps.length).toBeGreaterThanOrEqual(3)
    expect(result.draft.review.confidence).toBe('low')
    expect(result.draft.review.lowConfidenceFields).toContain('ingredients')
  })
})

describe('transcriptToRecipeDraft — step recognition', () => {
  it('recognizes English cooking verbs (boil, fry, cook, add) as steps', () => {
    const text = [
      'Boiled Eggs',
      '4 eggs',
      '1 tsp salt',
      'Boil water in a pot.',
      'Add eggs carefully.',
      'Cook for 10 minutes.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.steps.length).toBeGreaterThanOrEqual(2)
  })

  it('recognizes Romanian cooking verbs (amesteca, fierbe, adauga) as steps', () => {
    const text = [
      'Ciorba de pui',
      '500 g pui',
      '2 morcovi',
      'Amesteca ingredientele.',
      'Fierbe la foc mic.',
      'Adauga sare dupa gust.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.steps.length).toBeGreaterThanOrEqual(1)
  })

  it('recognizes numbered steps starting with "digit." as steps', () => {
    const text = [
      'Scrambled Eggs',
      '3 eggs',
      '1 tbsp butter',
      '1. Crack eggs into bowl.',
      '2. Heat butter in pan.',
      '3. Pour eggs into pan and stir.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(true)
    expect(result.draft.steps.length).toBeGreaterThanOrEqual(2)
  })
})

describe('transcriptToRecipeDraft — ok=false cases', () => {
  it('returns ok=false when no ingredients are found', () => {
    const text = [
      'A Cooking Video',
      'Heat the pan.',
      'Cook for ten minutes.',
      'Season to taste.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(false)
  })

  it('returns ok=false when no steps are found', () => {
    const text = [
      'Shopping List',
      '500 g chicken',
      '200 g pasta',
      '100 ml cream',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(false)
  })

  it('returns ok=false for completely empty text', () => {
    const result = transcriptToRecipeDraft('', 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(false)
  })

  it('returns ok=false for whitespace-only text', () => {
    const result = transcriptToRecipeDraft('   \n  \t  \n  ', 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(false)
  })

  it('returns ok=false for conversational narration without recipe ingredients', () => {
    const text = [
      'Come with me while I go shopping.',
      'This neighborhood has the best market.',
      'I love filming these short videos for you.',
      'Let me know what you want to see next time.',
    ].join('\n')

    const result = transcriptToRecipeDraft(text, 'https://example.com', 'video-captions-v1')

    expect(result.ok).toBe(false)
  })
})

// ===========================================================================
// Unit tests — parseVttText (exported from lib/video-extractor.js)
// ===========================================================================

describe('parseVttText — VTT parsing helper', () => {
  it('strips the WEBVTT header line', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:03.000',
      'Hello world',
    ].join('\n')

    const result = parseVttText(vtt)

    expect(result).not.toMatch(/WEBVTT/)
  })

  it('strips timing lines matching the HH:MM:SS.mmm --> HH:MM:SS.mmm pattern', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:03.000',
      'Some caption text',
      '',
      '00:00:05.500 --> 00:00:08.000',
      'More text here',
    ].join('\n')

    const result = parseVttText(vtt)

    expect(result).not.toMatch(/-->/)
    expect(result).not.toMatch(/\d{2}:\d{2}:\d{2}\.\d{3}/)
  })

  it('strips HTML tags from cue text', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:03.000',
      '<b>Bold caption</b> and <i>italic</i>',
    ].join('\n')

    const result = parseVttText(vtt)

    expect(result).not.toMatch(/<[^>]+>/)
    expect(result).toContain('Bold caption')
    expect(result).toContain('italic')
  })

  it('deduplicates consecutive identical lines', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:02.000',
      'Repeat line',
      '',
      '00:00:02.000 --> 00:00:03.000',
      'Repeat line',
      '',
      '00:00:03.000 --> 00:00:04.000',
      'Repeat line',
      '',
      '00:00:04.000 --> 00:00:05.000',
      'Different line',
    ].join('\n')

    const result = parseVttText(vtt)

    const lines = result.split('\n').filter(l => l.trim().length > 0)
    const repeatCount = lines.filter(l => l.trim() === 'Repeat line').length
    expect(repeatCount).toBe(1)
  })

  it('does not deduplicate non-consecutive identical lines', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:02.000',
      'First occurrence',
      '',
      '00:00:02.000 --> 00:00:03.000',
      'Something else',
      '',
      '00:00:03.000 --> 00:00:04.000',
      'First occurrence',
    ].join('\n')

    const result = parseVttText(vtt)

    const lines = result.split('\n').filter(l => l.trim().length > 0)
    const count = lines.filter(l => l.trim() === 'First occurrence').length
    expect(count).toBe(2)
  })

  it('returns empty string for empty input', () => {
    const result = parseVttText('')

    expect(result).toBe('')
  })

  it('returns empty string for a header-only VTT with no cue text', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:03.000',
    ].join('\n')

    const result = parseVttText(vtt)

    expect(result.trim()).toBe('')
  })

  it('preserves meaningful caption text after stripping headers and timing', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:10.000 --> 00:00:12.000',
      '200 grams of flour',
      '',
      '00:00:12.000 --> 00:00:15.000',
      'Mix with eggs',
    ].join('\n')

    const result = parseVttText(vtt)

    expect(result).toContain('200 grams of flour')
    expect(result).toContain('Mix with eggs')
  })
})

describe('POST /recipes/extract — sourceType enum validation', () => {
  it('accepts sourceType="video" without returning 400 (new valid enum value)', async () => {
    if (extractFromVideo?.mockResolvedValue) {
      extractFromVideo.mockResolvedValue({ ok: true, draft: makeVideoDraft() })
    }

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/video', sourceType: 'video' },
    })

    // Schema must accept "video" — must not return 400
    expect(res.statusCode).not.toBe(400)
  })

  it('rejects the old sourceType="youtube" value with 400 invalid_request', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe', sourceType: 'youtube' },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe('invalid_request')
  })

  it('rejects unknown sourceType values with 400 invalid_request', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe', sourceType: 'podcast' },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe('invalid_request')
  })

  it('accepts sourceType="website" without 400 (existing valid value unchanged)', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      text: async () => `
        <html><body>
        <script type="application/ld+json">
        { "@type": "Recipe", "name": "Test Dish", "recipeIngredient": ["flour", "water"],
          "recipeInstructions": [{"@type": "HowToStep", "text": "Mix it."}] }
        </script>
        </body></html>
      `,
    }))

    const res = await app.inject({
      method: 'POST',
      url: '/recipes/extract',
      payload: { url: 'https://example.com/recipe', sourceType: 'website' },
    })

    expect(res.statusCode).not.toBe(400)
  })
})
