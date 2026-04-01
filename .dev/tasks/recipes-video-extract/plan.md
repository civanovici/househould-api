# Plan: recipes-video-extract

## Goal

Implement the three-tier video extraction pipeline for `POST /recipes/extract`.

---

## Infrastructure confirmed

| Tool | Location | Notes |
|---|---|---|
| `yt-dlp` | `/home/orin/.local/bin/yt-dlp` | v2026.03.03 |
| `ffmpeg` | `/usr/bin/ffmpeg` | v4.4.2 |
| Wyoming Whisper | `tcp://localhost:10300` | faster-whisper medium, multilingual |
| Qwen 3.5 vision | `http://192.168.0.126:11434` | `qwen3.5:9b`, has `vision` capability |

---

## New files

### `lib/transcript-parser.js`

Pure function — no I/O, no side effects.

```js
export function transcriptToRecipeDraft(text, sourceUrl, extractor)
// Returns { ok: true, draft } | { ok: false }
```

**Algorithm:**
1. Split text into lines, normalise whitespace.
2. Score each line:
   - **ingredient**: contains a number/fraction AND a unit (g, kg, ml, l, cup, tbsp,
     tsp, pcs, clove, slice, pinch, handful) OR contains food measurement keywords
   - **step**: starts with a number followed by `.` or `)`, OR contains cooking verbs
     (mix, cook, boil, add, stir, bake, fry, heat, pour, chop, dice, season, simmer,
     amesteca, fierbe, adauga, coace, toca, prajeste, etc.)
   - **title candidate**: short line (< 80 chars), not ingredient/step, near top of text
3. Title: first title candidate, or first non-empty line.
4. Ingredients: all lines scored as ingredient.
5. Steps: all lines scored as step, in order.
6. Build draft via same shape as `buildDraft` in `recipe-extractor.js`:
   ```js
   {
     title, titlu: title,
     ingredients, ingrediente: ingredients,
     steps,
     metadata: { sourceType: 'video', sourceUrl, extractor, extractedAt: new Date().toISOString() },
     review: { status: 'accepted', confidence: 'low', lowConfidenceFields: [] },
   }
   ```
7. Return `{ ok: true, draft }` if title + ≥1 ingredient + ≥1 step, else `{ ok: false }`.

---

### `lib/video-extractor.js`

**Exports:**
```js
export async function extractFromVideo(url)
// Returns { ok: true, draft } | { ok: false, error: { code, message } }
```

**Internal helpers (all private):**

#### `runYtDlp(args, tmpDir)` → `Promise<{ stdout, stderr }>`
- Spawns `/home/orin/.local/bin/yt-dlp` with given args + `['--no-playlist', '-o', tmpDir + '/%(id)s.%(ext)s']`
- Timeout: 120s
- Throws on non-zero exit

#### `tier1Captions(url, tmpDir)` → `Promise<string|null>`
1. `runYtDlp(['--write-auto-subs', '--write-subs', '--sub-langs', 'en,ro,en-US,en-GB', '--skip-download', '--convert-subs', 'vtt', url], tmpDir)`
2. Glob `tmpDir/*.vtt` (or `.srt`), pick first.
3. If none → return `null`.
4. Parse VTT: strip `WEBVTT` header, strip `-->` timing lines, strip HTML tags,
   dedup consecutive identical lines, join with `\n`.
5. Return cleaned text (or `null` if empty after cleaning).

#### `tier2Whisper(url, tmpDir)` → `Promise<string|null>`
1. `runYtDlp(['-x', '--audio-format', 'wav', '--audio-quality', '0', url], tmpDir)`
2. Find `tmpDir/*.wav`.
3. Check file size. If > 25 MB, split with ffmpeg into 60s chunks → array of WAV paths.
   Otherwise use `[audioPath]`.
4. For each chunk: call `wyomingTranscribe(chunkPath)`.
5. Concatenate results, return joined text (or `null` if empty).

#### `wyomingTranscribe(wavPath)` → `Promise<string>`
Wyoming protocol over TCP (`localhost:10300`):
1. Open TCP socket.
2. Send `audio-start` event: `{ type: 'audio-start', data: { rate: 16000, width: 2, channels: 1 } }\n`
3. Read WAV file, send as `audio-chunk` events (4096-byte payload chunks):
   `{ type: 'audio-chunk', data_length: N }\n<N bytes>`
