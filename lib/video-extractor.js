import { spawn } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { transcriptToRecipeDraft } from './transcript-parser.js'
import { logExtractEvent, summarizeDraft, summarizeError, summarizeText } from './extract-logging.js'

const YTDLP = '/home/orin/.local/bin/yt-dlp'
const FFMPEG = '/usr/bin/ffmpeg'
const WHISPER_HOST = process.env.WHISPER_HOST ?? '192.168.0.122'
const WHISPER_PORT = parseInt(process.env.WHISPER_PORT ?? '10300', 10)
const OLLAMA_URL = 'http://192.168.0.126:11434/api/chat'
const OLLAMA_MODEL = 'qwen3.5:9b'
const CAPTION_FILE_RE = /\.(vtt|srt)$/i

// ---------------------------------------------------------------------------
// VTT parser — exported for testing
// ---------------------------------------------------------------------------

/**
 * Parse a VTT subtitle string into plain text.
 * Strips WEBVTT header, timing lines, HTML tags, and deduplicates consecutive identical lines.
 *
 * @param {string} vttText
 * @returns {string}
 */
export function parseVttText(vttText) {
  if (!vttText || !vttText.trim()) return ''

  const lines = vttText.split('\n')
  const result = []
  let prev = null

  for (const line of lines) {
    const trimmed = line.trim()

    // Skip WEBVTT header
    if (trimmed === 'WEBVTT' || trimmed.startsWith('WEBVTT ')) continue

    // Skip timing lines: HH:MM:SS.mmm --> HH:MM:SS.mmm
    if (/\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}/.test(trimmed)) continue

    // Skip empty lines
    if (trimmed === '') continue

    // Strip HTML tags
    const clean = trimmed.replace(/<[^>]+>/g, '').trim()
    if (!clean) continue

    // Deduplicate consecutive identical lines
    if (clean === prev) continue

    prev = clean
    result.push(clean)
  }

  return result.join('\n')
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function runYtDlp(args, tmpDir) {
  return new Promise((resolve, reject) => {
    const fullArgs = [...args, '--no-playlist', '-o', join(tmpDir, '%(id)s.%(ext)s')]
    const proc = spawn(YTDLP, fullArgs, { timeout: 120_000 })

    let stdout = ''
    let stderr = ''

    proc.stdout.on('data', d => { stdout += d.toString() })
    proc.stderr.on('data', d => { stderr += d.toString() })

    proc.on('close', code => {
      if (code !== 0) {
        reject(new Error(`yt-dlp exited with code ${code}: ${stderr}`))
      } else {
        resolve({ stdout, stderr })
      }
    })

    proc.on('error', reject)
  })
}

function captionLanguagePriority(language) {
  const normalized = String(language ?? '').toLowerCase()
  if (normalized === 'en') return 0
  if (normalized.startsWith('en-')) return 1
  return 2
}

export function getCaptionTrackCandidates(metadata = {}) {
  const candidates = []
  const seen = new Set()

  for (const [source, tracks] of [
    ['automatic', metadata.automatic_captions ?? {}],
    ['subtitles', metadata.subtitles ?? {}],
  ]) {
    for (const [language, entries] of Object.entries(tracks)) {
      if (seen.has(language) || !Array.isArray(entries) || entries.length === 0) continue
      seen.add(language)
      candidates.push({ language, source })
    }
  }

  return candidates.sort((left, right) => {
    const priorityDiff = captionLanguagePriority(left.language) - captionLanguagePriority(right.language)
    if (priorityDiff !== 0) return priorityDiff
    if (left.source !== right.source) return left.source === 'automatic' ? -1 : 1
    return left.language.localeCompare(right.language)
  })
}

function parseYtDlpJson(stdout) {
  try {
    return JSON.parse(stdout)
  } catch {
    return {}
  }
}

function listCaptionFiles(tmpDir) {
  try {
    return readdirSync(tmpDir).filter(file => CAPTION_FILE_RE.test(file)).sort()
  } catch {
    return []
  }
}

