import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  downloadBestCaptionText,
  getCaptionTrackCandidates,
} from '../lib/video-extractor.js'

describe('video extractor caption track selection', () => {
  let rootTmp

  beforeEach(() => {
    rootTmp = mkdtempSync(join(tmpdir(), 'video-extractor-captions-'))
  })

  afterEach(() => {
    rmSync(rootTmp, { recursive: true, force: true })
  })

  it('prefers discovered English tracks first, then other available tracks', () => {
    const candidates = getCaptionTrackCandidates({
      subtitles: {
        fr: [{ ext: 'vtt' }],
      },
      automatic_captions: {
        ro: [{ ext: 'vtt' }],
        'en-US': [{ ext: 'vtt' }],
        en: [{ ext: 'vtt' }],
      },
    })

    expect(candidates.map(candidate => candidate.language)).toEqual(['en', 'en-US', 'ro', 'fr'])
    expect(candidates[0]).toMatchObject({ language: 'en', source: 'automatic' })
  })

  it('keeps trying discovered caption candidates when one language fails', async () => {
    const attempts = []
    const text = await downloadBestCaptionText('https://www.youtube.com/shorts/test', rootTmp, {
      metadata: {
        automatic_captions: {
          en: [{ ext: 'vtt' }],
          ro: [{ ext: 'vtt' }],
        },
      },
      async runYtDlp(args, tmpDir) {
        if (args.includes('--dump-single-json')) {
          return { stdout: '{}' }
        }

        const language = args[args.indexOf('--sub-langs') + 1]
        attempts.push(language)
        if (language === 'en') {
          throw new Error('HTTP Error 429')
        }

        writeFileSync(join(tmpDir, `video.${language}.vtt`), [
          'WEBVTT',
          '',
          '00:00:00.000 --> 00:00:01.000',
          'Garlic Pasta',
          '',
          '00:00:01.000 --> 00:00:02.000',
          '200 g pasta',
        ].join('\n'))
        return { stdout: '', stderr: '' }
      },
    })

    expect(attempts).toEqual(['en', 'ro'])
    expect(text).toBe('Garlic Pasta\n200 g pasta')
  })
})
