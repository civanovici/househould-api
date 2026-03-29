import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EventEmitter } from 'node:events'

const transcriptToRecipeDraft = vi.fn()
const spawnMock = vi.fn()
const randomBytesMock = vi.fn()

vi.mock('../lib/transcript-parser.js', () => ({
  transcriptToRecipeDraft,
}))

vi.mock('node:child_process', () => ({
  spawn: spawnMock,
}))

vi.mock('node:crypto', () => ({
  randomBytes: randomBytesMock,
}))

function makeLogger() {
  const entries = []
  return {
    entries,
    info(obj, msg) { entries.push({ level: 'info', obj, msg }) },
    warn(obj, msg) { entries.push({ level: 'warn', obj, msg }) },
    error(obj, msg) { entries.push({ level: 'error', obj, msg }) },
  }
}

function successfulProcess(sideEffect) {
  const proc = new EventEmitter()
  proc.stdout = new EventEmitter()
  proc.stderr = new EventEmitter()
  queueMicrotask(() => {
    sideEffect?.()
    proc.emit('close', 0)
  })
  return proc
}

describe('extractFromVideo logging', () => {
  let rootTmp
  let extractFromVideo

  beforeEach(async () => {
    vi.resetModules()
    rootTmp = mkdtempSync(join(tmpdir(), 'video-extractor-logging-'))
    randomBytesMock.mockReturnValue(Buffer.from('12345678', 'hex'))
    transcriptToRecipeDraft.mockReset()
    spawnMock.mockReset()
    extractFromVideo = (await import('../lib/video-extractor.js')).extractFromVideo
  })

  afterEach(() => {
    rmSync(rootTmp, { recursive: true, force: true })
  })

  it('logs captions tier start and success summary', async () => {
    const tmpDir = '/tmp/vid-12345678'
    spawnMock.mockImplementation((_cmd, args) => successfulProcess(() => {
      const outputPattern = args[args.length - 1]
      mkdirSync(tmpDir, { recursive: true })
      writeFileSync(outputPattern.replace('%(id)s.%(ext)s', 'abc.en.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello')
    }))
    transcriptToRecipeDraft.mockReturnValue({
      ok: true,
      draft: {
        title: 'Soup',
        ingredients: ['1 onion'],
        steps: ['Boil it.'],
        metadata: { extractor: 'video-captions-v1' },
      },
    })
    const logger = makeLogger()

    const result = await extractFromVideo('https://youtu.be/test', { logger })

    expect(result.ok).toBe(true)
    expect(logger.entries.some((entry) => entry.obj?.event === 'recipes.extract.video.captions.start')).toBe(true)
    expect(logger.entries.some((entry) => entry.obj?.event === 'recipes.extract.video.captions.draft_ok')).toBe(true)
  })

  it('logs final failure after all tiers are exhausted', async () => {
    spawnMock.mockImplementation(() => successfulProcess())
    transcriptToRecipeDraft.mockReturnValue({ ok: false })
    vi.stubGlobal('fetch', async () => ({ ok: false }))
    const logger = makeLogger()

    const result = await extractFromVideo('https://youtu.be/test', { logger })

    expect(result.ok).toBe(false)
    expect(logger.entries.some((entry) => entry.obj?.event === 'recipes.extract.video.captions.start')).toBe(true)
    expect(logger.entries.some((entry) => entry.obj?.event === 'recipes.extract.video.whisper.start')).toBe(true)
    expect(logger.entries.some((entry) => entry.obj?.event === 'recipes.extract.video.ocr.start')).toBe(true)
    expect(logger.entries.some((entry) => entry.obj?.event === 'recipes.extract.video.failed')).toBe(true)
  })
})
