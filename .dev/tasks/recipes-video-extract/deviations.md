# Deviations: recipes-video-extract

## Deviation: Old YouTube stub tests conflict with new video pipeline tests

**Planned:** Replace the YouTube stub with the real video pipeline in `routes/recipes.js`, changing the `sourceType` enum from `['website', 'youtube']` to `['website', 'video']`.

**Reality:** The existing `tests/recipes-extract.test.js` contains 3 tests in the `POST /recipes/extract — YouTube stub` describe block that test the old (now removed) behavior:
1. "returns 422 with error=extraction_failed for a youtube.com URL" — expects the old stub message "YouTube extraction is not yet supported."
2. "returns 422 for a youtu.be short URL" — expects 422 from the stub
3. "returns 422 when sourceType is explicitly set to 'youtube'" — expects 422 from the stub; but `youtube` is no longer a valid enum value, so the new schema returns 400

These 3 tests directly conflict with the new tests in `recipes-video-extract.test.js`:
- New test "rejects the old sourceType='youtube' value with 400 invalid_request" expects 400, old test expects 422.
- New tests expect youtube.com URLs to route to the video pipeline (return 201), old tests expect 422.

**Impact:** 3 previously-passing tests in `tests/recipes-extract.test.js` now fail.

**Required action:** The old `POST /recipes/extract — YouTube stub` describe block in `tests/recipes-extract.test.js` needs to be removed or updated by the test-writer, since it tests behavior that is intentionally replaced by this implementation.

---


## Deviation: parseVttText not accessible through vi.mock factory

**Planned:** `parseVttText` should be exported from `lib/video-extractor.js` and accessible in tests.

**Reality:** The test file's `vi.mock('../lib/video-extractor.js', () => ({ extractFromVideo: vi.fn() }))` completely replaces the module with only `extractFromVideo`. When the test dynamically imports `../lib/video-extractor.js` to get `parseVttText`, it receives `undefined` because vitest mock factories fully replace modules and do not merge with the real module's exports.

This causes all 8 `parseVttText — VTT parsing helper` tests to fail with `TypeError: parseVttText is not a function`.

**Impact:** 8 of the 43 originally RED tests remain failing:
- "strips the WEBVTT header line"
- "strips timing lines matching the HH:MM:SS.mmm --> HH:MM:SS.mmm pattern"
- "strips HTML tags from cue text"
- "deduplicates consecutive identical lines"
- "does not deduplicate non-consecutive identical lines"
- "returns empty string for empty input"
- "returns empty string for a header-only VTT with no cue text"
- "preserves meaningful caption text after stripping headers and timing"

**Proposed fix:** The test file's `vi.mock` factory needs to include `parseVttText`:
```js
vi.mock('../lib/video-extractor.js', async (importActual) => {
  const actual = await importActual()
  return {
    extractFromVideo: vi.fn(),
    parseVttText: actual.parseVttText,
  }
})
```
OR the mock factory could be removed and `extractFromVideo` spied on differently.

This requires modifying the test file, which is outside the implementer's mandate. Flagging for test-writer review.
