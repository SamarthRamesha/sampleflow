import { describe, expect, it } from 'vitest'
import {
  extensionOf,
  folderPathOf,
  formatBytes,
  formatDuration,
  getFormatForExtension,
  guessCategoryFromName,
  guessPackName,
  isIgnoredEntry,
  isSupportedAudioPath,
  normalizeBaseText,
  normalizeText,
  stripExtension
} from '@shared/formats'

describe('audio format adapters', () => {
  it('detects supported extensions case-insensitively', () => {
    expect(isSupportedAudioPath('/x/kick.WAV')).toBe(true)
    expect(isSupportedAudioPath('/x/pad.aif')).toBe(true)
    expect(isSupportedAudioPath('/x/vox.aiff')).toBe(true)
    expect(isSupportedAudioPath('/x/loop.mp3')).toBe(true)
    expect(isSupportedAudioPath('/x/loop.flac')).toBe(true)
    expect(isSupportedAudioPath('/x/loop.m4a')).toBe(true)
    expect(isSupportedAudioPath('/x/loop.ogg')).toBe(true)
    expect(isSupportedAudioPath('/x/melody.mid')).toBe(true)
  })

  it('rejects unsupported files', () => {
    expect(isSupportedAudioPath('/x/readme.txt')).toBe(false)
    expect(isSupportedAudioPath('/x/cover.jpg')).toBe(false)
    expect(isSupportedAudioPath('/x/archive.zip')).toBe(false)
    expect(isSupportedAudioPath('/x/no-extension')).toBe(false)
  })

  it('maps extensions to format adapters with decode strategy', () => {
    expect(getFormatForExtension('wav')?.decode).toBe('native-pcm')
    expect(getFormatForExtension('.aiff')?.format).toBe('aiff')
    expect(getFormatForExtension('mp3')?.decode).toBe('ffmpeg')
    expect(getFormatForExtension('mid')?.decode).toBe('none')
    expect(getFormatForExtension('txt')).toBeNull()
  })

  it('extracts extensions and names safely', () => {
    expect(extensionOf('/a/b/Kick 01.WAV')).toBe('wav')
    expect(extensionOf('file')).toBe('')
    expect(stripExtension('Melody 01 - Bass.wav')).toBe('Melody 01 - Bass')
    expect(stripExtension('.hidden')).toBe('.hidden')
  })
})

describe('ignored entries', () => {
  it('skips hidden, AppleDouble and system files', () => {
    expect(isIgnoredEntry('.DS_Store')).toBe(true)
    expect(isIgnoredEntry('.hidden.wav')).toBe(true)
    expect(isIgnoredEntry('._Bass.wav')).toBe(true)
    expect(isIgnoredEntry('Thumbs.db')).toBe(true)
    expect(isIgnoredEntry('Kick 01.wav')).toBe(false)
    expect(isIgnoredEntry('Bass.wav')).toBe(false)
  })
})

describe('normalisation and paths', () => {
  it('normalises text and numbers', () => {
    expect(normalizeText('Melody_01 - Bass.WAV')).toBe('melody 01 bass')
    expect(normalizeBaseText('Melody 01.wav')).toBe('melody 1')
    expect(normalizeBaseText('Melody 1.wav')).toBe('melody 1')
    expect(normalizeText('Café  Chords')).toBe('cafe chords')
  })

  it('derives pack name and folder from a relative path', () => {
    expect(guessPackName('Sample Pack A/Kicks/kick.wav')).toBe('Sample Pack A')
    expect(guessPackName('kick.wav')).toBe('')
    expect(folderPathOf('Sample Pack A/Stems/Melody 01/Bass.wav')).toBe('Sample Pack A/Stems/Melody 01')
    expect(folderPathOf('kick.wav')).toBe('')
  })
})

describe('category guessing', () => {
  it('uses filename and folder keywords', () => {
    expect(guessCategoryFromName('Punchy Kick 01.wav')).toBe('kick')
    expect(guessCategoryFromName('Tight_Snare.wav')).toBe('snare')
    expect(guessCategoryFromName('Bass Loop.wav', 'Pack/Bass')).toBe('bass')
    expect(guessCategoryFromName('Vocal Chop 3.wav')).toBe('vocal')
    expect(guessCategoryFromName('Warm Pad.wav')).toBe('pad')
    expect(guessCategoryFromName('unknown_xyz.wav')).toBeNull()
  })
})

describe('formatting', () => {
  it('formats bytes and durations', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1024)).toBe('1.00 KB')
    expect(formatBytes(9.71 * 1024 ** 3)).toBe('9.71 GB')
    expect(formatDuration(0.5)).toBe('0.50s')
    expect(formatDuration(75)).toBe('1:15')
    expect(formatDuration(null)).toBe('--:--')
  })
})
