import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

export function makeTempDir(prefix = 'sf-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export function rmDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
}

export interface WavOptions {
  sampleRate?: number
  channels?: number
  bitDepth?: 16 | 24 | 32
  samples: Float32Array[]
}

/** Minimal PCM WAV encoder used only to create deterministic test fixtures. */
export function encodeWav(options: WavOptions): Buffer {
  const sampleRate = options.sampleRate ?? 22050
  const channels = options.samples.length || options.channels || 1
  const bitDepth = options.bitDepth ?? 16
  const bytesPerSample = bitDepth / 8
  const frames = options.samples[0]?.length ?? 0
  const dataSize = frames * channels * bytesPerSample
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * channels * bytesPerSample, 28)
  buffer.writeUInt16LE(channels * bytesPerSample, 32)
  buffer.writeUInt16LE(bitDepth, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataSize, 40)
  let offset = 44
  for (let f = 0; f < frames; f += 1) {
    for (let c = 0; c < channels; c += 1) {
      const value = Math.max(-1, Math.min(1, options.samples[c]?.[f] ?? 0))
      if (bitDepth === 16) {
        buffer.writeInt16LE(Math.round(value * 32767), offset)
      } else if (bitDepth === 24) {
        const v = Math.round(value * 8388607)
        buffer.writeIntLE(v, offset, 3)
      } else {
        buffer.writeInt32LE(Math.round(value * 2147483647), offset)
      }
      offset += bytesPerSample
    }
  }
  return buffer
}

export function writeWav(filePath: string, options: WavOptions): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, encodeWav(options))
}

export function sine(freq: number, durationSec: number, sampleRate = 22050, amplitude = 0.7): Float32Array {
  const out = new Float32Array(Math.floor(durationSec * sampleRate))
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate) * amplitude
  }
  return out
}

export function decayedSine(freq: number, durationSec: number, sampleRate = 22050, decay = 12, amplitude = 0.9): Float32Array {
  const out = new Float32Array(Math.floor(durationSec * sampleRate))
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sampleRate
    out[i] = Math.sin(2 * Math.PI * freq * t) * amplitude * Math.exp(-decay * t)
  }
  return out
}

/** Click track: a short low thump on every beat, useful for BPM tests. */
export function clickTrack(bpm: number, seconds: number, sampleRate = 22050): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sampleRate))
  const beatInterval = 60 / bpm
  for (let beat = 0; beat * beatInterval < seconds; beat += 1) {
    const start = Math.floor(beat * beatInterval * sampleRate)
    const length = Math.floor(0.09 * sampleRate)
    for (let i = 0; i < length && start + i < out.length; i += 1) {
      const t = i / sampleRate
      out[start + i]! += Math.sin(2 * Math.PI * 65 * t) * 0.9 * Math.exp(-26 * t)
    }
  }
  return out
}

/** Chord: sum of several sine partials over the whole duration. */
export function chord(freqs: number[], durationSec: number, sampleRate = 22050): Float32Array {
  const out = new Float32Array(Math.floor(durationSec * sampleRate))
  const amp = 0.6 / Math.max(1, freqs.length)
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sampleRate
    let sum = 0
    for (const f of freqs) sum += Math.sin(2 * Math.PI * f * t)
    out[i] = sum * amp
  }
  return out
}

export function whiteNoise(durationSec: number, sampleRate = 22050, amplitude = 0.5): Float32Array {
  const out = new Float32Array(Math.floor(durationSec * sampleRate))
  let seed = 123456789
  for (let i = 0; i < out.length; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    out[i] = ((seed / 0xffffffff) * 2 - 1) * amplitude
  }
  return out
}