export async function downloadBestCaptionText(url, tmpDir, options = {}) {
  const logger = options.logger
  const runYtDlpFn = options.runYtDlp ?? runYtDlp
  let metadata = options.metadata ?? null

  if (!metadata) {
    try {
      const metadataResult = await runYtDlpFn(['--dump-single-json', '--skip-download', url], tmpDir)
      metadata = parseYtDlpJson(metadataResult.stdout)
    } catch (error) {
      logExtractEvent(logger, 'warn', 'recipes.extract.video.captions.done', {
        found: false,
        ...summarizeError(error),
      }, 'video captions tier could not inspect available caption tracks')
      return null
    }
  }

  const candidates = getCaptionTrackCandidates(metadata)
  if (candidates.length === 0) {
    const existingCaptionFile = listCaptionFiles(tmpDir)[0]
    if (existingCaptionFile) {
      const existingText = parseVttText(readFileSync(join(tmpDir, existingCaptionFile), 'utf8'))
      const normalizedExisting = existingText.trim() || null
      if (normalizedExisting) {
        logExtractEvent(logger, 'info', 'recipes.extract.video.captions.done', {
          found: true,
          language: null,
          source: 'existing-file',
          subtitleFile: existingCaptionFile,
          ...summarizeText(normalizedExisting),
        }, 'video captions tier reused existing subtitle file')
        return normalizedExisting
      }
    }

    logExtractEvent(logger, 'warn', 'recipes.extract.video.captions.done', {
      found: false,
      candidateCount: 0,
    }, 'video captions tier found no caption candidates')
    return null
  }

  for (const candidate of candidates) {
    const beforeFiles = new Set(listCaptionFiles(tmpDir))
    try {
      await runYtDlpFn([
        '--write-auto-subs', '--write-subs',
        '--sub-langs', candidate.language,
        '--skip-download', '--convert-subs', 'vtt',
        url,
      ], tmpDir)
    } catch (error) {
      logExtractEvent(logger, 'warn', 'recipes.extract.video.captions.candidate_failed', {
        language: candidate.language,
        source: candidate.source,
        ...summarizeError(error),
      }, 'video captions candidate download failed')
      continue
    }

    const afterFiles = listCaptionFiles(tmpDir)
    const captionFile = afterFiles.find(file => !beforeFiles.has(file))
      ?? afterFiles.find(file => file.includes(`.${candidate.language}.`))
      ?? afterFiles[afterFiles.length - 1]

    if (!captionFile) continue

    const text = parseVttText(readFileSync(join(tmpDir, captionFile), 'utf8'))
    const normalized = text.trim() || null
    if (!normalized) continue

    logExtractEvent(logger, 'info', 'recipes.extract.video.captions.done', {
      found: true,
      language: candidate.language,
      source: candidate.source,
      subtitleFile: captionFile,
      ...summarizeText(normalized),
    }, 'video captions tier produced transcript text')
    return normalized
  }

  logExtractEvent(logger, 'warn', 'recipes.extract.video.captions.done', {
    found: false,
    candidateCount: candidates.length,
  }, 'video captions tier exhausted discovered caption candidates')
  return null
}

async function tier1Captions(url, tmpDir, logger) {
  logExtractEvent(logger, 'info', 'recipes.extract.video.captions.start', {
    url,
  }, 'video captions tier started')
  return downloadBestCaptionText(url, tmpDir, { logger })
}

