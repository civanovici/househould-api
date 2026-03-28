# Task: recipes-extract
**Feature:** Food Recipes API — URL extraction pipeline
**Goal:** Implement `POST /recipes/extract` — detect source type, extract recipe from website or YouTube URL, deduplicate, and save.
**Branch:** feature/recipes-extract

## Context

The food-recipes skill's primary intake is extracting recipes from URLs shared in chat. This task adds the extraction endpoint to the existing `routes/recipes.js` plugin. Website extraction uses JSON-LD schema.org parsing with an HTML fallback (ported from `references/food-recipes/scripts/extract-website.js`). YouTube is stubbed to return 422 for now. Duplicate detection prevents re-saving the same source URL.

## Acceptance Criteria

### POST /recipes/extract

- [ ] Accepts body: `{ url: string (required), sourceType?: "website" | "youtube" }`
- [ ] If `sourceType` is omitted, auto-detects: YouTube domains (`youtube.com`, `youtu.be`) → `youtube`; everything else → `website`
- [ ] Returns `400` with `{ error: "invalid_request" }` if `url` is missing or not a valid URL
- [ ] Has a Fastify schema

### Duplicate detection
- [ ] Before extracting, queries the DB for any existing recipe with `metadata.sourceUrl === url`
- [ ] If found, returns `409` with `{ error: "duplicate", existingId: "<id>" }` — does not re-extract
- [ ] Case-insensitive URL match (normalize to lowercase before comparing)

### Website extraction (`lib/recipe-extractor.js`)
- [ ] Fetches the URL with a reasonable timeout (10 s)
- [ ] First attempts JSON-LD extraction: finds `<script type="application/ld+json">` blocks, parses `@type: "Recipe"` objects
- [ ] Falls back to HTML heuristics if JSON-LD yields no usable recipe
- [ ] Extracted payload is normalized per `references/normalization-rules.md`: whitespace trimmed, HTML noise stripped from ingredient/step strings
- [ ] Sets `review.status = "accepted"` and `review.lowConfidenceFields = []` on successfully extracted recipes
- [ ] Sets `metadata.sourceType`, `metadata.sourceUrl`, `metadata.extractor = "website-v1"`, `metadata.extractedAt` (ISO 8601 UTC)
- [ ] Both `title` and `titlu` are set to the source title (downstream translation is out of scope)
- [ ] Both `ingredients` and `ingrediente` are set to the extracted ingredient strings (bilingual translation is out of scope)

### YouTube stub
- [ ] When `sourceType === "youtube"`, returns `422` with `{ error: "extraction_failed", message: "YouTube extraction is not yet supported." }` immediately (no network call)

### Extraction failure
- [ ] If the fetch fails (network error, non-2xx response, timeout) → returns `422` with `{ error: "extraction_failed", message: "Could not extract recipe from this URL." }`
- [ ] If the page is fetched but no recipe structure is found → same `422`

### Save on success
- [ ] On successful extraction, calls `saveRecipe(db, payload)` from `lib/recipes-utils.js`
- [ ] Returns `201` with:
  ```json
  {
    "id": "<slug>",
    "title": "...",
    "titlu": "...",
    "review": { "status": "accepted" },
    "metadata": { "sourceType": "website", "sourceUrl": "...", "extractor": "website-v1", "extractedAt": "..." }
  }
  ```

### Tests (`tests/recipes-extract.test.js`)
- [ ] Duplicate detection: inserting the same URL twice returns `409` on the second call
- [ ] YouTube URL returns `422` without making any network calls
- [ ] Invalid/missing URL returns `400`
- [ ] Successful website extraction (mock fetch): returns `201` with correct shape
- [ ] Fetch failure (mock fetch throws): returns `422`
- [ ] Page with no recipe structure (mock fetch returns HTML with no JSON-LD): returns `422`
- [ ] Auth: requests without a valid token return `401`

## Scope

**In scope:**
- `POST /recipes/extract` added to `routes/recipes.js`
- `lib/recipe-extractor.js` — website JSON-LD + HTML fallback extraction
- YouTube stub (immediate 422)
- Duplicate check by `sourceUrl`
- Tests in `tests/recipes-extract.test.js`

**Out of scope:**
- Full YouTube transcript extraction (stubbed to 422)
- Bilingual translation of titles or ingredients
- Manual recipe entry
- Retry logic or async/queued extraction
- `review.lowConfidenceFields` population (all extracted recipes are set to `accepted` with empty low-confidence fields)

## Dependencies

- Depends on: `recipes-storage` (needs `saveRecipe`, `rowToRecipe`, the DB table, and the plugin scaffold)
- Blocks: none

## Notes

- Reference implementation: `references/food-recipes/scripts/extract-website.js` and `references/food-recipes/scripts/save-recipe.js`
- The extractor lives in `lib/recipe-extractor.js` (not inline in the route) so it can be unit-tested independently.
- Fetch should use the built-in `fetch` (Node 22 global) — no new dependencies.
- In tests, mock `fetch` at the module level (e.g. `vi.stubGlobal('fetch', ...)`) rather than making real network calls.
- Auth is enforced via the existing `onRequest` hook — same as other routes in the plugin.