4. Send `audio-stop` event.
5. Send `transcribe` event: `{ type: 'transcribe', data: { language: null } }\n`
6. Read events until `transcript` type received. Return `event.data.text`.
7. Timeout: 60s per chunk.

> Note: Wyoming protocol is newline-delimited JSON frames, with binary payload
> immediately following the JSON line when `data_length > 0`.

#### `tier3Ocr(url, tmpDir)` → `Promise<string|null>`
1. Download thumbnail: `runYtDlp(['--write-thumbnail', '--skip-download', url], tmpDir)`
2. Download low-res video: `runYtDlp(['-f', 'bestvideo[height<=360]/bestvideo', '--merge-output-format', 'mp4', url], tmpDir)`
   - If video download fails, proceed with thumbnail only.
3. If video exists: extract frames with ffmpeg:
   `ffmpeg -i video.mp4 -vf fps=1/10 -frames:v 12 -q:v 3 tmpDir/frame_%02d.jpg`
4. Collect all image paths (thumbnail + frames, deduplicated), up to 12.
5. For each image, call `ollamaVision(imagePath)`.
6. Aggregate non-empty text responses.
7. Return joined text (or `null` if empty).

#### `ollamaVision(imagePath)` → `Promise<string>`
POST `http://192.168.0.126:11434/api/chat`:
```json
{
  "model": "qwen3.5:9b",
  "stream": false,
  "messages": [{
    "role": "user",
    "content": "This is a frame from a cooking video. List any visible recipe information: title, ingredients with amounts, and preparation steps. Be concise. Only include what is clearly readable.",
    "images": ["<base64>"]
  }]
}
```
Timeout: 30s. Return `response.message.content` or `''` on error.

#### Main `extractFromVideo(url)`
```
tmpDir = /tmp/vid-<random8hex>
try:
  text = await tier1Captions(url, tmpDir)
  if text:
    result = transcriptToRecipeDraft(text, url, 'video-captions-v1')
    if result.ok → return result

  text = await tier2Whisper(url, tmpDir)
  if text:
    result = transcriptToRecipeDraft(text, url, 'video-whisper-v1')
    if result.ok → return result

  text = await tier3Ocr(url, tmpDir)
  if text:
    result = transcriptToRecipeDraft(text, url, 'video-ocr-v1')
    if result.ok → return result

  return { ok: false, error: { code: 'EXTRACTION_FAILED', message: 'All extraction tiers failed' } }
finally:
  rm -rf tmpDir
```

---

## Modified: `routes/recipes.js`

### Source-type detection (replace current youtube check)

```js
const VIDEO_HOSTS = new Set([
  'youtube.com', 'youtu.be',
  'x.com', 'twitter.com',
  'tiktok.com', 'instagram.com',
  'vimeo.com', 'dailymotion.com',
])

const sourceType = explicitType ??
  (VIDEO_HOSTS.has(hostname) ? 'video' : 'website')
```

### Video branch (replace youtube stub)

```js
if (sourceType === 'video') {
  const extraction = await extractFromVideo(url)
  if (!extraction.ok) {
    return reply.code(422).send({ error: 'extraction_failed', message: 'Could not extract recipe from this video.' })
  }
  // save + respond same as website branch
}
```

### Body schema

Change `sourceType` enum to `['website', 'video']`.

---

## Steps

1. Write `lib/transcript-parser.js` with `transcriptToRecipeDraft`.
2. Write `lib/video-extractor.js`:
   a. `runYtDlp` helper
   b. `tier1Captions` + VTT parser
   c. `wyomingTranscribe` + `tier2Whisper`
   d. `ollamaVision` + `tier3Ocr`
   e. `extractFromVideo` orchestrator
3. Update `routes/recipes.js`:
   a. Import `extractFromVideo`
   b. Expand `VIDEO_HOSTS` set, update sourceType detection
   c. Replace youtube stub with video branch
   d. Update `sourceType` enum in body schema
4. Write tests in `tests/recipes-video-extract.test.js`:
   - Mock `extractFromVideo` at the route level (integration tests)
   - Unit tests for `transcriptToRecipeDraft` with various text inputs
   - Unit tests for VTT parsing helper (exported for testing)
5. Run full test suite — confirm all 209+ tests pass.

---

## What is NOT changing

- Website extraction path (`lib/recipe-extractor.js`) — untouched
- Database schema — unchanged
- All existing endpoints — unchanged
- Wyoming container — no config changes needed
- Ollama — read-only API calls, no model changes