async function wyomingTranscribe(wavPath) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: WHISPER_HOST, port: WHISPER_PORT })
    let result = ''
    let buffer = Buffer.alloc(0)
    let resolved = false

    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true
        socket.destroy()
        reject(new Error('Wyoming transcribe timeout'))
      }
    }, 60_000)

    socket.on('connect', () => {
      // Send audio-start
      const startEvent = JSON.stringify({ type: 'audio-start', data: { rate: 16000, width: 2, channels: 1 } }) + '\n'
      socket.write(startEvent)

      // Read and chunk WAV file
      let wavData
      try {
        wavData = readFileSync(wavPath)
      } catch (err) {
        resolved = true
        clearTimeout(timeout)
        socket.destroy()
        reject(err)
        return
      }

      const CHUNK_SIZE = 4096
      for (let offset = 0; offset < wavData.length; offset += CHUNK_SIZE) {
        const chunk = wavData.slice(offset, offset + CHUNK_SIZE)
        const chunkEvent = JSON.stringify({ type: 'audio-chunk', data_length: chunk.length }) + '\n'
        socket.write(chunkEvent)
        socket.write(chunk)
      }

      // Send audio-stop and transcribe
      socket.write(JSON.stringify({ type: 'audio-stop' }) + '\n')
      socket.write(JSON.stringify({ type: 'transcribe', data: { language: null } }) + '\n')
    })

    socket.on('data', data => {
      buffer = Buffer.concat([buffer, data])
      // Process newline-delimited JSON frames
      let newlineIdx
      while ((newlineIdx = buffer.indexOf(0x0a)) !== -1) {
        const line = buffer.slice(0, newlineIdx).toString('utf8').trim()
        buffer = buffer.slice(newlineIdx + 1)
        if (!line) continue
        try {
          const event = JSON.parse(line)
          if (event.type === 'transcript') {
            result = event.data?.text ?? ''
            resolved = true
            clearTimeout(timeout)
            socket.destroy()
            resolve(result)
            return
          }
        } catch {
          // ignore parse errors
        }
      }
    })

    socket.on('error', err => {
      if (!resolved) {
        resolved = true
        clearTimeout(timeout)
        reject(err)
      }
    })

    socket.on('close', () => {
      if (!resolved) {
        resolved = true
        clearTimeout(timeout)
        resolve(result)
      }
    })
  })
}

export function probeWhisperServer(options = {}) {
  const host = options.host ?? WHISPER_HOST
  const port = options.port ?? WHISPER_PORT
  const timeoutMs = options.timeoutMs ?? 1500

  return new Promise((resolve) => {
    const socket = createConnection({ host, port })
    let settled = false

    const finish = (value) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }

    socket.setTimeout(timeoutMs)
    socket.on('connect', () => finish(true))
    socket.on('timeout', () => finish(false))
    socket.on('error', () => finish(false))
    socket.on('close', () => finish(false))
  })
}

