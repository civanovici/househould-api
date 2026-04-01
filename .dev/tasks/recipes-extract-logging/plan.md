# Plan: Debug-Grade Logging for `POST /recipes/extract`

**Feature name:** `recipes-extract-logging`
**Goal:** Make `POST /recipes/extract` emit request-scoped, human-usable structured logs that show which extraction path ran, what each stage attempted, what data shape was seen, where it failed, and whether the recipe was saved.
**Architecture approach:** Keep the request logger as the single correlation point and add explicit stage logs inside the recipes route plus the website/video extractor internals. Introduce small logging helpers so route code and extractor code emit consistent events with compact summaries instead of dumping raw HTML, transcripts, or full request bodies. Scope the change strictly to `POST /recipes/extract`, `lib/recipe-extractor.js`, and `lib/video-extractor.js`.
**Tech stack:** Node.js 22, Fastify 5, Pino, Vitest, ESM
**Feature branch name:** `feature/recipes-extract-logging`
**Task artifacts path:** `.dev/tasks/recipes-extract-logging/`

## Design Notes

- Every log line must remain correlated by `reqId`; route-level logs use `req.log`.
- Use explicit stage/event names so a human can follow the path in order:
  - `recipes.extract.start`
  - `recipes.extract.source_detected`
  - `recipes.extract.duplicate_hit`
  - `recipes.extract.website.fetch_start`
  - `recipes.extract.website.fetch_done`
  - `recipes.extract.website.parse_jsonld`
  - `recipes.extract.website.parse_fallback`
  - `recipes.extract.video.captions.start|done|draft_ok|draft_failed`
  - `recipes.extract.video.whisper.start|done|chunk_start|chunk_failed|draft_ok|draft_failed`
  - `recipes.extract.video.ocr.start|thumbnail_download|video_download|frame_extract|image_scan|draft_ok|draft_failed`
  - `recipes.extract.save.start`
  - `recipes.extract.save.done`
  - `recipes.extract.failed`
- Do not log full HTML, full transcript text, raw binary paths outside tmp summaries, or secrets.
- Do log compact summaries:
  - `sourceType`, normalized hostname, extractor chosen
  - fetch status/content-type/content-length
  - counts: transcript lines, transcript chars, ingredients count, steps count, image count, chunk count
  - short draft summary: title, extractor, ingredient/step counts
  - duplicate/extraction/db failure reason
- Improve human readability without changing the file transport format yet by adding ISO timestamps as explicit fields on extraction-stage logs:
  - `at: new Date().toISOString()`
- Reuse the request logger downstream by passing `req.log` into extractor functions instead of creating a parallel logger.

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `/home/orin/.openclaw/household-api/routes/recipes.js` | Modify | Add request-scoped stage logs around validation, source detection, duplicate checks, extractor dispatch, extraction result handling, and save outcome |
| `/home/orin/.openclaw/household-api/lib/recipe-extractor.js` | Modify | Add website extraction stage logs for fetch, JSON-LD path, fallback path, validation failures, and extraction result summary |
| `/home/orin/.openclaw/household-api/lib/video-extractor.js` | Modify | Add video tier logs for captions, whisper, OCR, chunking, frame extraction, and final outcome |
| `/home/orin/.openclaw/household-api/lib/extract-logging.js` | Create | Centralize reusable log helpers and compact summarizers to keep route/extractor code readable |
| `/home/orin/.openclaw/household-api/tests/recipes-extract-logging.test.js` | Create | Route-level logging tests for `POST /recipes/extract` sequencing and failure/success events |
| `/home/orin/.openclaw/household-api/tests/recipes-extract.test.js` | Modify | Add website extractor logging tests |
| `/home/orin/.openclaw/household-api/tests/recipes-video-extract.test.js` | Modify | Add video extractor logging tests |

## Logging Contract

Use this event shape for new extraction logs:

```js
req.log.info({
  event: 'recipes.extract.start',
  at: new Date().toISOString(),
  sourceType,
  url,
  hostname,
}, 'recipe extraction started')
```

For stage summaries, log concise metadata:

```js
logger.info({
  event: 'recipes.extract.video.whisper.done',
  at: new Date().toISOString(),
  wavCount,
  transcriptChars,
  transcriptLines,
}, 'video whisper transcription finished')
```

For failures:

```js
logger.warn({
  event: 'recipes.extract.failed',
  at: new Date().toISOString(),
  stage: 'video.ocr',
  code: extraction.error?.code,
  message: extraction.error?.message,
}, 'recipe extraction failed')
```

## Implementation Tasks

### Task 1: Add RED route logging tests for `POST /recipes/extract`
- Write test: Create `/home/orin/.openclaw/household-api/tests/recipes-extract-logging.test.js` with a fake logger attached to `req.log`, then assert that:
  - website extraction logs `recipes.extract.start`, `source_detected`, `save.start`, `save.done`
  - duplicate short-circuit logs `duplicate_hit`
  - extraction failure logs `recipes.extract.failed`
- Verify fail: `vitest` fails because no such log events are emitted yet.
- Implement: No production code in this task.
- Verify pass: Failing assertions specifically mention missing log calls/events.
- Commit: `git commit -m "test: add RED route logging coverage for recipes extract"`

### Task 2: Add RED unit tests for website extractor stage logging
- Write test: Extend `/home/orin/.openclaw/household-api/tests/recipes-extract.test.js` to cover `extractFromUrl(url, { logger })` behavior:
  - logs fetch start/done with HTTP metadata
  - logs JSON-LD success path when schema extraction succeeds
  - logs fallback parse path when JSON-LD is absent
  - logs validation failure details when parsed draft is incomplete
- Verify fail: tests fail because `extractFromUrl` does not accept a logger/options object and emits no stage logs.
- Implement: No production code in this task.
- Verify pass: failure output points to missing logger calls/signature mismatch.
- Commit: `git commit -m "test: add RED website extractor logging coverage"`

### Task 3: Add RED unit tests for video extractor stage logging
- Write test: Extend `/home/orin/.openclaw/household-api/tests/recipes-video-extract.test.js` to cover `extractFromVideo(url, { logger })` behavior:
  - captions tier logs start and outcome
  - whisper tier logs start and transcript summary when captions fail
  - OCR tier logs start and image/frame summary when earlier tiers fail
  - final failure logs all tiers exhausted
- Verify fail: tests fail because `extractFromVideo` currently accepts only `url` and does not log stages.
- Implement: No production code in this task.
- Verify pass: failing assertions mention missing video stage events.
- Commit: `git commit -m "test: add RED video extractor logging coverage"`

### Task 4: Implement a shared extraction logging helper module
- Write test: Reuse one failing test from tasks 1–3; do not add new tests first.
- Verify fail: Existing RED tests still fail.
- Implement: Create `/home/orin/.openclaw/household-api/lib/extract-logging.js` with helpers such as:
  - `logExtractEvent(logger, level, event, fields, message)`
  - `summarizeDraft(draft)`
  - `summarizeText(text)`
  - `summarizeError(error)`

  Example shape:
  ```js
  export function logExtractEvent(logger, level, event, fields, message) {
    logger[level]({
      event,
      at: new Date().toISOString(),
      ...fields,
    }, message)
  }

  export function summarizeText(text) {
    const normalized = String(text ?? '').trim()
    return {
      chars: normalized.length,
      lines: normalized ? normalized.split('\n').filter(Boolean).length : 0,
    }
  }

  export function summarizeDraft(draft) {
    return {
      title: draft?.title ?? null,
      extractor: draft?.metadata?.extractor ?? null,
      ingredientCount: Array.isArray(draft?.ingredients) ? draft.ingredients.length : 0,
      stepCount: Array.isArray(draft?.steps) ? draft.steps.length : 0,
    }
  }
  ```
