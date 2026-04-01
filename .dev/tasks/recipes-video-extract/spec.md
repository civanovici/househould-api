# Spec: recipes-video-extract

## Goal

Extend `POST /recipes/extract` to handle video URLs (YouTube, X/Twitter, and any
platform supported by yt-dlp), using a three-tier fallback pipeline to extract
recipe text before converting it to a structured recipe.

## Background

The existing endpoint handles `sourceType: 'website'` via HTML scraping.
`sourceType: 'youtube'` currently returns 422 with "not yet supported".

The new implementation replaces the YouTube stub and generalises to any video
platform yt-dlp supports.

---

## Extraction pipeline (ordered, stop at first success)

### Tier 1 — Captions

1. Run `yt-dlp --write-auto-subs --write-subs --sub-langs en,ro --skip-download --no-playlist -o /tmp/yt-<id>/<id> <url>`
2. Parse the first `.vtt` or `.srt` file found.
3. Clean the subtitle text: strip timing lines, dedup adjacent identical lines,
   collapse whitespace.
4. Pass cleaned text to `transcriptToRecipeDraft(text, sourceUrl, 'captions')`.
5. If the draft validates → return it. Otherwise fall through to Tier 2.

### Tier 2 — Voice / Whisper

1. Download audio: `yt-dlp -x --audio-format wav --audio-quality 0 --no-playlist -o /tmp/yt-<id>/audio.wav <url>`
2. If audio > 25 MB, split with ffmpeg into 60-second chunks:
   `ffmpeg -i audio.wav -f segment -segment_time 60 -c copy chunk_%03d.wav`
3. For each chunk, send to local Wyoming Whisper (`tcp://localhost:10300`):
   - Send `transcribe` event with WAV audio payload
   - Collect `transcript` events until `transcript-stop`
4. Concatenate all chunk transcripts.
5. Pass to `transcriptToRecipeDraft(text, sourceUrl, 'whisper')`.
6. If the draft validates → return it. Otherwise fall through to Tier 3.

### Tier 3 — OCR (vision model)

1. Extract one keyframe per 10 seconds: `ffmpeg -i audio.wav` (or download video thumbnail + a few frames)
   Actually: `yt-dlp --write-thumbnail --skip-download` for thumbnail, plus
   `yt-dlp -f "bestvideo[height<=480]" --no-playlist -o /tmp/yt-<id>/video.mp4 <url>`
   then `ffmpeg -i video.mp4 -vf fps=1/10 -frames:v 12 frame_%02d.jpg`
2. For each frame (up to 12), send to Ollama vision model at
   `http://192.168.0.126:11434/api/chat` with model `qwen3.5:9b`:
   - Prompt: "This is a frame from a cooking video. Extract any visible recipe
     information: title, ingredients, measurements, and steps. Return only what is
     clearly visible."
3. Aggregate non-empty responses across all frames.
4. Pass aggregated text to `transcriptToRecipeDraft(text, sourceUrl, 'ocr')`.
5. If the draft validates → return it. Otherwise return 422.

---

## `transcriptToRecipeDraft(text, sourceUrl, extractor)`

A pure function that parses free-form transcript/OCR text into a recipe draft.

Strategy:
1. Split into lines/sentences.
2. Heuristically detect sections: ingredients (lines with measurements, quantities,
   food nouns) vs steps (lines with cooking verbs, imperative sentences, numbered steps).
3. Extract title: first meaningful heading or first non-ingredient non-step line.
4. Build and return a draft object matching the existing `buildDraft` shape.
5. `extractor` field value: `'video-captions-v1'` / `'video-whisper-v1'` / `'video-ocr-v1'`.

The function must not make any network calls.

---

## Source-type detection

Extend the existing hostname-based detection in `POST /recipes/extract`:

```
video platforms → sourceType: 'video'
```

Platforms to auto-detect as `'video'`:
- `youtube.com`, `youtu.be`
- `x.com`, `twitter.com`
- `tiktok.com`
- `instagram.com`
- `vimeo.com`
- `dailymotion.com`

If `sourceType` is explicitly passed as `'video'` in the body, use the pipeline
regardless of hostname.

---

## API changes

### `POST /recipes/extract` — body schema

`sourceType` enum expands: `['website', 'video']`
(Remove the old `'youtube'` value — it was never publicly useful.)

### Response changes

`metadata.extractor` will now be one of:
- `'website-v1'` (existing)
- `'video-captions-v1'`
- `'video-whisper-v1'`
- `'video-ocr-v1'`

`metadata.sourceType` is `'video'` for all video extractions.

### Error responses (unchanged shapes)

- `422 extraction_failed` — all three tiers failed
- `409 duplicate` — URL already saved (checked before pipeline runs)
- `400 invalid_request` — bad URL / SSRF

---

## New files

- `lib/video-extractor.js` — pipeline orchestration + Wyoming client + Ollama client
- `lib/transcript-parser.js` — `transcriptToRecipeDraft()`, pure, no I/O

## Modified files

- `routes/recipes.js` — source-type detection + wire up video branch
- `lib/recipe-extractor.js` — no changes needed (website path unchanged)

---

## Cleanup

All temporary files under `/tmp/yt-<id>/` must be deleted (success or failure)
using a `finally` block.

The `<id>` component should be a short random hex string to avoid collisions.

---

## Out of scope

- Translating video title to Romanian (`titlu` = same as `title` for now)
- Caching downloads between retries
- Progress streaming to the client
- Any UI changes