async function tier2Whisper(url, tmpDir, logger, options = {}) {
  logExtractEvent(logger, 'info', 'recipes.extract.video.whisper.start', {
    url,
  }, 'video whisper tier started')
  const whisperHealthCheck = options.whisperHealthCheck
    ?? (process.env.NODE_ENV === 'test' ? (async () => true) : probeWhisperServer)

  const whisperAvailable = await whisperHealthCheck()
  if (!whisperAvailable) {
    logExtractEvent(logger, 'warn', 'recipes.extract.video.whisper.unavailable', {
      host: WHISPER_HOST,
      port: WHISPER_PORT,
    }, 'video whisper tier unavailable')
    return { status: 'paused', reason: 'whisper_unavailable' }
  }
  try {
    await runYtDlp(['-x', '--audio-format', 'wav', '--audio-quality', '0', url], tmpDir)
  } catch (error) {
    logExtractEvent(logger, 'warn', 'recipes.extract.video.whisper.done', {
      wavCount: 0,
      ...summarizeError(error),
    }, 'video whisper tier could not download audio')
    return { status: 'empty', text: null }
  }

  let files
  try {
    files = readdirSync(tmpDir)
  } catch {
    return null
  }

  const wavFile = files.find(f => f.endsWith('.wav'))
  if (!wavFile) {
    logExtractEvent(logger, 'warn', 'recipes.extract.video.whisper.done', {
      wavCount: 0,
    }, 'video whisper tier found no wav output')
    return { status: 'empty', text: null }
  }

  const wavPath = join(tmpDir, wavFile)

  // Check file size — split if > 25 MB
  const MAX_WAV_BYTES = 25 * 1024 * 1024
  let wavPaths = [wavPath]

  let stat
  try {
    const { statSync } = await import('node:fs')
    stat = statSync(wavPath)
  } catch {
    return null
  }

  if (stat.size > MAX_WAV_BYTES) {
    logExtractEvent(logger, 'info', 'recipes.extract.video.whisper.split_start', {
      bytes: stat.size,
    }, 'video whisper tier splitting large wav')
    // Split with ffmpeg into 30s chunks to reduce long per-chunk whisper timeouts
    wavPaths = []
    const chunkPattern = join(tmpDir, 'chunk_%03d.wav')
    await new Promise((resolve, reject) => {
      const proc = spawn(FFMPEG, [
        '-i', wavPath,
        '-f', 'segment',
        '-segment_time', '30',
        '-c', 'copy',
        chunkPattern,
      ])
      proc.on('close', code => code === 0 ? resolve() : reject(new Error(`ffmpeg split failed: ${code}`)))
      proc.on('error', reject)
    }).catch(() => {
      wavPaths = [wavPath]
    })

    if (wavPaths.length === 0) {
      try {
        const chunkFiles = readdirSync(tmpDir).filter(f => f.startsWith('chunk_') && f.endsWith('.wav')).sort()
        wavPaths = chunkFiles.map(f => join(tmpDir, f))
        if (wavPaths.length === 0) wavPaths = [wavPath]
      } catch {
        wavPaths = [wavPath]
      }
    }
  }

  const parts = []
  for (const [index, p] of wavPaths.entries()) {
    logExtractEvent(logger, 'info', 'recipes.extract.video.whisper.chunk_start', {
      chunkIndex: index,
      chunkCount: wavPaths.length,
      wavPath: p,
    }, 'video whisper chunk transcription started')
    try {
      const text = await wyomingTranscribe(p)
      if (text) parts.push(text)
    } catch (error) {
      logExtractEvent(logger, 'warn', 'recipes.extract.video.whisper.chunk_failed', {
        chunkIndex: index,
        chunkCount: wavPaths.length,
        wavPath: p,
        ...summarizeError(error),
      }, 'video whisper chunk transcription failed')
    }
  }

  const normalized = parts.join('\n').trim() || null
  logExtractEvent(logger, normalized ? 'info' : 'warn', 'recipes.extract.video.whisper.done', {
    wavCount: wavPaths.length,
    ...summarizeText(normalized),
  }, normalized ? 'video whisper tier produced transcript text' : 'video whisper tier produced no transcript text')
  return { status: 'ok', text: normalized }
}

async function ollamaVision(imagePath) {
  try {
    const imageData = readFileSync(imagePath)
    const base64 = imageData.toString('base64')

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 30_000)

    const response = await fetch(OLLAMA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        stream: false,
        messages: [{
          role: 'user',
          content: 'This is a frame from a cooking video. List any visible recipe information: title, ingredients with amounts, and preparation steps. Be concise. Only include what is clearly readable.',
          images: [base64],
        }],
      }),
      signal: controller.signal,
    })

    clearTimeout(timeout)

    if (!response.ok) return ''
    const json = await response.json()
    return json?.message?.content ?? ''
  } catch {
    return ''
  }
}