- Verify pass: Helper-only imports compile and existing tests can use the helper shape.
- Commit: `git commit -m "feat: add shared extract logging helpers"`

### Task 5: Implement route-level extraction logs in `/recipes/extract`
- Write test: Reuse failing route tests from Task 1.
- Verify fail: Route tests still fail.
- Implement: In `/home/orin/.openclaw/household-api/routes/recipes.js`:
  - log request start after URL/source-type validation
  - log source detection result
  - log duplicate-hit before returning `409`
  - pass `req.log` into `extractFromUrl(url, { logger: req.log })` and `extractFromVideo(url, { logger: req.log })`
  - log save start and save success summary
  - log extraction/save failure reasons before returning `422`/`409`
- Verify pass: `npm test -- tests/recipes-extract-logging.test.js`
- Commit: `git commit -m "feat: add route-level debug logs for recipes extract"`

### Task 6: Implement website extractor stage logs
- Write test: Reuse failing website extractor tests from Task 2.
- Verify fail: Website extractor tests still fail.
- Implement: In `/home/orin/.openclaw/household-api/lib/recipe-extractor.js`:
  - change signature to `extractFromUrl(url, options = {})`
  - accept `options.logger`
  - log fetch start/done with `status`, `contentType`, `contentLength`
  - log parse branch selection: JSON-LD attempted/succeeded/failed, fallback attempted
  - log validation failure details including `missing`
  - log success summary using `summarizeDraft`
- Verify pass: `npm test -- tests/recipes-extract.test.js`
- Commit: `git commit -m "feat: add website extraction stage logs"`

### Task 7: Implement video extractor stage logs
- Write test: Reuse failing video extractor tests from Task 3.
- Verify fail: Video extractor tests still fail.
- Implement: In `/home/orin/.openclaw/household-api/lib/video-extractor.js`:
  - change signature to `extractFromVideo(url, options = {})`
  - accept `options.logger`
  - log tmp dir lifecycle and each tier start
  - captions: log subtitle download attempt, subtitle file found/missing, transcript summary, draft parse result
  - whisper: log audio download, wav split decision, chunk count, per-chunk failures, transcript summary, draft parse result
  - OCR: log thumbnail download, video download, frame extraction count, image scan count, OCR text summary, draft parse result
  - final failure: log exhausted pipeline with per-tier outcome summary
- Verify pass: `npm test -- tests/recipes-video-extract.test.js`
- Commit: `git commit -m "feat: add video extraction stage logs"`

### Task 8: Add one live smoke-test command for reading the new logs
- Write test: No new automated test.
- Verify fail: n/a
- Implement: Document and manually verify this command after implementation:
  ```bash
  tail -n 0 -f /home/orin/.openclaw/household-api/data/logs/api.log | jq 'select(.event? and (.event | startswith("recipes.extract")))'
  ```
  Then trigger:
  ```bash
  curl -X POST http://127.0.0.1:8400/recipes/extract \
    -H "Authorization: Bearer $HOUSEHOLD_TOKEN_ORI" \
    -H "Content-Type: application/json" \
    -d '{"url":"https://www.youtube.com/watch?v=..."}'
  ```
- Verify pass: Human-readable sequence shows stage progression, chosen extractor path, summaries, and final success/failure.
- Commit: `git commit -m "docs: record smoke-test command for recipes extract logging"`

## Expected Outcome

After this work, one `reqId` should be enough to reconstruct a full extraction run:
- what URL came in
- why it was treated as website or video
- whether it hit duplicate detection
- for website: whether fetch worked, whether JSON-LD or fallback parser was used, and why validation failed or succeeded
- for video: whether captions, whisper, and OCR ran; what each produced; and where the pipeline stopped
- whether the recipe was saved or rejected as duplicate

Plan saved to `.dev/tasks/recipes-extract-logging/plan.md`. Ready for review.
