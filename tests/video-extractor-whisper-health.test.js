import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rmSync } from 'node:fs'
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

function successfulProcess() {
  const proc = new EventEmitter()
  proc.stdout = new EventEmitter()
  proc.stderr = new EventEmitter()
  queueMicrotask(() => {
    proc.emit('close', 0)
  })
  return proc
}

describe('extractFromVideo whisper health', () => {
  let extractFromVideo

  beforeEach(async () => {
    vi.resetModules()
    randomBytesMock.mockReturnValue(Buffer.from('12345678', 'hex'))
    transcriptToRecipeDraft.mockReset()
    spawnMock.mockReset()
    spawnMock.mockImplementation(() => successfulProcess())
    extractFromVideo = (await import('../lib/video-extractor.js')).extractFromVideo
  })

  afterEach(() => {
    rmSync('/tmp/vid-12345678', { recursive: true, force: true })
  })

  it('pauses before OCR when the remote Whisper health probe fails', async () => {
    const logger = makeLogger()

    const result = await extractFromVideo('https://youtu.be/test', {
      logger,
      whisperHealthCheck: async () => false,
    })

    expect(result).toMatchObject({
      ok: false,
      pause: true,
      error: {
        code: 'WHISPER_UNAVAILABLE',
        stage: 'video.whisper',
      },
    })
    expect(logger.entries.some((entry) => entry.obj?.event === 'recipes.extract.video.ocr.start')).toBe(false)
  })
})