async function tier3Ocr(url, tmpDir, logger) {
  logExtractEvent(logger, 'info', 'recipes.extract.video.ocr.start', {
    url,
  }, 'video ocr tier started')
  // Download thumbnail
  try {
    await runYtDlp(['--write-thumbnail', '--skip-download', url], tmpDir)
    logExtractEvent(logger, 'info', 'recipes.extract.video.ocr.thumbnail_download', {
      ok: true,
    }, 'video ocr thumbnail download finished')
  } catch (error) {
    logExtractEvent(logger, 'warn', 'recipes.extract.video.ocr.thumbnail_download', {
      ok: false,
      ...summarizeError(error),
    }, 'video ocr thumbnail download failed')
  }

  // Download low-res video
  let videoPath = null
  try {
    await runYtDlp(['-f', 'bestvideo[height<=360]/bestvideo', '--merge-output-format', 'mp4', url], tmpDir)
    const files = readdirSync(tmpDir)
    const mp4 = files.find(f => f.endsWith('.mp4'))
    if (mp4) videoPath = join(tmpDir, mp4)
    logExtractEvent(logger, 'info', 'recipes.extract.video.ocr.video_download', {
      ok: Boolean(videoPath),
      videoPath,
    }, 'video ocr video download finished')
  } catch (error) {
    logExtractEvent(logger, 'warn', 'recipes.extract.video.ocr.video_download', {
      ok: false,
      ...summarizeError(error),
    }, 'video ocr video download failed')
  }

  // Extract frames from video if available
  const framePaths = []
  if (videoPath) {
    const framePattern = join(tmpDir, 'frame_%02d.jpg')
    try {
      await new Promise((resolve, reject) => {
        const proc = spawn(FFMPEG, [
          '-i', videoPath,
          '-vf', 'fps=1/10',
          '-frames:v', '12',
          '-q:v', '3',
          framePattern,
        ])
        proc.on('close', code => code === 0 ? resolve() : reject(new Error(`ffmpeg frames failed: ${code}`)))
        proc.on('error', reject)
      })
      const frameFiles = readdirSync(tmpDir).filter(f => f.startsWith('frame_') && f.endsWith('.jpg')).sort()
      framePaths.push(...frameFiles.map(f => join(tmpDir, f)))
      logExtractEvent(logger, 'info', 'recipes.extract.video.ocr.frame_extract', {
        frameCount: framePaths.length,
      }, 'video ocr frame extraction finished')
    } catch (error) {
      logExtractEvent(logger, 'warn', 'recipes.extract.video.ocr.frame_extract', {
        frameCount: 0,
        ...summarizeError(error),
      }, 'video ocr frame extraction failed')
    }
  }

  // Collect thumbnail paths
  const thumbnailFiles = readdirSync(tmpDir).filter(f =>
    /\.(jpg|jpeg|png|webp)$/i.test(f) && !f.startsWith('frame_')
  )
  const thumbnailPaths = thumbnailFiles.map(f => join(tmpDir, f))

  // All image paths: thumbnails first, then frames, deduplicated, up to 12
  const seen = new Set()
  const allImages = []
  for (const p of [...thumbnailPaths, ...framePaths]) {
    if (!seen.has(p) && allImages.length < 12) {
      seen.add(p)
      allImages.push(p)
    }
  }

  if (allImages.length === 0) {
    logExtractEvent(logger, 'warn', 'recipes.extract.video.ocr.image_scan', {
      imageCount: 0,
    }, 'video ocr found no images to scan')
    return null
  }

  const texts = []
  for (const [index, imagePath] of allImages.entries()) {
    const text = await ollamaVision(imagePath)
    const normalized = text.trim()
    logExtractEvent(logger, normalized ? 'info' : 'warn', 'recipes.extract.video.ocr.image_scan', {
      imageIndex: index,
      imageCount: allImages.length,
      imagePath,
      ...summarizeText(normalized),
    }, normalized ? 'video ocr image produced text' : 'video ocr image produced no text')
    if (normalized) texts.push(normalized)
  }

  const normalized = texts.join('\n').trim() || null
  logExtractEvent(logger, normalized ? 'info' : 'warn', 'recipes.extract.video.ocr.done', {
    imageCount: allImages.length,
    ...summarizeText(normalized),
  }, normalized ? 'video ocr tier produced text' : 'video ocr tier produced no text')
  return normalized
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

/**
 * Extract a recipe from a video URL using a three-tier pipeline:
 * 1. Captions (yt-dlp subtitles)
 * 2. Whisper transcription (Wyoming protocol)
 * 3. OCR (Ollama vision)
 *
 * @param {string} url
 * @returns {Promise<{ ok: true, draft: object } | { ok: false, error: { code: string, message: string } }>}
 */
export async function extractFromVideo(url, options = {}) {
  const logger = options.logger
  const tmpDir = `/tmp/vid-${randomBytes(4).toString('hex')}`
  const { mkdirSync } = await import('node:fs')
  try {
    mkdirSync(tmpDir, { recursive: true })

    // Tier 1: Captions
    const captionText = await tier1Captions(url, tmpDir, logger)
    if (captionText) {
      const result = transcriptToRecipeDraft(captionText, url, 'video-captions-v1')
      if (result.ok) {
        logExtractEvent(logger, 'info', 'recipes.extract.video.captions.draft_ok', {
          score: result.evaluation?.score ?? null,
          signals: result.evaluation?.signals ?? null,
          rejectReasons: result.evaluation?.rejectReasons ?? [],
          ...summarizeDraft(result.draft),
        }, 'video captions draft accepted')
        return result
      }
      logExtractEvent(logger, 'warn', 'recipes.extract.video.captions.draft_failed', {
        score: result.score ?? result.evaluation?.score ?? null,
        signals: result.signals ?? result.evaluation?.signals ?? null,
        rejectReasons: result.rejectReasons ?? result.evaluation?.rejectReasons ?? [],
      }, 'video captions draft rejected')
    }

    // Tier 2: Whisper
    const whisperResult = await tier2Whisper(url, tmpDir, logger, {
      whisperHealthCheck: options.whisperHealthCheck,
    })
    if (whisperResult?.status === 'paused') {
      return {
        ok: false,
        pause: true,
        error: {
          code: 'WHISPER_UNAVAILABLE',
          message: 'Remote Whisper unavailable',
          stage: 'video.whisper',
        },
      }
    }

    const whisperText = whisperResult?.text ?? null
    if (whisperText) {
      const result = transcriptToRecipeDraft(whisperText, url, 'video-whisper-v1')
      if (result.ok) {
        logExtractEvent(logger, 'info', 'recipes.extract.video.whisper.draft_ok', {
          score: result.evaluation?.score ?? null,
          signals: result.evaluation?.signals ?? null,
          rejectReasons: result.evaluation?.rejectReasons ?? [],
          ...summarizeDraft(result.draft),
        }, 'video whisper draft accepted')
        return result
      }
      logExtractEvent(logger, 'warn', 'recipes.extract.video.whisper.draft_failed', {
        score: result.score ?? result.evaluation?.score ?? null,
        signals: result.signals ?? result.evaluation?.signals ?? null,
        rejectReasons: result.rejectReasons ?? result.evaluation?.rejectReasons ?? [],
      }, 'video whisper draft rejected')
    }

    // Tier 3: OCR
    const ocrText = await tier3Ocr(url, tmpDir, logger)
    if (ocrText) {
      const result = transcriptToRecipeDraft(ocrText, url, 'video-ocr-v1')
      if (result.ok) {
        logExtractEvent(logger, 'info', 'recipes.extract.video.ocr.draft_ok', {
          score: result.evaluation?.score ?? null,
          signals: result.evaluation?.signals ?? null,
          rejectReasons: result.evaluation?.rejectReasons ?? [],
          ...summarizeDraft(result.draft),
        }, 'video ocr draft accepted')
        return result
      }
      logExtractEvent(logger, 'warn', 'recipes.extract.video.ocr.draft_failed', {
        score: result.score ?? result.evaluation?.score ?? null,
        signals: result.signals ?? result.evaluation?.signals ?? null,
        rejectReasons: result.rejectReasons ?? result.evaluation?.rejectReasons ?? [],
      }, 'video ocr draft rejected')
    }

    logExtractEvent(logger, 'warn', 'recipes.extract.video.failed', {
      url,
    }, 'video extraction exhausted all tiers')
    return { ok: false, error: { code: 'EXTRACTION_FAILED', message: 'All extraction tiers failed' } }
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}
